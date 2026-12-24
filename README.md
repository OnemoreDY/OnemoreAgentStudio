# OnemoreAgentStudio

> **零外部依赖的 AI-Native 一人公司液态玻璃中控运转台** · 双模 MCP（`stdio` + Streamable HTTP `/mcp`）· 内置 AI 一键安装 Skill · 零打包伪桌面启动
>
> 原生适配五大 AI 宿主：**Antigravity · OpenAI Codex · DeepSeek Harness (`dsh`) · 腾讯 WorkBuddy · 豆包电脑版**

[English README](./README.en.md)

---

## 界面实拍预览

| 神经拓扑总览（Founder → CEO → 动态 N 部门） | 等你拍板抽屉（默认 Neon ExtraHigh + 单卡多模型选择） |
| :---: | :---: |
| ![神经拓扑总览](./docs/screenshots/topology.png) | ![等你拍板与模型选择器](./docs/screenshots/dispatch-drawer.png) |

| 数据增长中心（可切 1/3/7/30 天/最近 N 稿 + 真实漏斗） | 多部门任务看板（待办空列自动收窄 + 拖拽 + 呼吸灯） |
| :---: | :---: |
| ![数据增长中心](./docs/screenshots/growth.png) | ![任务看板](./docs/screenshots/kanban.png) |

---

## 核心特性

- **零外部 npm 依赖，30 秒跑起来**：直接基于 Node.js 22.5+ 内置 `node:sqlite`（WAL 模式）+ 原生 HTTP/SSE + 纯静态 HTML/CSS/JS，不需要 `npm install`，不用配 Docker。
- **88-10-2 液态玻璃三视图（深浅双主题 + 演示脱敏）**：
  1. **神经拓扑**：`Founder 决策层 → CEO Agent 总控层 → 动态 N 部门执行层`，带真实 7 日活跃图、北极星指标、自愈/裁决账本、24h 节拍与默认折叠终端日志；
  2. **数据增长中心**：全渠道总粉与覆盖范围透明标注、可自由切换作品统计口径（最近 1 天 / 3 天 / 7 天 / 30 天 / 最近 N 稿）、真实比例转化漏斗（零虚标、缺数据直报「暂无数据」）；
  3. **多部门任务看板**：按部门自动分组侧栏、拖拽移列、空「待办」列默认收窄成细条、子步骤 Checklist、实时呼吸灯与会话名称反显。
- **拍板三引擎真执行 + 单卡多模型下拉框（v1.1 升级）**：
  - 统一「等你拍板」右侧抽屉（推荐 A / 备选 B），新会话默认 **`Neon ExtraHigh`**，支持全局与单张任务卡自由切换多款模型及「原会话续跑」；
  - **引擎 1 · Antigravity 秒级内存直连桥**：Hook 或 MCP 自动静默激活纯内存回环直连（零令牌落盘），点击「批准并拉起新会话」**1 秒内直接创建对应模型会话开跑**，并支持队列「立即拉起」；
  - **引擎 2 · 本地白名单 CLI 后台执行器（`cliRunners`）**：可在 `company.config.json` 按需启用 `codex exec` / `dsh headless` / `claude -p`（默认关闭防误跑），点击后 Node 后端直接 `spawn` 在项目目录后台推进、实时点亮呼吸灯、支持在线查看终端输出与中止进程；
  - **引擎 3 · 双模 MCP 主动接单（10 工具）**：内置 `oas_claim_dispatch` / `oas_complete_dispatch`，方便 WorkBuddy、豆包电脑版等桌面客户端在对话中一句指令主动领活并回写结果。
- **一套双模 MCP 打通五大宿主**：
  - 10 个标准 MCP 工具：`oas_overview`、`oas_list_tasks`、`oas_create_task`、`oas_update_task`、`oas_delete_task`、`oas_log_progress`、`oas_manage_checklist`、`oas_manage_project`、`oas_claim_dispatch`、`oas_complete_dispatch`；
  - 同时支持本地 **`stdio`**（`node src/mcp-server.mjs`）与 **`Streamable HTTP`**（`http://127.0.0.1:18765/mcp`）。
- **AI Native 安装体验**：附带通用 [`skills/onemore-agent-studio/SKILL.md`](./skills/onemore-agent-studio/SKILL.md)，让你的 AI 客户端直接读这份 Skill，自动帮你定制部门并配好 MCP！
- **零打包伪桌面窗口**：双击 `scripts/launch-app.bat`（Windows）或 `scripts/launch-app.command`（macOS），自动借系统 Edge/Chrome `--app` 弹出独立无边框桌面窗。

---

## 架构一览

```mermaid
flowchart TD
    F["Founder 决策层（仅批 P0 红线与方向）"] --> C["CEO Agent 总控层（巡视 / 简报 / 裁决 / 自愈）"]
    C --> D["动态 N 部门执行层（company.config.json 自由定制）"]
    subgraph MCP["零依赖双模控制面（Node 原生 HTTP + SSE + SQLite WAL）"]
      S["Web 液态玻璃三视图 :18765"]
      M1["stdio MCP: src/mcp-server.mjs"]
      M2["Streamable HTTP MCP: POST /mcp"]
    end
    H1["Antigravity (MCP + Hook)"] --> M1
    H2["OpenAI Codex (config.toml)"] --> M1
    H3["DeepSeek Harness (cordis.yml)"] --> M2
    H4["腾讯 WorkBuddy (mcp.json)"] --> M1
    H5["豆包电脑版 (自定义连接器 + Skill)"] --> M1
```

---

## 30 秒快速上手

### 方式一：命令行启动（所有系统）

```bash
git clone https://github.com/OnemoreDY/OnemoreAgentStudio.git
cd OnemoreAgentStudio

# 1. 启动服务（首次运行自动灌入开箱演示数据，零 npm install）
npm start
# 打开浏览器访问 http://127.0.0.1:18765
```

### 方式二：Windows / macOS 一键伪桌面窗口

- **Windows**：直接双击 [`scripts/launch-app.bat`](./scripts/launch-app.bat)（或运行 `powershell -File scripts/launch-app.ps1 -CreateShortcut` 生成桌面快捷方式）。
- **macOS**：直接双击 [`scripts/launch-app.command`](./scripts/launch-app.command)。

### 方式三：交给你的 AI 自己装（最推荐，无需手动克隆）

直接把下面这段自带仓库地址的引导词发给具备本地终端能力的 AI 客户端（Antigravity / Codex / DeepSeek Harness / WorkBuddy），它会自动拉取仓库、读取 [`skills/onemore-agent-studio/SKILL.md`](./skills/onemore-agent-studio/SKILL.md) 并带你配好部门与 MCP：

```text
请帮我在本机安装并配置开源项目 OnemoreAgentStudio（仓库地址：https://github.com/OnemoreDY/OnemoreAgentStudio.git）：
1. 若当前目录尚未克隆该仓库，先问我想放到哪个文件夹再帮我 git clone；
2. 读取仓库里的 skills/onemore-agent-studio/SKILL.md 并按其中步骤执行；
3. 问清楚我的业务板块，替我生成 company.config.json、配好当前 AI 客户端的 MCP 连接，并启动本地中控台（http://127.0.0.1:18765）。
```

> 提示：豆包电脑版等无本地终端执行权限的客户端，可先用「方式一」启动本地服务，再按 [adapters/doubao/README.md](./adapters/doubao/README.md) 接入连接器。

---

## 五大宿主一键配置

运行零依赖配置生成器，自动填入你本机的精确绝对路径：

```bash
# 预览全部 5 个宿主的精确配置片段
node scripts/setup.mjs --host all --dry-run

# 自动合并配置到本机客户端（支持 antigravity / codex / workbuddy）
node scripts/setup.mjs --host antigravity --apply
node scripts/setup.mjs --host codex --apply
node scripts/setup.mjs --host workbuddy --apply
```

| 宿主生态 | 接入方式 | 详细指引 |
| :--- | :--- | :--- |
| **Antigravity** | `stdio` MCP + 生命周期 Python Hook（满血自动认卡 / 呼吸灯 / 拍板自动拉起） | [adapters/antigravity/README.md](./adapters/antigravity/README.md) |
| **OpenAI Codex** | `stdio` MCP（`~/.codex/config.toml`）+ `AGENTS.md` 规范 | [adapters/codex/README.md](./adapters/codex/README.md) |
| **DeepSeek Harness (`dsh`)** | `streamable-http` (`/mcp`) 或 `stdio`（`cordis.yml`）+ Cordis 呼吸灯插件 | [adapters/deepseek-harness/README.md](./adapters/deepseek-harness/README.md) |
| **腾讯 WorkBuddy** | `stdio` / `streamableHttp`（`~/.workbuddy/mcp.json`）+ Skill | [adapters/workbuddy/README.md](./adapters/workbuddy/README.md) |
| **豆包电脑版** | 客户端 GUI「连接器管理（本地 stdio）」+ 粘贴中文 Skill 引导词 | [adapters/doubao/README.md](./adapters/doubao/README.md) |

---

## 定制你的一人公司

1. 复制 `company.config.example.json` 为 `company.config.json`（已被 `.gitignore` 忽略，安心填个人站点与部门）：
   - 自定义 `brand`（品牌名、创始人称呼、CEO 简介）；
   - 自定义 `departments`（任意 2–7 个部门、图标字、红线与关键词）；
   - 自定义 `dispatch.defaultModel`、`modelOptions` 与 `cliRunners`（如需点拍板直接后台运行 `codex` / `dsh` / `claude`，将对应条目的 `"enabled"` 改为 `true` 即可）；
   - 自定义 `monitoredSites`（自动 0-Token HTTP 探活）。
2. 清空演示数据开始记录真实业务：
   ```bash
   node src/cli.mjs reset --clean
   ```
3. 接入你自己的渠道增长数据：直接 `POST` 到 `/api/growth/accounts`、`/api/growth/snapshots`、`/api/growth/works` 即可实时渲染。

---

## 测试与隐私门禁

```bash
# 1. 隐私脱敏自动门禁（严防个人路径/邮箱/密钥误提交）
npm run check:privacy

# 2. 全量 Node 集成测试（DB / HTTP / SSE / stdio MCP / Streamable HTTP MCP / 五宿主生成器）
npm test

# 3. Antigravity 生命周期 Hook 隔离测试
npm run test:hook
```

---

## License

[MIT](./LICENSE)
