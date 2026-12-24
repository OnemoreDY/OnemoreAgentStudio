# OnemoreAgentStudio

> **Zero-Dependency Liquid-Glass Control Center for AI-Native Solo Companies**
> Dual-Mode MCP (`stdio` + Streamable HTTP `/mcp`) · Universal AI Self-Install `SKILL.md` · Multi-Host Ready
>
> Works out of the box with **Antigravity · OpenAI Codex · DeepSeek Harness (`dsh`) · WorkBuddy · Doubao Desktop**.

[中文文档](./README.md)

## Screenshots

| Neural Topology (`Founder → CEO → N Departments`) | Approval Drawer (`Neon ExtraHigh` + Per-Card Model Selector) |
| :---: | :---: |
| ![Neural Topology](./docs/screenshots/topology.png) | ![Approval Drawer](./docs/screenshots/dispatch-drawer.png) |

| Growth Center (Switchable Window + Real Funnel) | Department Kanban (Auto-Collapsed Backlog Rail) |
| :---: | :---: |
| ![Growth Center](./docs/screenshots/growth.png) | ![Department Kanban](./docs/screenshots/kanban.png) |

## Highlights

- **Zero external npm dependencies**: Pure Node.js 22.5+ built-in `node:sqlite` (WAL), native HTTP/SSE, and vanilla HTML/CSS/JS. No `npm install`, no Docker.
- **88-10-2 Liquid-Glass 3-View Deck** (Dark & Light themes + 1-click Demo Privacy Mask):
  - **Neural Topology**: `Founder → CEO Agent → Dynamic N Departments` driven by `company.config.json`, real 7-day activity charts, North Star metrics, decision/self-heal ledger, 24h schedule, and collapsed-by-default live logs.
  - **Growth Center**: Transparent follower coverage notes, switchable work window (`1d / 3d / 7d / 30d / last N works`), and real-ratio conversion funnel (zero fabricated fallbacks).
  - **Department Kanban**: Department-grouped sidebar, drag-and-drop columns, auto-collapsed empty Backlog rail, checklists, live pulse indicators, and session tracebacks.
- **3-Engine Instant Approval Dispatch + Per-Card Model Selector (v1.1)**:
  - Default `Neon ExtraHigh` (`gemini-4-neon-xhigh`) with grouped model dropdowns per card & globally, plus "reuse original session" mode.
  - **Antigravity In-Memory Direct Bridge**: Automatically activated via Hook or MCP (zero token persistence) to spawn new sessions within 1 second of clicking approve.
  - **Whitelisted Local CLI Runners**: Opt-in `codex exec` / `dsh headless` / `claude -p` background execution in `company.config.json` (disabled by default for safety) with live pulse, output inspector, and process kill.
  - **MCP Pull-to-Execute**: `oas_claim_dispatch` & `oas_complete_dispatch` let WorkBuddy, Doubao Desktop, or any MCP host claim and finish queued approvals.
- **Dual-Mode MCP Server (10 Tools)**: Both `stdio` (`src/mcp-server.mjs`) and embedded Streamable HTTP (`POST /mcp`).

## Quick Start

```bash
git clone https://github.com/OnemoreDY/OnemoreAgentStudio.git
cd OnemoreAgentStudio
npm start
# Zero npm install, preloaded with sanitized demo data
# Open http://127.0.0.1:18765
```

### Let Your AI Install It (Recommended)

Paste this self-contained prompt directly into any AI client with local terminal access (Antigravity / Codex / DeepSeek Harness / WorkBuddy) — no manual clone required:

```text
Please install and configure OnemoreAgentStudio (repo: https://github.com/OnemoreDY/OnemoreAgentStudio.git) on my machine:
1. If the repository is not cloned in the current folder yet, ask me which directory to use and run git clone;
2. Read skills/onemore-agent-studio/SKILL.md inside the repo and follow its setup wizard;
3. Ask about my business departments, generate a local company.config.json, configure MCP for this client, and start the control center on http://127.0.0.1:18765.
```

Configure any of the 5 hosts automatically:

```bash
node scripts/setup.mjs --host all --dry-run
```

Run privacy gate and full isolated tests:

```bash
npm run check:privacy
npm test
npm run test:hook
```

## License

[MIT](./LICENSE)
