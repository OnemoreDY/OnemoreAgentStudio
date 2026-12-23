"""OnemoreAgentStudio 通用脱敏 Antigravity Hook 隔离集成测试。"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HOOK_SCRIPT = ROOT / "adapters" / "antigravity" / "agent_sync_hook.py"
NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def api_json(base_url: str, method: str, api_path: str, body: dict | None = None) -> tuple[int, dict]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{base_url}{api_path}", data=data, headers=headers, method=method)
    with NO_PROXY.open(req, timeout=3) as resp:
        raw = resp.read().decode("utf-8")
        return resp.status, json.loads(raw) if raw else {}


def run_hook(payload: dict, env_extra: dict[str, str]) -> dict:
    env = os.environ.copy()
    env.update(env_extra)
    proc = subprocess.run(
        [sys.executable, str(HOOK_SCRIPT)],
        input=json.dumps(payload, ensure_ascii=False),
        text=True,
        capture_output=True,
        encoding="utf-8",
        env=env,
        timeout=5,
        check=False,
    )
    assert proc.returncode == 0, f"Hook exit={proc.returncode} stderr={proc.stderr}"
    return json.loads(proc.stdout)


def start_isolated_server(tmp_dir: Path) -> tuple[subprocess.Popen, str]:
    boot = tmp_dir / "boot.mjs"
    srv_uri = (ROOT / "src" / "server.mjs").resolve().as_uri()
    db_path = tmp_dir / "hook_test.db"
    snap_path = tmp_dir / "snap.md"
    boot.write_text(
        "\n".join(
            [
                f"import {{ createStudioServer }} from {json.dumps(srv_uri)};",
                f"const s = createStudioServer({{ port: 0, dbPath: {json.dumps(str(db_path))}, snapshotPath: {json.dumps(str(snap_path))}, autoSeed: false, writePid: false }});",
                "const { port } = await s.start();",
                "console.log('PORT:' + port);",
                "process.stdin.resume();",
                "process.stdin.on('end', async () => { await s.stop(); process.exit(0); });",
            ]
        ),
        encoding="utf-8",
    )
    proc = subprocess.Popen(
        ["node", "--no-warnings", str(boot)],
        cwd=str(ROOT),
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        encoding="utf-8",
    )
    deadline = time.time() + 8
    while time.time() < deadline:
        line = proc.stdout.readline().strip()
        if line.startswith("PORT:"):
            return proc, f"http://127.0.0.1:{line.split(':', 1)[1]}"
    raise RuntimeError(f"Server did not start: {proc.stderr.read()}")


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="oas-hook-test-") as td:
        tmp = Path(td)
        srv_proc, base_url = start_isolated_server(tmp)
        created_calls: list[dict] = []

        class MockLS(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                return

            def do_POST(self):
                n = int(self.headers.get("Content-Length") or "0")
                body = json.loads(self.rfile.read(n).decode("utf-8") or "{}") if n else {}
                if "ListConversations" in self.path:
                    resp = {"conversations": []}
                else:
                    created_calls.append(body)
                    resp = {"conversation": {"id": f"conv-oas-{len(created_calls)}"}}
                raw = json.dumps(resp).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

        mock_ls = ThreadingHTTPServer(("127.0.0.1", 0), MockLS)
        threading.Thread(target=mock_ls.serve_forever, daemon=True).start()

        try:
            ws_dir = str(tmp / "alpha-project")
            _, p_res = api_json(base_url, "POST", "/api/projects", {"name": "Alpha", "agentId": "product", "workspacePath": ws_dir})
            pid = p_res["project"]["id"]
            _, t_res = api_json(base_url, "POST", "/api/tasks", {"projectId": pid, "title": "测试自动认卡与派工", "status": "todo"})
            tid = t_res["task"]["id"]

            env_base = {
                "OAS_URL": base_url,
                "OAS_STATE_DIR": str(tmp / "state"),
                "ANTIGRAVITY_LS_ADDRESS": f"127.0.0.1:{mock_ls.server_address[1]}",
                "ANTIGRAVITY_CSRF_TOKEN": "test-csrf",
            }

            # 1. SessionStart 按工作区自动认卡并静默激活纯内存直连桥
            out1 = run_hook({"hookEventName": "SessionStart", "conversationId": "c-1", "workspacePath": ws_dir}, env_base)
            assert tid in json.dumps(out1, ensure_ascii=False)
            _, br_state = api_json(base_url, "GET", "/api/antigravity-bridge")
            assert br_state["bridge"]["connected"] is True

            # 2. PreToolUse 自动将 todo 推进到 in_progress 并点亮呼吸灯
            run_hook({"hookEventName": "PreToolUse", "conversationId": "c-1", "toolName": "edit_file"}, env_base)
            _, detail = api_json(base_url, "GET", f"/api/tasks/{tid}")
            assert detail["status"] == "in_progress"
            _, live = api_json(base_url, "GET", "/api/live-activity")
            assert tid in live["activities"]

            # 3. 直连桥已激活：拍板默认 Neon ExtraHigh 当场 1 秒内直接拉起新会话（无需等 Stop Hook）
            _, appr1 = api_json(base_url, "POST", f"/api/tasks/{tid}/approve-and-dispatch", {"choice": "A", "planText": "执行默认模型派工", "mode": "new_session", "force": True})
            assert appr1["dispatchedImmediately"] is True
            assert len(created_calls) == 1
            assert created_calls[0]["model"] == "gemini-4-neon-xhigh"

            # 4. 单卡指定模型 gemini-4-carbon-high 透传并秒级直拉
            _, appr2 = api_json(base_url, "POST", f"/api/tasks/{tid}/approve-and-dispatch", {"choice": "A", "planText": "改选 Carbon High", "mode": "new_session", "model": "gemini-4-carbon-high", "force": True})
            assert appr2["dispatchedImmediately"] is True
            assert len(created_calls) == 2
            assert created_calls[1]["model"] == "gemini-4-carbon-high"

            # 5. 原会话续跑原位注入（不新建会话）
            api_json(base_url, "POST", f"/api/tasks/{tid}/approve-and-dispatch", {"choice": "B", "planText": "原会话继续", "mode": "reuse_session", "force": True})
            out_reuse = run_hook({"hookEventName": "PreInvocation", "conversationId": "conv-oas-2", "lastUserInput": "继续"}, env_base)
            assert len(created_calls) == 2
            assert "原会话继续" in json.dumps(out_reuse, ensure_ascii=False)

            print("ALL_OAS_HOOK_TESTS_PASSED")
        finally:
            mock_ls.shutdown()
            srv_proc.stdin.close()
            srv_proc.wait(timeout=5)


if __name__ == "__main__":
    main()
