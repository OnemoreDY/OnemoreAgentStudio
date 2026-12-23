#!/usr/bin/env node
/**
 * 开源发布通用隐私脱敏门禁脚本（Zero-Leak Generic Privacy Gate）
 * 仅使用通用结构型规则扫描仓库中所有待提交文件，严防绝对路径、真实邮箱、公网/内网 IP 与密钥误提交。
 * 如需补充个人专属敏感词，请写在被 .gitignore 忽略的本地文件 `.privacy-local-rules.json`（永不入库）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const IGNORE_DIRS = new Set([".git", "node_modules", "data", "runtime", "__pycache__"]);
const IGNORE_FILES = new Set([
  "check-privacy.mjs",
  "company.config.json",
  "company.config.local.json",
  ".privacy-local-rules.json"
]);
const TEXT_EXTS = new Set([
  ".mjs", ".js", ".cjs", ".ts", ".json", ".md", ".txt", ".html", ".css",
  ".py", ".ps1", ".bat", ".sh", ".command", ".yml", ".yaml", ".toml", ".svg"
]);

// 纯通用结构规则（不含任何个人私有词）
const GENERIC_RULES = [
  { name: "Windows absolute user/drive path", re: /(?:^|[\s"'`(])(?:[A-Za-z]:\\(?:Users|Documents|Desktop|Work|Projects|Media|Tools)\\[^\s"'`<>|]+)/i },
  { name: "macOS/Linux personal home path", re: /(?:^|[\s"'`(])(?:\/Users\/(?!<name>|yourname|username)[A-Za-z0-9._-]+\/|\/home\/(?!<name>|yourname|username)[A-Za-z0-9._-]+\/)/ },
  { name: "Real personal email address", re: /\b[A-Za-z0-9._%+-]+@(?!example\.com\b|users\.noreply\.github\.com\b)(?:gmail|outlook|hotmail|icloud|qq|163|126|foxmail)\.com\b/i },
  { name: "Private LAN IPv4 address", re: /\b(?:192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/ },
  { name: "Non-loopback public IPv4 address", re: /\b(?!(?:127\.0\.0\.1|0\.0\.0\.0|255\.255\.255\.255)\b)(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/ },
  { name: "Hardcoded API secret or token", re: /\b(?:sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|ghp_[A-Za-z0-9]{30,}|gho_[A-Za-z0-9]{30,}|xox[baprs]-[A-Za-z0-9-]{20,})\b/ },
  { name: "Private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ }
];

function loadLocalExtraRules(rootDir) {
  const localFile = path.join(rootDir, ".privacy-local-rules.json");
  if (!fs.existsSync(localFile)) return [];
  try {
    const raw = JSON.parse(fs.readFileSync(localFile, "utf8"));
    const patterns = Array.isArray(raw?.patterns) ? raw.patterns : [];
    return patterns
      .filter((p) => p && typeof p.pattern === "string" && p.pattern.trim())
      .map((p) => ({ name: String(p.name || "Local custom rule"), re: new RegExp(p.pattern, p.flags || "i") }));
  } catch {
    return [];
  }
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (!IGNORE_DIRS.has(entry.name)) walk(path.join(dir, entry.name), out);
    } else if (entry.isFile()) {
      if (IGNORE_FILES.has(entry.name)) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (TEXT_EXTS.has(ext) || entry.name === "LICENSE" || entry.name === ".gitignore") {
        out.push(path.join(dir, entry.name));
      }
    }
  }
  return out;
}

export function runPrivacyCheck(rootDir = ROOT) {
  const rules = [...GENERIC_RULES, ...loadLocalExtraRules(rootDir)];
  const files = walk(rootDir);
  const violations = [];
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of rules) {
        if (rule.re.test(line)) {
          violations.push({
            file: path.relative(rootDir, file),
            line: i + 1,
            rule: rule.name,
            snippet: line.trim().slice(0, 120)
          });
        }
      }
    }
  }
  return { scannedFiles: files.length, violations };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const res = runPrivacyCheck(ROOT);
  if (res.violations.length > 0) {
    console.error(`PRIVACY_CHECK_FAILED (${res.violations.length} violations in ${res.scannedFiles} files):`);
    for (const v of res.violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.snippet}`);
    }
    process.exit(1);
  }
  console.log(`PRIVACY_CHECK_PASSED: scanned ${res.scannedFiles} files, 0 leaks.`);
}
