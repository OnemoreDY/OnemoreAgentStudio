# DeepSeek Harness (`dsh`) 接入指南

DeepSeek Harness 基于 Cordis 插件架构，通过 `@deepseek-ai/dsh-mcp-client` 同时原生支持 **`streamable-http`** 与 **`stdio`** 两种 MCP 传输协议。

OnemoreAgentStudio 服务端原生内置了 `/mcp` Streamable HTTP 端点，因此 **推荐优先使用 Streamable HTTP 模式（零额外子进程，多会话实时共享 SSE 广播）**。

## 1. 在 `cordis.yml` 挂载 MCP

运行以下命令直接打印带本机绝对路径的 YAML 片段：

```bash
node scripts/setup.mjs --host deepseek-harness --dry-run
```

将输出的片段（或参考 [cordis.yml.snippet](./cordis.yml.snippet)）贴入你正在使用的 `cordis.yml` Profile 后重启 `dsh` 即可；工具会自动注册为：
`mcp__onemore-agent-studio__oas_overview`、`mcp__onemore-agent-studio__oas_log_progress` 等。

## 2. 挂载安装与协作 Skill

将 `skills/onemore-agent-studio` 加入你的 `dsh-skills-anywhere` 技能目录，即可通过 `/onemore-agent-studio` 或自然语言触发。

## 3. 可选：启用 Cordis 实时呼吸灯插件

参考 [dsh-live-plugin.mjs](./dsh-live-plugin.mjs)，可在 DeepSeek Harness 工具执行前后自动向 `POST http://127.0.0.1:18765/api/tasks/<taskId>/live` 上报心跳，实时点亮看板上的青色脉冲灯。
