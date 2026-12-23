#!/usr/bin/env node
/**
 * OnemoreAgentStudio 命令行工具
 * 用法：node src/cli.mjs <status|patrol|brief|seed|reset|export-md>
 */
import fs from "node:fs";
import { loadConfig } from "./config.mjs";
import { StudioDB } from "./db.mjs";
import { seedDemoIfEmpty } from "./seed-demo.mjs";
import { runHealthPatrol } from "./patrol.mjs";
import { generateCeoBrief } from "./brief.mjs";

const cmd = process.argv[2] || "status";
const config = loadConfig();

if (cmd === "reset") {
  for (const suffix of ["", "-shm", "-wal"]) {
    const f = `${config.server.dbPath}${suffix}`;
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  const db = new StudioDB(config.server.dbPath, { config });
  const seeded = process.argv.includes("--clean") ? { seeded: false } : seedDemoIfEmpty(db);
  db.close();
  console.log(JSON.stringify({ ok: true, action: "reset", dbPath: config.server.dbPath, ...seeded }, null, 2));
  process.exit(0);
}

const db = new StudioDB(config.server.dbPath, { config });
try {
  if (cmd === "seed") {
    console.log(JSON.stringify(seedDemoIfEmpty(db), null, 2));
  } else if (cmd === "patrol") {
    console.log(JSON.stringify(await runHealthPatrol(db, { trigger: "cli" }), null, 2));
  } else if (cmd === "brief") {
    console.log(JSON.stringify(generateCeoBrief(db), null, 2));
  } else if (cmd === "export-md") {
    console.log(JSON.stringify(db.exportMarkdownSnapshot(), null, 2));
  } else if (cmd === "status") {
    console.log(JSON.stringify(db.getOverview(), null, 2));
  } else {
    console.error(`未知命令：${cmd}（支持：status | patrol | brief | seed | reset [--clean] | export-md）`);
    process.exit(1);
  }
} finally {
  db.close();
}
