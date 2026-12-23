# OpenAI Codex（CLI / App）接入指南

OpenAI Codex 原生支持通过 `~/.codex/config.toml` 加载本地 `stdio` MCP Server，并支持在 `AGENTS.md` 与 `~/.codex/skills/` 中挂载协作规范。

## 1. 生成并写入 MCP 配置

```bash
# 预览将要写入的配置
node scripts/setup.mjs --host codex --dry-run

# 自动安全追加到 ~/.codex/config.toml
node scripts/setup.mjs --host codex --apply
```

也可手动复制 [config.toml.snippet](./config.toml.snippet) 追加到 `~/.codex/config.toml`（替换路径为你的本机实际路径）。

## 2. 挂载协作规则与 Skill

- 将仓库内的 `skills/onemore-agent-studio/` 软链或复制到 `~/.codex/skills/onemore-agent-studio/`；
- 按需将 [AGENTS.snippet.md](./AGENTS.snippet.md) 中的里程碑同步规范加入你的项目 `AGENTS.md`。

## 3. 验证连通性

重启 Codex 后，在对话中输入：
> `调用 oas_overview 帮我查看当前一人公司看板待拍板和进行中的任务。`
