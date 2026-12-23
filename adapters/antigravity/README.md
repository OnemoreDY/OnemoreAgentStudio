# Antigravity 满血接入指南

Antigravity 支持原生的 `stdio` MCP 与生命周期 Hook，接入后可获得 **全自动体验**：
- 打开项目目录时自动锁定对应看板任务；
- 写代码/跑命令时自动推进状态到「进行中」并点亮看板实时呼吸灯；
- Hook 与 `stdio` MCP 会自动静默激活看板**纯内存回环直连桥**（严禁落盘令牌）：在看板「等你拍板」抽屉点击 **批准并拉起新会话** 后，服务端 1 秒内直接调用 `ConversationService/CreateConversation`（默认 `Neon ExtraHigh`，支持单卡自选模型）启动新会话；若暂未直连则由 Hook 兜底拉起或原会话续跑。

## 1. 一键生成配置

```bash
node scripts/setup.mjs --host antigravity --dry-run
# 确认无误后自动写入 mcp_config.json
node scripts/setup.mjs --host antigravity --apply
```

## 2. 启用生命周期 Hook（可选，但强烈推荐）

在你的 Antigravity Hook 配置（如 `~/.gemini/config/hooks.json`）挂载 `adapters/antigravity/agent_sync_hook.py`：
- `SessionStart`
- `PreInvocation`
- `PreToolUse`
- `Stop`

支持通过环境变量自定义（全部可选）：
- `OAS_URL`：默认 `http://127.0.0.1:18765`
- `OAS_DEFAULT_MODEL`：默认 `gemini-4-neon-xhigh`
- `OAS_DISABLE_AUTO_DISPATCH=1`：关闭自动拉起新会话，仅保留同步与呼吸灯

## 3. 注册安装/协作 Skill

将仓库中的 `skills/onemore-agent-studio` 目录链接或添加到 Antigravity 的 Skills 路径中即可。
