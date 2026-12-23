import { STATUSES, PRIORITIES } from "./db.mjs";

export const MCP_SERVER_INFO = {
  name: "onemore-agent-studio",
  version: "1.1.0"
};

export const MCP_TOOLS = [
  {
    name: "oas_overview",
    description: "获取 OnemoreAgentStudio 本地运转台的全局概览、各状态计数、今日焦点（待拍板、进行中、今日到期）及全部项目清单。",
    inputSchema: { type: "object", properties: {}, additionalProperties: false }
  },
  {
    name: "oas_list_tasks",
    description: "按项目、状态、优先级或关键词检索看板任务卡片。",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "可选项目 ID" },
        status: { type: "string", enum: STATUSES, description: "可选状态：idea/todo/in_progress/waiting/done/paused" },
        priority: { type: "string", enum: PRIORITIES, description: "可选优先级：P0/P1/P2" },
        query: { type: "string", description: "可选搜索关键词（匹配编号、标题、描述、进展）" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_create_task",
    description: "在看板中新建任务卡片（仅在用户明确要求建卡或存在可跟踪里程碑时调用，勿为闲聊建噪音卡）。",
    inputSchema: {
      type: "object",
      required: ["projectId", "title"],
      properties: {
        projectId: { type: "string", description: "所属项目 ID（可先调用 oas_overview 查看）" },
        title: { type: "string", description: "任务标题" },
        status: { type: "string", enum: STATUSES, description: "默认 todo；开工填 in_progress，需人拍板填 waiting" },
        priority: { type: "string", enum: PRIORITIES, description: "默认 P1" },
        description: { type: "string" },
        dueDate: { type: "string", description: "截止日期 YYYY-MM-DD（可选）" },
        workspacePath: { type: "string" },
        docPath: { type: "string" },
        progressNote: { type: "string" },
        checklist: { type: "array", items: { type: "string" } },
        sessionId: { type: "string" },
        hostClient: { type: "string", description: "可选来源宿主名：antigravity/codex/deepseek-harness/workbuddy/doubao" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_update_task",
    description: "修改现有任务卡片的状态、标题、优先级、截止日、路径或进展摘要，实时推送到看板窗口。",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "任务编号，如 T-001" },
        projectId: { type: "string" },
        title: { type: "string" },
        status: { type: "string", enum: STATUSES },
        priority: { type: "string", enum: PRIORITIES },
        description: { type: "string" },
        dueDate: { type: "string" },
        workspacePath: { type: "string" },
        docPath: { type: "string" },
        progressNote: { type: "string" },
        sessionId: { type: "string" },
        hostClient: { type: "string" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_delete_task",
    description: "永久删除指定任务卡片（仅在用户明确要求删除或清理测试卡时调用）。",
    inputSchema: {
      type: "object",
      required: ["taskId"],
      properties: {
        taskId: { type: "string", description: "任务编号，如 T-001" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_log_progress",
    description: "为任务追加一条最新进度日志（并可选同步切换任务状态），刷新卡片摘要与时间线。",
    inputSchema: {
      type: "object",
      required: ["taskId", "note"],
      properties: {
        taskId: { type: "string", description: "任务编号，如 T-001" },
        note: { type: "string", description: "精炼的一句话进展描述" },
        status: { type: "string", enum: STATUSES, description: "可选：同步变更状态" },
        sessionId: { type: "string" },
        hostClient: { type: "string" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_manage_checklist",
    description: "增删、勾选、修改或重置任务卡片内部的子步骤 Checklist。",
    inputSchema: {
      type: "object",
      required: ["taskId", "action"],
      properties: {
        taskId: { type: "string", description: "任务编号，如 T-001" },
        action: { type: "string", enum: ["add", "toggle", "update", "remove", "replace"] },
        itemId: { type: "string", description: "toggle/update/remove 时必填子步骤 ID" },
        text: { type: "string" },
        done: { type: "boolean" },
        items: { type: "array", items: { type: ["string", "object"] } },
        sessionId: { type: "string" },
        hostClient: { type: "string" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_manage_project",
    description: "查询、新建、更新或归档看板项目，支持绑定所属部门 agentId。",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: { type: "string", enum: ["list", "create", "update", "archive"] },
        projectId: { type: "string", description: "update/archive 时必填，create 时可选自定义 ID" },
        name: { type: "string" },
        category: { type: "string" },
        agentId: { type: "string", description: "所属部门 ID（对应 company.config.json 中的 departments[].id）" },
        color: { type: "string" },
        workspacePath: { type: "string" },
        docPath: { type: "string" },
        description: { type: "string" },
        sessionId: { type: "string" },
        hostClient: { type: "string" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_claim_dispatch",
    description: "从看板「等你拍板」自动派工队列认领一条待执行工单（适用于 Codex / DeepSeek Harness / WorkBuddy / 豆包等客户端主动领活推进），返回完整上下文与派工口令并自动点亮呼吸灯。",
    inputSchema: {
      type: "object",
      properties: {
        taskId: { type: "string", description: "可选：仅认领指定任务编号（如 T-001）的排队工单" },
        agentName: { type: "string", description: "可选：接单客户端标识（如 codex / deepseek-harness / workbuddy / doubao）" },
        sessionId: { type: "string", description: "可选：当前会话 ID" },
        hostClient: { type: "string" }
      },
      additionalProperties: false
    }
  },
  {
    name: "oas_complete_dispatch",
    description: "回报通过 oas_claim_dispatch 认领的拍工单执行结果（成功或失败），同步更新队列状态、任务进度与呼吸灯。",
    inputSchema: {
      type: "object",
      required: ["jobId"],
      properties: {
        jobId: { type: "string", description: "派工单 ID（由 oas_claim_dispatch 返回）" },
        ok: { type: "boolean", description: "是否执行成功，默认 true" },
        summary: { type: "string", description: "精炼的一句话执行摘要（写入任务进度时间线）" },
        nextStatus: { type: "string", enum: STATUSES, description: "可选：同步切换任务状态（如 done 或 waiting）" },
        conversationTitle: { type: "string", description: "可选：客户端会话名或执行器标识" },
        error: { type: "string", description: "当 ok=false 时的失败原因" },
        sessionId: { type: "string" },
        hostClient: { type: "string" }
      },
      additionalProperties: false
    }
  }
];

export function detectHostSource(args = {}) {
  const explicit = String(args?.hostClient || process.env.OAS_HOST_CLIENT || "").trim();
  if (explicit) return explicit;
  if (process.env.ANTIGRAVITY_CONVERSATION_ID) return "antigravity";
  if (process.env.CODEX_SESSION_ID || process.env.CODEX_THREAD_ID) return "codex";
  if (process.env.DSH_SESSION_ID) return "deepseek-harness";
  if (process.env.WORKBUDDY_SESSION_ID) return "workbuddy";
  return "mcp";
}

export function detectSessionId(args = {}) {
  return String(
    args?.sessionId ||
      process.env.ANTIGRAVITY_CONVERSATION_ID ||
      process.env.CODEX_SESSION_ID ||
      process.env.DSH_SESSION_ID ||
      process.env.WORKBUDDY_SESSION_ID ||
      ""
  ).trim();
}

/**
 * 统一执行 8 个 MCP 工具。通过 adapter 抽象支持：
 * - server.mjs 内嵌 Streamable HTTP /mcp（直调 db + 触发 SSE 广播）
 * - mcp-server.mjs stdio 进程（优先代理 HTTP 触发 SSE，离线自动回落本地 SQLite）
 */
export async function executeMcpTool(name, args = {}, adapter) {
  const source = detectHostSource(args);
  const sessionId = detectSessionId(args);

  switch (name) {
    case "oas_overview":
      return adapter.overview();
    case "oas_list_tasks":
      return adapter.listTasks(args);
    case "oas_create_task":
      return adapter.createTask({ ...args, source, sessionId });
    case "oas_update_task": {
      const { taskId, ...patch } = args;
      return adapter.updateTask(taskId, { ...patch, source, sessionId });
    }
    case "oas_delete_task":
      return adapter.deleteTask(args.taskId, source);
    case "oas_log_progress":
      return adapter.logProgress(args.taskId, { note: args.note, status: args.status || "", source, sessionId });
    case "oas_manage_checklist": {
      const { taskId, ...rest } = args;
      return adapter.manageChecklist(taskId, { ...rest, source, sessionId });
    }
    case "oas_manage_project":
      return adapter.manageProject({ ...args, source, sessionId });
    case "oas_claim_dispatch":
      return adapter.claimDispatch({
        taskId: args.taskId || "",
        agentName: args.agentName || source,
        sessionId
      });
    case "oas_complete_dispatch":
      return adapter.completeDispatch(args.jobId, {
        ok: args.ok !== false,
        summary: args.summary || "",
        nextStatus: args.nextStatus || "",
        conversationTitle: args.conversationTitle || "",
        error: args.error || "",
        sessionId,
        source
      });
    default:
      throw new Error(`未知工具: ${name}`);
  }
}

/**
 * 处理单条 JSON-RPC 2.0 MCP 请求，返回响应对象；若为通知（无 id）返回 null。
 */
export async function handleMcpRpc(msg, adapter) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;
  if (id === undefined || id === null) return null;

  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: MCP_SERVER_INFO
        }
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
    }
    if (method === "tools/call") {
      const toolName = String(params?.name || "");
      const toolArgs = params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
      const data = await executeMcpTool(toolName, toolArgs, adapter);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
        }
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` }
    };
  } catch (err) {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        isError: true,
        content: [{ type: "text", text: `Error: ${err?.message || String(err)}` }]
      }
    };
  }
}
