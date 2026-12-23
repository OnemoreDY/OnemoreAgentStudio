## OnemoreAgentStudio 本地任务看板协同规则（Codex）

- 本机已接入 `onemore-agent-studio` MCP 服务（8 个工具：`oas_overview` / `oas_list_tasks` / `oas_create_task` / `oas_update_task` / `oas_delete_task` / `oas_log_progress` / `oas_manage_checklist` / `oas_manage_project`）。
- 仅在 **明确开工（`in_progress`）**、**遇到需人拍板或 P0 红线阻塞（`waiting`）**、**阶段验收通过（`done`）** 三个节点调用 `oas_update_task` / `oas_log_progress` 同步，传 `hostClient: "codex"`。
- 涉及真实扣费、公开发布、删除重要文件时必须停在最后一步并切回 `waiting`。
