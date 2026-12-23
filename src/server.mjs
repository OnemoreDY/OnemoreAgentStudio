#!/usr/bin/env node
/**
 * OnemoreAgentStudio · 本地零依赖 HTTP + SSE + Streamable HTTP MCP 服务端
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, ROOT_DIR } from "./config.mjs";
import { StudioDB, ValidationError, NotFoundError, ConflictError, nowLocalIso } from "./db.mjs";
import { seedDemoIfEmpty } from "./seed-demo.mjs";
import { runHealthPatrol } from "./patrol.mjs";
import { generateCeoBrief } from "./brief.mjs";
import { handleMcpRpc, MCP_SERVER_INFO } from "./mcp-core.mjs";
import { CliRunnerManager } from "./cli-runner.mjs";

const PUBLIC_DIR = path.join(ROOT_DIR, "public");
const RUNTIME_DIR = path.join(ROOT_DIR, "runtime");
const LOOPBACK_ADDR_RE = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})$/i;

function validateLoopbackAddress(rawAddr) {
  const clean = String(rawAddr || "").trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const m = clean.match(LOOPBACK_ADDR_RE);
  if (!m) return "";
  const p = Number(m[1]);
  return Number.isInteger(p) && p >= 1 && p <= 65535 ? clean : "";
}
const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".ico": "image/x-icon"
};

function sendJson(res, code, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4 * 1024 * 1024) throw new ValidationError("请求体过大（超过 4MB）");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new ValidationError("请求体不是合法 JSON");
  }
}

export function createStudioServer({
  configPath = "",
  host = "",
  port = null,
  dbPath = "",
  snapshotPath = "",
  autoSeed = true,
  writePid = true,
  cliRunners = null,
  cliPromptsDir = ""
} = {}) {
  const config = loadConfig({ configPath });
  const finalHost = host || config.server.host;
  const finalPort = port !== null && port !== undefined ? Number(port) : config.server.port;
  const finalDbPath = dbPath || config.server.dbPath;
  const finalSnapPath = snapshotPath || config.server.snapshotPath;

  const db = new StudioDB(finalDbPath, { config: { ...config, server: { ...config.server, dbPath: finalDbPath, snapshotPath: finalSnapPath } } });
  if (autoSeed && config.server.autoSeedDemo) {
    seedDemoIfEmpty(db);
  }

  const sseClients = new Set();
  const liveActivities = new Map();
  let antigravityBridge = {
    lsAddress: "",
    csrfToken: "",
    source: "",
    registeredAt: "",
    verifiedAt: "",
    connected: false,
    lastError: ""
  };
  const cliRunnerManager = new CliRunnerManager({
    runners: Array.isArray(cliRunners) ? cliRunners : config.dispatch.cliRunners,
    defaultCwd: ROOT_DIR,
    promptsDir: cliPromptsDir || path.join(RUNTIME_DIR, "dispatch-prompts")
  });

  function getAntigravityBridgeStatus() {
    return {
      connected: Boolean(antigravityBridge.connected && antigravityBridge.lsAddress && antigravityBridge.csrfToken),
      lsAddress: antigravityBridge.lsAddress || "",
      source: antigravityBridge.source || "",
      registeredAt: antigravityBridge.registeredAt || "",
      verifiedAt: antigravityBridge.verifiedAt || "",
      lastError: antigravityBridge.lastError || ""
    };
  }

  async function callAntigravityLs(methodName, body = {}, { timeoutMs = 4500, lsAddress = "", csrfToken = "", updateBridgeOnError = true } = {}) {
    const addr = validateLoopbackAddress(lsAddress || antigravityBridge.lsAddress);
    const token = String(csrfToken || antigravityBridge.csrfToken || "").trim();
    if (!addr || !token) return { ok: false, status: 0, data: null, error: "尚未连接 Antigravity 本地会话服务" };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.max(500, Number(timeoutMs) || 4500));
    try {
      const resp = await fetch(`http://${addr}/product.v1.ConversationService/${methodName}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Connect-Protocol-Version": "1",
          "x-antigravity-csrf-token": token
        },
        body: JSON.stringify(body || {}),
        signal: controller.signal
      });
      const text = await resp.text();
      let parsed = null;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = null;
        }
      }
      if (resp.ok) {
        if (!lsAddress || addr === antigravityBridge.lsAddress) {
          antigravityBridge.verifiedAt = nowLocalIso();
          antigravityBridge.connected = true;
          antigravityBridge.lastError = "";
        }
        return { ok: true, status: resp.status, data: parsed || {}, error: "" };
      }
      const errMsg = String(parsed?.message || parsed?.error || text || `HTTP ${resp.status}`).trim().slice(0, 260);
      if (updateBridgeOnError && (resp.status === 401 || resp.status === 403)) {
        antigravityBridge.connected = false;
        antigravityBridge.csrfToken = "";
        antigravityBridge.lastError = "Antigravity 会话令牌已失效（可能已重启），待任意会话自动续连";
      }
      return { ok: false, status: resp.status, data: parsed, error: errMsg };
    } catch (err) {
      const msg = err?.name === "AbortError" ? "连接 Antigravity 本地服务超时" : String(err?.message || err).slice(0, 220);
      if (updateBridgeOnError) {
        antigravityBridge.connected = false;
        antigravityBridge.lastError = `Antigravity 本地服务暂不可达（${msg}）`;
      }
      return { ok: false, status: 0, data: null, error: msg };
    } finally {
      clearTimeout(timer);
    }
  }

  async function dispatchJobDirectly(jobId) {
    const existing = db.getDispatchJob(jobId);
    if (!existing) return { attempted: false, ok: false, error: `未找到派工单 ${jobId}`, job: null };
    if (existing.mode !== "new_session") {
      return { attempted: false, ok: false, error: "仅新会话模式支持 Antigravity 直连秒拉起", job: existing };
    }
    if (existing.status !== "queued") {
      return { attempted: false, ok: existing.status === "dispatched", error: existing.status === "dispatched" ? "" : `当前状态为 ${existing.status}`, job: existing };
    }
    if (!antigravityBridge.connected || !antigravityBridge.lsAddress || !antigravityBridge.csrfToken) {
      return { attempted: false, ok: false, error: antigravityBridge.lastError || "尚未连接 Antigravity 本地会话服务", job: existing };
    }
    const claimed = db.claimSpecificDispatchJob(jobId, "server_direct");
    if (!claimed) return { attempted: false, ok: false, error: "该派工单已被其他通道抢占", job: db.getDispatchJob(jobId) };

    const modelId = String(claimed.model || config.dispatch.defaultModel || "gemini-4-neon-xhigh").trim();
    const convTitle = `[派工] ${claimed.taskId} ${String(claimed.taskTitle || "").slice(0, 42)}`.trim();
    const reqBody = {
      title: convTitle,
      model: modelId,
      tags: claimed.taskId ? ["oas-dispatch", claimed.taskId] : ["oas-dispatch"],
      prompt: [{ text: claimed.promptText || "" }]
    };

    let lsRes = await callAntigravityLs("CreateConversation", reqBody, { timeoutMs: 6000 });
    if (!lsRes.ok && modelId !== "pro" && /unknown model|invalid_argument|unsupported model/i.test(String(lsRes.error || ""))) {
      reqBody.model = "pro";
      lsRes = await callAntigravityLs("CreateConversation", reqBody, { timeoutMs: 6000 });
    }

    const convObj = lsRes.data?.conversation && typeof lsRes.data.conversation === "object" ? lsRes.data.conversation : lsRes.data;
    const newCid = lsRes.ok ? String(convObj?.id || "").trim() : "";

    if (newCid) {
      const done = db.completeDispatchJob(jobId, {
        ok: true,
        reused: false,
        conversationId: newCid,
        conversationTitle: convTitle,
        source: "antigravity"
      });
      if (done.job?.taskId) {
        liveActivities.set(done.job.taskId, {
          taskId: done.job.taskId,
          sessionId: newCid,
          step: `已直连拉起 ${db.getModelLabel(done.job.model)} 新会话，推进中`,
          detail: convTitle,
          hostClient: "antigravity",
          updatedAt: nowLocalIso(),
          expiresAt: Date.now() + 180_000
        });
        broadcast("live_activity", { taskId: done.job.taskId, running: true, timestamp: nowLocalIso() });
      }
      notifyBoard({ action: "auto_dispatch", taskId: done.job?.taskId || "", revision: done.revision });
      broadcast("command_updated", { action: "dispatch_completed", jobId, status: "dispatched", bridge: getAntigravityBridgeStatus(), timestamp: nowLocalIso() });
      return { attempted: true, ok: true, via: "antigravity_bridge", job: done.job, conversationId: newCid, revision: done.revision, error: "" };
    }

    const errMsg = lsRes.error || `CreateConversation HTTP ${lsRes.status}`;
    const done = db.completeDispatchJob(jobId, { ok: false, error: errMsg, source: "antigravity" });
    notifyBoard({ action: "auto_dispatch_failed", taskId: done.job?.taskId || "", revision: done.revision });
    broadcast("command_updated", { action: "dispatch_completed", jobId, status: "failed", bridge: getAntigravityBridgeStatus(), timestamp: nowLocalIso() });
    return { attempted: true, ok: false, job: done.job, revision: done.revision, error: errMsg };
  }

  function dispatchJobViaCliRunner(jobId) {
    const existing = db.getDispatchJob(jobId);
    if (!existing) return { attempted: false, ok: false, error: `未找到派工单 ${jobId}`, job: null };
    if (existing.mode !== "cli_runner") return { attempted: false, ok: false, error: "该派工单不是 CLI 后台执行模式", job: existing };
    if (existing.status !== "queued") {
      return { attempted: false, ok: existing.status === "dispatched", error: existing.status === "dispatched" ? "" : `当前状态为 ${existing.status}`, job: existing };
    }
    const runnerId = existing.runnerId || String(existing.model || "").replace(/^cli:/, "");
    const runnerMeta = cliRunnerManager.getRunner(runnerId);
    if (!runnerMeta || !runnerMeta.ready) {
      const errMsg = !runnerMeta
        ? `未找到白名单 CLI Runner "${runnerId}"`
        : !runnerMeta.enabled
          ? `CLI Runner「${runnerMeta.label}」未启用，请在 company.config.json 将 enabled 设为 true`
          : `本机未检测到命令 "${runnerMeta.command}"`;
      return { attempted: false, ok: false, error: errMsg, job: existing };
    }
    const claimed = db.claimSpecificDispatchJob(jobId, `cli_runner:${runnerId}`);
    if (!claimed) return { attempted: false, ok: false, error: "该派工单已被其他通道抢占", job: db.getDispatchJob(jobId) };

    const started = cliRunnerManager.startJob(claimed, {
      runnerId,
      onLive: ({ step, detail }) => {
        if (!claimed.taskId) return;
        liveActivities.set(claimed.taskId, {
          taskId: claimed.taskId,
          sessionId: `cli:${runnerId}`,
          step: step || `CLI(${runnerId}) 后台推进中`,
          detail: detail || "",
          hostClient: `cli:${runnerId}`,
          updatedAt: nowLocalIso(),
          expiresAt: Date.now() + 600_000
        });
        broadcast("live_activity", { taskId: claimed.taskId, running: true, timestamp: nowLocalIso() });
      },
      onFinish: ({ ok, pid, runnerLabel, summary, error }) => {
        if (claimed.taskId && liveActivities.delete(claimed.taskId)) {
          broadcast("live_activity", { taskId: claimed.taskId, running: false, timestamp: nowLocalIso() });
        }
        try {
          const done = db.completeDispatchJob(jobId, {
            ok,
            conversationId: `cli:${runnerId}:${pid || 0}`,
            conversationTitle: `[CLI] ${runnerLabel}`,
            summary: ok ? summary : "",
            error: ok ? "" : error,
            source: `cli:${runnerId}`
          });
          notifyBoard({ action: ok ? "auto_dispatch" : "auto_dispatch_failed", taskId: claimed.taskId || "", revision: done.revision });
          broadcast("command_updated", {
            action: "dispatch_completed",
            jobId,
            status: done.job?.status || (ok ? "dispatched" : "failed"),
            cliRunners: cliRunnerManager.listRunners(),
            runningCliJobs: cliRunnerManager.listRunningJobs(),
            timestamp: nowLocalIso()
          });
        } catch {
          // ignore post-close finish
        }
      }
    });

    if (!started.ok) {
      const failed = db.completeDispatchJob(jobId, { ok: false, error: started.error || "CLI 启动失败", source: `cli:${runnerId}` });
      return { attempted: true, ok: false, job: failed.job, revision: failed.revision, error: started.error || "CLI 启动失败" };
    }

    if (claimed.taskId) {
      liveActivities.set(claimed.taskId, {
        taskId: claimed.taskId,
        sessionId: `cli:${runnerId}:${started.pid}`,
        step: `已启动 ${started.runnerLabel} 后台推进中`,
        detail: `PID ${started.pid}`,
        hostClient: `cli:${runnerId}`,
        updatedAt: nowLocalIso(),
        expiresAt: Date.now() + 600_000
      });
      broadcast("live_activity", { taskId: claimed.taskId, running: true, timestamp: nowLocalIso() });
    }
    broadcast("command_updated", {
      action: "cli_dispatch_started",
      jobId,
      taskId: claimed.taskId,
      runnerId,
      pid: started.pid,
      cliRunners: cliRunnerManager.listRunners(),
      runningCliJobs: cliRunnerManager.listRunningJobs(),
      timestamp: nowLocalIso()
    });
    return { attempted: true, ok: true, via: "cli_runner", runnerId, pid: started.pid, job: db.getDispatchJob(jobId), revision: db.getRevision(), error: "" };
  }

  function getLiveSnapshot() {
    const now = Date.now();
    const out = {};
    for (const [tid, item] of liveActivities.entries()) {
      if (item.expiresAt <= now) {
        liveActivities.delete(tid);
      } else {
        out[tid] = item;
      }
    }
    return out;
  }

  function broadcast(event, data) {
    const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(frame);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  function notifyBoard(payload = {}) {
    broadcast("board_updated", { timestamp: nowLocalIso(), ...payload });
  }

  // 内嵌 Streamable HTTP /mcp 适配器（直调 db + 实时 SSE 推送）
  const httpMcpAdapter = {
    overview: () => db.getOverview(),
    listTasks: (args) => ({ tasks: db.listTasks(args), revision: db.getRevision() }),
    createTask: (p) => {
      const r = db.createTask(p, { source: p.source, sessionId: p.sessionId });
      notifyBoard({ action: "create_task", taskId: r.task.id, revision: r.revision });
      return r;
    },
    updateTask: (tid, p) => {
      const r = db.updateTask(tid, p, { source: p.source, sessionId: p.sessionId });
      notifyBoard({ action: "update_task", taskId: tid, revision: r.revision });
      return r;
    },
    deleteTask: (tid) => {
      const r = db.deleteTask(tid);
      notifyBoard({ action: "delete_task", taskId: tid, revision: r.revision });
      return r;
    },
    logProgress: (tid, p) => {
      const r = db.logProgress(tid, p);
      notifyBoard({ action: "log_progress", taskId: tid, revision: r.revision });
      return r;
    },
    manageChecklist: (tid, p) => {
      const r = db.manageChecklist(tid, p);
      notifyBoard({ action: "checklist", taskId: tid, revision: r.revision });
      return r;
    },
    manageProject: ({ action, projectId, source, sessionId, ...fields }) => {
      if (action === "list") return { projects: db.listProjects(), revision: db.getRevision() };
      if (action === "create") {
        const r = db.createProject({ id: projectId, ...fields }, { source, sessionId });
        notifyBoard({ action: "create_project", revision: r.revision });
        return r;
      }
      if (action === "update" || action === "archive") {
        const patch = action === "archive" ? { ...fields, status: "archived" } : fields;
        const r = db.updateProject(projectId, patch, { source, sessionId });
        notifyBoard({ action: "update_project", revision: r.revision });
        return r;
      }
      throw new ValidationError(`未知项目操作: ${action}`);
    },
    claimDispatch: ({ taskId = "", agentName = "", sessionId = "" }) => {
      const r = db.claimDispatchJob({
        conversationId: sessionId || agentName || "mcp_agent",
        taskId,
        agentName,
        allowNewSession: true,
        includeAllModes: true
      });
      if (r.job?.taskId) {
        liveActivities.set(r.job.taskId, {
          taskId: r.job.taskId,
          sessionId: sessionId || `mcp:${agentName || "agent"}`,
          step: `${agentName || "MCP 客户端"} 已接单推进中`,
          detail: r.job.taskTitle || "",
          hostClient: agentName || "mcp",
          updatedAt: nowLocalIso(),
          expiresAt: Date.now() + 180_000
        });
        broadcast("live_activity", { taskId: r.job.taskId, running: true, timestamp: nowLocalIso() });
        broadcast("command_updated", { action: "dispatch_claimed", jobId: r.job.id, taskId: r.job.taskId, timestamp: nowLocalIso() });
      }
      return r;
    },
    completeDispatch: (jobId, { ok = true, summary = "", nextStatus = "", conversationTitle = "", error = "", sessionId = "", source = "mcp" }) => {
      const r = db.completeDispatchJob(jobId, {
        ok,
        summary,
        nextStatus,
        conversationId: sessionId || `mcp:${source}`,
        conversationTitle: conversationTitle || `[${source}] 接单完成`,
        error,
        source
      });
      if (r.job?.taskId && liveActivities.delete(r.job.taskId)) {
        broadcast("live_activity", { taskId: r.job.taskId, running: false, timestamp: nowLocalIso() });
      }
      notifyBoard({ action: ok ? "auto_dispatch" : "auto_dispatch_failed", taskId: r.job?.taskId || "", revision: r.revision });
      broadcast("command_updated", { action: "dispatch_completed", jobId, status: r.job?.status || "", timestamp: nowLocalIso() });
      return r;
    }
  };

  const server = http.createServer(async (req, res) => {
    const urlObj = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = urlObj.pathname;
    const method = req.method || "GET";

    // CORS 仅允许本机环回来源，避免跨站误调
    const origin = String(req.headers.origin || "");
    const corsHeaders = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin)
      ? { "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS", "Access-Control-Allow-Headers": "Content-Type,Mcp-Session-Id" }
      : {};
    if (method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      return res.end();
    }

    try {
      // === 健康检查与直连/执行器状态 ===
      if (method === "GET" && pathname === "/api/health") {
        return sendJson(res, 200, {
          ok: true,
          name: MCP_SERVER_INFO.name,
          version: MCP_SERVER_INFO.version,
          pid: process.pid,
          revision: db.getRevision(),
          usingExampleConfig: config.usingExampleConfig,
          antigravityBridgeConnected: getAntigravityBridgeStatus().connected,
          cliRunnersReady: cliRunnerManager.listRunners().filter((r) => r.ready).map((r) => r.id),
          timestamp: nowLocalIso()
        }, corsHeaders);
      }

      if (method === "GET" && pathname === "/api/antigravity-bridge") {
        return sendJson(res, 200, { ok: true, bridge: getAntigravityBridgeStatus(), timestamp: nowLocalIso() }, corsHeaders);
      }

      if (method === "POST" && pathname === "/api/antigravity-bridge/register") {
        const body = await readJsonBody(req);
        const addr = validateLoopbackAddress(body.lsAddress);
        const token = String(body.csrfToken || "").trim();
        const src = String(body.source || "hook").trim().slice(0, 48) || "hook";
        if (!addr) throw new ValidationError("lsAddress 必须是本机回环地址（127.0.0.1:<port> / localhost:<port>）");
        if (!token || token.length < 4) throw new ValidationError("csrfToken 不能为空");
        const probe = await callAntigravityLs(
          "ListConversations",
          { pageSize: 1, includeArchived: false },
          { timeoutMs: 2500, lsAddress: addr, csrfToken: token, updateBridgeOnError: false }
        );
        if (!probe.ok) {
          return sendJson(res, 502, { ok: false, error: `探活 Antigravity 本地服务失败：${probe.error}`, bridge: getAntigravityBridgeStatus() }, corsHeaders);
        }
        const nowIso = nowLocalIso();
        antigravityBridge = { lsAddress: addr, csrfToken: token, source: src, registeredAt: nowIso, verifiedAt: nowIso, connected: true, lastError: "" };
        broadcast("command_updated", { action: "bridge_connected", bridge: getAntigravityBridgeStatus(), timestamp: nowIso });
        return sendJson(res, 200, { ok: true, bridge: getAntigravityBridgeStatus(), timestamp: nowIso }, corsHeaders);
      }

      if (method === "GET" && pathname === "/api/cli-runners") {
        return sendJson(res, 200, {
          ok: true,
          runners: cliRunnerManager.listRunners(),
          runningJobs: cliRunnerManager.listRunningJobs(),
          timestamp: nowLocalIso()
        }, corsHeaders);
      }

      // === Streamable HTTP MCP 端点（供 DeepSeek Harness / WorkBuddy 等直连） ===
      if (pathname === "/mcp") {
        if (method === "GET") {
          return sendJson(res, 200, {
            ok: true,
            transport: "streamable-http",
            serverInfo: MCP_SERVER_INFO,
            endpoint: "/mcp"
          }, corsHeaders);
        }
        if (method === "DELETE") {
          res.writeHead(204, corsHeaders);
          return res.end();
        }
        if (method === "POST") {
          const payload = await readJsonBody(req);
          if (Array.isArray(payload)) {
            const results = [];
            for (const item of payload) {
              const r = await handleMcpRpc(item, httpMcpAdapter);
              if (r) results.push(r);
            }
            return sendJson(res, 200, results, corsHeaders);
          }
          const resp = await handleMcpRpc(payload, httpMcpAdapter);
          if (!resp) {
            res.writeHead(202, corsHeaders);
            return res.end();
          }
          return sendJson(res, 200, resp, corsHeaders);
        }
      }

      // === SSE 实时通道 ===
      if (method === "GET" && pathname === "/api/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          ...corsHeaders
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ revision: db.getRevision(), timestamp: nowLocalIso() })}\n\n`);
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }

      // === 看板核心读取 API ===
      if (method === "GET" && pathname === "/api/board") {
        return sendJson(res, 200, { ...db.getBoardData(), liveActivities: getLiveSnapshot() }, corsHeaders);
      }
      if (method === "GET" && pathname === "/api/overview") {
        return sendJson(res, 200, db.getOverview(), corsHeaders);
      }
      if (method === "GET" && pathname === "/api/command-center") {
        return sendJson(res, 200, {
          ...db.getCommandCenterPayload({ liveActivities: getLiveSnapshot() }),
          bridge: getAntigravityBridgeStatus(),
          cliRunners: cliRunnerManager.listRunners(),
          runningCliJobs: cliRunnerManager.listRunningJobs()
        }, corsHeaders);
      }
      if (method === "GET" && pathname === "/api/growth-metrics") {
        const rangeParam = String(urlObj.searchParams.get("range") || "14d").toLowerCase();
        const rangeDays = rangeParam === "7d" ? 7 : rangeParam === "30d" ? 30 : 14;
        const worksWindow = urlObj.searchParams.get("works") || "7d";
        return sendJson(res, 200, db.getGrowthMetricsPayload({ rangeDays, worksWindow }), corsHeaders);
      }
      if (method === "GET" && pathname === "/api/live-activity") {
        return sendJson(res, 200, { activities: getLiveSnapshot(), timestamp: nowLocalIso() }, corsHeaders);
      }

      // === 增长数据写入插件 API（方便接入任意自定义爬虫 / Webhook / n8n） ===
      if (method === "POST" && pathname === "/api/growth/accounts") {
        const body = await readJsonBody(req);
        const r = db.upsertGrowthAccount(body);
        broadcast("command_updated", { action: "growth_account", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/growth/snapshots") {
        const body = await readJsonBody(req);
        const r = db.upsertGrowthSnapshot(body);
        broadcast("command_updated", { action: "growth_snapshot", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/growth/works") {
        const body = await readJsonBody(req);
        const r = db.upsertGrowthWork(body);
        broadcast("command_updated", { action: "growth_work", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }

      // === 项目 CRUD ===
      if (method === "POST" && pathname === "/api/projects") {
        const body = await readJsonBody(req);
        const r = db.createProject(body, { source: body.source || "manual", sessionId: body.sessionId || "" });
        notifyBoard({ action: "create_project", revision: r.revision });
        return sendJson(res, 201, r, corsHeaders);
      }
      const projMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
      if (projMatch && method === "PATCH") {
        const body = await readJsonBody(req);
        const r = db.updateProject(decodeURIComponent(projMatch[1]), body, { source: body.source || "manual", sessionId: body.sessionId || "" });
        notifyBoard({ action: "update_project", revision: r.revision });
        return sendJson(res, 200, r, corsHeaders);
      }

      // === 任务 CRUD ===
      if (method === "GET" && pathname === "/api/tasks") {
        const tasks = db.listTasks({
          projectId: urlObj.searchParams.get("projectId") || "",
          status: urlObj.searchParams.get("status") || "",
          priority: urlObj.searchParams.get("priority") || "",
          query: urlObj.searchParams.get("query") || ""
        });
        return sendJson(res, 200, { tasks, revision: db.getRevision() }, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/tasks") {
        const body = await readJsonBody(req);
        const r = db.createTask(body, {
          source: body.source || "manual",
          sessionId: body.sessionId || "",
          sessionTitle: body.sessionTitle || "",
          sessionProject: body.sessionProject || ""
        });
        notifyBoard({ action: "create_task", taskId: r.task.id, revision: r.revision });
        return sendJson(res, 201, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/tasks/reorder") {
        const body = await readJsonBody(req);
        const r = db.reorderTasks(body.status, body.orderedIds || []);
        notifyBoard({ action: "reorder", revision: r.revision });
        return sendJson(res, 200, r, corsHeaders);
      }

      const taskLiveMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/live$/);
      if (taskLiveMatch && method === "POST") {
        const tid = decodeURIComponent(taskLiveMatch[1]);
        const body = await readJsonBody(req);
        if (body.running === false) {
          liveActivities.delete(tid);
        } else {
          const ttlMs = Math.max(10_000, Math.min(600_000, Number(body.ttlMs || 180_000)));
          liveActivities.set(tid, {
            taskId: tid,
            sessionId: String(body.sessionId || ""),
            step: String(body.step || "AI 推进中"),
            detail: String(body.detail || ""),
            hostClient: String(body.hostClient || "agent"),
            updatedAt: nowLocalIso(),
            expiresAt: Date.now() + ttlMs
          });
        }
        broadcast("live_activity", { taskId: tid, running: body.running !== false, timestamp: nowLocalIso() });
        return sendJson(res, 200, { ok: true, activities: getLiveSnapshot() }, corsHeaders);
      }

      const taskProgMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/progress$/);
      if (taskProgMatch && method === "POST") {
        const tid = decodeURIComponent(taskProgMatch[1]);
        const body = await readJsonBody(req);
        const r = db.logProgress(tid, {
          note: body.note,
          status: body.status || "",
          source: body.source || "manual",
          sessionId: body.sessionId || "",
          sessionTitle: body.sessionTitle || "",
          sessionProject: body.sessionProject || ""
        });
        notifyBoard({ action: "log_progress", taskId: tid, revision: r.revision });
        return sendJson(res, 200, r, corsHeaders);
      }

      const taskChkMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/checklist$/);
      if (taskChkMatch && method === "POST") {
        const tid = decodeURIComponent(taskChkMatch[1]);
        const body = await readJsonBody(req);
        const r = db.manageChecklist(tid, { ...body, source: body.source || "manual", sessionId: body.sessionId || "" });
        notifyBoard({ action: "checklist", taskId: tid, revision: r.revision });
        return sendJson(res, 200, r, corsHeaders);
      }

      const taskApproveMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/approve-and-dispatch$/);
      if (taskApproveMatch && method === "POST") {
        const tid = decodeURIComponent(taskApproveMatch[1]);
        const body = await readJsonBody(req);
        const r = db.enqueueApprovalDispatch(tid, body);
        let finalResult = {
          ...r,
          dispatchedImmediately: false,
          via: "",
          directDispatchError: "",
          bridge: getAntigravityBridgeStatus(),
          cliRunners: cliRunnerManager.listRunners(),
          runningCliJobs: cliRunnerManager.listRunningJobs()
        };

        if (r.dispatchedToQueue && !r.deduped && r.job?.id && r.job.mode === "cli_runner") {
          const direct = dispatchJobViaCliRunner(r.job.id);
          finalResult = {
            ...r,
            task: db.getTaskDetail(tid),
            job: direct.job || db.getDispatchJob(r.job.id),
            revision: direct.revision || r.revision,
            dispatchedImmediately: Boolean(direct.ok),
            via: direct.ok ? "cli_runner" : "",
            pid: direct.pid || 0,
            directDispatchError: direct.ok ? "" : direct.error || "",
            bridge: getAntigravityBridgeStatus(),
            cliRunners: cliRunnerManager.listRunners(),
            runningCliJobs: cliRunnerManager.listRunningJobs()
          };
          return sendJson(res, 200, finalResult, corsHeaders);
        }

        if (r.dispatchedToQueue && !r.deduped && r.job?.id && r.job.mode === "new_session" && antigravityBridge.connected) {
          const direct = await dispatchJobDirectly(r.job.id);
          finalResult = {
            ...r,
            task: db.getTaskDetail(tid),
            job: direct.job || db.getDispatchJob(r.job.id),
            revision: direct.revision || r.revision,
            dispatchedImmediately: Boolean(direct.ok),
            via: direct.ok ? "antigravity_bridge" : "",
            directDispatchError: direct.ok ? "" : direct.error || "",
            bridge: getAntigravityBridgeStatus(),
            cliRunners: cliRunnerManager.listRunners(),
            runningCliJobs: cliRunnerManager.listRunningJobs()
          };
          return sendJson(res, 200, finalResult, corsHeaders);
        }

        notifyBoard({ action: "founder_approve", taskId: tid, revision: r.revision });
        broadcast("command_updated", { action: "dispatch_queued", taskId: tid, jobId: r.job?.id || "", bridge: getAntigravityBridgeStatus(), timestamp: nowLocalIso() });
        return sendJson(res, 200, finalResult, corsHeaders);
      }

      const taskMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
      if (taskMatch) {
        const tid = decodeURIComponent(taskMatch[1]);
        if (method === "GET") {
          const detail = db.getTaskDetail(tid);
          if (!detail) throw new NotFoundError(`未找到任务 ${tid}`);
          return sendJson(res, 200, detail, corsHeaders);
        }
        if (method === "PATCH") {
          const body = await readJsonBody(req);
          const r = db.updateTask(tid, body, {
            source: body.source || "manual",
            sessionId: body.sessionId || "",
            sessionTitle: body.sessionTitle || "",
            sessionProject: body.sessionProject || ""
          });
          notifyBoard({ action: "update_task", taskId: tid, revision: r.revision });
          return sendJson(res, 200, r, corsHeaders);
        }
        if (method === "DELETE") {
          const r = db.deleteTask(tid);
          notifyBoard({ action: "delete_task", taskId: tid, revision: r.revision });
          return sendJson(res, 200, r, corsHeaders);
        }
      }

      // === 拍板自动派工队列与设置 ===
      if (method === "GET" && pathname === "/api/dispatch-queue") {
        return sendJson(res, 200, {
          ok: true,
          jobs: db.listDispatchQueue({
            status: urlObj.searchParams.get("status") || "",
            taskId: urlObj.searchParams.get("taskId") || "",
            limit: Number(urlObj.searchParams.get("limit") || 20)
          }),
          settings: db.getDispatchSettings(),
          bridge: getAntigravityBridgeStatus(),
          cliRunners: cliRunnerManager.listRunners(),
          runningCliJobs: cliRunnerManager.listRunningJobs(),
          revision: db.getRevision()
        }, corsHeaders);
      }
      if (method === "PATCH" && pathname === "/api/dispatch-settings") {
        const body = await readJsonBody(req);
        const r = db.setDispatchSettings(body);
        broadcast("command_updated", { action: "dispatch_settings", settings: r.settings, timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/dispatch-queue/claim") {
        const body = await readJsonBody(req);
        const r = db.claimDispatchJob(body);
        if (r.job?.taskId && body.agentName) {
          liveActivities.set(r.job.taskId, {
            taskId: r.job.taskId,
            sessionId: body.conversationId || `mcp:${body.agentName}`,
            step: `${body.agentName} 已接单推进中`,
            detail: r.job.taskTitle || "",
            hostClient: body.agentName,
            updatedAt: nowLocalIso(),
            expiresAt: Date.now() + 180_000
          });
          broadcast("live_activity", { taskId: r.job.taskId, running: true, timestamp: nowLocalIso() });
        }
        return sendJson(res, 200, r, corsHeaders);
      }
      const dqResMatch = pathname.match(/^\/api\/dispatch-queue\/([^/]+)\/result$/);
      if (dqResMatch && method === "POST") {
        const body = await readJsonBody(req);
        const r = db.completeDispatchJob(decodeURIComponent(dqResMatch[1]), body);
        if (r.job?.status === "dispatched" && r.job?.taskId) {
          if (body.summary || body.nextStatus) {
            liveActivities.delete(r.job.taskId);
            broadcast("live_activity", { taskId: r.job.taskId, running: false, timestamp: nowLocalIso() });
          } else {
            liveActivities.set(r.job.taskId, {
              taskId: r.job.taskId,
              sessionId: r.job.conversationId || "",
              step: body.reused ? "原会话已接收拍板指令，推进中" : `已拉起 ${db.getModelLabel(r.job.model)} 新会话，推进中`,
              detail: r.job.conversationTitle || "",
              updatedAt: nowLocalIso(),
              expiresAt: Date.now() + 180_000
            });
            broadcast("live_activity", { taskId: r.job.taskId, running: true, timestamp: nowLocalIso() });
          }
        }
        notifyBoard({ action: "auto_dispatch", taskId: r.job?.taskId || "", revision: r.revision });
        broadcast("command_updated", { action: "dispatch_completed", jobId: r.job?.id || "", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      const dqCancelMatch = pathname.match(/^\/api\/dispatch-queue\/([^/]+)\/cancel$/);
      if (dqCancelMatch && method === "POST") {
        const r = db.cancelDispatchJob(decodeURIComponent(dqCancelMatch[1]));
        broadcast("command_updated", { action: "dispatch_cancelled", jobId: r.job?.id || "", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      const dqOutputMatch = pathname.match(/^\/api\/dispatch-queue\/([^/]+)\/output$/);
      if (dqOutputMatch && method === "GET") {
        const jid = decodeURIComponent(dqOutputMatch[1]);
        const run = cliRunnerManager.getRunState(jid);
        const job = db.getDispatchJob(jid);
        if (!run && !job) throw new NotFoundError(`未找到派工单 ${jid}`);
        return sendJson(res, 200, { ok: true, job, run }, corsHeaders);
      }
      const dqKillMatch = pathname.match(/^\/api\/dispatch-queue\/([^/]+)\/kill$/);
      if (dqKillMatch && method === "POST") {
        const killed = cliRunnerManager.killJob(decodeURIComponent(dqKillMatch[1]));
        return sendJson(res, killed.ok ? 200 : 404, killed, corsHeaders);
      }
      const dqRetryMatch = pathname.match(/^\/api\/dispatch-queue\/([^/]+)\/retry$/);
      if (dqRetryMatch && method === "POST") {
        const jid = decodeURIComponent(dqRetryMatch[1]);
        const r = db.retryDispatchJob(jid);
        if (r.job?.mode === "cli_runner") {
          const direct = dispatchJobViaCliRunner(jid);
          return sendJson(res, 200, {
            ...r,
            job: direct.job || db.getDispatchJob(jid),
            revision: direct.revision || r.revision,
            dispatchedImmediately: Boolean(direct.ok),
            via: direct.ok ? "cli_runner" : "",
            directDispatchError: direct.ok ? "" : direct.error || "",
            bridge: getAntigravityBridgeStatus(),
            cliRunners: cliRunnerManager.listRunners(),
            runningCliJobs: cliRunnerManager.listRunningJobs()
          }, corsHeaders);
        }
        if (r.job?.mode === "new_session" && antigravityBridge.connected) {
          const direct = await dispatchJobDirectly(jid);
          return sendJson(res, 200, {
            ...r,
            job: direct.job || db.getDispatchJob(jid),
            revision: direct.revision || r.revision,
            dispatchedImmediately: Boolean(direct.ok),
            via: direct.ok ? "antigravity_bridge" : "",
            directDispatchError: direct.ok ? "" : direct.error || "",
            bridge: getAntigravityBridgeStatus(),
            cliRunners: cliRunnerManager.listRunners(),
            runningCliJobs: cliRunnerManager.listRunningJobs()
          }, corsHeaders);
        }
        broadcast("command_updated", { action: "dispatch_retried", jobId: r.job?.id || "", timestamp: nowLocalIso() });
        return sendJson(res, 200, { ...r, dispatchedImmediately: false, bridge: getAntigravityBridgeStatus(), cliRunners: cliRunnerManager.listRunners() }, corsHeaders);
      }
      const dqNowMatch = pathname.match(/^\/api\/dispatch-queue\/([^/]+)\/dispatch-now$/);
      if (dqNowMatch && method === "POST") {
        const jid = decodeURIComponent(dqNowMatch[1]);
        let job = db.getDispatchJob(jid);
        if (!job) throw new NotFoundError(`未找到派工单 ${jid}`);
        if (job.mode === "reuse_session") {
          throw new ValidationError("原会话续跑模式无法从外部唤醒休眠旧会话，请切回原会话发一句消息触发");
        }
        if (job.status === "dispatched") {
          return sendJson(res, 200, { ok: true, alreadyDispatched: true, dispatchedImmediately: false, job, bridge: getAntigravityBridgeStatus() }, corsHeaders);
        }
        if (job.status === "failed" || job.status === "cancelled") {
          job = db.retryDispatchJob(jid).job;
        }
        if (job.mode === "cli_runner") {
          const direct = dispatchJobViaCliRunner(jid);
          return sendJson(res, direct.ok ? 200 : 502, {
            ok: Boolean(direct.ok),
            dispatchedImmediately: Boolean(direct.ok),
            via: direct.ok ? "cli_runner" : "",
            pid: direct.pid || 0,
            error: direct.ok ? "" : direct.error || "CLI 启动失败",
            job: direct.job || db.getDispatchJob(jid),
            revision: direct.revision || db.getRevision(),
            cliRunners: cliRunnerManager.listRunners(),
            runningCliJobs: cliRunnerManager.listRunningJobs()
          }, corsHeaders);
        }
        if (!antigravityBridge.connected) {
          return sendJson(res, 503, {
            ok: false,
            dispatchedImmediately: false,
            error: antigravityBridge.lastError || "Antigravity 直连尚未激活：在任意 Antigravity 会话触发一次 Hook 或调用 MCP 即可自动续连",
            job,
            bridge: getAntigravityBridgeStatus()
          }, corsHeaders);
        }
        const direct = await dispatchJobDirectly(jid);
        return sendJson(res, direct.ok ? 200 : 502, {
          ok: Boolean(direct.ok),
          dispatchedImmediately: Boolean(direct.ok),
          via: direct.ok ? "antigravity_bridge" : "",
          error: direct.ok ? "" : direct.error || "直连拉起失败",
          job: direct.job || db.getDispatchJob(jid),
          revision: direct.revision || db.getRevision(),
          bridge: getAntigravityBridgeStatus()
        }, corsHeaders);
      }

      // === CEO 巡视 / 简报 / 自愈账本 / 导出 ===
      if (method === "POST" && pathname === "/api/ceo/patrol") {
        const body = await readJsonBody(req);
        const r = await runHealthPatrol(db, { trigger: "manual", skipNetwork: Boolean(body.skipNetwork) });
        broadcast("command_updated", { action: "patrol", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/ceo/brief") {
        const body = await readJsonBody(req);
        const r = generateCeoBrief(db, { slotLabel: body.slotLabel || "" });
        broadcast("command_updated", { action: "brief", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/ceo/dispatches") {
        const body = await readJsonBody(req);
        const r = db.recordCeoDispatch(body);
        broadcast("command_updated", { action: "ceo_dispatch", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/ceo/escalations") {
        const body = await readJsonBody(req);
        const r = db.recordEscalation(body);
        broadcast("command_updated", { action: "ceo_escalation", timestamp: nowLocalIso() });
        return sendJson(res, 200, r, corsHeaders);
      }
      if (method === "POST" && pathname === "/api/export-markdown") {
        const r = db.exportMarkdownSnapshot();
        return sendJson(res, 200, r, corsHeaders);
      }

      // === 静态资源服务（严格限制在 public/ 目录内） ===
      if (method === "GET") {
        const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
        const resolved = path.resolve(PUBLIC_DIR, rel);
        if (resolved.startsWith(PUBLIC_DIR) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
          const ext = path.extname(resolved).toLowerCase();
          res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream", "Cache-Control": "no-cache" });
          fs.createReadStream(resolved).pipe(res);
          return;
        }
      }

      return sendJson(res, 404, { error: `Not Found: ${method} ${pathname}` }, corsHeaders);
    } catch (err) {
      if (err instanceof ConflictError) {
        return sendJson(res, 409, { error: err.message, current: err.current }, corsHeaders);
      }
      if (err instanceof ValidationError || err instanceof NotFoundError) {
        return sendJson(res, err.statusCode, { error: err.message }, corsHeaders);
      }
      return sendJson(res, 500, { error: err?.message || "Internal Server Error" }, corsHeaders);
    }
  });

  const pidFile = path.join(RUNTIME_DIR, "server.pid");

  return {
    db,
    server,
    async start() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(finalPort, finalHost, resolve);
      });
      const addr = server.address();
      if (writePid) {
        fs.mkdirSync(RUNTIME_DIR, { recursive: true });
        fs.writeFileSync(pidFile, `${process.pid}\n`, "utf8");
      }
      return { host: finalHost, port: addr.port, url: `http://${finalHost}:${addr.port}` };
    },
    async stop() {
      cliRunnerManager.stopAll();
      liveActivities.clear();
      antigravityBridge = { lsAddress: "", csrfToken: "", source: "", registeredAt: "", verifiedAt: "", connected: false, lastError: "" };
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      await new Promise((resolve) => server.close(resolve));
      db.close();
      if (writePid && fs.existsSync(pidFile)) {
        try {
          fs.unlinkSync(pidFile);
        } catch {
          // ignore
        }
      }
    }
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srv = createStudioServer();
  const info = await srv.start();
  console.log(`[OnemoreAgentStudio] Running at ${info.url} (MCP HTTP: ${info.url}/mcp)`);
  const shutdown = async () => {
    await srv.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
