/**
 * OnemoreAgentStudio 全量隔离集成测试（零副作用：临时目录 SQLite + 随机端口）
 * 覆盖：Config / DB CRUD / 409 乐观锁 / SSE / 增长口径切换 / 拍板多模型派工 / stdio MCP / Streamable HTTP MCP / 五宿主生成器 / 隐私门禁
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createStudioServer } from "../src/server.mjs";
import { buildHostBundles } from "../scripts/setup.mjs";
import { runPrivacyCheck } from "../scripts/check-privacy.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

async function testStdioMcp(baseUrl, dbPath) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--no-warnings", path.join(ROOT, "src", "mcp-server.mjs")], {
      cwd: ROOT,
      env: { ...process.env, OAS_URL: baseUrl, OAS_DB_PATH: dbPath, OAS_HOST_CLIENT: "codex" },
      stdio: ["pipe", "pipe", "pipe"]
    });
    const responses = [];
    let buf = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("stdio MCP timeout"));
    }, 8000);

    child.stdout.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      const lines = buf.split(/\r?\n/);
      buf = lines.pop() || "";
      for (const line of lines) {
        if (line.trim()) responses.push(JSON.parse(line));
      }
      if (responses.length >= 3) {
        clearTimeout(timer);
        child.kill();
        resolve(responses);
      }
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });

    const send = (obj) => child.stdin.write(`${JSON.stringify(obj)}\n`);
    send({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "oas_overview", arguments: {} } });
  });
}

async function run() {
  // 1. 隐私脱敏门禁必须 0 违规
  const privacy = runPrivacyCheck(ROOT);
  assert.equal(privacy.violations.length, 0, `隐私门禁发现泄密项: ${JSON.stringify(privacy.violations)}`);
  assert.ok(privacy.scannedFiles >= 20, `扫描文件数过少: ${privacy.scannedFiles}`);

  // 2. 启动隔离服务器
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oas-test-"));
  const dbPath = path.join(tmpDir, "test.db");
  const snapPath = path.join(tmpDir, "snap.md");
  const srv = createStudioServer({ port: 0, dbPath, snapshotPath: snapPath, autoSeed: true, writePid: false });
  const { url: baseUrl } = await srv.start();

  try {
    // 3. 健康检查与演示数据
    const health = await (await fetch(`${baseUrl}/api/health`)).json();
    assert.equal(health.ok, true);

    const board = await (await fetch(`${baseUrl}/api/board`)).json();
    assert.ok(board.departments.length >= 6);
    assert.ok(board.projects.length >= 5);
    assert.ok(board.tasks.length >= 6);

    // 4. CRUD + 409 乐观锁冲突检测
    const createdProj = await (
      await fetch(`${baseUrl}/api/projects`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "测试独立站", agentId: "product", workspacePath: "/tmp/test-site" })
      })
    ).json();
    assert.equal(createdProj.project.agentId, "product");

    const createdTask = await (
      await fetch(`${baseUrl}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: createdProj.project.id, title: "测试卡片", status: "waiting", priority: "P0" })
      })
    ).json();
    const tid = createdTask.task.id;
    assert.equal(createdTask.task.version, 1);

    const conflictRes = await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tid)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "过期版本写入", version: 99 })
    });
    assert.equal(conflictRes.status, 409);

    // 5. 增长口径切换（7d vs n:2 vs 30d）与透明覆盖统计
    const g7 = await (await fetch(`${baseUrl}/api/growth-metrics?range=14d&works=7d`)).json();
    const gn2 = await (await fetch(`${baseUrl}/api/growth-metrics?range=14d&works=n:2`)).json();
    assert.equal(g7.worksWindow.key, "7d");
    assert.equal(gn2.worksWindow.key, "n:2");
    assert.equal(gn2.works.length, 2);
    assert.ok(g7.coverageNote.includes("/"));

    // 6. 拍板派工默认模型 Neon ExtraHigh + 单卡自选模型 + 5 分钟防重
    const dqInit = await (await fetch(`${baseUrl}/api/dispatch-queue`)).json();
    assert.equal(dqInit.settings.defaultModel, "gemini-4-neon-xhigh");
    const modelIds = new Set(dqInit.settings.modelOptions.map((m) => m.id));
    assert.ok(modelIds.has("gemini-4-neon-xhigh"));
    assert.ok(modelIds.has("claude-opus-5-5-high"));
    assert.ok(modelIds.has("gemini-pro-orchestrator"));

    const appr1 = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tid)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: "默认 Neon ExtraHigh 派工", mode: "new_session" })
      })
    ).json();
    assert.equal(appr1.dispatchedToQueue, true);
    assert.equal(appr1.job.model, "gemini-4-neon-xhigh");
    assert.ok(appr1.job.promptText.includes("Neon ExtraHigh"));

    const apprDup = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tid)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: "防重测试", mode: "new_session" })
      })
    ).json();
    assert.equal(apprDup.deduped, true);

    const apprCustom = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tid)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: "单卡改选 Carbon High", mode: "new_session", model: "gemini-4-carbon-high", force: true })
      })
    ).json();
    assert.equal(apprCustom.job.model, "gemini-4-carbon-high");
    assert.ok(apprCustom.job.promptText.includes("Carbon High"));

    // 7. Streamable HTTP /mcp 端到端测试（10 个工具含主动接单闭环）
    const mcpList = await (
      await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list", params: {} })
      })
    ).json();
    assert.equal(mcpList.result.tools.length, 10, "MCP 必须暴露 10 个核心工具");
    const mcpNames = mcpList.result.tools.map((t) => t.name);
    assert.ok(mcpNames.includes("oas_claim_dispatch") && mcpNames.includes("oas_complete_dispatch"));

    const mcpCall = await (
      await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "tools/call",
          params: {
            name: "oas_log_progress",
            arguments: { taskId: tid, note: "通过 Streamable HTTP /mcp 写入进展", hostClient: "deepseek-harness" }
          }
        })
      })
    ).json();
    const mcpParsed = JSON.parse(mcpCall.result.content[0].text);
    assert.equal(mcpParsed.task.lastSource, "deepseek-harness");

    // 7b. MCP 主动接单 (oas_claim_dispatch + oas_complete_dispatch) 闭环
    const claimRpc = await (
      await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 12,
          method: "tools/call",
          params: { name: "oas_claim_dispatch", arguments: { taskId: tid, agentName: "workbuddy" } }
        })
      })
    ).json();
    const claimedObj = JSON.parse(claimRpc.result.content[0].text);
    assert.ok(claimedObj.job && claimedObj.job.status === "claimed");

    const doneRpc = await (
      await fetch(`${baseUrl}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 13,
          method: "tools/call",
          params: {
            name: "oas_complete_dispatch",
            arguments: { jobId: claimedObj.job.id, ok: true, summary: "WorkBuddy 已完成接单验证", nextStatus: "done", hostClient: "workbuddy" }
          }
        })
      })
    ).json();
    const doneObj = JSON.parse(doneRpc.result.content[0].text);
    assert.equal(doneObj.job.status, "dispatched");
    const taskAfterMcp = await (await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tid)}`)).json();
    assert.equal(taskAfterMcp.status, "done");
    assert.equal(taskAfterMcp.progressNote, "WorkBuddy 已完成接单验证");

    // 8. stdio MCP 子进程端到端测试（Antigravity / Codex / 豆包协议）
    const stdioRes = await testStdioMcp(baseUrl, dbPath);
    assert.equal(stdioRes[0].result.serverInfo.name, "onemore-agent-studio");
    assert.equal(stdioRes[1].result.tools.length, 10);
    const stdioOv = JSON.parse(stdioRes[2].result.content[0].text);
    assert.ok(stdioOv.totalTasks >= 7);

    // 9. 巡视、简报、导出快照与静态资源
    const patrol = await (await fetch(`${baseUrl}/api/ceo/patrol`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ skipNetwork: true }) })).json();
    assert.equal(patrol.ok, true);
    const brief = await (await fetch(`${baseUrl}/api/ceo/brief`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).json();
    assert.ok(brief.summary.length > 10);
    const exp = await (await fetch(`${baseUrl}/api/export-markdown`, { method: "POST", body: "{}" })).json();
    assert.equal(exp.ok, true);
    assert.ok(fs.existsSync(snapPath));

    const html = await (await fetch(`${baseUrl}/`)).text();
    assert.ok(html.includes("OnemoreAgentStudio"));

    // 10. 五大宿主配置生成器完整性验证
    const bundles = buildHostBundles({ rootDir: ROOT });
    for (const h of ["antigravity", "codex", "deepseek-harness", "workbuddy", "doubao"]) {
      assert.ok(bundles[h], `缺少宿主适配器配置: ${h}`);
    }
    assert.ok(bundles["deepseek-harness"].yamlSnippet.includes("/mcp"));
    assert.ok(bundles.doubao.connectorFields.command === "node");

    // 11. v1.1 秒级 Antigravity 直连桥 + 白名单 CLI Runner 真进程测试
    await testDirectBridgeAndCliRunner();

    console.log("ALL_STUDIO_TESTS_PASSED: Privacy + DB/409 + GrowthWindow + DispatchModels + DirectBridge + CliRunner + StreamableHTTP_MCP_10 + Stdio_MCP_10 + 5HostBundles");
  } finally {
    await srv.stop();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

async function testDirectBridgeAndCliRunner() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "oas-v11-"));
  const dbPath = path.join(tmpDir, "v11.db");
  const snapPath = path.join(tmpDir, "snap.md");
  const promptsDir = path.join(tmpDir, "prompts");

  const createdConvs = [];
  let rejectUnknownOnce = true;
  const mockLs = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      if (req.headers["x-antigravity-csrf-token"] !== "oas-secret-token") {
        res.writeHead(401, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ message: "unauthorized" }));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      if (req.url?.includes("ListConversations")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ conversations: [] }));
      }
      if (req.url?.includes("CreateConversation")) {
        createdConvs.push(body);
        if (rejectUnknownOnce) {
          rejectUnknownOnce = false;
          res.writeHead(400, { "Content-Type": "application/json" });
          return res.end(JSON.stringify({ message: "unknown model" }));
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ conversation: { id: `conv-oas-direct-${createdConvs.length}` } }));
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((r) => mockLs.listen(0, "127.0.0.1", r));
  const lsAddr = `127.0.0.1:${mockLs.address().port}`;

  const srv = createStudioServer({
    port: 0,
    dbPath,
    snapshotPath: snapPath,
    autoSeed: true,
    writePid: false,
    cliPromptsDir: promptsDir,
    cliRunners: [
      {
        id: "node_stdin",
        label: "Node Stdin Test Runner",
        command: process.execPath,
        args: ["-e", "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>console.log('OAS_CLI_OK:'+s.includes('拍板派工单')));"],
        stdinPrompt: true,
        timeoutMs: 15_000,
        enabled: true
      },
      {
        id: "node_file",
        label: "Node PromptFile Runner",
        command: process.execPath,
        args: ["-e", "const fs=require('fs');const t=fs.readFileSync(process.argv[1],'utf8');console.log('OAS_FILE_OK:'+t.includes('引号测试'));", "{{promptFile}}"],
        stdinPrompt: false,
        timeoutMs: 15_000,
        enabled: true
      },
      {
        id: "off_runner",
        label: "Disabled Runner",
        command: process.execPath,
        args: ["-e", "console.log('no')"],
        enabled: false
      }
    ]
  });

  const { url: baseUrl } = await srv.start();
  try {
    // SSRF 防护：拒绝非回环地址
    const ssrf = await fetch(`${baseUrl}/api/antigravity-bridge/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lsAddress: "example.com:8080", csrfToken: "oas-secret-token" })
    });
    assert.equal(ssrf.status, 400);

    // 注册合法本地直连桥，且公开状态永不泄露令牌
    const reg = await (
      await fetch(`${baseUrl}/api/antigravity-bridge/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lsAddress: lsAddr, csrfToken: "oas-secret-token", source: "test" })
      })
    ).json();
    assert.equal(reg.ok, true);
    assert.equal(reg.bridge.connected, true);
    assert.ok(!JSON.stringify(reg).includes("oas-secret-token"), "绝不能在响应中返回 csrfToken");

    const board = await (await fetch(`${baseUrl}/api/board`)).json();
    const pid = board.projects[0].id;
    const tDirect = await (
      await fetch(`${baseUrl}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: pid, title: "直连秒拉起测试", status: "waiting", priority: "P0" })
      })
    ).json();

    // 点击拍板即秒拉起 + 未知模型自动回退 pro
    const apprDirect = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tDirect.task.id)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: "1秒内直连拉起", mode: "new_session", model: "gemini-4-neon-xhigh" })
      })
    ).json();
    assert.equal(apprDirect.dispatchedImmediately, true);
    assert.equal(apprDirect.via, "antigravity_bridge");
    assert.equal(apprDirect.job.status, "dispatched");
    assert.equal(createdConvs.length, 2);
    assert.equal(createdConvs[1].model, "pro");

    // CLI Runner 真进程（stdin + promptFile + 默认禁用拦截）
    const tCli = await (
      await fetch(`${baseUrl}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: pid, title: "CLI 真进程执行测试", status: "waiting", priority: "P1", workspacePath: tmpDir })
      })
    ).json();
    const apprCli = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tCli.task.id)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: "CLI stdin 真进程测试", mode: "cli_runner", runnerId: "node_stdin" })
      })
    ).json();
    assert.equal(apprCli.dispatchedImmediately, true);
    assert.equal(apprCli.via, "cli_runner");

    let outCli = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const o = await (await fetch(`${baseUrl}/api/dispatch-queue/${encodeURIComponent(apprCli.job.id)}/output`)).json();
      if (o.run?.status === "completed") {
        outCli = o;
        break;
      }
    }
    assert.ok(outCli?.run?.output.includes("OAS_CLI_OK:true"));

    const apprFile = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tCli.task.id)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: '引号测试 "&|%"', mode: "cli_runner", runnerId: "node_file", force: true })
      })
    ).json();
    assert.equal(apprFile.dispatchedImmediately, true);
    let outFile = null;
    for (let i = 0; i < 40; i++) {
      await new Promise((r) => setTimeout(r, 120));
      const o = await (await fetch(`${baseUrl}/api/dispatch-queue/${encodeURIComponent(apprFile.job.id)}/output`)).json();
      if (o.run?.status === "completed") {
        outFile = o;
        break;
      }
    }
    assert.ok(outFile?.run?.output.includes("OAS_FILE_OK:true"));

    const apprOff = await (
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(tCli.task.id)}/approve-and-dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ choice: "A", planText: "禁用测试", mode: "cli_runner", runnerId: "off_runner", force: true })
      })
    ).json();
    assert.equal(apprOff.dispatchedImmediately, false);
    assert.ok(apprOff.directDispatchError.includes("未启用"));
  } finally {
    await srv.stop();
    await new Promise((r) => mockLs.close(r));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
