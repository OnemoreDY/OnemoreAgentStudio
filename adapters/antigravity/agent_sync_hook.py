#!/usr/bin/env python3
"""OnemoreAgentStudio · 通用脱敏版 Antigravity 生命周期 Hook。

能力：
1. SessionStart：按当前工作区路径自动匹配唯一活跃任务并注入上下文；
2. PreToolUse：检测到实质写入工具时，自动将 todo 任务推进为 in_progress 并点亮看板实时呼吸灯；
3. PreInvocation / Stop：消费看板「等你拍板」自动派工队列，调用官方 ConversationService/CreateConversation
   拉起新会话（默认 gemini-4-neon-xhigh，支持单卡自选模型）或原会话原位注入指令。
"""

from __future__ import annotations

import json
import os
import re
import sys
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

DEFAULT_BASE_URL = "http://127.0.0.1:18765"
DEFAULT_MODEL = "gemini-4-neon-xhigh"
ACTIVE_STATUSES = ("todo", "in_progress", "waiting")
FILE_WRITE_TOOLS = {"edit_file", "write_file", "create_file", "patch_file", "replace_file_content"}
TASK_ID_RE = re.compile(r"(?<![A-Za-z0-9_])(T-\d{3,})(?![A-Za-z0-9_])", re.IGNORECASE)
_NO_PROXY = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def _base_url() -> str:
    return os.environ.get("OAS_URL", DEFAULT_BASE_URL).strip().rstrip("/")


def _norm_path(p: str) -> str:
    raw = str(p or "").strip().replace("/", os.sep).replace("\\", os.sep)
    return os.path.normcase(os.path.normpath(raw)) if raw else ""


def _path_matches(candidate: str, base: str) -> bool:
    c = _norm_path(candidate)
    b = _norm_path(base).rstrip("\\/")
    if not c or not b or (len(b) == 2 and b.endswith(":")):
        return False
    return c == b or c.startswith(b + os.sep)


def _http_json(method: str, api_path: str, body: dict[str, Any] | None = None, timeout: float = 0.6) -> tuple[int, dict[str, Any] | None]:
    url = f"{_base_url()}{api_path}"
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    try:
        with _NO_PROXY.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace").strip()
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as err:
        return err.code, None
    except Exception:
        return 0, None


def _call_ls(method: str, body: dict[str, Any], timeout: float = 2.5) -> tuple[int, dict[str, Any] | None, str]:
    ls_addr = os.environ.get("ANTIGRAVITY_LS_ADDRESS", "").strip()
    csrf = os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "").strip()
    if not ls_addr or not csrf:
        return 0, None, "missing ANTIGRAVITY_LS_ADDRESS or ANTIGRAVITY_CSRF_TOKEN"
    url = f"http://{ls_addr}/product.v1.ConversationService/{method}"
    req = urllib.request.Request(
        url,
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrf,
        },
        method="POST",
    )
    try:
        with _NO_PROXY.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace").strip()
            return resp.status, (json.loads(raw) if raw else {}), ""
    except urllib.error.HTTPError as e:
        return e.code, None, str(e)
    except Exception as e:
        return 0, None, str(e)


def _state_file(payload: dict[str, Any]) -> Path:
    custom = os.environ.get("OAS_STATE_DIR", "").strip()
    if custom:
        return Path(custom) / ".oas_hook_state.json"
    art = str(payload.get("artifactDirectoryPath") or "").strip()
    if art:
        return Path(art) / "scratch" / ".oas_hook_state.json"
    return Path(tempfile.gettempdir()) / "onemore-agent-studio" / ".oas_hook_state.json"


def _load_state(path: Path, conv_id: str) -> tuple[dict[str, Any], dict[str, Any]]:
    all_st: dict[str, Any] = {}
    if path.is_file():
        try:
            loaded = json.loads(path.read_text(encoding="utf-8", errors="replace"))
            if isinstance(loaded, dict):
                all_st = loaded
        except Exception:
            pass
    cur = all_st.get(conv_id) if isinstance(all_st.get(conv_id), dict) else {}
    return all_st, {"boundTaskId": str(cur.get("boundTaskId") or "")}


def _save_state(path: Path, all_st: dict[str, Any], conv_id: str, cur: dict[str, Any]) -> None:
    try:
        all_st[conv_id] = cur
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(all_st, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def _inject(msg: str) -> dict[str, Any]:
    return {"injectSteps": [{"systemMessage": {"systemMessage": msg}}]}


def _match_workspace_tasks(payload: dict[str, Any]) -> list[dict[str, Any]]:
    st, data = _http_json("GET", "/api/tasks")
    if st != 200 or not isinstance(data, dict):
        return []
    tasks = data.get("tasks") or []
    candidates: list[str] = []
    for key in ("workspacePath", "cwd"):
        v = str(payload.get(key) or "").strip()
        if v:
            candidates.append(v)
    for ws in payload.get("workspacePaths") or []:
        if isinstance(ws, str) and ws.strip():
            candidates.append(ws.strip())
    if not candidates:
        return []
    matched = []
    for t in tasks:
        if t.get("status") not in ACTIVE_STATUSES:
            continue
        tws = str(t.get("effectiveWorkspacePath") or t.get("workspacePath") or "").strip()
        if tws and any(_path_matches(c, tws) for c in candidates):
            matched.append(t)
    return matched


def _sync_bridge_if_available(event_name: str) -> None:
    """将当前 Antigravity 本地回环会话地址静默注册到看板纯内存直连桥（不落盘、不打印令牌）。"""
    ls_addr = os.environ.get("ANTIGRAVITY_LS_ADDRESS", "").strip()
    csrf = os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "").strip()
    if not ls_addr or not csrf:
        return
    st, data = _http_json("GET", "/api/antigravity-bridge", timeout=0.4)
    if st == 200 and isinstance(data, dict):
        br = data.get("bridge") if isinstance(data.get("bridge"), dict) else {}
        if br.get("connected") and br.get("lsAddress") == ls_addr:
            return
    _http_json(
        "POST",
        "/api/antigravity-bridge/register",
        {"lsAddress": ls_addr, "csrfToken": csrf, "source": f"hook:{event_name or 'sync'}"},
        timeout=1.5,
    )


def _process_dispatch_queue(conv_id: str, conv_state: dict[str, Any], event_name: str) -> str:
    if os.environ.get("OAS_DISABLE_AUTO_DISPATCH", "").strip() == "1":
        return ""
    can_inject = event_name in ("SessionStart", "PreInvocation")
    has_ls = bool(os.environ.get("ANTIGRAVITY_LS_ADDRESS") and os.environ.get("ANTIGRAVITY_CSRF_TOKEN"))
    if not can_inject and not has_ls:
        return ""

    st, claim_res = _http_json(
        "POST",
        "/api/dispatch-queue/claim",
        {"conversationId": conv_id if can_inject else "", "allowNewSession": has_ls},
    )
    if st != 200 or not isinstance(claim_res, dict):
        return ""
    job = claim_res.get("job")
    if not isinstance(job, dict) or not job.get("id"):
        return ""

    jid = urllib.parse.quote(str(job["id"]), safe="")
    tid = str(job.get("taskId") or "")
    title = str(job.get("taskTitle") or tid)
    mode = str(job.get("mode") or "new_session")
    prompt = str(job.get("promptText") or "")

    if mode == "reuse_session":
        _http_json(
            "POST",
            f"/api/dispatch-queue/{jid}/result",
            {"ok": True, "reused": True, "conversationId": conv_id, "conversationTitle": title},
        )
        if tid:
            conv_state["boundTaskId"] = tid
        return f"[OnemoreAgentStudio · 创始人已拍板指派原会话续跑]\n{prompt}"

    default_model = os.environ.get("OAS_DEFAULT_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL
    model_id = str(job.get("model") or default_model).strip() or default_model
    conv_title = f"[派工] {tid} {title[:42]}".strip()
    req_body = {
        "title": conv_title,
        "model": model_id,
        "tags": ["oas-dispatch", tid] if tid else ["oas-dispatch"],
        "prompt": [{"text": prompt}],
    }
    ls_code, ls_data, ls_err = _call_ls("CreateConversation", req_body)
    if ls_code != 200 and model_id != "pro" and ("unknown model" in ls_err.lower() or "invalid_argument" in ls_err.lower()):
        req_body["model"] = "pro"
        ls_code, ls_data, ls_err = _call_ls("CreateConversation", req_body)

    new_cid = ""
    if ls_code == 200 and isinstance(ls_data, dict):
        conv_obj = ls_data.get("conversation") if isinstance(ls_data.get("conversation"), dict) else ls_data
        new_cid = str(conv_obj.get("id") or "").strip()

    if new_cid:
        _http_json(
            "POST",
            f"/api/dispatch-queue/{jid}/result",
            {"ok": True, "reused": False, "conversationId": new_cid, "conversationTitle": conv_title},
        )
    else:
        _http_json(
            "POST",
            f"/api/dispatch-queue/{jid}/result",
            {"ok": False, "error": ls_err or f"CreateConversation HTTP {ls_code}"},
        )
    return ""


def handle_event(payload: dict[str, Any]) -> dict[str, Any]:
    event_name = str(payload.get("hookEventName") or "").strip()
    conv_id = str(payload.get("conversationId") or os.environ.get("ANTIGRAVITY_CONVERSATION_ID") or "default").strip()
    st_path = _state_file(payload)
    all_st, conv_state = _load_state(st_path, conv_id)

    _sync_bridge_if_available(event_name)

    messages: list[str] = []

    if event_name == "SessionStart":
        matched = _match_workspace_tasks(payload)
        if len(matched) == 1:
            t = matched[0]
            conv_state["boundTaskId"] = str(t["id"])
            messages.append(
                f"[OnemoreAgentStudio] 已按工作区自动锁定任务 {t['id']}「{t['title']}」（状态：{t['status']}）。开工、阻塞或完成请调用 oas_* MCP 工具同步。"
            )
    elif event_name == "PreInvocation":
        user_text = str(payload.get("lastUserInput") or "")
        m = TASK_ID_RE.search(user_text)
        if m:
            conv_state["boundTaskId"] = m.group(1).upper()
    elif event_name == "PreToolUse":
        tool_name = str(payload.get("toolName") or "").strip()
        tid = conv_state.get("boundTaskId", "")
        if tid and tool_name in FILE_WRITE_TOOLS:
            st, detail = _http_json("GET", f"/api/tasks/{urllib.parse.quote(tid, safe='')}")
            if st == 200 and isinstance(detail, dict) and detail.get("status") == "todo":
                _http_json(
                    "PATCH",
                    f"/api/tasks/{urllib.parse.quote(tid, safe='')}",
                    {"status": "in_progress", "source": "antigravity", "sessionId": conv_id},
                )
            _http_json(
                "POST",
                f"/api/tasks/{urllib.parse.quote(tid, safe='')}/live",
                {"running": True, "sessionId": conv_id, "step": f"执行 {tool_name}", "hostClient": "antigravity"},
            )
    elif event_name == "Stop":
        tid = conv_state.get("boundTaskId", "")
        if tid:
            _http_json("POST", f"/api/tasks/{urllib.parse.quote(tid, safe='')}/live", {"running": False})

    disp_msg = _process_dispatch_queue(conv_id, conv_state, event_name)
    if disp_msg:
        messages.append(disp_msg)

    _save_state(st_path, all_st, conv_id, conv_state)
    return _inject("\n\n".join(messages)) if messages else {}


def main() -> None:
    raw = sys.stdin.read().strip()
    payload = json.loads(raw) if raw else {}
    out = handle_event(payload if isinstance(payload, dict) else {})
    sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    main()
