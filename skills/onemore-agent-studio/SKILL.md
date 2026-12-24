---
name: onemore-agent-studio
description: >-
  Install, customize, and operate OnemoreAgentStudio — a zero-dependency local
  liquid-glass AI Solo Company Control Center with dual-mode MCP (stdio +
  Streamable HTTP). Use when the user asks to install/setup the control center,
  configure departments in company.config.json, connect Antigravity / Codex /
  DeepSeek Harness / WorkBuddy / Doubao, or sync task milestones to the board.
---

# OnemoreAgentStudio · 万能安装与协作协议 Skill

> 本 Skill 同时适用于 **Antigravity、OpenAI Codex、DeepSeek Harness (`dsh`)、腾讯 WorkBuddy 与豆包电脑版**。把本文件交给你的 AI Agent，它即可自动完成本地安装、部门定制与日常里程碑同步。

---

## 一、首次安装向导（AI 自动帮用户配好）

当用户说「帮我安装 OnemoreAgentStudio」或「把这套看板配到我的电脑」时，按以下 6 步执行：

1. **定位或克隆仓库**：先检查当前工作目录是否已包含 `OnemoreAgentStudio`（存在 `src/server.mjs` 与 `company.config.example.json`）。若本机尚未克隆，先向用户确认期望的安装目录，再执行 `git clone https://github.com/OnemoreDY/OnemoreAgentStudio.git` 并进入该目录。
2. **检查 Node.js 版本**：执行 `node -v`，确认版本 `>= 22.5.0`（本系统直接使用 Node 原生 `node:sqlite`，无需执行 `npm install`，零外部依赖）。
3. **生成用户的个人配置文件**：
   - 若根目录尚未存在 `company.config.json`，复制 `company.config.example.json` 为 `company.config.json`（已被 `.gitignore` 忽略，绝不污染开源仓）。
   - 向用户询问 2 个问题即可完成定制：①「你的一人公司/个人项目大概分哪几个板块（比如商业、内容、产品、知识库）？」②「你主力使用哪几个 AI 客户端（Antigravity / Codex / DeepSeek Harness / WorkBuddy / 豆包）？」
   - 根据回答更新 `company.config.json` 中的 `brand`、`departments` 与 `monitoredSites`。
4. **自动生成多宿主配置**：
   - 运行 `node scripts/setup.mjs --host <用户选的宿主或 all> --dry-run` 预览配置片段；
   - 经用户确认后，按对应 `adapters/<host>/README.md` 指引写入或运行 `--apply` 自动合并（豆包电脑版输出可视化填写字段与中文 Skill 引导词）。
5. **启动本地看板**：
   - 后台或独立窗口启动 `npm start`（Windows 可双击 `scripts/launch-app.bat`，macOS 可双击 `scripts/launch-app.command`），并用 `curl http://127.0.0.1:18765/api/health` 验通 `ok: true`。
6. **切换演示/纯净模式**：
   - 默认首次启动自动灌入开箱演示数据，让用户立刻看到神经拓扑与液态玻璃效果；
   - 若用户要清空演示数据从零记录真实业务，确认后运行 `node src/cli.mjs reset --clean`。

---

## 二、日常里程碑自动同步协议（防止噪音刷屏）

接入 `onemore-agent-studio` MCP 工具（10 个工具：`oas_overview` / `oas_list_tasks` / `oas_create_task` / `oas_update_task` / `oas_delete_task` / `oas_log_progress` / `oas_manage_checklist` / `oas_manage_project` / `oas_claim_dispatch` / `oas_complete_dispatch`）后，遵循以下 5 条纪律：

1. **三节点同步（开工 / 卡点 / 完工）**：
   - **明确开工**：调用 `oas_update_task(taskId, status="in_progress", progressNote="...")`。
   - **触及 P0 红线或需人拍板**：涉及真钱支付/改价/退款、公开发布/定时发送、批量删档、或需要人工扫码登录时，**必须停在最后一步前**，调用 `oas_log_progress(taskId, note="已完成 X，待你拍板/处理 Y", status="waiting")`。
   - **阶段验收通过**：调用 `oas_log_progress(taskId, note="已完成并通过验证：...", status="done")`。
2. **严禁噪音建卡**：普通一次性问答、前期闲聊不得自动调用 `oas_create_task`。
3. **传入宿主来源标识**：调用写工具时尽量带上 `hostClient`（如 `antigravity` / `codex` / `deepseek-harness` / `workbuddy` / `doubao`）和 `sessionId`，方便在看板时间线溯源是哪个客户端做的改动。
4. **增长数据扩展**：若用户希望在「数据增长」视图接入真实平台粉丝/作品数据，只需让脚本或定时任务 `POST` 到本地 `http://127.0.0.1:18765/api/growth/snapshots` 与 `/api/growth/works`，无需改动看板核心源码。
5. **主动领取拍板派工单**：当用户在 WorkBuddy / 豆包 / Codex / DeepSeek Harness 中说「接我刚拍板的任务」时，调用 `oas_claim_dispatch` 认领排队工单并按返回的 `promptText` 推进，完成后调用 `oas_complete_dispatch` 回写摘要与状态；若用户想在网页点击后直接后台拉起本地 CLI，可协助其在 `company.config.json` 中启用 `dispatch.cliRunners`。
