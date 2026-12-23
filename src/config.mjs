import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..");

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`无法解析配置文件 ${filePath}: ${err.message}`);
  }
}

function deepMerge(base, override) {
  if (!override || typeof override !== "object") return base;
  if (Array.isArray(override)) return override.slice();
  const out = { ...(base && typeof base === "object" ? base : {}) };
  for (const [k, v] of Object.entries(override)) {
    if (v && typeof v === "object" && !Array.isArray(v) && base?.[k] && typeof base[k] === "object" && !Array.isArray(base[k])) {
      out[k] = deepMerge(base[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

export function resolveConfigPath(explicitPath = "") {
  if (explicitPath) return path.resolve(explicitPath);
  if (process.env.OAS_CONFIG) return path.resolve(process.env.OAS_CONFIG);
  const localPath = path.join(ROOT_DIR, "company.config.json");
  if (fs.existsSync(localPath)) return localPath;
  return path.join(ROOT_DIR, "company.config.example.json");
}

export function loadConfig({ configPath = "" } = {}) {
  const examplePath = path.join(ROOT_DIR, "company.config.example.json");
  const baseCfg = readJsonSafe(examplePath);
  if (!baseCfg) {
    throw new Error(`缺少默认配置模板: ${examplePath}`);
  }
  const activePath = resolveConfigPath(configPath);
  const userCfg = activePath !== examplePath ? readJsonSafe(activePath) : null;
  const merged = deepMerge(baseCfg, userCfg);

  const cfgDir = path.dirname(activePath);
  const envPort = Number(process.env.OAS_PORT || process.env.PORT || 0);
  const envHost = String(process.env.OAS_HOST || "").trim();
  const envDbPath = String(process.env.OAS_DB_PATH || "").trim();
  const envSnapPath = String(process.env.OAS_SNAPSHOT_PATH || "").trim();

  const port = envPort > 0 ? envPort : Number(merged.server?.port ?? 18765);
  const host = envHost || String(merged.server?.host || "127.0.0.1");
  const rawDbPath = envDbPath || String(merged.server?.dbPath || "./data/studio.db");
  const rawSnapPath = envSnapPath || String(merged.server?.snapshotPath || "./data/board-snapshot.md");

  const dbPath = path.isAbsolute(rawDbPath) ? rawDbPath : path.resolve(cfgDir, rawDbPath);
  const snapshotPath = path.isAbsolute(rawSnapPath) ? rawSnapPath : path.resolve(cfgDir, rawSnapPath);

  const departments = (Array.isArray(merged.departments) && merged.departments.length > 0 ? merged.departments : baseCfg.departments).map(
    (d, idx) => ({
      id: String(d.id || `dept_${idx + 1}`).trim(),
      glyph: String(d.glyph || String(d.name || "部").slice(0, 1)).trim(),
      name: String(d.name || `部门 ${idx + 1}`).trim(),
      scope: String(d.scope || "").trim(),
      modelBadge: String(d.modelBadge || "AI Agent").trim(),
      rule: String(d.rule || "P0 必报").trim(),
      redline: String(d.redline || "高风险操作需创始人确认").trim(),
      drillTab: String(d.drillTab || "kanban").trim(),
      keywords: Array.isArray(d.keywords) ? d.keywords.map((x) => String(x).toLowerCase()) : []
    })
  );

  const modelOptions = (
    Array.isArray(merged.dispatch?.modelOptions) && merged.dispatch.modelOptions.length > 0
      ? merged.dispatch.modelOptions
      : baseCfg.dispatch.modelOptions
  ).map((m) => ({
    id: String(m.id || "").trim(),
    label: String(m.label || m.id || "").trim(),
    short: String(m.short || String(m.label || m.id || "").replace("（默认）", "")).trim(),
    group: String(m.group || "").trim()
  })).filter((m) => m.id);

  const defaultModel = String(merged.dispatch?.defaultModel || modelOptions[0]?.id || "gemini-4-neon-xhigh").trim();
  const rawCliRunners = Array.isArray(merged.dispatch?.cliRunners)
    ? merged.dispatch.cliRunners
    : Array.isArray(baseCfg.dispatch?.cliRunners)
      ? baseCfg.dispatch.cliRunners
      : [];
  const cliRunners = rawCliRunners
    .filter((r) => r && typeof r === "object" && r.id && r.command)
    .map((r) => ({
      id: String(r.id).trim(),
      label: String(r.label || r.id).trim(),
      command: String(r.command).trim(),
      args: Array.isArray(r.args) ? r.args.map((x) => String(x)) : [],
      stdinPrompt: Boolean(r.stdinPrompt),
      timeoutMs: Math.max(5_000, Math.min(30 * 60_000, Number(r.timeoutMs || 600_000))),
      enabled: Boolean(r.enabled),
      description: String(r.description || "").trim()
    }));

  return {
    ...merged,
    configPath: activePath,
    usingExampleConfig: activePath === examplePath,
    departments,
    dispatch: {
      autoEnabled: merged.dispatch?.autoEnabled !== false,
      defaultModel,
      modelOptions,
      cliRunners
    },
    server: {
      ...merged.server,
      host,
      port,
      dbPath,
      snapshotPath,
      autoSeedDemo: merged.server?.autoSeedDemo !== false
    }
  };
}
