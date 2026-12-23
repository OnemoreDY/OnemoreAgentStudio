import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "./config.mjs";

export const STATUSES = ["idea", "todo", "in_progress", "waiting", "done", "paused"];
export const PRIORITIES = ["P0", "P1", "P2"];

export const STATUS_LABELS = {
  idea: "灵感池",
  todo: "待办",
  in_progress: "进行中",
  waiting: "待我收口",
  done: "已完成",
  paused: "暂缓归档"
};

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = "ValidationError";
    this.statusCode = 400;
  }
}

export class NotFoundError extends Error {
  constructor(message) {
    super(message);
    this.name = "NotFoundError";
    this.statusCode = 404;
  }
}

export class ConflictError extends Error {
  constructor(message, current) {
    super(message);
    this.name = "ConflictError";
    this.statusCode = 409;
    this.current = current;
  }
}

export function nowLocalIso(offsetHours = 8) {
  const now = new Date(Date.now() + offsetHours * 3600_000);
  const sign = offsetHours >= 0 ? "+" : "-";
  const absH = String(Math.abs(offsetHours)).padStart(2, "0");
  return `${now.toISOString().slice(0, 19)}${sign}${absH}:00`;
}

export function todayLocalDate(offsetHours = 8) {
  return nowLocalIso(offsetHours).slice(0, 10);
}

function parseJsonSafe(raw, fallback = null) {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

function shortId(prefix) {
  return `${prefix}_${crypto.randomBytes(3).toString("hex")}`;
}

export function parseWorksWindow(raw = "7d") {
  const clean = String(raw || "7d").trim().toLowerCase();
  if (clean === "1d" || clean === "3d" || clean === "7d" || clean === "30d") {
    const days = Number(clean.slice(0, -1));
    return { key: clean, type: "days", value: days, label: `最近 ${days} 天` };
  }
  const nMatch = clean.match(/^n:(\d+)$/);
  if (nMatch) {
    const n = Math.max(1, Math.min(200, Number(nMatch[1])));
    return { key: `n:${n}`, type: "count", value: n, label: `最近 ${n} 稿` };
  }
  return { key: "7d", type: "days", value: 7, label: "最近 7 天" };
}

export class StudioDB {
  constructor(dbPath, { config = null } = {}) {
    this.config = config || loadConfig();
    this.dbPath = dbPath || this.config.server.dbPath;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.validDeptIds = new Set(this.config.departments.map((d) => d.id));
    this.allowedModels = new Set(this.config.dispatch.modelOptions.map((m) => m.id));
    this.initSchema();
  }

  getModelLabel(modelId) {
    const clean = String(modelId || "").trim();
    if (!clean) return "原会话模型";
    const hit = this.config.dispatch.modelOptions.find((m) => m.id === clean);
    return hit ? hit.short || hit.label.replace("（默认）", "") : clean;
  }

  inferDepartmentId(proj = {}) {
    const explicit = String(proj.agentId || proj.agent_id || "").trim();
    if (this.validDeptIds.has(explicit)) return explicit;
    const hay = `${proj.name || ""} ${proj.category || ""} ${proj.description || ""}`.toLowerCase();
    for (const d of this.config.departments) {
      if (d.keywords?.some((kw) => kw && hay.includes(kw))) {
        return d.id;
      }
    }
    return this.config.departments[0]?.id || "product";
  }

  initSchema() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT DEFAULT '',
        agent_id TEXT DEFAULT '',
        color TEXT DEFAULT '#4CC4BC',
        workspace_path TEXT DEFAULT '',
        doc_path TEXT DEFAULT '',
        description TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'active',
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'todo',
        priority TEXT NOT NULL DEFAULT 'P1',
        due_date TEXT DEFAULT '',
        workspace_path TEXT DEFAULT '',
        doc_path TEXT DEFAULT '',
        progress_note TEXT DEFAULT '',
        last_session_id TEXT DEFAULT '',
        last_session_title TEXT DEFAULT '',
        last_session_project TEXT DEFAULT '',
        last_source TEXT DEFAULT 'manual',
        founder_reply_json TEXT DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0,
        version INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        completed_at TEXT DEFAULT '',
        FOREIGN KEY (project_id) REFERENCES projects(id)
      );

      CREATE TABLE IF NOT EXISTS checklist_items (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        text TEXT NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT,
        project_id TEXT,
        agent_id TEXT DEFAULT '',
        action TEXT NOT NULL,
        summary TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'manual',
        session_id TEXT DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS growth_accounts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        platform TEXT NOT NULL,
        group_label TEXT DEFAULT '主号',
        handle TEXT DEFAULT '',
        color TEXT DEFAULT '#4CC4BC',
        sync_label TEXT DEFAULT '已接实采',
        note TEXT DEFAULT '',
        sort_order INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS growth_snapshots (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        account_id TEXT NOT NULL,
        snapshot_date TEXT NOT NULL,
        followers_total INTEGER,
        followers_delta INTEGER,
        views_delta INTEGER DEFAULT 0,
        likes_delta INTEGER DEFAULT 0,
        favorites_delta INTEGER DEFAULT 0,
        comments_delta INTEGER DEFAULT 0,
        shares_delta INTEGER DEFAULT 0,
        driver_note TEXT DEFAULT '',
        source TEXT DEFAULT 'api',
        created_at TEXT NOT NULL,
        FOREIGN KEY (account_id) REFERENCES growth_accounts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS growth_works (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        title TEXT NOT NULL,
        short_title TEXT DEFAULT '',
        published_at TEXT NOT NULL,
        views INTEGER NOT NULL DEFAULT 0,
        likes INTEGER NOT NULL DEFAULT 0,
        favorites INTEGER NOT NULL DEFAULT 0,
        comments INTEGER NOT NULL DEFAULT 0,
        shares INTEGER NOT NULL DEFAULT 0,
        bounce_2s_pct REAL,
        stay_5s_pct REAL,
        avg_play_sec REAL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cron_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        routine_key TEXT NOT NULL,
        routine_label TEXT NOT NULL,
        run_date TEXT NOT NULL,
        run_hour REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'ok',
        summary TEXT DEFAULT '',
        details_json TEXT DEFAULT '{}',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ceo_dispatches (
        id TEXT PRIMARY KEY,
        agent_id TEXT NOT NULL,
        agent_name TEXT DEFAULT '',
        playbook TEXT DEFAULT '',
        title TEXT NOT NULL,
        priority TEXT DEFAULT 'P2',
        status TEXT NOT NULL DEFAULT 'verified',
        model TEXT DEFAULT '',
        result_summary TEXT DEFAULT '',
        conversation_id TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ceo_escalations (
        id TEXT PRIMARY KEY,
        task_id TEXT DEFAULT '',
        from_agent TEXT NOT NULL,
        severity TEXT DEFAULT 'P1',
        title TEXT NOT NULL,
        summary TEXT DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending_ceo',
        decision_summary TEXT DEFAULT '',
        recommended_a TEXT DEFAULT '',
        alternative_b TEXT DEFAULT '',
        ceo_model TEXT DEFAULT '',
        source_conversation_id TEXT DEFAULT '',
        created_at TEXT NOT NULL,
        resolved_at TEXT DEFAULT ''
      );

      CREATE TABLE IF NOT EXISTS dispatch_queue (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL,
        task_title TEXT NOT NULL DEFAULT '',
        project_id TEXT NOT NULL DEFAULT '',
        project_name TEXT NOT NULL DEFAULT '',
        agent_id TEXT NOT NULL DEFAULT '',
        choice TEXT NOT NULL DEFAULT 'A',
        plan_text TEXT NOT NULL DEFAULT '',
        prompt_text TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'new_session',
        target_session_id TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT '',
        workspace_path TEXT NOT NULL DEFAULT '',
        doc_path TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'queued',
        conversation_id TEXT NOT NULL DEFAULT '',
        conversation_title TEXT NOT NULL DEFAULT '',
        claimed_by TEXT NOT NULL DEFAULT '',
        claimed_at TEXT NOT NULL DEFAULT '',
        dispatched_at TEXT NOT NULL DEFAULT '',
        error TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, sort_order);
      CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id, status);
      CREATE INDEX IF NOT EXISTS idx_logs_task ON activity_logs(task_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_growth_snap ON growth_snapshots(account_id, snapshot_date DESC);
      CREATE INDEX IF NOT EXISTS idx_growth_works ON growth_works(published_at DESC);
      CREATE INDEX IF NOT EXISTS idx_dq_status ON dispatch_queue(status, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_dq_task ON dispatch_queue(task_id, created_at DESC);
    `);

    const initMeta = this.db.prepare("INSERT OR IGNORE INTO meta(key, value) VALUES (?, ?)");
    initMeta.run("revision", "1");
    initMeta.run("next_task_seq", "1");
    initMeta.run("dispatch_auto_enabled", this.config.dispatch.autoEnabled ? "1" : "0");
    initMeta.run("dispatch_default_model", this.config.dispatch.defaultModel);
  }

  close() {
    this.db.close();
  }

  withTx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const res = fn();
      this.db.exec("COMMIT");
      return res;
    } catch (err) {
      try {
        this.db.exec("ROLLBACK");
      } catch {
        // ignore rollback failure
      }
      throw err;
    }
  }

  getMeta(key, fallback = "") {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
    return row ? row.value : fallback;
  }

  setMeta(key, value) {
    this.db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES (?, ?)").run(key, String(value));
  }

  getMetaJson(key, fallback = null) {
    const raw = this.getMeta(key, "");
    return parseJsonSafe(raw, fallback);
  }

  setMetaJson(key, obj) {
    this.setMeta(key, JSON.stringify(obj));
  }

  getRevision() {
    return Number(this.getMeta("revision", "1")) || 1;
  }

  #bumpRevision() {
    const next = this.getRevision() + 1;
    this.setMeta("revision", String(next));
    return next;
  }

  #nextTaskId() {
    let seq = Number(this.getMeta("next_task_seq", "1")) || 1;
    while (this.db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(`T-${String(seq).padStart(3, "0")}`)) {
      seq += 1;
    }
    this.setMeta("next_task_seq", String(seq + 1));
    return `T-${String(seq).padStart(3, "0")}`;
  }

  #appendLog({ taskId = null, projectId = null, agentId = "", action, summary, source = "manual", sessionId = "" }) {
    let resolvedAgent = String(agentId || "").trim();
    if (!resolvedAgent && projectId) {
      const pr = this.db.prepare("SELECT id, name, category, agent_id FROM projects WHERE id = ?").get(projectId);
      if (pr) resolvedAgent = this.inferDepartmentId(pr);
    }
    this.db
      .prepare(
        `INSERT INTO activity_logs(task_id, project_id, agent_id, action, summary, source, session_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(taskId || null, projectId || null, resolvedAgent, action, summary, source, sessionId || "", nowLocalIso());
  }

  #mapProject(r) {
    if (!r) return null;
    const agentId = this.inferDepartmentId(r);
    return {
      id: r.id,
      name: r.name,
      category: r.category || "",
      agentId,
      color: r.color || "#4CC4BC",
      workspacePath: r.workspace_path || "",
      docPath: r.doc_path || "",
      description: r.description || "",
      status: r.status || "active",
      sortOrder: r.sort_order ?? 0,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  #mapTask(r, checklist = [], project = null) {
    if (!r) return null;
    return {
      id: r.id,
      projectId: r.project_id,
      projectName: project?.name || "",
      projectColor: project?.color || "#4CC4BC",
      projectCategory: project?.category || "",
      agentId: project?.agentId || this.config.departments[0]?.id || "product",
      title: r.title,
      description: r.description || "",
      status: r.status,
      priority: r.priority || "P1",
      dueDate: r.due_date || "",
      workspacePath: r.workspace_path || "",
      docPath: r.doc_path || "",
      effectiveWorkspacePath: r.workspace_path || project?.workspacePath || "",
      effectiveDocPath: r.doc_path || project?.docPath || "",
      progressNote: r.progress_note || "",
      lastSessionId: r.last_session_id || "",
      lastSessionTitle: r.last_session_title || "",
      lastSessionProject: r.last_session_project || "",
      lastSource: r.last_source || "manual",
      founderReply: parseJsonSafe(r.founder_reply_json, null),
      sortOrder: r.sort_order ?? 0,
      version: r.version ?? 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      completedAt: r.completed_at || "",
      checklist
    };
  }

  #mapDispatchJob(r) {
    if (!r) return null;
    const mode = r.mode || "new_session";
    const rawModel = r.model || "";
    return {
      id: r.id,
      taskId: r.task_id,
      taskTitle: r.task_title || "",
      projectId: r.project_id || "",
      projectName: r.project_name || "",
      agentId: r.agent_id || "",
      choice: r.choice || "A",
      planText: r.plan_text || "",
      promptText: r.prompt_text || "",
      mode,
      runnerId: mode === "cli_runner" ? rawModel.replace(/^cli:/, "") : "",
      targetSessionId: r.target_session_id || "",
      model: mode === "reuse_session" ? "" : rawModel || this.config.dispatch.defaultModel,
      workspacePath: r.workspace_path || "",
      docPath: r.doc_path || "",
      status: r.status || "queued",
      conversationId: r.conversation_id || "",
      conversationTitle: r.conversation_title || "",
      claimedBy: r.claimed_by || "",
      claimedAt: r.claimed_at || "",
      dispatchedAt: r.dispatched_at || "",
      error: r.error || "",
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  // ==================== 项目与任务 CRUD ====================

  listProjects() {
    const rows = this.db.prepare("SELECT * FROM projects ORDER BY sort_order ASC, created_at ASC").all();
    return rows.map((r) => this.#mapProject(r));
  }

  createProject(input = {}, { source = "manual", sessionId = "" } = {}) {
    const name = String(input.name || "").trim();
    if (!name) throw new ValidationError("项目名称不能为空");
    const id = String(input.id || input.projectId || shortId("proj")).trim();
    if (this.db.prepare("SELECT 1 FROM projects WHERE id = ?").get(id)) {
      throw new ValidationError(`项目 ID 已存在：${id}`);
    }
    const agentId = this.inferDepartmentId(input);
    const now = nowLocalIso();
    const maxSort = this.db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM projects").get().m;

    return this.withTx(() => {
      this.db
        .prepare(
          `INSERT INTO projects(id, name, category, agent_id, color, workspace_path, doc_path, description, status, sort_order, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
        )
        .run(
          id,
          name,
          String(input.category || "").trim(),
          agentId,
          String(input.color || "#4CC4BC").trim(),
          String(input.workspacePath || "").trim(),
          String(input.docPath || "").trim(),
          String(input.description || "").trim(),
          maxSort + 1,
          now,
          now
        );
      this.#appendLog({
        projectId: id,
        agentId,
        action: "create_project",
        summary: `新建项目：${name}`,
        source,
        sessionId
      });
      const revision = this.#bumpRevision();
      const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id);
      return { project: this.#mapProject(row), revision };
    });
  }

  updateProject(projectId, patch = {}, { source = "manual", sessionId = "" } = {}) {
    const pid = String(projectId || "").trim();
    const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(pid);
    if (!row) throw new NotFoundError(`未找到项目 ${pid}`);
    const now = nowLocalIso();

    const nextName = patch.name !== undefined ? String(patch.name).trim() || row.name : row.name;
    const nextCat = patch.category !== undefined ? String(patch.category).trim() : row.category;
    const nextAgent =
      patch.agentId !== undefined && this.validDeptIds.has(String(patch.agentId).trim())
        ? String(patch.agentId).trim()
        : row.agent_id || this.inferDepartmentId({ ...row, name: nextName, category: nextCat });
    const nextColor = patch.color !== undefined ? String(patch.color).trim() || row.color : row.color;
    const nextWs = patch.workspacePath !== undefined ? String(patch.workspacePath).trim() : row.workspace_path;
    const nextDoc = patch.docPath !== undefined ? String(patch.docPath).trim() : row.doc_path;
    const nextDesc = patch.description !== undefined ? String(patch.description).trim() : row.description;
    const nextStatus = patch.status === "archived" || patch.status === "active" ? patch.status : row.status;

    return this.withTx(() => {
      this.db
        .prepare(
          `UPDATE projects SET name=?, category=?, agent_id=?, color=?, workspace_path=?, doc_path=?, description=?, status=?, updated_at=? WHERE id=?`
        )
        .run(nextName, nextCat, nextAgent, nextColor, nextWs, nextDoc, nextDesc, nextStatus, now, pid);
      this.#appendLog({
        projectId: pid,
        agentId: nextAgent,
        action: "update_project",
        summary: `更新项目：${nextName}`,
        source,
        sessionId
      });
      const revision = this.#bumpRevision();
      return { project: this.#mapProject(this.db.prepare("SELECT * FROM projects WHERE id = ?").get(pid)), revision };
    });
  }

  getBoardData() {
    const projects = this.listProjects();
    const projMap = new Map(projects.map((p) => [p.id, p]));
    const taskRows = this.db.prepare("SELECT * FROM tasks ORDER BY sort_order ASC, updated_at DESC").all();
    const chkRows = this.db.prepare("SELECT * FROM checklist_items ORDER BY sort_order ASC, created_at ASC").all();
    const chkMap = new Map();
    for (const c of chkRows) {
      if (!chkMap.has(c.task_id)) chkMap.set(c.task_id, []);
      chkMap.get(c.task_id).push({
        id: c.id,
        taskId: c.task_id,
        text: c.text,
        done: Boolean(c.done),
        sortOrder: c.sort_order ?? 0,
        createdAt: c.created_at,
        updatedAt: c.updated_at
      });
    }
    const tasks = taskRows.map((r) => this.#mapTask(r, chkMap.get(r.id) || [], projMap.get(r.project_id)));
    return {
      brand: this.config.brand,
      departments: this.config.departments,
      projects,
      tasks,
      revision: this.getRevision(),
      generatedAt: nowLocalIso()
    };
  }

  listTasks({ projectId = "", status = "", priority = "", query = "" } = {}) {
    const board = this.getBoardData();
    const q = String(query || "").trim().toLowerCase();
    return board.tasks.filter((t) => {
      if (projectId && t.projectId !== projectId) return false;
      if (status && t.status !== status) return false;
      if (priority && t.priority !== priority) return false;
      if (q) {
        const hay = `${t.id} ${t.title} ${t.description} ${t.progressNote} ${t.projectName} ${t.lastSessionTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  getTaskDetail(taskId) {
    const tid = String(taskId || "").trim();
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid);
    if (!row) return null;
    const proj = this.#mapProject(this.db.prepare("SELECT * FROM projects WHERE id = ?").get(row.project_id));
    const checklist = this.db
      .prepare("SELECT * FROM checklist_items WHERE task_id = ? ORDER BY sort_order ASC, created_at ASC")
      .all(tid)
      .map((c) => ({
        id: c.id,
        taskId: c.task_id,
        text: c.text,
        done: Boolean(c.done),
        sortOrder: c.sort_order ?? 0,
        createdAt: c.created_at,
        updatedAt: c.updated_at
      }));
    const logs = this.db
      .prepare("SELECT * FROM activity_logs WHERE task_id = ? ORDER BY id DESC LIMIT 40")
      .all(tid)
      .map((l) => ({
        id: l.id,
        taskId: l.task_id,
        projectId: l.project_id,
        agentId: l.agent_id || "",
        action: l.action,
        summary: l.summary,
        source: l.source,
        sessionId: l.session_id || "",
        createdAt: l.created_at
      }));
    return { ...this.#mapTask(row, checklist, proj), logs };
  }

  createTask(input = {}, { source = "manual", sessionId = "", sessionTitle = "", sessionProject = "" } = {}) {
    const projectId = String(input.projectId || "").trim();
    const title = String(input.title || "").trim();
    if (!projectId) throw new ValidationError("projectId 不能为空");
    if (!title) throw new ValidationError("任务标题不能为空");
    const projRow = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId);
    if (!projRow) throw new NotFoundError(`未找到项目 ${projectId}`);
    const proj = this.#mapProject(projRow);

    const status = STATUSES.includes(input.status) ? input.status : "todo";
    const priority = PRIORITIES.includes(input.priority) ? input.priority : "P1";
    const now = nowLocalIso();
    const sid = String(input.sessionId || sessionId || "").trim();
    const stitle = String(input.sessionTitle || sessionTitle || "").trim();
    const sproj = String(input.sessionProject || sessionProject || "").trim();

    return this.withTx(() => {
      const id = String(input.id || "").trim() || this.#nextTaskId();
      const maxSort = this.db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM tasks WHERE status = ?").get(status).m;
      const completedAt = status === "done" ? now : "";
      this.db
        .prepare(
          `INSERT INTO tasks(
            id, project_id, title, description, status, priority, due_date,
            workspace_path, doc_path, progress_note, last_session_id, last_session_title,
            last_session_project, last_source, sort_order, version, created_at, updated_at, completed_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
        )
        .run(
          id,
          projectId,
          title,
          String(input.description || "").trim(),
          status,
          priority,
          String(input.dueDate || "").trim(),
          String(input.workspacePath || "").trim(),
          String(input.docPath || "").trim(),
          String(input.progressNote || "").trim(),
          sid,
          stitle,
          sproj,
          source,
          maxSort + 1,
          now,
          now,
          completedAt
        );

      const items = Array.isArray(input.checklist) ? input.checklist : [];
      const insChk = this.db.prepare(
        "INSERT INTO checklist_items(id, task_id, text, done, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      );
      items.forEach((item, idx) => {
        const text = typeof item === "string" ? item.trim() : String(item?.text || "").trim();
        const done = typeof item === "object" && item?.done ? 1 : 0;
        if (text) insChk.run(shortId("chk"), id, text, done, idx, now, now);
      });

      this.#appendLog({
        taskId: id,
        projectId,
        agentId: proj.agentId,
        action: "create_task",
        summary: `创建任务 [${STATUS_LABELS[status]}]：${title}`,
        source,
        sessionId: sid
      });
      const revision = this.#bumpRevision();
      return { task: this.getTaskDetail(id), revision };
    });
  }

  updateTask(taskId, patch = {}, { source = "manual", sessionId = "", sessionTitle = "", sessionProject = "" } = {}) {
    const tid = String(taskId || "").trim();
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid);
    if (!row) throw new NotFoundError(`未找到任务 ${tid}`);

    if (patch.version !== undefined && Number(patch.version) !== row.version) {
      throw new ConflictError(`任务 ${tid} 已被其他客户端修改，请刷新后重试`, this.getTaskDetail(tid));
    }

    const nextProjectId = patch.projectId !== undefined ? String(patch.projectId).trim() : row.project_id;
    const projRow = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(nextProjectId);
    if (!projRow) throw new NotFoundError(`未找到项目 ${nextProjectId}`);
    const proj = this.#mapProject(projRow);

    const nextStatus = patch.status !== undefined && STATUSES.includes(patch.status) ? patch.status : row.status;
    const nextPriority = patch.priority !== undefined && PRIORITIES.includes(patch.priority) ? patch.priority : row.priority;
    const nextTitle = patch.title !== undefined ? String(patch.title).trim() || row.title : row.title;
    const nextDesc = patch.description !== undefined ? String(patch.description).trim() : row.description;
    const nextDue = patch.dueDate !== undefined ? String(patch.dueDate).trim() : row.due_date;
    const nextWs = patch.workspacePath !== undefined ? String(patch.workspacePath).trim() : row.workspace_path;
    const nextDoc = patch.docPath !== undefined ? String(patch.docPath).trim() : row.doc_path;
    const nextNote = patch.progressNote !== undefined ? String(patch.progressNote).trim() : row.progress_note;
    const sid = String(patch.sessionId || sessionId || "").trim();
    const nextSid = sid || row.last_session_id;
    const nextSTitle = String(patch.sessionTitle || sessionTitle || "").trim() || (sid && sid !== row.last_session_id ? "" : row.last_session_title);
    const nextSProj = String(patch.sessionProject || sessionProject || "").trim() || (sid && sid !== row.last_session_id ? "" : row.last_session_project);
    const now = nowLocalIso();
    const completedAt = nextStatus === "done" ? row.completed_at || now : nextStatus === "in_progress" ? "" : row.completed_at;

    return this.withTx(() => {
      this.db
        .prepare(
          `UPDATE tasks SET
            project_id=?, title=?, description=?, status=?, priority=?, due_date=?,
            workspace_path=?, doc_path=?, progress_note=?, last_session_id=?,
            last_session_title=?, last_session_project=?, last_source=?,
            version=version+1, updated_at=?, completed_at=?
           WHERE id=?`
        )
        .run(
          nextProjectId,
          nextTitle,
          nextDesc,
          nextStatus,
          nextPriority,
          nextDue,
          nextWs,
          nextDoc,
          nextNote,
          nextSid,
          nextSTitle,
          nextSProj,
          source,
          now,
          completedAt,
          tid
        );

      const parts = [];
      if (nextStatus !== row.status) parts.push(`状态 ${STATUS_LABELS[row.status]} → ${STATUS_LABELS[nextStatus]}`);
      if (patch.progressNote !== undefined && nextNote !== row.progress_note) parts.push(`进展：${nextNote.slice(0, 140)}`);
      if (!parts.length) parts.push(`更新任务：${nextTitle}`);

      this.#appendLog({
        taskId: tid,
        projectId: nextProjectId,
        agentId: proj.agentId,
        action: nextStatus !== row.status ? "change_status" : "update_task",
        summary: parts.join("；"),
        source,
        sessionId: nextSid
      });
      const revision = this.#bumpRevision();
      return { task: this.getTaskDetail(tid), revision };
    });
  }

  logProgress(taskId, { note = "", status = "", source = "manual", sessionId = "", sessionTitle = "", sessionProject = "" } = {}) {
    const tid = String(taskId || "").trim();
    const cleanNote = String(note || "").trim();
    if (!cleanNote) throw new ValidationError("进展内容不能为空");
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid);
    if (!row) throw new NotFoundError(`未找到任务 ${tid}`);
    const proj = this.#mapProject(this.db.prepare("SELECT * FROM projects WHERE id = ?").get(row.project_id));
    const nextStatus = status && STATUSES.includes(status) ? status : row.status;
    const now = nowLocalIso();
    const sid = String(sessionId || "").trim() || row.last_session_id;
    const stitle = String(sessionTitle || "").trim() || row.last_session_title;
    const sproj = String(sessionProject || "").trim() || row.last_session_project;
    const completedAt = nextStatus === "done" ? row.completed_at || now : nextStatus === "in_progress" ? "" : row.completed_at;

    return this.withTx(() => {
      this.db
        .prepare(
          `UPDATE tasks SET status=?, progress_note=?, last_session_id=?, last_session_title=?, last_session_project=?, last_source=?, version=version+1, updated_at=?, completed_at=? WHERE id=?`
        )
        .run(nextStatus, cleanNote, sid, stitle, sproj, source, now, completedAt, tid);
      const prefix = nextStatus !== row.status ? `[${STATUS_LABELS[row.status]} → ${STATUS_LABELS[nextStatus]}] ` : "";
      this.#appendLog({
        taskId: tid,
        projectId: row.project_id,
        agentId: proj?.agentId || "",
        action: "log_progress",
        summary: `${prefix}${cleanNote}`,
        source,
        sessionId: sid
      });
      const revision = this.#bumpRevision();
      return { task: this.getTaskDetail(tid), revision };
    });
  }

  manageChecklist(taskId, { action, itemId = "", text = "", done, items = [], source = "manual", sessionId = "" } = {}) {
    const tid = String(taskId || "").trim();
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid);
    if (!row) throw new NotFoundError(`未找到任务 ${tid}`);
    const proj = this.#mapProject(this.db.prepare("SELECT * FROM projects WHERE id = ?").get(row.project_id));
    const now = nowLocalIso();

    return this.withTx(() => {
      if (action === "add") {
        const cleanText = String(text || "").trim();
        if (!cleanText) throw new ValidationError("子步骤文本不能为空");
        const maxSort = this.db.prepare("SELECT COALESCE(MAX(sort_order), -1) AS m FROM checklist_items WHERE task_id = ?").get(tid).m;
        this.db
          .prepare("INSERT INTO checklist_items(id, task_id, text, done, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
          .run(shortId("chk"), tid, cleanText, done ? 1 : 0, maxSort + 1, now, now);
      } else if (action === "toggle") {
        const cur = this.db.prepare("SELECT * FROM checklist_items WHERE id = ? AND task_id = ?").get(itemId, tid);
        if (!cur) throw new NotFoundError(`未找到子步骤 ${itemId}`);
        const nextDone = typeof done === "boolean" ? (done ? 1 : 0) : cur.done ? 0 : 1;
        this.db.prepare("UPDATE checklist_items SET done = ?, updated_at = ? WHERE id = ?").run(nextDone, now, itemId);
      } else if (action === "update") {
        const cur = this.db.prepare("SELECT * FROM checklist_items WHERE id = ? AND task_id = ?").get(itemId, tid);
        if (!cur) throw new NotFoundError(`未找到子步骤 ${itemId}`);
        const nextText = text ? String(text).trim() : cur.text;
        const nextDone = typeof done === "boolean" ? (done ? 1 : 0) : cur.done;
        this.db.prepare("UPDATE checklist_items SET text = ?, done = ?, updated_at = ? WHERE id = ?").run(nextText, nextDone, now, itemId);
      } else if (action === "remove") {
        this.db.prepare("DELETE FROM checklist_items WHERE id = ? AND task_id = ?").run(itemId, tid);
      } else if (action === "replace") {
        this.db.prepare("DELETE FROM checklist_items WHERE task_id = ?").run(tid);
        const ins = this.db.prepare(
          "INSERT INTO checklist_items(id, task_id, text, done, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
        );
        (Array.isArray(items) ? items : []).forEach((it, idx) => {
          const t = typeof it === "string" ? it.trim() : String(it?.text || "").trim();
          const d = typeof it === "object" && it?.done ? 1 : 0;
          if (t) ins.run(shortId("chk"), tid, t, d, idx, now, now);
        });
      } else {
        throw new ValidationError(`不支持的 checklist 操作：${action}`);
      }
      this.db.prepare("UPDATE tasks SET version = version + 1, updated_at = ? WHERE id = ?").run(now, tid);
      this.#appendLog({
        taskId: tid,
        projectId: row.project_id,
        agentId: proj?.agentId || "",
        action: "checklist",
        summary: `更新子步骤（${action}）`,
        source,
        sessionId
      });
      const revision = this.#bumpRevision();
      return { task: this.getTaskDetail(tid), revision };
    });
  }

  deleteTask(taskId) {
    const tid = String(taskId || "").trim();
    const row = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid);
    if (!row) throw new NotFoundError(`未找到任务 ${tid}`);
    return this.withTx(() => {
      this.db.prepare("DELETE FROM tasks WHERE id = ?").run(tid);
      this.#appendLog({ taskId: tid, projectId: row.project_id, action: "delete_task", summary: `删除任务：${row.title}` });
      const revision = this.#bumpRevision();
      return { ok: true, deletedId: tid, revision };
    });
  }

  reorderTasks(status, orderedIds = []) {
    if (!STATUSES.includes(status)) throw new ValidationError(`无效状态：${status}`);
    const now = nowLocalIso();
    return this.withTx(() => {
      const upd = this.db.prepare("UPDATE tasks SET status = ?, sort_order = ?, updated_at = ? WHERE id = ?");
      orderedIds.forEach((id, idx) => upd.run(status, idx, now, String(id)));
      const revision = this.#bumpRevision();
      return { ok: true, revision };
    });
  }

  getOverview() {
    const board = this.getBoardData();
    const today = todayLocalDate();
    const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const t of board.tasks) counts[t.status] = (counts[t.status] || 0) + 1;
    const waiting = board.tasks.filter((t) => t.status === "waiting");
    const inProgress = board.tasks.filter((t) => t.status === "in_progress");
    const dueTodayOrOverdue = board.tasks.filter(
      (t) => t.dueDate && t.status !== "done" && t.status !== "paused" && t.dueDate.slice(0, 10) <= today
    );
    return {
      brand: this.config.brand,
      counts,
      totalTasks: board.tasks.length,
      waiting,
      inProgress,
      dueTodayOrOverdue,
      projects: board.projects,
      revision: board.revision,
      generatedAt: nowLocalIso()
    };
  }

  // ==================== 增长数据中心（通用插件接口 + 可切换作品口径） ====================

  upsertGrowthAccount(acct = {}) {
    const id = String(acct.id || "").trim();
    if (!id) throw new ValidationError("account id 不能为空");
    this.db
      .prepare(
        `INSERT INTO growth_accounts(id, name, platform, group_label, handle, color, sync_label, note, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, platform=excluded.platform, group_label=excluded.group_label,
           handle=excluded.handle, color=excluded.color, sync_label=excluded.sync_label,
           note=excluded.note, sort_order=excluded.sort_order`
      )
      .run(
        id,
        String(acct.name || id),
        String(acct.platform || "custom"),
        String(acct.groupLabel || "主号"),
        String(acct.handle || ""),
        String(acct.color || "#4CC4BC"),
        String(acct.syncLabel || "已接实采"),
        String(acct.note || ""),
        Number(acct.sortOrder ?? 0)
      );
    return { ok: true, revision: this.#bumpRevision() };
  }

  upsertGrowthSnapshot(snap = {}) {
    const accountId = String(snap.accountId || "").trim();
    const date = String(snap.snapshotDate || todayLocalDate()).slice(0, 10);
    if (!accountId) throw new ValidationError("accountId 不能为空");
    this.db
      .prepare("DELETE FROM growth_snapshots WHERE account_id = ? AND snapshot_date = ? AND source = ?")
      .run(accountId, date, String(snap.source || "api"));
    this.db
      .prepare(
        `INSERT INTO growth_snapshots(
          account_id, snapshot_date, followers_total, followers_delta, views_delta,
          likes_delta, favorites_delta, comments_delta, shares_delta, driver_note, source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        accountId,
        date,
        snap.followersTotal ?? null,
        snap.followersDelta ?? null,
        Number(snap.viewsDelta || 0),
        Number(snap.likesDelta || 0),
        Number(snap.favoritesDelta || 0),
        Number(snap.commentsDelta || 0),
        Number(snap.sharesDelta || 0),
        String(snap.driverNote || ""),
        String(snap.source || "api"),
        nowLocalIso()
      );
    return { ok: true, revision: this.#bumpRevision() };
  }

  upsertGrowthWork(work = {}) {
    const id = String(work.id || shortId("wk")).trim();
    const accountId = String(work.accountId || "main").trim();
    const title = String(work.title || "").trim();
    if (!title) throw new ValidationError("作品标题不能为空");
    this.db
      .prepare(
        `INSERT INTO growth_works(
          id, account_id, title, short_title, published_at, views, likes, favorites,
          comments, shares, bounce_2s_pct, stay_5s_pct, avg_play_sec, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title=excluded.title, short_title=excluded.short_title, published_at=excluded.published_at,
          views=excluded.views, likes=excluded.likes, favorites=excluded.favorites,
          comments=excluded.comments, shares=excluded.shares, bounce_2s_pct=excluded.bounce_2s_pct,
          stay_5s_pct=excluded.stay_5s_pct, avg_play_sec=excluded.avg_play_sec, updated_at=excluded.updated_at`
      )
      .run(
        id,
        accountId,
        title,
        String(work.shortTitle || title.slice(0, 18)),
        String(work.publishedAt || nowLocalIso().slice(0, 16).replace("T", " ")),
        Number(work.views || 0),
        Number(work.likes || 0),
        Number(work.favorites || 0),
        Number(work.comments || 0),
        Number(work.shares || 0),
        work.bounce2sPct ?? null,
        work.stay5sPct ?? null,
        work.avgPlaySec ?? null,
        nowLocalIso()
      );
    return { ok: true, id, revision: this.#bumpRevision() };
  }

  getGrowthMetricsPayload({ rangeDays = 14, worksWindow = "7d" } = {}) {
    const days = Math.max(7, Math.min(30, Number(rangeDays) || 14));
    const win = parseWorksWindow(worksWindow);
    const todayStr = todayLocalDate();
    const todayMs = Date.parse(`${todayStr}T00:00:00+08:00`);
    const dateList = [];
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(todayMs - i * 86400_000 + 8 * 3600_000);
      dateList.push(d.toISOString().slice(0, 10));
    }

    const accountsRaw = this.db.prepare("SELECT * FROM growth_accounts ORDER BY sort_order ASC, id ASC").all();
    const snaps = this.db
      .prepare("SELECT * FROM growth_snapshots WHERE snapshot_date >= ? ORDER BY snapshot_date ASC, id ASC")
      .all(dateList[0]);

    const byAcctDate = new Map();
    for (const s of snaps) {
      byAcctDate.set(`${s.account_id}|${s.snapshot_date}`, s);
    }

    const accounts = accountsRaw.map((a) => {
      const latestTot = this.db
        .prepare("SELECT followers_total, snapshot_date FROM growth_snapshots WHERE account_id = ? AND followers_total IS NOT NULL ORDER BY snapshot_date DESC, id DESC LIMIT 1")
        .get(a.id);
      let hasDelta = false;
      let deltaSum = 0;
      let latestNote = a.note || "";
      for (const dt of dateList) {
        const rec = byAcctDate.get(`${a.id}|${dt}`);
        if (rec) {
          if (rec.followers_delta !== null && rec.followers_delta !== undefined) {
            hasDelta = true;
            deltaSum += Number(rec.followers_delta);
          }
          if (rec.driver_note) latestNote = rec.driver_note;
        }
      }
      return {
        id: a.id,
        name: a.name,
        platform: a.platform,
        groupLabel: a.group_label || "主号",
        handle: a.handle || "",
        color: a.color || "#4CC4BC",
        followersTotal: latestTot ? Number(latestTot.followers_total) : null,
        followersDelta: hasDelta ? deltaSum : null,
        syncLabel: a.sync_label || (latestTot ? "已接实时总粉" : "基线建立中"),
        note: latestNote
      };
    });

    const totalFollowersSum = accounts.reduce((s, a) => s + (typeof a.followersTotal === "number" ? a.followersTotal : 0), 0);
    const totalDeltaSum = accounts.reduce((s, a) => s + (typeof a.followersDelta === "number" ? a.followersDelta : 0), 0);
    const accountsWithTotalCount = accounts.filter((a) => typeof a.followersTotal === "number").length;
    const accountsWithDeltaCount = accounts.filter((a) => typeof a.followersDelta === "number").length;

    const dailySeries = dateList.map((dt) => {
      let total = 0;
      const drivers = [];
      for (const a of accountsRaw) {
        const rec = byAcctDate.get(`${a.id}|${dt}`);
        if (!rec) continue;
        total += Number(rec.followers_delta || 0);
        if (rec.driver_note && !drivers.includes(rec.driver_note)) drivers.push(rec.driver_note);
      }
      return {
        date: dt,
        day: dt.slice(5).replace("-", "/"),
        total,
        driver: drivers.join(" · ") || "当日无显著波动"
      };
    });

    const allWorks = this.db
      .prepare("SELECT * FROM growth_works ORDER BY published_at DESC LIMIT 200")
      .all()
      .map((w) => ({
        id: w.id,
        accountId: w.account_id,
        title: w.title,
        shortTitle: w.short_title || w.title.slice(0, 18),
        publishedAt: w.published_at,
        views: Number(w.views || 0),
        likes: Number(w.likes || 0),
        favorites: Number(w.favorites || 0),
        comments: Number(w.comments || 0),
        shares: Number(w.shares || 0),
        bounce2sPct: w.bounce_2s_pct === null || w.bounce_2s_pct === undefined ? null : Number(w.bounce_2s_pct),
        stay5sPct: w.stay_5s_pct === null || w.stay_5s_pct === undefined ? null : Number(w.stay_5s_pct),
        avgPlaySec: w.avg_play_sec === null || w.avg_play_sec === undefined ? null : Number(w.avg_play_sec)
      }));

    let works = allWorks;
    if (win.type === "days") {
      const cutoffDate = new Date(todayMs - (win.value - 1) * 86400_000 + 8 * 3600_000).toISOString().slice(0, 10);
      works = allWorks.filter((w) => String(w.publishedAt || "").slice(0, 10) >= cutoffDate);
    } else {
      works = allWorks.slice(0, win.value);
    }

    const sumViews = works.reduce((s, w) => s + w.views, 0);
    const sumLikes = works.reduce((s, w) => s + w.likes, 0);
    const sumFavs = works.reduce((s, w) => s + w.favorites, 0);
    const sumComments = works.reduce((s, w) => s + w.comments, 0);
    const sumShares = works.reduce((s, w) => s + w.shares, 0);
    const validBounce = works.filter((w) => typeof w.bounce2sPct === "number");
    const validStay5s = works.filter((w) => typeof w.stay5sPct === "number");
    const avgStay2sPct = validBounce.length
      ? Number((100 - validBounce.reduce((s, w) => s + w.bounce2sPct, 0) / validBounce.length).toFixed(1))
      : null;
    const avgStay5sPct = validStay5s.length
      ? Number((validStay5s.reduce((s, w) => s + w.stay5sPct, 0) / validStay5s.length).toFixed(1))
      : null;

    return {
      generatedAt: nowLocalIso(),
      rangeDays: days,
      worksWindow: win,
      totalAccountsCount: accounts.length,
      accountsWithTotalCount,
      accountsWithDeltaCount,
      totalFollowersSum,
      totalDeltaSum,
      coverageNote: `总粉统计覆盖 ${accountsWithTotalCount}/${accounts.length} 个已接总粉账号；净增统计覆盖 ${accountsWithDeltaCount}/${accounts.length} 个已产生日差账号`,
      accounts,
      dailySeries,
      works,
      worksTotalInDb: allWorks.length,
      worksSummary: {
        count: works.length,
        views: sumViews,
        likes: sumLikes,
        favorites: sumFavs,
        comments: sumComments,
        shares: sumShares,
        avgStay2sPct,
        avgStay5sPct,
        likeFavRatePct: sumViews > 0 ? Number((((sumLikes + sumFavs) / sumViews) * 100).toFixed(2)) : null,
        commentRatePct: sumViews > 0 ? Number(((sumComments / sumViews) * 100).toFixed(2)) : null,
        shareRatePct: sumViews > 0 ? Number(((sumShares / sumViews) * 100).toFixed(2)) : null
      }
    };
  }

  // ==================== CEO 巡检 / 自愈 / 裁决 / 拍板自动派工队列 ====================

  recordCronRun({ routineKey, routineLabel, status = "ok", summary = "", details = {} }) {
    const now = nowLocalIso();
    const runDate = now.slice(0, 10);
    const runHour = Number(now.slice(11, 13)) + Number(now.slice(14, 16)) / 60;
    this.db
      .prepare(
        "INSERT INTO cron_runs(routine_key, routine_label, run_date, run_hour, status, summary, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      )
      .run(routineKey, routineLabel, runDate, runHour, status, summary, JSON.stringify(details || {}), now);
    return { ok: true, revision: this.#bumpRevision() };
  }

  recordCeoDispatch(input = {}) {
    const id = String(input.id || shortId("disp")).trim();
    const agentId = this.validDeptIds.has(input.agentId) ? input.agentId : this.config.departments[0]?.id || "knowledge";
    const dept = this.config.departments.find((d) => d.id === agentId);
    const title = String(input.title || "").trim();
    if (!title) throw new ValidationError("自愈派工标题不能为空");
    const status = ["dispatched", "verified", "failed", "escalated_p0"].includes(input.status) ? input.status : "verified";
    const now = nowLocalIso();
    return this.withTx(() => {
      this.db
        .prepare(
          `INSERT INTO ceo_dispatches(id, agent_id, agent_name, playbook, title, priority, status, model, result_summary, conversation_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             status=excluded.status, result_summary=excluded.result_summary, model=excluded.model, updated_at=excluded.updated_at`
        )
        .run(
          id,
          agentId,
          dept?.name || agentId,
          String(input.playbook || ""),
          title,
          PRIORITIES.includes(input.priority) ? input.priority : "P2",
          status,
          String(input.model || ""),
          String(input.resultSummary || ""),
          String(input.conversationId || ""),
          now,
          now
        );
      this.#appendLog({
        agentId,
        action: "ceo_dispatch",
        summary: `[自愈·${status}] ${title}`,
        source: "ceo"
      });
      const revision = this.#bumpRevision();
      return { ok: true, id, revision };
    });
  }

  recordEscalation(input = {}) {
    const id = String(input.id || shortId("esc")).trim();
    const fromAgent = this.validDeptIds.has(input.fromAgent) ? input.fromAgent : this.config.departments[0]?.id || "product";
    const title = String(input.title || "").trim();
    if (!title) throw new ValidationError("裁决标题不能为空");
    const now = nowLocalIso();
    return this.withTx(() => {
      this.db
        .prepare(
          `INSERT INTO ceo_escalations(id, task_id, from_agent, severity, title, summary, status, decision_summary, recommended_a, alternative_b, ceo_model, source_conversation_id, created_at, resolved_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          String(input.taskId || ""),
          fromAgent,
          PRIORITIES.includes(input.severity) ? input.severity : "P1",
          title,
          String(input.summary || ""),
          String(input.status || "pending_ceo"),
          String(input.decisionSummary || ""),
          String(input.recommendedA || ""),
          String(input.alternativeB || ""),
          String(input.ceoModel || this.config.dispatch.defaultModel),
          String(input.sourceConversationId || ""),
          now,
          input.status && input.status !== "pending_ceo" ? now : ""
        );
      this.#appendLog({
        taskId: input.taskId || null,
        agentId: fromAgent,
        action: "ceo_escalation",
        summary: `上报裁决：${title}`,
        source: "ceo"
      });
      const revision = this.#bumpRevision();
      return { ok: true, id, revision };
    });
  }

  getDispatchSettings() {
    const enabledVal = this.getMeta("dispatch_auto_enabled", this.config.dispatch.autoEnabled ? "1" : "0");
    const rawModel = String(this.getMeta("dispatch_default_model", this.config.dispatch.defaultModel)).trim();
    const defaultModel = this.allowedModels.has(rawModel) ? rawModel : this.config.dispatch.defaultModel;
    return {
      autoEnabled: enabledVal !== "0",
      defaultModel,
      modelOptions: this.config.dispatch.modelOptions
    };
  }

  setDispatchSettings({ autoEnabled, defaultModel } = {}) {
    return this.withTx(() => {
      if (typeof autoEnabled === "boolean") {
        this.setMeta("dispatch_auto_enabled", autoEnabled ? "1" : "0");
      }
      if (defaultModel !== undefined) {
        const clean = String(defaultModel || "").trim();
        if (!this.allowedModels.has(clean)) {
          throw new ValidationError(`不支持的派工模型：${clean}`);
        }
        this.setMeta("dispatch_default_model", clean);
      }
      const revision = this.#bumpRevision();
      return { ok: true, settings: this.getDispatchSettings(), revision };
    });
  }

  listDispatchQueue({ status = "", taskId = "", limit = 20 } = {}) {
    const clauses = [];
    const params = [];
    if (status) {
      clauses.push("status = ?");
      params.push(String(status).trim());
    }
    if (taskId) {
      clauses.push("task_id = ?");
      params.push(String(taskId).trim());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const lim = Math.max(1, Math.min(100, Number(limit) || 20));
    const rows = this.db
      .prepare(`SELECT * FROM dispatch_queue ${where} ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(...params, lim);
    return rows.map((r) => this.#mapDispatchJob(r));
  }

  getDispatchJob(id) {
    const row = this.db.prepare("SELECT * FROM dispatch_queue WHERE id = ?").get(String(id || "").trim());
    return this.#mapDispatchJob(row);
  }

  #buildDispatchPrompt(task, project, { choice, planText, mode, model, runnerId = "" }) {
    const dept = this.config.departments.find((d) => d.id === project?.agentId);
    const modelLabel = this.getModelLabel(model);
    const modeDesc =
      mode === "reuse_session"
        ? "（原会话续跑，沿用原模型）"
        : mode === "cli_runner"
          ? `（本地 CLI 后台执行 · ${runnerId || String(model || "").replace(/^cli:/, "") || "cli"}）`
          : `（新会话 · ${modelLabel} 推进）`;
    const lines = [
      `【${this.config.brand.name} 拍板派工单】请承接并推进任务 ${task.id}：${task.title}`,
      `- 所属部门 / 项目：${dept?.name || "综合执行"} / ${project?.name || task.projectId}`,
      task.effectiveWorkspacePath ? `- 工作区路径：${task.effectiveWorkspacePath}` : "",
      task.effectiveDocPath ? `- 关联文档：${task.effectiveDocPath}` : "",
      `- 创始人拍板：已批准按方案 ${choice} 执行${modeDesc}`,
      planText ? `- 拍板方案原文：${planText}` : "",
      task.progressNote ? `- 拍板前进展：${task.progressNote}` : "",
      "",
      "执行与安全护栏：",
      "1. 严格落实拍板方案并完成本地验证；",
      `2. 若遇 P0 红线（真钱支付、公开发布、删除重要文件或人工扫码），必须停在最后一步前将 ${task.id} 切回 waiting 并说明阻塞点；`,
      `3. 完成后调用 MCP 工具（oas_log_progress / oas_complete_dispatch）更新 ${task.id} 的状态与进展摘要。`
    ].filter(Boolean);
    return lines.join("\n");
  }

  enqueueApprovalDispatch(
    taskId,
    { choice = "A", planText = "", nextStatus = "in_progress", dispatch = true, mode = "new_session", model = "", runnerId = "", force = false, source = "manual" } = {}
  ) {
    const tid = String(taskId || "").trim();
    const taskRow = this.db.prepare("SELECT * FROM tasks WHERE id = ?").get(tid);
    if (!taskRow) throw new NotFoundError(`未找到任务 ${tid}`);
    const proj = this.#mapProject(this.db.prepare("SELECT * FROM projects WHERE id = ?").get(taskRow.project_id));
    const taskBefore = this.#mapTask(taskRow, [], proj);
    const validNext = STATUSES.includes(nextStatus) ? nextStatus : "in_progress";
    const settings = this.getDispatchSettings();
    const shouldDispatch = Boolean(dispatch) && validNext === "in_progress" && settings.autoEnabled;
    const cleanRunnerId = String(runnerId || (String(model || "").startsWith("cli:") ? String(model).slice(4) : "")).trim().replace(/[^a-zA-Z0-9_-]/g, "");
    const resolvedModel = this.allowedModels.has(String(model || "").trim()) ? String(model).trim() : settings.defaultModel;
    const now = nowLocalIso();

    return this.withTx(() => {
      let existingJob = null;
      if (shouldDispatch && !force) {
        const recent = this.db
          .prepare("SELECT * FROM dispatch_queue WHERE task_id = ? AND status IN ('queued','claimed','dispatched') ORDER BY rowid DESC LIMIT 1")
          .get(tid);
        if (recent) {
          const isPending = recent.status === "queued" || recent.status === "claimed";
          const recentTs = Date.parse(recent.created_at || "");
          if (isPending || (Number.isFinite(recentTs) && Date.now() - recentTs < 5 * 60_000)) {
            existingJob = this.#mapDispatchJob(recent);
          }
        }
      }

      const approvalNote = planText
        ? `创始人已拍板按方案 ${choice} 执行：${String(planText).slice(0, 220)}`
        : `创始人已拍板按方案 ${choice} 执行`;
      const completedAt = validNext === "done" ? taskRow.completed_at || now : validNext === "in_progress" ? "" : taskRow.completed_at;
      const wantCli = mode === "cli_runner" && Boolean(cleanRunnerId);
      const wantReuse = !wantCli && mode === "reuse_session" && Boolean(taskBefore.lastSessionId);
      const resolvedMode = wantCli ? "cli_runner" : wantReuse ? "reuse_session" : "new_session";
      const storedModel = wantCli ? `cli:${cleanRunnerId}` : wantReuse ? "" : resolvedModel;
      const replyJson = JSON.stringify({
        channel: "kanban",
        choice,
        text: planText || approvalNote,
        nextStatus: validNext,
        sessionId: taskBefore.lastSessionId || "",
        dispatchMode: shouldDispatch ? resolvedMode : "status_only",
        repliedAt: now
      });

      this.db
        .prepare("UPDATE tasks SET status=?, progress_note=?, last_source=?, founder_reply_json=?, version=version+1, updated_at=?, completed_at=? WHERE id=?")
        .run(validNext, approvalNote, source, replyJson, now, completedAt, tid);

      this.db
        .prepare("UPDATE ceo_escalations SET status='approved_by_founder', decision_summary=?, resolved_at=? WHERE task_id=? AND status IN ('pending_ceo','escalated_p0')")
        .run(approvalNote, now, tid);

      this.#appendLog({
        taskId: tid,
        projectId: taskRow.project_id,
        agentId: proj?.agentId || "",
        action: "founder_approve",
        summary: `${STATUS_LABELS[taskRow.status]} → ${STATUS_LABELS[validNext]}；${approvalNote}`,
        source
      });

      let job = existingJob;
      const deduped = Boolean(existingJob);
      if (shouldDispatch && !existingJob) {
        const jobId = shortId("dq");
        const promptText = this.#buildDispatchPrompt(taskBefore, proj, {
          choice,
          planText,
          mode: resolvedMode,
          model: storedModel,
          runnerId: cleanRunnerId
        });
        this.db
          .prepare(
            `INSERT INTO dispatch_queue(
              id, task_id, task_title, project_id, project_name, agent_id,
              choice, plan_text, prompt_text, mode, target_session_id, model,
              workspace_path, doc_path, status, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`
          )
          .run(
            jobId,
            tid,
            taskBefore.title,
            taskRow.project_id,
            proj?.name || "",
            proj?.agentId || "",
            String(choice || "A"),
            String(planText || ""),
            promptText,
            resolvedMode,
            wantReuse ? taskBefore.lastSessionId : "",
            storedModel,
            taskBefore.effectiveWorkspacePath || "",
            taskBefore.effectiveDocPath || "",
            now,
            now
          );
        job = this.getDispatchJob(jobId);
      }

      const revision = this.#bumpRevision();
      return {
        ok: true,
        task: this.getTaskDetail(tid),
        job,
        deduped,
        dispatchedToQueue: Boolean(shouldDispatch && job && !deduped),
        autoEnabled: settings.autoEnabled,
        revision
      };
    });
  }

  claimDispatchJob({ conversationId = "", taskId = "", agentName = "", allowNewSession = true, includeAllModes = false } = {}) {
    const cid = String(conversationId || "").trim();
    const targetTid = String(taskId || "").trim();
    const claimer = String(agentName || cid || "hook").trim().slice(0, 80);
    const now = nowLocalIso();
    const staleCutoff = new Date(Date.now() - 60_000 + 8 * 3600_000).toISOString().replace("Z", "+08:00");
    return this.withTx(() => {
      this.db
        .prepare("UPDATE dispatch_queue SET status='queued', claimed_by='', claimed_at='', updated_at=? WHERE status='claimed' AND mode!='cli_runner' AND claimed_at!='' AND claimed_at < ?")
        .run(now, staleCutoff);

      let row = null;
      if (targetTid) {
        row = this.db
          .prepare("SELECT * FROM dispatch_queue WHERE status = 'queued' AND task_id = ? ORDER BY rowid ASC LIMIT 1")
          .get(targetTid);
      }
      if (!row && cid) {
        row = this.db
          .prepare("SELECT * FROM dispatch_queue WHERE status = 'queued' AND mode = 'reuse_session' AND target_session_id = ? ORDER BY rowid ASC LIMIT 1")
          .get(cid);
      }
      if (!row && (allowNewSession || includeAllModes)) {
        const sql = includeAllModes
          ? "SELECT * FROM dispatch_queue WHERE status = 'queued' ORDER BY rowid ASC LIMIT 1"
          : "SELECT * FROM dispatch_queue WHERE status = 'queued' AND mode = 'new_session' ORDER BY rowid ASC LIMIT 1";
        row = this.db.prepare(sql).get();
      }
      if (!row) return { ok: true, job: null };
      const upd = this.db
        .prepare("UPDATE dispatch_queue SET status='claimed', claimed_by=?, claimed_at=?, updated_at=? WHERE id=? AND status='queued'")
        .run(claimer, now, now, row.id);
      if (!upd || upd.changes !== 1) return { ok: true, job: null };
      return { ok: true, job: this.getDispatchJob(row.id) };
    });
  }

  claimSpecificDispatchJob(jobId, claimedBy = "server_direct") {
    const jid = String(jobId || "").trim();
    if (!jid) return null;
    const now = nowLocalIso();
    const staleCutoff = new Date(Date.now() - 60_000 + 8 * 3600_000).toISOString().replace("Z", "+08:00");
    return this.withTx(() => {
      this.db
        .prepare("UPDATE dispatch_queue SET status='queued', claimed_by='', claimed_at='', updated_at=? WHERE id=? AND status='claimed' AND mode!='cli_runner' AND claimed_at!='' AND claimed_at < ?")
        .run(now, jid, staleCutoff);
      const upd = this.db
        .prepare("UPDATE dispatch_queue SET status='claimed', claimed_by=?, claimed_at=?, updated_at=? WHERE id=? AND status='queued'")
        .run(String(claimedBy || "server_direct").slice(0, 80), now, now, jid);
      if (!upd || upd.changes !== 1) return null;
      return this.getDispatchJob(jid);
    });
  }

  completeDispatchJob(jobId, { ok = true, conversationId = "", conversationTitle = "", conversationProject = "", error = "", reused = false, summary = "", nextStatus = "", source = "hook" } = {}) {
    const jid = String(jobId || "").trim();
    const row = this.db.prepare("SELECT * FROM dispatch_queue WHERE id = ?").get(jid);
    if (!row) throw new NotFoundError(`未找到派工单 ${jid}`);
    const now = nowLocalIso();
    const cleanSource = String(source || "hook").trim() || "hook";
    const cleanSummary = String(summary || "").trim().slice(0, 320);
    const validNext = STATUSES.includes(nextStatus) ? nextStatus : "";
    return this.withTx(() => {
      const nextJobStatus = ok ? "dispatched" : "failed";
      this.db
        .prepare(
          "UPDATE dispatch_queue SET status=?, conversation_id=?, conversation_title=?, dispatched_at=?, error=?, updated_at=? WHERE id=?"
        )
        .run(nextJobStatus, conversationId || "", conversationTitle || "", ok ? now : "", ok ? "" : String(error || "派工失败"), now, jid);
      if (ok && row.task_id) {
        if (conversationId && row.mode !== "cli_runner") {
          this.db
            .prepare("UPDATE tasks SET last_session_id=?, last_session_title=?, last_session_project=?, updated_at=? WHERE id=?")
            .run(conversationId, conversationTitle || "", conversationProject || "", now, row.task_id);
        }
        if (cleanSummary || validNext) {
          const curTask = this.db.prepare("SELECT status, progress_note, completed_at FROM tasks WHERE id = ?").get(row.task_id);
          if (curTask) {
            const targetSt = validNext || curTask.status;
            const targetDone = targetSt === "done" ? curTask.completed_at || now : targetSt === "in_progress" ? "" : curTask.completed_at;
            this.db
              .prepare("UPDATE tasks SET status=?, progress_note=?, last_source=?, version=version+1, updated_at=?, completed_at=? WHERE id=?")
              .run(targetSt, cleanSummary || curTask.progress_note, cleanSource, now, targetDone, row.task_id);
          }
        }
      }
      const modeDesc = reused
        ? "原会话续跑已接单"
        : row.mode === "cli_runner"
          ? `CLI 后台执行完成（${String(row.model || "").replace(/^cli:/, "") || "cli"}）`
          : `已拉起 ${this.getModelLabel(row.model)} 新会话`;
      this.#appendLog({
        taskId: row.task_id || null,
        projectId: row.project_id || null,
        agentId: row.agent_id || "",
        action: ok ? "auto_dispatch" : "auto_dispatch_failed",
        summary: ok
          ? `${modeDesc}：${conversationTitle || conversationId}${cleanSummary ? ` — ${cleanSummary}` : ""}`
          : `自动派工失败：${error || "未知错误"}`,
        source: cleanSource,
        sessionId: conversationId || ""
      });
      const revision = this.#bumpRevision();
      return { ok: true, job: this.getDispatchJob(jid), revision };
    });
  }

  cancelDispatchJob(jobId) {
    const jid = String(jobId || "").trim();
    const row = this.db.prepare("SELECT * FROM dispatch_queue WHERE id = ?").get(jid);
    if (!row) throw new NotFoundError(`未找到派工单 ${jid}`);
    this.db.prepare("UPDATE dispatch_queue SET status='cancelled', updated_at=? WHERE id=?").run(nowLocalIso(), jid);
    return { ok: true, job: this.getDispatchJob(jid), revision: this.#bumpRevision() };
  }

  retryDispatchJob(jobId) {
    const jid = String(jobId || "").trim();
    const row = this.db.prepare("SELECT * FROM dispatch_queue WHERE id = ?").get(jid);
    if (!row) throw new NotFoundError(`未找到派工单 ${jid}`);
    this.db
      .prepare("UPDATE dispatch_queue SET status='queued', claimed_by='', claimed_at='', error='', updated_at=? WHERE id=?")
      .run(nowLocalIso(), jid);
    return { ok: true, job: this.getDispatchJob(jid), revision: this.#bumpRevision() };
  }

  // ==================== 神经拓扑总览载荷 ====================

  getCommandCenterPayload({ liveActivities = {} } = {}) {
    const board = this.getBoardData();
    const today = todayLocalDate();
    const nowIso = nowLocalIso();
    const todayMs = Date.parse(`${today}T00:00:00+08:00`);
    const days7 = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(todayMs - i * 86400_000 + 8 * 3600_000);
      days7.push(d.toISOString().slice(0, 10));
    }

    const logRows7d = this.db
      .prepare("SELECT project_id, agent_id, action, summary, source, created_at FROM activity_logs WHERE created_at >= ? ORDER BY id DESC")
      .all(`${days7[0]}T00:00:00`);
    const dispatchRows = this.db.prepare("SELECT * FROM ceo_dispatches ORDER BY updated_at DESC LIMIT 20").all();
    const escalationRows = this.db.prepare("SELECT * FROM ceo_escalations ORDER BY created_at DESC LIMIT 20").all();
    const cronRowsToday = this.db.prepare("SELECT * FROM cron_runs WHERE run_date = ? ORDER BY id DESC").all(today);

    const projectDeptMap = new Map(board.projects.map((p) => [p.id, p.agentId]));
    const deptDaily = new Map(this.config.departments.map((d) => [d.id, days7.map(() => 0)]));
    const deptRecent = new Map(this.config.departments.map((d) => [d.id, []]));

    for (const lr of logRows7d) {
      const did = this.validDeptIds.has(lr.agent_id) ? lr.agent_id : projectDeptMap.get(lr.project_id) || "";
      if (!did) continue;
      const dIdx = days7.indexOf(String(lr.created_at || "").slice(0, 10));
      if (dIdx >= 0) deptDaily.get(did)[dIdx] += 1;
      const rec = deptRecent.get(did);
      if (rec.length < 3) {
        const iso = String(lr.created_at || "");
        rec.push({
          time: iso.slice(0, 10) === today ? iso.slice(11, 16) : iso.slice(5, 10),
          text: lr.summary
        });
      }
    }

    const lastPatrol = this.getMetaJson("last_patrol", null);
    const lastBrief = this.getMetaJson("last_brief", null);
    const growth7 = this.getGrowthMetricsPayload({ rangeDays: 7, worksWindow: "7d" });

    const in7dStr = new Date(todayMs + 7 * 86400_000 + 8 * 3600_000).toISOString().slice(0, 10);
    const dueSoon = board.tasks.filter((t) => t.dueDate && t.status !== "done" && t.status !== "paused" && t.dueDate.slice(0, 10) <= in7dStr);
    const overdueOrToday = dueSoon.filter((t) => t.dueDate.slice(0, 10) <= today);

    const activeProjects = board.projects.filter((p) => p.status !== "archived");
    const departments = this.config.departments.map((def) => {
      const projs = activeProjects.filter((p) => p.agentId === def.id);
      const projIds = new Set(projs.map((p) => p.id));
      const deptTasks = board.tasks.filter((t) => projIds.has(t.projectId) && t.status !== "paused");
      const waitingTasks = deptTasks.filter((t) => t.status === "waiting");
      const runningTasks = deptTasks.filter((t) => t.status === "in_progress");
      const doneTasks = deptTasks.filter((t) => t.status === "done");
      const liveHit = deptTasks.some((t) => Boolean(liveActivities[t.id]));

      let status = "ok";
      if (liveHit) status = "running";
      else if (waitingTasks.length > 0) status = "waiting";
      else if (runningTasks.length > 0) status = "running";

      // 每个部门自动计算无硬编码的真实北极星指标
      let northStar;
      if (def.drillTab === "growth" && growth7.accounts.length > 0) {
        const deltaVal = growth7.totalDeltaSum;
        northStar = {
          value: `${deltaVal >= 0 ? "+" : ""}${deltaVal}`,
          label: "近 7 日全渠道净增粉",
          delta: `总粉 ${growth7.totalFollowersSum} · ${growth7.worksSummary.count} 稿 ${growth7.worksSummary.views.toLocaleString()} 播`,
          deltaTone: deltaVal > 0 ? "cy" : "",
          meter: [growth7.accountsWithTotalCount, Math.max(1, growth7.totalAccountsCount), "cy"]
        };
      } else if (def.drillTab === "brief") {
        northStar = {
          value: `${overdueOrToday.length}`,
          label: "今日到期或已逾期任务",
          delta: `未来 7 日排期 ${dueSoon.length} 项 · 巡视 ${cronRowsToday.length} 轮`,
          deltaTone: overdueOrToday.length > 0 ? "red" : "cy",
          meter: [Math.max(0, 5 - overdueOrToday.length), 5, overdueOrToday.length > 0 ? "rd" : "cy"]
        };
      } else if (def.id === "product" && Array.isArray(lastPatrol?.siteChecks) && lastPatrol.siteChecks.length > 0) {
        const okSites = lastPatrol.siteChecks.filter((s) => s.ok).length;
        const totSites = lastPatrol.siteChecks.length;
        const avgMs = Math.round(lastPatrol.siteChecks.reduce((s, x) => s + Number(x.ms || 0), 0) / totSites);
        northStar = {
          value: `${okSites}/${totSites}`,
          label: "受控服务在线率",
          delta: `平均响应 ${avgMs}ms · 在跑 ${runningTasks.length} 项`,
          deltaTone: okSites === totSites ? "cy" : "red",
          meter: [okSites, totSites, okSites === totSites ? "cy" : "rd"]
        };
      } else {
        const mainTask = waitingTasks[0] || runningTasks[0] || doneTasks[0] || null;
        const chkTot = mainTask?.checklist?.length || 0;
        const chkDone = mainTask ? mainTask.checklist.filter((c) => c.done).length : 0;
        if (chkTot > 0) {
          northStar = {
            value: `${chkDone}/${chkTot}`,
            label: mainTask.title.slice(0, 14),
            delta: waitingTasks.length ? `待拍板 ${waitingTasks.length} 件` : `进行中 ${runningTasks.length} · 已交付 ${doneTasks.length}`,
            deltaTone: waitingTasks.length ? "red" : "cy",
            meter: [chkDone, chkTot, waitingTasks.length ? "rd" : "cy"]
          };
        } else {
          northStar = {
            value: `${doneTasks.length}/${Math.max(1, deptTasks.length)}`,
            label: "近期交付进度",
            delta: waitingTasks.length ? `待拍板 ${waitingTasks.length} 件` : `在跑 ${runningTasks.length} · 稳态运行`,
            deltaTone: waitingTasks.length ? "red" : "cy",
            meter: [doneTasks.length, Math.max(1, deptTasks.length), waitingTasks.length ? "rd" : "cy"]
          };
        }
      }

      const recentLogs = deptRecent.get(def.id) || [];
      const latestTask = [...deptTasks].sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))[0];
      const fallbackTime = latestTask?.updatedAt
        ? latestTask.updatedAt.slice(0, 10) === today
          ? latestTask.updatedAt.slice(11, 16)
          : latestTask.updatedAt.slice(5, 10)
        : "--:--";

      return {
        ...def,
        status,
        northStar,
        lastUpdate: recentLogs[0]?.time || fallbackTime,
        recentLogs,
        chart7d: deptDaily.get(def.id) || [0, 0, 0, 0, 0, 0, 0],
        counts: { waiting: waitingTasks.length, inProgress: runningTasks.length, done: doneTasks.length, total: deptTasks.length },
        subProjects: projs.map((p) => {
          const pt = deptTasks.filter((t) => t.projectId === p.id);
          const pw = pt.filter((t) => t.status === "waiting");
          const pr = pt.filter((t) => t.status === "in_progress");
          const pd = pt.filter((t) => t.status === "done");
          const top = pw[0] || pr[0] || pd[0] || null;
          return {
            projectId: p.id,
            name: p.name,
            status: pw.length ? "waiting" : pr.length ? "running" : "ok",
            activeTaskId: top?.id || "",
            latestNote: top?.progressNote || top?.title || p.description || "稳态运行",
            counts: { waiting: pw.length, inProgress: pr.length, done: pd.length }
          };
        })
      };
    });

    const deptNameMap = new Map(this.config.departments.map((d) => [d.id, d.name]));
    const terminalLogs = this.db
      .prepare("SELECT * FROM activity_logs ORDER BY id DESC LIMIT 30")
      .all()
      .map((r) => {
        const did = this.validDeptIds.has(r.agent_id) ? r.agent_id : projectDeptMap.get(r.project_id) || "";
        return {
          id: r.id,
          time: String(r.created_at || "").slice(11, 16) || "--:--",
          tag: deptNameMap.get(did) || "CEO",
          summary: r.summary,
          source: r.source || "manual"
        };
      });

    const waitingTasks = board.tasks.filter((t) => t.status === "waiting");
    const dispatchesToday = dispatchRows.filter((d) => String(d.created_at || "").startsWith(today));
    const verifiedToday = dispatchesToday.filter((d) => d.status === "verified");
    const escalationsToday = escalationRows.filter((e) => String(e.created_at || "").startsWith(today));
    const autoDecidedToday = escalationsToday.filter((e) => e.status === "approved_by_ceo");

    return {
      generatedAt: nowIso,
      brand: this.config.brand,
      hosts: this.config.hosts || [],
      routines: this.config.routines || [],
      departments,
      waitingTasks,
      patrol: {
        roundsToday: cronRowsToday.filter((c) => c.routine_key === "patrol").length,
        totalDispatchesToday: dispatchesToday.length,
        verifiedDispatchesToday: verifiedToday.length,
        escalationsToday: escalationsToday.length,
        ceoAutoDecidedToday: autoDecidedToday.length,
        lastPatrol
      },
      brief: lastBrief,
      dispatches: dispatchRows.map((d) => ({
        id: d.id,
        agentId: d.agent_id,
        agentName: d.agent_name || deptNameMap.get(d.agent_id) || d.agent_id,
        playbook: d.playbook,
        title: d.title,
        priority: d.priority,
        status: d.status,
        model: d.model,
        resultSummary: d.result_summary,
        createdAt: d.created_at
      })),
      escalations: escalationRows.map((e) => ({
        id: e.id,
        taskId: e.task_id,
        fromAgent: e.from_agent,
        fromAgentName: deptNameMap.get(e.from_agent) || e.from_agent,
        severity: e.severity,
        title: e.title,
        summary: e.summary,
        status: e.status,
        decisionSummary: e.decision_summary,
        recommendedA: e.recommended_a,
        alternativeB: e.alternative_b,
        ceoModel: e.ceo_model,
        createdAt: e.created_at
      })),
      dispatchSettings: this.getDispatchSettings(),
      dispatchQueue: this.listDispatchQueue({ limit: 12 }),
      terminalLogs,
      revision: board.revision
    };
  }

  exportMarkdownSnapshot(snapshotPath = "") {
    const target = snapshotPath || this.config.server.snapshotPath;
    const overview = this.getOverview();
    const lines = [
      `# ${this.config.brand.name} · 实时看板快照`,
      "",
      `> 生成时间：\`${overview.generatedAt}\` ｜ 版本号：\`r${overview.revision}\``,
      "",
      `## 状态总览`,
      `- 待我收口（等你拍板）：**${overview.counts.waiting || 0}**`,
      `- 进行中：**${overview.counts.in_progress || 0}**`,
      `- 待办：**${overview.counts.todo || 0}** ｜ 灵感池：**${overview.counts.idea || 0}** ｜ 已完成：**${overview.counts.done || 0}**`,
      "",
      `## 待创始人拍板（${overview.waiting.length} 件）`
    ];
    if (overview.waiting.length === 0) {
      lines.push("- 当前无阻塞任务。");
    } else {
      for (const t of overview.waiting) {
        lines.push(`- **${t.id}** [${t.priority}] ${t.title}（${t.projectName}）— ${t.progressNote || "待确认"}`);
      }
    }
    lines.push("", `## 进行中（${overview.inProgress.length} 件）`);
    for (const t of overview.inProgress) {
      lines.push(`- **${t.id}** [${t.priority}] ${t.title}（${t.projectName}）— ${t.progressNote || "推进中"}`);
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, `${lines.join("\n")}\n`, "utf8");
    return { ok: true, path: target, lines: lines.length };
  }
}
