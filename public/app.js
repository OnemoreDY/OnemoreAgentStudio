/**
 * OnemoreAgentStudio · 主控应用（全局顶栏 / 深浅液态玻璃 / 演示脱敏 / 动态部门任务看板 / 详情与表单抽屉 / SSE 实时引擎）
 */
import {
  esc,
  maskText,
  hideTip,
  setCommandBridge,
  loadCommandCenter,
  loadGrowthMetrics,
  setTopologyAnimationActive,
  drawRail,
  openDecideSheet,
  openHostsGuideSheet
} from "./command-center.js?v=1.0.0";

const $ = (id) => document.getElementById(id);

const COLUMNS = [
  { id: "idea", label: "灵感池" },
  { id: "todo", label: "待办" },
  { id: "in_progress", label: "进行中" },
  { id: "waiting", label: "待我收口" },
  { id: "done", label: "已完成" }
];

const STATUS_LABELS = {
  idea: "灵感池",
  todo: "待办",
  in_progress: "进行中",
  waiting: "待我收口",
  done: "已完成",
  paused: "暂缓归档"
};

const appState = {
  view: localStorage.getItem("oas_view") || "topology",
  theme: localStorage.getItem("oas_theme") || "dark",
  masked: localStorage.getItem("oas_masked") === "1",
  emptyColMode: localStorage.getItem("oas_empty_col") || "rail",
  board: null,
  selectedProject: "",
  selectedDept: "",
  focus: "all",
  prio: "",
  search: "",
  activeTaskId: "",
  draggingTaskId: ""
};

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

let toastTimer = 0;
function toast(msg, type = "ok") {
  const el = $("toast");
  if (!el) return;
  el.textContent = msg;
  el.className = `toast show ${type === "error" ? "err" : ""}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), 3200);
}

function openSheet(id) {
  closeSheets();
  $("scrim")?.classList.add("open");
  $(id)?.classList.add("open");
}

function closeSheets() {
  $("scrim")?.classList.remove("open");
  document.querySelectorAll(".sheet.open").forEach((s) => s.classList.remove("open"));
}

function applyTheme() {
  document.documentElement.setAttribute("data-theme", appState.theme);
  localStorage.setItem("oas_theme", appState.theme);
}

function applyMask() {
  document.body.classList.toggle("masked", appState.masked);
  $("btnMaskTop")?.setAttribute("aria-pressed", appState.masked ? "true" : "false");
  localStorage.setItem("oas_masked", appState.masked ? "1" : "0");
}

function switchView(nextView) {
  appState.view = ["topology", "growth", "kanban"].includes(nextView) ? nextView : "topology";
  localStorage.setItem("oas_view", appState.view);
  $("viewTabs")?.querySelectorAll("button").forEach((b) => {
    b.setAttribute("aria-selected", b.dataset.view === appState.view ? "true" : "false");
  });
  ["topology", "growth", "kanban"].forEach((v) => {
    $(`view-${v}`)?.classList.toggle("hidden", v !== appState.view);
  });
  setTopologyAnimationActive(appState.view === "topology" && !document.hidden);
  hideTip();
  if (appState.view === "topology") requestAnimationFrame(drawRail);
  if (appState.view === "growth") loadGrowthMetrics();
}

async function loadBoard() {
  appState.board = await api("/api/board");
  const brand = appState.board.brand || {};
  if (brand.name) {
    $("brandName").textContent = brand.name;
    document.title = `${brand.name} · ${brand.subtitle || "AI-Native 一人公司运转台"}`;
  }
  if (brand.subtitle) $("brandSub").textContent = brand.subtitle;

  const waitCnt = (appState.board.tasks || []).filter((t) => t.status === "waiting").length;
  $("topDecideCount").textContent = String(waitCnt);
  $("btnDecideTop")?.classList.toggle("clear", waitCnt === 0);

  renderSidebar();
  renderKanban();
}

async function refreshEverything() {
  await Promise.all([
    loadBoard(),
    loadCommandCenter(),
    appState.view === "growth" ? loadGrowthMetrics() : Promise.resolve()
  ]);
}

function renderSidebar() {
  const host = $("kbSide");
  const board = appState.board;
  if (!host || !board) return;
  const depts = board.departments || [];
  const projects = (board.projects || []).filter((p) => p.status !== "archived");
  const tasks = board.tasks || [];

  const allCnt = tasks.filter((t) => t.status !== "paused").length;
  host.innerHTML = `
    <button class="side-item ${!appState.selectedProject && !appState.selectedDept ? "sel" : ""}" data-sel-all="1" type="button">
      <span class="side-label">全部项目</span><span class="n num">${allCnt}</span>
    </button>
    ${depts.map((d) => {
      const deptProjs = projects.filter((p) => p.agentId === d.id);
      if (!deptProjs.length) return "";
      const deptCnt = deptProjs.reduce((sum, p) => sum + tasks.filter((t) => t.projectId === p.id && t.status !== "paused").length, 0);
      return `
        <button class="side-group ${appState.selectedDept === d.id ? "sel" : ""}" data-sel-dept="${esc(d.id)}" type="button">
          <span>${esc(d.glyph)} ${esc(d.name)}</span><span class="num">${deptCnt}</span>
        </button>
        ${deptProjs.map((p) => {
          const cnt = tasks.filter((t) => t.projectId === p.id && t.status !== "paused").length;
          const hasWait = tasks.some((t) => t.projectId === p.id && t.status === "waiting");
          return `
            <button class="side-item side-sub ${appState.selectedProject === p.id ? "sel" : ""}" data-sel-proj="${esc(p.id)}" type="button">
              <span class="side-label">${esc(p.name)}</span>
              <span class="n num ${hasWait ? "r" : ""}">${cnt}</span>
            </button>`;
        }).join("")}`;
    }).join("")}
  `;

  host.querySelector("[data-sel-all]")?.addEventListener("click", () => {
    appState.selectedProject = "";
    appState.selectedDept = "";
    renderSidebar();
    renderKanban();
  });
  host.querySelectorAll("[data-sel-dept]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.selectedProject = "";
      appState.selectedDept = appState.selectedDept === b.dataset.selDept ? "" : b.dataset.selDept;
      renderSidebar();
      renderKanban();
    });
  });
  host.querySelectorAll("[data-sel-proj]").forEach((b) => {
    b.addEventListener("click", () => {
      appState.selectedDept = "";
      appState.selectedProject = b.dataset.selProj;
      renderSidebar();
      renderKanban();
    });
  });
}

function renderKanban() {
  const host = $("kbCols");
  const board = appState.board;
  if (!host || !board) return;

  const today = new Date().toISOString().slice(0, 10);
  const liveMap = board.liveActivities || {};
  const allActive = (board.tasks || []).filter((t) => t.status !== "paused");

  $("fcWaiting").textContent = String(allActive.filter((t) => t.status === "waiting").length);
  $("fcDue").textContent = String(allActive.filter((t) => t.dueDate && t.status !== "done" && t.dueDate.slice(0, 10) <= today).length);
  $("fcLive").textContent = String(allActive.filter((t) => Boolean(liveMap[t.id])).length);

  const q = appState.search.trim().toLowerCase();
  const filtered = allActive.filter((t) => {
    if (appState.selectedProject && t.projectId !== appState.selectedProject) return false;
    if (appState.selectedDept && t.agentId !== appState.selectedDept) return false;
    if (appState.prio && t.priority !== appState.prio) return false;
    if (appState.focus === "waiting" && t.status !== "waiting") return false;
    if (appState.focus === "due" && (!t.dueDate || t.status === "done" || t.dueDate.slice(0, 10) > today)) return false;
    if (appState.focus === "live" && !liveMap[t.id]) return false;
    if (q) {
      const hay = `${t.id} ${t.title} ${t.projectName} ${t.progressNote} ${t.lastSessionTitle}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const todoCount = filtered.filter((t) => t.status === "todo").length;
  const collapseTodo = appState.emptyColMode === "rail" && todoCount === 0;
  host.classList.toggle("rail-collapsed", collapseTodo);
  host.classList.toggle("full-5", !collapseTodo);

  host.innerHTML = COLUMNS.map((col) => {
    const list = filtered.filter((t) => t.status === col.id);
    const isCollapsedRail = col.id === "todo" && collapseTodo;
    if (isCollapsedRail) {
      return `
        <div class="col slim-rail" data-col="${col.id}" title="当前待办为空，点击展开待办列">
          <div class="slim-add">+</div>
          <span class="slim-label">待办 · 0</span>
        </div>`;
    }
    return `
      <div class="col ${col.id === "waiting" ? "waiting" : ""}" data-col="${col.id}" data-drop-col="${col.id}">
        <div class="col-head">
          <h3>${esc(col.label)}</h3>
          <span class="n num">${list.length}</span>
        </div>
        ${list.map((t) => {
          const live = liveMap[t.id];
          const chkTot = t.checklist?.length || 0;
          const chkDone = chkTot ? t.checklist.filter((c) => c.done).length : 0;
          return `
            <article class="tcard ${live ? "live" : ""}" draggable="true" data-task-id="${esc(t.id)}">
              <div class="tc-top">
                <span class="${t.priority === "P0" ? "p0" : "p1"}">${esc(t.priority)} · ${esc(t.id)}</span>
                <span class="tc-proj">${esc(t.projectName)}</span>
              </div>
              <div class="tc-title">${esc(t.title)}</div>
              ${t.progressNote ? `<div class="tc-note">${maskText(t.progressNote)}</div>` : ""}
              ${live ? `<div class="live-row"><span class="pulse-dot"></span><span>${esc(live.step)}</span></div>` : ""}
              <div class="tc-foot">
                <span>${chkTot ? `步骤 ${chkDone}/${chkTot}` : esc(t.lastSource || "manual")}</span>
                <span class="num">${esc(t.dueDate ? t.dueDate.slice(5) : String(t.updatedAt || "").slice(5, 10))}</span>
              </div>
            </article>`;
        }).join("") || `<div class="col-empty">暂无卡片</div>`}
      </div>`;
  }).join("");

  host.querySelector(".col.slim-rail")?.addEventListener("click", () => {
    appState.emptyColMode = "expanded";
    localStorage.setItem("oas_empty_col", "expanded");
    syncEmptyColButtons();
    renderKanban();
  });

  host.querySelectorAll(".tcard").forEach((card) => {
    card.addEventListener("click", () => openTaskSheet(card.dataset.taskId));
    card.addEventListener("dragstart", () => {
      appState.draggingTaskId = card.dataset.taskId;
      card.classList.add("dragging");
    });
    card.addEventListener("dragend", () => {
      card.classList.remove("dragging");
      appState.draggingTaskId = "";
    });
  });

  host.querySelectorAll("[data-drop-col], .col.slim-rail").forEach((zone) => {
    zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("drag-over"); });
    zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
    zone.addEventListener("drop", async (e) => {
      e.preventDefault();
      zone.classList.remove("drag-over");
      const targetCol = zone.dataset.dropCol || zone.dataset.col;
      if (!appState.draggingTaskId || !targetCol) return;
      try {
        await api(`/api/tasks/${encodeURIComponent(appState.draggingTaskId)}`, {
          method: "PATCH",
          body: JSON.stringify({ status: targetCol, source: "manual" })
        });
        toast(`${appState.draggingTaskId} 已移至「${STATUS_LABELS[targetCol]}」`);
        await refreshEverything();
      } catch (err) {
        toast(`移动失败：${err.message}`, "error");
      }
    });
  });
}

async function openTaskSheet(taskId) {
  appState.activeTaskId = taskId;
  const t = await api(`/api/tasks/${encodeURIComponent(taskId)}`);
  $("tsMeta").textContent = `${t.id} · v${t.version} · ${t.projectName}`;
  $("tsTitle").textContent = t.title;
  const projects = (appState.board?.projects || []).filter((p) => p.status !== "archived");

  $("taskBody").innerHTML = `
    <div class="seg" id="tsStatusSeg" style="flex-wrap:wrap;">
      ${Object.entries(STATUS_LABELS).map(([k, lbl]) => `<button type="button" data-st="${k}" aria-selected="${t.status === k}">${lbl}</button>`).join("")}
    </div>

    ${t.lastSessionId || t.lastSessionTitle ? `
      <div class="ins-item good" style="margin-top:12px;">
        <b>反重力 / Agent 会话名称：</b><span class="maskable">${esc(t.lastSessionTitle || t.lastSessionId)}</span>
        ${t.lastSessionProject ? ` · <span class="sub">${esc(t.lastSessionProject)}</span>` : ""}
      </div>` : ""}

    <div class="field">
      <div class="field-label">任务标题</div>
      <input class="field-input" id="edTitle" value="${esc(t.title)}" />
    </div>
    <div style="display:grid;grid-template-columns:1fr 110px 140px;gap:10px;">
      <div class="field">
        <div class="field-label">所属项目</div>
        <select class="field-select" id="edProj">
          ${projects.map((p) => `<option value="${esc(p.id)}" ${p.id === t.projectId ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <div class="field-label">优先级</div>
        <select class="field-select" id="edPrio">
          ${["P0", "P1", "P2"].map((p) => `<option value="${p}" ${p === t.priority ? "selected" : ""}>${p}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <div class="field-label">截止日期</div>
        <input class="field-input" id="edDue" type="date" value="${esc((t.dueDate || "").slice(0, 10))}" />
      </div>
    </div>
    <div class="field">
      <div class="field-label">最新进展摘要</div>
      <textarea class="field-textarea" id="edNote">${esc(t.progressNote || "")}</textarea>
    </div>
    <div style="display:flex;justify-content:space-between;gap:10px;margin-top:12px;">
      <button class="btn-ghost" id="btnCopyAgentCmd" type="button">复制通用 Agent 派工指令</button>
      <button class="btn-primary" id="btnSaveTask" type="button">保存修改</button>
    </div>

    <div class="field">
      <div class="field-label"><span>子步骤 Checklist</span><span class="num">${(t.checklist || []).filter((c) => c.done).length}/${(t.checklist || []).length}</span></div>
      <div class="dq-list">
        ${(t.checklist || []).map((c) => `
          <label class="dq-item" style="display:flex;align-items:center;gap:10px;cursor:pointer;">
            <input type="checkbox" data-chk-toggle="${esc(c.id)}" ${c.done ? "checked" : ""} />
            <span style="flex:1;${c.done ? "text-decoration:line-through;opacity:0.6;" : ""}">${esc(c.text)}</span>
          </label>`).join("")}
      </div>
      <div style="display:flex;gap:8px;margin-top:8px;">
        <input class="field-input" id="inpNewChk" placeholder="新增子步骤，回车添加..." />
        <button class="btn-ghost" id="btnAddChk" type="button">添加</button>
      </div>
    </div>

    <div class="field">
      <div class="field-label">变更时间线</div>
      ${(t.logs || []).slice(0, 12).map((l) => `
        <div class="dq-sub" style="margin-top:6px;">
          <span class="num">${esc(String(l.createdAt || "").slice(5, 16).replace("T", " "))}</span> · <b>${esc(l.source)}</b> · ${maskText(l.summary)}
        </div>`).join("")}
    </div>
  `;

  $("tsStatusSeg")?.querySelectorAll("button").forEach((b) => {
    b.addEventListener("click", async () => {
      await api(`/api/tasks/${encodeURIComponent(t.id)}`, { method: "PATCH", body: JSON.stringify({ status: b.dataset.st, source: "manual" }) });
      toast(`状态已切换为 ${STATUS_LABELS[b.dataset.st]}`);
      await refreshEverything();
      openTaskSheet(t.id);
    });
  });

  $("btnSaveTask")?.addEventListener("click", async () => {
    await api(`/api/tasks/${encodeURIComponent(t.id)}`, {
      method: "PATCH",
      body: JSON.stringify({
        title: $("edTitle").value,
        projectId: $("edProj").value,
        priority: $("edPrio").value,
        dueDate: $("edDue").value,
        progressNote: $("edNote").value,
        source: "manual"
      })
    });
    toast(`${t.id} 已保存`);
    await refreshEverything();
    openTaskSheet(t.id);
  });

  $("btnCopyAgentCmd")?.addEventListener("click", async () => {
    const cmd = `请接手看板任务 ${t.id}「${t.title}」（项目：${t.projectName}）。当前进展：${t.progressNote || "待推进"}。开工、阻塞或完成时请调用 oas_log_progress / oas_update_task 同步看板。`;
    await navigator.clipboard.writeText(cmd);
    toast("已复制通用派工指令，可粘贴到任意 5 端 AI 客户端");
  });

  $("taskBody").querySelectorAll("[data-chk-toggle]").forEach((cb) => {
    cb.addEventListener("change", async () => {
      await api(`/api/tasks/${encodeURIComponent(t.id)}/checklist`, {
        method: "POST",
        body: JSON.stringify({ action: "toggle", itemId: cb.dataset.chkToggle, done: cb.checked })
      });
      await refreshEverything();
      openTaskSheet(t.id);
    });
  });

  const addChk = async () => {
    const text = $("inpNewChk")?.value.trim();
    if (!text) return;
    await api(`/api/tasks/${encodeURIComponent(t.id)}/checklist`, { method: "POST", body: JSON.stringify({ action: "add", text }) });
    await refreshEverything();
    openTaskSheet(t.id);
  };
  $("btnAddChk")?.addEventListener("click", addChk);
  $("inpNewChk")?.addEventListener("keydown", (e) => { if (e.key === "Enter") addChk(); });

  openSheet("taskSheet");
}

function openNewTaskSheet() {
  const projects = (appState.board?.projects || []).filter((p) => p.status !== "archived");
  $("fsTitle").textContent = "新建任务";
  $("fsSub").textContent = "自动同步到对应部门与神经拓扑";
  $("fsBody").innerHTML = `
    <div class="field"><div class="field-label">任务标题</div><input class="field-input" id="ntTitle" placeholder="例如：上线 v1.2 自动化测试" /></div>
    <div style="display:grid;grid-template-columns:1fr 110px;gap:10px;">
      <div class="field">
        <div class="field-label">所属项目</div>
        <select class="field-select" id="ntProj">
          ${projects.map((p) => `<option value="${esc(p.id)}" ${p.id === appState.selectedProject ? "selected" : ""}>${esc(p.name)}</option>`).join("")}
        </select>
      </div>
      <div class="field">
        <div class="field-label">优先级</div>
        <select class="field-select" id="ntPrio"><option value="P0">P0</option><option value="P1" selected>P1</option><option value="P2">P2</option></select>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
      <div class="field">
        <div class="field-label">初始状态</div>
        <select class="field-select" id="ntStatus">
          <option value="todo">待办</option><option value="in_progress">进行中</option><option value="waiting">待我收口</option><option value="idea">灵感池</option>
        </select>
      </div>
      <div class="field"><div class="field-label">截止日期（可选）</div><input class="field-input" id="ntDue" type="date" /></div>
    </div>
    <div class="field"><div class="field-label">初始进展说明</div><textarea class="field-textarea" id="ntNote" placeholder="记录当前目标、验收标准或前置依赖..."></textarea></div>
    <div style="display:flex;justify-content:flex-end;margin-top:16px;"><button class="btn-primary" id="btnCreateTaskSubmit" type="button">创建任务</button></div>
  `;
  $("btnCreateTaskSubmit")?.addEventListener("click", async () => {
    const title = $("ntTitle").value.trim();
    if (!title) return toast("请输入任务标题", "error");
    const r = await api("/api/tasks", {
      method: "POST",
      body: JSON.stringify({
        projectId: $("ntProj").value,
        title,
        priority: $("ntPrio").value,
        status: $("ntStatus").value,
        dueDate: $("ntDue").value,
        progressNote: $("ntNote").value,
        source: "manual"
      })
    });
    toast(`已创建 ${r.task.id}`);
    closeSheets();
    await refreshEverything();
  });
  openSheet("formSheet");
}

function openNewProjectSheet() {
  const depts = appState.board?.departments || [];
  $("fsTitle").textContent = "新建项目";
  $("fsSub").textContent = "绑定部门后将自动出现在神经拓扑与任务看板侧栏";
  $("fsBody").innerHTML = `
    <div class="field"><div class="field-label">项目名称</div><input class="field-input" id="npName" placeholder="例如：独立博客与文档站" /></div>
    <div class="field">
      <div class="field-label">所属部门 Agent</div>
      <select class="field-select" id="npAgent">
        ${depts.map((d) => `<option value="${esc(d.id)}">${esc(d.glyph)} ${esc(d.name)}（${esc(d.id)}）</option>`).join("")}
      </select>
    </div>
    <div class="field"><div class="field-label">工作区目录（可选）</div><input class="field-input" id="npWs" placeholder="./workspaces/my-project" /></div>
    <div class="field"><div class="field-label">项目简介</div><textarea class="field-textarea" id="npDesc" placeholder="一句话说明项目目标..."></textarea></div>
    <div style="display:flex;justify-content:flex-end;margin-top:16px;"><button class="btn-primary" id="btnCreateProjSubmit" type="button">创建项目</button></div>
  `;
  $("btnCreateProjSubmit")?.addEventListener("click", async () => {
    const name = $("npName").value.trim();
    if (!name) return toast("请输入项目名称", "error");
    await api("/api/projects", {
      method: "POST",
      body: JSON.stringify({
        name,
        agentId: $("npAgent").value,
        workspacePath: $("npWs").value.trim(),
        description: $("npDesc").value.trim()
      })
    });
    toast(`已新建项目「${name}」`);
    closeSheets();
    await refreshEverything();
  });
  openSheet("formSheet");
}

function syncEmptyColButtons() {
  $("emptyColSeg")?.querySelectorAll("button").forEach((b) => {
    b.setAttribute("aria-selected", b.dataset.mode === appState.emptyColMode ? "true" : "false");
  });
}

function connectSse() {
  const es = new EventSource("/api/events");
  const ind = $("sseIndicator");
  const txt = $("sseStatusText");
  es.addEventListener("connected", () => {
    ind?.classList.remove("offline");
    if (txt) txt.textContent = "实时同步";
  });
  es.addEventListener("board_updated", () => refreshEverything());
  es.addEventListener("command_updated", () => loadCommandCenter());
  es.addEventListener("live_activity", () => loadBoard());
  es.onerror = () => {
    ind?.classList.add("offline");
    if (txt) txt.textContent = "重连中";
  };
}

function startClock() {
  const tick = () => {
    const d = new Date();
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    if ($("clockText")) $("clockText").textContent = `${hh}:${mm}`;
  };
  tick();
  setInterval(tick, 15_000);
}

setCommandBridge({
  toast,
  openSheet,
  closeSheets,
  getBoard: () => appState.board,
  openTaskSheet,
  refreshEverything,
  jumpToKanbanProject: (pid) => {
    appState.selectedProject = pid;
    switchView("kanban");
    renderSidebar();
    renderKanban();
  }
});

// 事件绑定
$("viewTabs")?.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => switchView(b.dataset.view)));
$("btnThemeTop")?.addEventListener("click", () => {
  appState.theme = appState.theme === "dark" ? "light" : "dark";
  applyTheme();
});
$("btnMaskTop")?.addEventListener("click", () => {
  appState.masked = !appState.masked;
  applyMask();
});
$("btnDecideTop")?.addEventListener("click", () => openDecideSheet());
$("btnNewTask")?.addEventListener("click", () => openNewTaskSheet());
$("btnNewProject")?.addEventListener("click", () => openNewProjectSheet());
$("btnDeleteTask")?.addEventListener("click", async () => {
  if (!appState.activeTaskId || !confirm(`确认永久删除 ${appState.activeTaskId}？`)) return;
  await api(`/api/tasks/${encodeURIComponent(appState.activeTaskId)}`, { method: "DELETE" });
  toast(`已删除 ${appState.activeTaskId}`);
  closeSheets();
  await refreshEverything();
});

$("btnMore")?.addEventListener("click", (e) => {
  e.stopPropagation();
  const menu = $("moreMenu");
  menu?.classList.toggle("hidden");
  $("btnMore")?.setAttribute("aria-expanded", menu?.classList.contains("hidden") ? "false" : "true");
});
document.addEventListener("click", () => $("moreMenu")?.classList.add("hidden"));

$("miPatrol")?.addEventListener("click", async () => {
  const r = await api("/api/ceo/patrol", { method: "POST", body: "{}" });
  toast(r.summary || "即时巡视完成");
  await loadCommandCenter();
});
$("miBrief")?.addEventListener("click", async () => {
  await api("/api/ceo/brief", { method: "POST", body: "{}" });
  toast("CEO 简报已刷新");
  await loadCommandCenter();
});
$("miExportMd")?.addEventListener("click", async () => {
  const r = await api("/api/export-markdown", { method: "POST", body: "{}" });
  toast(`已导出快照（${r.lines} 行）`);
});
$("miHosts")?.addEventListener("click", () => openHostsGuideSheet());

$("scrim")?.addEventListener("click", closeSheets);
document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", closeSheets));

$("focusSeg")?.querySelectorAll("button").forEach((b) => {
  b.addEventListener("click", () => {
    appState.focus = b.dataset.focus;
    $("focusSeg").querySelectorAll("button").forEach((x) => x.setAttribute("aria-selected", x === b ? "true" : "false"));
    renderKanban();
  });
});
$("kbPrioFilter")?.addEventListener("change", (e) => { appState.prio = e.target.value; renderKanban(); });
$("kbSearch")?.addEventListener("input", (e) => { appState.search = e.target.value; renderKanban(); });
$("emptyColSeg")?.querySelectorAll("button").forEach((b) => {
  b.addEventListener("click", () => {
    appState.emptyColMode = b.dataset.mode;
    localStorage.setItem("oas_empty_col", appState.emptyColMode);
    syncEmptyColButtons();
    renderKanban();
  });
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") return closeSheets();
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
  if (e.key === "1") switchView("topology");
  if (e.key === "2") switchView("growth");
  if (e.key === "3") switchView("kanban");
  if (e.key === "n" || e.key === "N") openNewTaskSheet();
  if (e.key === "/") { e.preventDefault(); switchView("kanban"); $("kbSearch")?.focus(); }
});
window.addEventListener("resize", () => { if (appState.view === "topology") requestAnimationFrame(drawRail); });
document.addEventListener("visibilitychange", () => setTopologyAnimationActive(appState.view === "topology" && !document.hidden));

// 启动初始化
applyTheme();
applyMask();
syncEmptyColButtons();
startClock();
switchView(appState.view);
await refreshEverything();
connectSse();
