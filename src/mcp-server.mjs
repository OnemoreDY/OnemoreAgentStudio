#!/usr/bin/env node
/**
 * OnemoreAgentStudio · 原生 stdio MCP Server（零外部依赖）
 * 适配 Antigravity / Codex / DeepSeek Harness / WorkBuddy / 豆包电脑版（本地 stdio 连接器）
 * 优先走本地 HTTP 触发看板实时 SSE 推送；若服务暂未启动，无缝直连本地 SQLite 保底写入。
 */
import readline from "node:readline";
import { loadConfig } from "./config.mjs";
import { StudioDB } from "./db.mjs";
import { seedDemoIfEmpty } from "./seed-demo.mjs";
import { handleMcpRpc } from "./mcp-core.mjs";

const config = loadConfig();
const baseUrl = String(process.env.OAS_URL || `http://${config.server.host}:${config.server.port}`).replace(/\/+$/, "");

let fallbackDb = null;
function getFallbackDb() {
  if (!fallbackDb) {
    fallbackDb = new StudioDB(config.server.dbPath, { config });
    if (config.server.autoSeedDemo) seedDemoIfEmpty(fallbackDb);
  }
  return fallbackDb;
}

async function callHttpOrFallback({ method, apiPath, body, fallback }) {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${baseUrl}${apiPath}`, {
      method,
      headers: body !== undefined ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });
    clearTimeout(timer);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || `HTTP ${res.status}`);
    }
    return data;
  } catch (err) {
    // 仅连接失败时回落直接写 SQLite；业务校验 4xx 错误直接抛出
    if (err && /HTTP 4\d\d|未找到|不能为空|不支持/.test(String(err.message || ""))) {
      throw err;
    }
    return fallback(getFallbackDb());
  }
}

const adapter = {
  overview: () =>
    callHttpOrFallback({ method: "GET", apiPath: "/api/overview", fallback: (db) => db.getOverview() }),
  listTasks: (args = {}) => {
    const qs = new URLSearchParams();
    for (const k of ["projectId", "status", "priority", "query"]) {
      if (args[k]) qs.set(k, args[k]);
    }
    const qStr = qs.toString() ? `?${qs.toString()}` : "";
    return callHttpOrFallback({
      method: "GET",
      apiPath: `/api/tasks${qStr}`,
      fallback: (db) => ({ tasks: db.listTasks(args), revision: db.getRevision() })
    });
  },
  createTask: (payload) =>
    callHttpOrFallback({
      method: "POST",
      apiPath: "/api/tasks",
      body: payload,
      fallback: (db) => db.createTask(payload, { source: payload.source, sessionId: payload.sessionId })
    }),
  updateTask: (taskId, payload) =>
    callHttpOrFallback({
      method: "PATCH",
      apiPath: `/api/tasks/${encodeURIComponent(taskId)}`,
      body: payload,
      fallback: (db) => db.updateTask(taskId, payload, { source: payload.source, sessionId: payload.sessionId })
    }),
  deleteTask: (taskId, source) =>
    callHttpOrFallback({
      method: "DELETE",
      apiPath: `/api/tasks/${encodeURIComponent(taskId)}?source=${encodeURIComponent(source)}`,
      fallback: (db) => db.deleteTask(taskId)
    }),
  logProgress: (taskId, payload) =>
    callHttpOrFallback({
      method: "POST",
      apiPath: `/api/tasks/${encodeURIComponent(taskId)}/progress`,
      body: payload,
      fallback: (db) => db.logProgress(taskId, payload)
    }),
  manageChecklist: (taskId, payload) =>
    callHttpOrFallback({
      method: "POST",
      apiPath: `/api/tasks/${encodeURIComponent(taskId)}/checklist`,
      body: payload,
      fallback: (db) => db.manageChecklist(taskId, payload)
    }),
  manageProject: ({ action, projectId, source, sessionId, ...fields }) => {
    if (action === "list") {
      return callHttpOrFallback({
        method: "GET",
        apiPath: "/api/board",
        fallback: (db) => ({ projects: db.listProjects(), revision: db.getRevision() })
      }).then((d) => ({ projects: d.projects, revision: d.revision }));
    }
    if (action === "create") {
      const payload = { id: projectId, ...fields, source, sessionId };
      return callHttpOrFallback({
        method: "POST",
        apiPath: "/api/projects",
        body: payload,
        fallback: (db) => db.createProject(payload, { source, sessionId })
      });
    }
    if (action === "update" || action === "archive") {
      if (!projectId) throw new Error("update/archive 操作必须传 projectId");
      const patch = action === "archive" ? { ...fields, status: "archived" } : fields;
      return callHttpOrFallback({
        method: "PATCH",
        apiPath: `/api/projects/${encodeURIComponent(projectId)}`,
        body: { ...patch, source, sessionId },
        fallback: (db) => db.updateProject(projectId, patch, { source, sessionId })
      });
    }
    throw new Error(`未知项目操作: ${action}`);
  },
  claimDispatch: ({ taskId = "", agentName = "", sessionId = "" }) => {
    const body = {
      conversationId: sessionId || agentName || "mcp_agent",
      taskId,
      agentName,
      allowNewSession: true,
      includeAllModes: true
    };
    return callHttpOrFallback({
      method: "POST",
      apiPath: "/api/dispatch-queue/claim",
      body,
      fallback: (db) => db.claimDispatchJob(body)
    });
  },
  completeDispatch: (jobId, { ok = true, summary = "", nextStatus = "", conversationTitle = "", error = "", sessionId = "", source = "mcp" }) => {
    const body = {
      ok,
      summary,
      nextStatus,
      conversationId: sessionId || `mcp:${source}`,
      conversationTitle: conversationTitle || `[${source}] 接单完成`,
      error,
      source
    };
    return callHttpOrFallback({
      method: "POST",
      apiPath: `/api/dispatch-queue/${encodeURIComponent(jobId)}/result`,
      body,
      fallback: (db) => db.completeDispatchJob(jobId, body)
    });
  }
};

let lastBridgeSyncMs = 0;
async function maybeRegisterAntigravityBridge({ force = false } = {}) {
  const lsAddress = String(process.env.ANTIGRAVITY_LS_ADDRESS || "").trim();
  const csrfToken = String(process.env.ANTIGRAVITY_CSRF_TOKEN || "").trim();
  if (!lsAddress || !csrfToken) return;
  const now = Date.now();
  if (!force && now - lastBridgeSyncMs < 30_000) return;
  lastBridgeSyncMs = now;
  try {
    const check = await fetch(`${baseUrl}/api/antigravity-bridge`, { signal: AbortSignal.timeout(800) });
    if (check.ok) {
      const data = await check.json();
      if (data?.bridge?.connected && data.bridge.lsAddress === lsAddress) return;
    }
    await fetch(`${baseUrl}/api/antigravity-bridge/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lsAddress, csrfToken, source: "mcp" }),
      signal: AbortSignal.timeout(2500)
    });
  } catch {
    // 忽略静默续连失败
  }
}

maybeRegisterAntigravityBridge({ force: true }).catch(() => {});

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (parsed?.method === "tools/call") {
    maybeRegisterAntigravityBridge().catch(() => {});
  }
  const resp = await handleMcpRpc(parsed, adapter);
  if (resp) {
    process.stdout.write(`${JSON.stringify(resp)}\n`);
  }
});

process.on("SIGINT", () => {
  fallbackDb?.close();
  process.exit(0);
});
