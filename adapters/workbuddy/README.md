# 腾讯 WorkBuddy 接入指南

WorkBuddy 原生支持 `~/.workbuddy/mcp.json`（用户全局）和 `<project>/.workbuddy/mcp.json`（项目级），同时支持 `stdio` 与 `streamableHttp` 传输协议。

## 1. 一键写入用户级配置

```bash
# 预览配置
node scripts/setup.mjs --host workbuddy --dry-run

# 自动合并到 ~/.workbuddy/mcp.json
node scripts/setup.mjs --host workbuddy --apply
```

或者手动将 [mcp.json.snippet](./mcp.json.snippet) 中的 `stdio` 或 `streamableHttp` 条目合并到你的 `mcp.json`。

## 2. 挂载协作 Skill

将 `skills/onemore-agent-studio/` 软链或复制到你的 WorkBuddy 技能目录，重启客户端后即可直接通过自然语言查询/更新看板。
