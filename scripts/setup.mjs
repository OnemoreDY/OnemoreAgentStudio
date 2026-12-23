#!/usr/bin/env node
/**
 * OnemoreAgentStudio · 五大宿主零依赖配置生成器
 * 支持：antigravity | codex | deepseek-harness | workbuddy | doubao | all
 *
 * 用法：
 *   node scripts/setup.mjs --host all --dry-run
 *   node scripts/setup.mjs --host antigravity --apply
 *   node scripts/setup.mjs --host doubao
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, ROOT_DIR } from "../src/config.mjs";

const ALL_HOSTS = ["antigravity", "codex", "deepseek-harness", "workbuddy", "doubao"];

function parseArgs(argv) {
  const out = { host: "all", apply: false, dryRun: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--host" && argv[i + 1]) out.host = argv[++i].toLowerCase();
    else if (a.startsWith("--host=")) out.host = a.slice(7).toLowerCase();
    else if (a === "--apply") out.apply = true;
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--json") out.json = true;
  }
  return out;
}

export function buildHostBundles({ rootDir = ROOT_DIR, config = null } = {}) {
  const cfg = config || loadConfig();
  const mcpScript = path.join(rootDir, "src", "mcp-server.mjs");
  const hookScript = path.join(rootDir, "adapters", "antigravity", "agent_sync_hook.py");
  const baseUrl = `http://${cfg.server.host}:${cfg.server.port}`;
  const httpMcpUrl = `${baseUrl}/mcp`;
  const home = os.homedir();

  return {
    antigravity: {
      host: "antigravity",
      title: "Antigravity（满血级：stdio MCP + 生命周期 Hook + 双向拍板自动拉起）",
      targetFiles: [
        path.join(home, ".gemini", "antigravity", "mcp_config.json"),
        path.join(home, ".gemini", "config", "hooks.json")
      ],
      mcpSnippet: {
        mcpServers: {
          "onemore-agent-studio": {
            command: "node",
            args: ["--no-warnings", mcpScript],
            env: {
              OAS_URL: baseUrl,
              OAS_HOST_CLIENT: "antigravity"
            }
          }
        }
      },
      hookSnippet: {
        hooks: {
          SessionStart: [{ command: `python "${hookScript}"` }],
          PreInvocation: [{ command: `python "${hookScript}"` }],
          PreToolUse: [{ command: `python "${hookScript}"` }],
          Stop: [{ command: `python "${hookScript}"` }]
        }
      },
      notes: "开启 Hook 后，拍板队列支持自动调用 Antigravity ConversationService 以 Neon ExtraHigh 或单卡所选模型拉起新会话。"
    },

    codex: {
      host: "codex",
      title: "OpenAI Codex（标准级：stdio MCP + AGENTS.md 协作规范）",
      targetFiles: [path.join(home, ".codex", "config.toml")],
      tomlSnippet: [
        "[mcp_servers.onemore-agent-studio]",
        'command = "node"',
        `args = ["--no-warnings", ${JSON.stringify(mcpScript)}]`,
        `env = { OAS_URL = "${baseUrl}", OAS_HOST_CLIENT = "codex" }`
      ].join("\n"),
      notes: "将上述片段追加到 ~/.codex/config.toml，并将 skills/onemore-agent-studio 链接至 ~/.codex/skills/。"
    },

    "deepseek-harness": {
      host: "deepseek-harness",
      title: "DeepSeek Harness / dsh（进阶级：双模 stdio / Streamable HTTP MCP + Cordis 插件）",
      targetFiles: ["cordis.yml"],
      yamlSnippet: [
        "# 方式 A：直接连本地 Streamable HTTP MCP（推荐，零额外子进程）",
        "- id: mcp-onemore-agent-studio",
        "  name: '@deepseek-ai/dsh-mcp-client'",
        "  config:",
        "    serverName: onemore-agent-studio",
        "    transport: streamable-http",
        `    url: ${httpMcpUrl}`,
        "",
        "# 方式 B：通过本地 stdio 进程拉起",
        "- id: mcp-onemore-agent-studio-stdio",
        "  name: '@deepseek-ai/dsh-mcp-client'",
        "  config:",
        "    serverName: onemore-agent-studio",
        "    transport: stdio",
        "    command: node",
        "    args:",
        "      - '--no-warnings'",
        `      - ${JSON.stringify(mcpScript)}`,
        "    env:",
        `      OAS_URL: ${baseUrl}`,
        "      OAS_HOST_CLIENT: deepseek-harness"
      ].join("\n"),
      notes: "可配合 adapters/deepseek-harness/dsh-live-plugin.mjs 在工具执行前后自动点亮看板呼吸灯。"
    },

    workbuddy: {
      host: "workbuddy",
      title: "腾讯 WorkBuddy（标准级：~/.workbuddy/mcp.json 双模 MCP + Skill）",
      targetFiles: [path.join(home, ".workbuddy", "mcp.json")],
      mcpSnippet: {
        mcpServers: {
          "onemore-agent-studio": {
            type: "stdio",
            command: "node",
            args: ["--no-warnings", mcpScript],
            env: {
              OAS_URL: baseUrl,
              OAS_HOST_CLIENT: "workbuddy"
            }
          },
          "onemore-agent-studio-http": {
            type: "streamableHttp",
            url: httpMcpUrl
          }
        }
      },
      notes: "优先任选 stdio 或 streamableHttp 其一写入 ~/.workbuddy/mcp.json（或项目目录 .workbuddy/mcp.json）。"
    },

    doubao: {
      host: "doubao",
      title: "豆包电脑版 / 豆包工作（小白零命令行级：本地 stdio 自定义连接器 + 中文 Skill 引导词）",
      targetFiles: ["豆包电脑客户端 → 左侧「插件·技能·伙伴」→ 连接器管理 → 新建自定义连接器"],
      connectorFields: {
        name: "onemore-agent-studio",
        transport: "本地命令 / stdio",
        command: "node",
        args: ["--no-warnings", mcpScript],
        env: {
          OAS_URL: baseUrl,
          OAS_HOST_CLIENT: "doubao"
        }
      },
      skillGuideFile: path.join(rootDir, "adapters", "doubao", "doubao-skill-prompt.md"),
      notes: "填好本地连接器后，把 adapters/doubao/doubao-skill-prompt.md 里的引导词粘贴到豆包「技能」里即可稳定触发。"
    }
  };
}

function mergeJsonMcpFile(filePath, serverEntry, keyName = "onemore-agent-studio") {
  let existing = {};
  if (fs.existsSync(filePath)) {
    existing = JSON.parse(fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "") || "{}");
  }
  if (!existing.mcpServers || typeof existing.mcpServers !== "object") {
    existing.mcpServers = {};
  }
  existing.mcpServers[keyName] = serverEntry;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(existing, null, 2)}\n`, "utf8");
}

function applyHostConfig(hostName, bundle) {
  if (hostName === "antigravity") {
    const mcpFile = bundle.targetFiles[0];
    mergeJsonMcpFile(mcpFile, bundle.mcpSnippet.mcpServers["onemore-agent-studio"]);
    return { host: hostName, applied: true, file: mcpFile, note: "已安全合并 mcp_config.json；Hook 配置请按 adapters/antigravity/README.md 核对后启用。" };
  }
  if (hostName === "workbuddy") {
    const mcpFile = bundle.targetFiles[0];
    mergeJsonMcpFile(mcpFile, bundle.mcpSnippet.mcpServers["onemore-agent-studio"]);
    return { host: hostName, applied: true, file: mcpFile };
  }
  if (hostName === "codex") {
    const tomlFile = bundle.targetFiles[0];
    const current = fs.existsSync(tomlFile) ? fs.readFileSync(tomlFile, "utf8") : "";
    if (current.includes("[mcp_servers.onemore-agent-studio]")) {
      return { host: hostName, applied: false, file: tomlFile, note: "config.toml 已存在 onemore-agent-studio 配置，跳过重复追加。" };
    }
    fs.mkdirSync(path.dirname(tomlFile), { recursive: true });
    fs.writeFileSync(tomlFile, `${current.trimEnd()}\n\n${bundle.tomlSnippet}\n`, "utf8");
    return { host: hostName, applied: true, file: tomlFile };
  }
  return {
    host: hostName,
    applied: false,
    note: hostName === "doubao"
      ? "豆包电脑版需在客户端 GUI 的「连接器管理」填入上述参数，并粘贴 adapters/doubao/doubao-skill-prompt.md。"
      : "DeepSeek Harness 请按上述 YAML 片段粘贴到你当前使用的 cordis.yml Profile。"
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const bundles = buildHostBundles();
  const targets = args.host === "all" ? ALL_HOSTS : args.host.split(",").map((x) => x.trim()).filter((x) => bundles[x]);
  if (!targets.length) {
    console.error(`未识别的 --host 参数：${args.host}（支持：${ALL_HOSTS.join(", ")}, all）`);
    process.exit(1);
  }

  // 自动确保 company.config.json 存在（dry-run 不落盘）
  const localCfgPath = path.join(ROOT_DIR, "company.config.json");
  if (args.apply && !args.dryRun && !fs.existsSync(localCfgPath)) {
    fs.copyFileSync(path.join(ROOT_DIR, "company.config.example.json"), localCfgPath);
  }

  const output = [];
  for (const h of targets) {
    const b = bundles[h];
    const applyRes = args.apply && !args.dryRun ? applyHostConfig(h, b) : null;
    output.push({ ...b, applyResult: applyRes });
  }

  if (args.json) {
    console.log(JSON.stringify({ ok: true, mode: args.apply && !args.dryRun ? "apply" : "preview", hosts: output }, null, 2));
  } else {
    console.log(`\n=== OnemoreAgentStudio 五宿主配置生成（模式：${args.apply && !args.dryRun ? "已写入" : "预览/Dry-Run"}）===\n`);
    for (const item of output) {
      console.log(`## ${item.title}`);
      console.log(`目标位置：${item.targetFiles.join(" | ")}`);
      if (item.mcpSnippet) console.log(JSON.stringify(item.mcpSnippet, null, 2));
      if (item.tomlSnippet) console.log(item.tomlSnippet);
      if (item.yamlSnippet) console.log(item.yamlSnippet);
      if (item.connectorFields) console.log(JSON.stringify(item.connectorFields, null, 2));
      console.log(`说明：${item.notes}`);
      if (item.applyResult) console.log(`执行结果：${JSON.stringify(item.applyResult)}`);
      console.log("");
    }
  }
}
