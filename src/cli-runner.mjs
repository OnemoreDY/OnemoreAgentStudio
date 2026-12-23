import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const MAX_OUTPUT_CHARS = 16_000;
const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;

function stripAnsi(text) {
  return String(text || "").replace(ANSI_RE, "");
}

function nowLocalIso() {
  return new Date().toISOString();
}

export function resolveCommandBinary(command) {
  const raw = String(command || "").trim();
  if (!raw) return "";
  if (raw.includes("/") || raw.includes("\\")) {
    return fs.existsSync(raw) ? path.resolve(raw) : "";
  }
  const pathEnv = process.env.PATH || process.env.Path || "";
  const sep = process.platform === "win32" ? ";" : ":";
  const dirs = pathEnv.split(sep).filter(Boolean);
  const exts =
    process.platform === "win32"
      ? (process.env.PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";").filter(Boolean)
      : [""];
  const hasExt = Boolean(path.extname(raw));

  for (const dir of dirs) {
    const candidates = hasExt
      ? [path.join(dir, raw)]
      : exts
          .map((ext) => path.join(dir, `${raw}${ext.toLowerCase()}`))
          .concat(exts.map((ext) => path.join(dir, `${raw}${ext.toUpperCase()}`)), [path.join(dir, raw)]);
    for (const full of candidates) {
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return full;
        }
      } catch {
        // ignore permission errors
      }
    }
  }
  return "";
}

function normalizeRunner(raw, idx = 0) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || `runner_${idx + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, "");
  const command = String(raw.command || "").trim();
  if (!id || !command) return null;
  const args = Array.isArray(raw.args) ? raw.args.map((x) => String(x)) : [];
  const timeoutMs = Math.max(5_000, Math.min(30 * 60_000, Number(raw.timeoutMs || 10 * 60_000)));
  return {
    id,
    label: String(raw.label || id).trim(),
    command,
    args,
    stdinPrompt: Boolean(raw.stdinPrompt),
    timeoutMs,
    enabled: Boolean(raw.enabled),
    description: String(raw.description || "").trim()
  };
}

function extractSummary(output, fallback = "") {
  const lines = stripAnsi(output)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return fallback;
  const tail = lines.slice(-6).join(" | ");
  return tail.length > 260 ? tail.slice(-260) : tail;
}

function killProcessTree(child) {
  if (!child || child.exitCode !== null || child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
    } else {
      child.kill("SIGTERM");
      setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill("SIGKILL");
        } catch {
          // ignore already exited
        }
      }, 2000).unref();
    }
  } catch {
    // ignore kill errors
  }
}

/**
 * 本地白名单 CLI 后台执行器（仅允许 company.config.json 中显式 enabled=true 的命令）
 */
export class CliRunnerManager {
  constructor({ runners = [], defaultCwd = process.cwd(), promptsDir = "" } = {}) {
    this.runners = (Array.isArray(runners) ? runners : []).map((r, i) => normalizeRunner(r, i)).filter(Boolean);
    this.defaultCwd = defaultCwd;
    this.promptsDir = promptsDir || path.join(defaultCwd, "runtime", "dispatch-prompts");
    this.activeRuns = new Map();
    this.completedRuns = new Map();
  }

  listRunners() {
    return this.runners.map((r) => {
      const resolvedBin = resolveCommandBinary(r.command);
      let runningCount = 0;
      for (const run of this.activeRuns.values()) {
        if (run.runnerId === r.id) runningCount += 1;
      }
      return {
        id: r.id,
        label: r.label,
        command: r.command,
        description: r.description,
        enabled: Boolean(r.enabled),
        available: Boolean(resolvedBin),
        ready: Boolean(r.enabled && resolvedBin),
        stdinPrompt: Boolean(r.stdinPrompt),
        timeoutMs: r.timeoutMs,
        runningCount
      };
    });
  }

  getRunner(runnerId) {
    const clean = String(runnerId || "").trim();
    if (!clean) return null;
    const found = this.runners.find((r) => r.id === clean) || null;
    if (!found) return null;
    const resolvedBin = resolveCommandBinary(found.command);
    return {
      ...found,
      resolvedBin,
      available: Boolean(resolvedBin),
      ready: Boolean(found.enabled && resolvedBin)
    };
  }

  getRunState(jobId) {
    const jid = String(jobId || "").trim();
    const active = this.activeRuns.get(jid);
    if (active) {
      return {
        jobId: jid,
        taskId: active.taskId,
        runnerId: active.runnerId,
        runnerLabel: active.runnerLabel,
        status: "running",
        pid: active.pid,
        cwd: active.cwd,
        startedAt: active.startedAt,
        finishedAt: "",
        exitCode: null,
        durationMs: Date.now() - active.startedAtMs,
        output: active.output
      };
    }
    const done = this.completedRuns.get(jid);
    return done ? { ...done } : null;
  }

  listRunningJobs() {
    const out = {};
    for (const [jid, run] of this.activeRuns.entries()) {
      out[jid] = {
        jobId: jid,
        taskId: run.taskId,
        runnerId: run.runnerId,
        runnerLabel: run.runnerLabel,
        pid: run.pid,
        startedAt: run.startedAt,
        durationMs: Date.now() - run.startedAtMs
      };
    }
    return out;
  }

  startJob(job, { runnerId = "", onLive = null, onFinish = null } = {}) {
    if (!job || !job.id) return { ok: false, error: "派工单无效" };
    if (this.activeRuns.has(job.id)) return { ok: false, error: `派工单 ${job.id} 已在后台运行中` };

    const targetId = String(runnerId || job.runnerId || String(job.model || "").replace(/^cli:/, "")).trim();
    const runner = this.getRunner(targetId);
    if (!runner) return { ok: false, error: `未找到名为 "${targetId}" 的白名单 CLI Runner` };
    if (!runner.enabled) return { ok: false, error: `CLI Runner「${runner.label}」未启用，请在 company.config.json 将 enabled 设为 true` };
    if (!runner.resolvedBin) return { ok: false, error: `本机未检测到命令 "${runner.command}"，请确认已安装并加入 PATH` };

    const rawCwd = String(job.workspacePath || "").trim();
    const cwd = rawCwd && fs.existsSync(rawCwd) && fs.statSync(rawCwd).isDirectory() ? rawCwd : this.defaultCwd;

    let promptFile = "";
    try {
      fs.mkdirSync(this.promptsDir, { recursive: true });
      promptFile = path.join(this.promptsDir, `${job.id.replace(/[^a-zA-Z0-9_-]/g, "_")}.md`);
      fs.writeFileSync(promptFile, String(job.promptText || ""), "utf8");
    } catch {
      promptFile = "";
    }

    const singleLinePrompt = String(job.promptText || "").replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim().slice(0, 3500);
    const resolvedArgs = runner.args.map((arg) =>
      arg
        .replaceAll("{{promptFile}}", promptFile || "")
        .replaceAll("{{prompt}}", singleLinePrompt)
        .replaceAll("{{taskId}}", String(job.taskId || ""))
        .replaceAll("{{title}}", String(job.taskTitle || ""))
        .replaceAll("{{cwd}}", cwd)
    );

    const needsCmdShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(runner.resolvedBin);
    let child;
    try {
      const spawnOpts = {
        cwd,
        env: {
          ...process.env,
          OAS_TASK_ID: String(job.taskId || ""),
          OAS_DISPATCH_JOB_ID: String(job.id || ""),
          OAS_PROMPT_FILE: promptFile
        },
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"]
      };
      child = needsCmdShell
        ? spawn("cmd.exe", ["/d", "/s", "/c", runner.resolvedBin, ...resolvedArgs], spawnOpts)
        : spawn(runner.resolvedBin, resolvedArgs, spawnOpts);
    } catch (err) {
      return { ok: false, error: `启动 CLI 进程失败：${err?.message || String(err)}` };
    }

    const startedAtMs = Date.now();
    const run = {
      jobId: job.id,
      taskId: job.taskId,
      runnerId: runner.id,
      runnerLabel: runner.label,
      pid: child.pid || 0,
      cwd,
      startedAt: nowLocalIso(),
      startedAtMs,
      output: "",
      killed: false,
      timedOut: false,
      child,
      lastLivePushMs: 0
    };
    this.activeRuns.set(job.id, run);

    const appendChunk = (chunk) => {
      const clean = stripAnsi(chunk.toString("utf8"));
      if (!clean) return;
      run.output = (run.output + clean).slice(-MAX_OUTPUT_CHARS);
      const now = Date.now();
      if (typeof onLive === "function" && now - run.lastLivePushMs >= 1200) {
        run.lastLivePushMs = now;
        onLive({
          step: `CLI(${runner.id}) 后台推进中`,
          detail: extractSummary(run.output, `${runner.label} 运行中 (PID ${run.pid})`).slice(0, 140),
          pid: run.pid
        });
      }
    };

    child.stdout?.on("data", appendChunk);
    child.stderr?.on("data", appendChunk);

    if (runner.stdinPrompt) {
      try {
        child.stdin?.write(`${String(job.promptText || "")}\n`);
        child.stdin?.end();
      } catch {
        // ignore closed stdin
      }
    } else {
      try {
        child.stdin?.end();
      } catch {
        // ignore
      }
    }

    const timer = setTimeout(() => {
      run.timedOut = true;
      run.output = `${run.output}\n[CliRunner] 执行超时（>${Math.round(runner.timeoutMs / 1000)}s），已自动中止\n`.slice(-MAX_OUTPUT_CHARS);
      killProcessTree(child);
    }, runner.timeoutMs);
    timer.unref();

    let finalized = false;
    const finalize = ({ exitCode, signal, spawnErr = "" }) => {
      if (finalized) return;
      finalized = true;
      clearTimeout(timer);
      this.activeRuns.delete(job.id);

      const durationMs = Date.now() - startedAtMs;
      const ok = !spawnErr && !run.killed && !run.timedOut && exitCode === 0;
      const errMsg = spawnErr
        ? `CLI 启动异常：${spawnErr}`
        : run.killed
          ? "已被用户手动中止"
          : run.timedOut
            ? `CLI 执行超时（>${Math.round(runner.timeoutMs / 1000)}s）`
            : exitCode !== 0
              ? `CLI 退出码 ${exitCode ?? "null"}${signal ? ` (${signal})` : ""}：${extractSummary(run.output, "无输出").slice(0, 180)}`
              : "";
      const summary = ok
        ? extractSummary(run.output, `${runner.label} 已执行完成（${(durationMs / 1000).toFixed(1)}s）`)
        : errMsg;

      const record = {
        jobId: job.id,
        taskId: job.taskId,
        runnerId: runner.id,
        runnerLabel: runner.label,
        status: ok ? "completed" : "failed",
        pid: run.pid,
        cwd,
        startedAt: run.startedAt,
        finishedAt: nowLocalIso(),
        exitCode: exitCode ?? null,
        durationMs,
        output: run.output,
        summary,
        error: errMsg
      };
      this.completedRuns.set(job.id, record);
      if (this.completedRuns.size > 40) {
        const firstKey = this.completedRuns.keys().next().value;
        if (firstKey) this.completedRuns.delete(firstKey);
      }

      if (typeof onFinish === "function") {
        Promise.resolve(onFinish({ ok, ...record })).catch(() => {});
      }
    };

    child.on("error", (err) => finalize({ exitCode: null, signal: null, spawnErr: err?.message || String(err) }));
    child.on("close", (code, signal) => finalize({ exitCode: code, signal }));

    return {
      ok: true,
      runnerId: runner.id,
      runnerLabel: runner.label,
      pid: run.pid,
      cwd,
      startedAt: run.startedAt
    };
  }

  killJob(jobId) {
    const jid = String(jobId || "").trim();
    const run = this.activeRuns.get(jid);
    if (!run) return { ok: false, error: "当前没有运行中的 CLI 进程" };
    run.killed = true;
    run.output = `${run.output}\n[CliRunner] 收到手动中止请求\n`.slice(-MAX_OUTPUT_CHARS);
    killProcessTree(run.child);
    return { ok: true, jobId: jid, pid: run.pid };
  }

  stopAll() {
    for (const run of this.activeRuns.values()) {
      run.killed = true;
      killProcessTree(run.child);
    }
    this.activeRuns.clear();
  }
}
