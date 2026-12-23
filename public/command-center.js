/**
 * OnemoreAgentStudio · 神经拓扑 + 数据增长 + 等你拍板抽屉（支持单卡与全局多模型选择）
 */
const $ = (id) => document.getElementById(id);

export function esc(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function maskText(raw) {
  const s = esc(raw);
  return `<span class="maskable">${s}</span>`;
}

export function hideTip() {
  const tip = $("chartTip");
  if (tip) tip.classList.remove("show");
}

const state = {
  commandData: null,
  growthData: null,
  growthRange: localStorage.getItem("oas_growth_range") || "14d",
  worksWindow: localStorage.getItem("oas_works_window") || "7d",
  ledgerFilter: "all",
  termOpen: false,
  animActive: true,
  animId: 0
};

let bridgeRef = {};
export function setCommandBridge(b) {
  bridgeRef = b || {};
}
const bridge = () => bridgeRef;

async function api(url, opts = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", Accept: "application/json", ...(opts.headers || {}) },
    ...opts
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

function toast(msg, type = "ok") {
  bridge().toast?.(msg, type);
}

export function getCommandData() {
  return state.commandData;
}

export async function loadCommandCenter() {
  state.commandData = await api("/api/command-center");
  renderTopology();
  return state.commandData;
}

export async function loadGrowthMetrics() {
  const qs = `range=${encodeURIComponent(state.growthRange)}&works=${encodeURIComponent(state.worksWindow)}`;
  state.growthData = await api(`/api/growth-metrics?${qs}`);
  renderGrowth();
  return state.growthData;
}

export function setTopologyAnimationActive(active) {
  state.animActive = Boolean(active);
  if (!state.animActive && state.animId) {
    cancelAnimationFrame(state.animId);
    state.animId = 0;
  }
}

export function drawRail() {
  const svg = $("railSvg");
  const stage = $("topoStage");
  if (!svg || !stage || $("view-topology")?.classList.contains("hidden")) return;

  const sRect = stage.getBoundingClientRect();
  if (sRect.width < 100 || sRect.height < 100) return;
  svg.setAttribute("viewBox", `0 0 ${sRect.width} ${sRect.height}`);

  const founder = stage.querySelector("#founderNode");
  const ceo = stage.querySelector("#ceoNode");
  const cards = Array.from(stage.querySelectorAll(".agent"));
  if (!founder || !ceo || !cards.length) return;

  const rel = (el) => {
    const r = el.getBoundingClientRect();
    return {
      cx: r.left - sRect.left + r.width / 2,
      top: r.top - sRect.top,
      bottom: r.bottom - sRect.top
    };
  };

  const f = rel(founder);
  const c = rel(ceo);
  const paths = [];
  paths.push(`<path d="M ${f.cx} ${f.bottom} L ${c.cx} ${c.top}" stroke="var(--line-2)" stroke-width="1.5" fill="none" />`);

  const midY = c.bottom + 22;
  for (const card of cards) {
    const pt = rel(card);
    const tone = card.classList.contains("need")
      ? "var(--red-border)"
      : card.classList.contains("active")
        ? "var(--cyan-border)"
        : "var(--line-2)";
    paths.push(
      `<path d="M ${c.cx} ${c.bottom} L ${c.cx} ${midY} C ${c.cx} ${midY + 12}, ${pt.cx} ${pt.top - 12}, ${pt.cx} ${pt.top}" stroke="${tone}" stroke-width="1.4" fill="none" />`
    );
  }
  svg.innerHTML = paths.join("");
}

function modelShortLabel(modelId, options = []) {
  const found = options.find((o) => o.id === modelId);
  if (found) return found.short || found.label.replace("（默认）", "");
  if (!modelId) return "原会话模型";
  if (modelId === "gemini-4-neon-xhigh") return "Neon ExtraHigh";
  if (modelId.includes("tiered") || modelId.includes("orchestrator")) return "Orchestrator";
  return modelId;
}

function renderModelOptionsHtml(options = [], selectedId = "", prefix = "") {
  const groups = [];
  const groupMap = new Map();
  for (const o of options) {
    const g = o.group || "";
    if (!groupMap.has(g)) {
      const arr = [];
      groupMap.set(g, arr);
      groups.push([g, arr]);
    }
    groupMap.get(g).push(o);
  }
  return groups
    .map(([g, items]) => {
      const opts = items
        .map((o) => {
          const text = prefix ? `${prefix}${o.label.replace("（默认）", "")}` : o.label;
          return `<option value="${esc(o.id)}" ${o.id === selectedId ? "selected" : ""}>${esc(text)}</option>`;
        })
        .join("");
      return g ? `<optgroup label="${esc(g)}">${opts}</optgroup>` : opts;
    })
    .join("");
}

function renderTopology() {
  const host = $("view-topology");
  const d = state.commandData;
  if (!host || !d) return;

  const waitCnt = d.waitingTasks?.length || 0;
  const p = d.patrol || {};
  const depts = d.departments || [];
  const deptCols = Math.max(2, Math.min(7, depts.length || 6));

  const ledgerItems = [];
  for (const e of d.escalations || []) {
    ledgerItems.push({
      kind: "esc",
      tone: e.status === "escalated_p0" || e.status === "pending_ceo" ? "rd" : "",
      badge: e.status === "approved_by_founder" ? "创始人已拍板" : e.status === "approved_by_ceo" ? "CEO 已裁决" : "升级待拍板",
      dept: e.fromAgentName || e.fromAgent,
      time: String(e.createdAt || "").slice(5, 16).replace("T", " "),
      title: e.title,
      note: e.decisionSummary || e.recommendedA || e.summary || ""
    });
  }
  for (const dp of d.dispatches || []) {
    ledgerItems.push({
      kind: "heal",
      tone: dp.status === "failed" || dp.status === "escalated_p0" ? "rd" : "",
      badge: dp.status === "verified" ? "自愈验收通过" : dp.status === "escalated_p0" ? "升级 P0" : dp.status === "failed" ? "自愈失败" : "自愈派工中",
      dept: dp.agentName || dp.agentId,
      time: String(dp.createdAt || "").slice(5, 16).replace("T", " "),
      title: dp.title,
      note: dp.resultSummary || ""
    });
  }
  const filteredLedger = ledgerItems.filter((x) => state.ledgerFilter === "all" || x.kind === state.ledgerFilter);

  const nowHour = new Date().getHours() + new Date().getMinutes() / 60;
  const nowPct = Math.max(0, Math.min(100, (nowHour / 24) * 100));

  host.innerHTML = `
    <div class="topo-stage" id="topoStage">
      <svg id="railSvg" aria-hidden="true"></svg>

      <div class="tier">
        <div class="glass founder-node ${waitCnt ? "" : "clear"}" id="founderNode" role="button" tabindex="0">
          <div class="who">
            <div class="avatar">${esc((d.brand?.founderName || "F").slice(0, 1))}</div>
            <div style="min-width:0;">
              <div class="who-name">${esc(d.brand?.founderName || "Founder")}</div>
              <div class="sub">${esc(d.brand?.founderRole || "决策层 · 仅批 P0 红线与方向")}</div>
            </div>
          </div>
          <button class="founder-cta ${waitCnt ? "" : "clear"}" type="button">
            ${waitCnt ? `等你拍板 · ${waitCnt} 件` : "拍板队列已清空"}
          </button>
        </div>
      </div>

      <div class="tier" style="margin-top:26px;">
        <div class="glass ceo-node" id="ceoNode" role="button" tabindex="0" title="点击触发即时巡视或查看简报">
          <div class="radar" aria-hidden="true"><div class="sweep"></div></div>
          <div class="ceo-body">
            <div class="ceo-top">
              <div class="who-name">${esc(d.brand?.ceoName || "CEO Agent")}</div>
              <span class="sub">${esc(d.brand?.ceoModelSummary || "Neon ExtraHigh 主控")}</span>
            </div>
            <div class="ceo-line">${maskText(d.brief?.summary || p.lastPatrol?.summary || "全盘稳态运行中，点击打开拍板队列或刷新简报。")}</div>
            <div class="ceo-meta">
              <span>脚本巡视<b class="num">${p.roundsToday ?? 0}</b> 轮</span>
              <span>实时裁决<b class="num">${p.ceoAutoDecidedToday ?? 0}/${p.escalationsToday ?? 0}</b></span>
              <span class="cy">自愈验收<b class="num">${p.verifiedDispatchesToday ?? 0}/${p.totalDispatchesToday ?? 0}</b></span>
              <span>多宿主生态<b class="num">${(d.hosts || []).length}</b> 端</span>
            </div>
          </div>
        </div>
      </div>

      <div class="agents" style="--dept-cols:${deptCols};">
        ${depts.map((dept) => {
          const stCls = dept.status === "waiting" ? "need" : dept.status === "running" ? "active" : "";
          const stText = dept.status === "waiting" ? `待拍 ${dept.counts?.waiting || 1}` : dept.status === "running" ? "推进中" : "稳态";
          const ns = dept.northStar || { value: "0", label: "指标", delta: "", meter: [0, 3, ""] };
          const maxBar = Math.max(1, ...(dept.chart7d || [0]));
          const [mOn, mTot, mTone] = ns.meter || [0, 4, ""];
          const barsHtml = (dept.chart7d || [0, 0, 0, 0, 0, 0, 0])
            .map((v, idx) => {
              const pct = Math.max(8, Math.round((v / maxBar) * 100));
              return `<div class="bar-slot ${idx === 6 ? "today" : ""}" title="近 7 天第 ${idx + 1} 天：${v} 次动作"><i style="height:${pct}%;"></i></div>`;
            })
            .join("");

          return `
            <article class="agent ${stCls}" data-dept-id="${esc(dept.id)}">
              <div class="a-head">
                <div class="a-title">
                  <div class="glyph">${esc(dept.glyph)}</div>
                  <div class="a-name">${esc(dept.name)}</div>
                </div>
                <span class="state ${stCls}">${esc(stText)}</span>
              </div>
              <div class="a-scope">${esc(dept.scope)}</div>

              <div class="metric">
                <div class="metric-val num">${maskText(ns.value)}</div>
                <div class="metric-label">${esc(ns.label)}</div>
                <div class="metric-delta">${maskText(ns.delta || "")}</div>
                <div class="meter ${esc(mTone || "")}">
                  ${Array.from({ length: Math.max(1, Math.min(8, mTot || 4)) }, (_, k) => `<i class="${k < mOn ? "on" : ""}"></i>`).join("")}
                </div>
              </div>

              <div class="projects">
                ${(dept.subProjects || []).slice(0, 2).map((sp) => {
                  const pCls = sp.status === "waiting" ? "need" : sp.status === "running" ? "active" : "";
                  const pLbl = sp.status === "waiting" ? `待拍 ${sp.counts?.waiting || 1}` : sp.status === "running" ? "推进中" : "稳态";
                  return `
                    <div class="proj">
                      <span class="proj-name">${esc(sp.name)}</span>
                      <span class="proj-st ${pCls}">${esc(pLbl)}</span>
                      <div class="proj-note">${maskText(sp.latestNote)}</div>
                    </div>`;
                }).join("") || `<div class="sub">暂无绑定项目</div>`}
              </div>

              <div class="a-bottom">
                <div class="act-head"><span>7 日活跃</span><b class="num">${(dept.chart7d || []).reduce((a, b) => a + b, 0)}</b></div>
                <div class="bars">${barsHtml}</div>
                <div class="a-foot">
                  <span>${esc(dept.rule)}</span>
                  <span class="sync-time num">${esc(dept.lastUpdate || "--:--")}</span>
                </div>
              </div>
            </article>`;
        }).join("")}
      </div>

      <div class="fold-hint">
        <div class="legend">
          <span><i class="lg" style="background:var(--red);"></i>待创始人拍板</span>
          <span><i class="lg" style="background:var(--cyan);"></i>Agent 活跃推进</span>
          <span><i class="lg" style="background:var(--g2);"></i>稳态待命</span>
        </div>
        <span>向下滚动查看 CEO 简报、自愈账本、24h 节拍、5 端宿主生态与终端日志 ↓</span>
      </div>
    </div>

    <div class="topo-below">
      <div class="below-grid">
        <section class="glass sec">
          <div class="sec-head">
            <div>
              <h2 style="margin:0;">CEO 数据简报</h2>
              <div class="sub" style="margin-top:4px;">生成于 ${esc(String(d.brief?.generatedAt || d.generatedAt).slice(0, 16).replace("T", " "))} · ${esc(d.brief?.slotLabel || "实时")}</div>
            </div>
            <button class="btn-ghost" id="btnRefreshBrief" type="button">刷新简报</button>
          </div>
          <p class="brief-lead">${maskText(d.brief?.summary || "点击「刷新简报」即时生成最新全盘汇总。")}</p>
          <div class="brief-decisions">
            ${(d.waitingTasks || []).slice(0, 4).map((t) => `
              <div class="b-dec" data-open-decide="${esc(t.id)}">
                <span class="b-dec-id ${t.priority === "P0" ? "" : "p1"}">${esc(t.priority)} ${esc(t.id)}</span>
                <span class="b-dec-title">${esc(t.title)}</span>
                <span class="b-dec-go">去拍板 →</span>
                <span class="b-dec-a">${maskText(t.progressNote || "等待创始人确认")}</span>
              </div>`).join("") || `<div class="sub" style="padding-top:12px;">当前没有待拍板事项。</div>`}
          </div>
        </section>

        <section class="glass sec">
          <div class="sec-head">
            <div>
              <h2 style="margin:0;">实时裁决与自愈账本</h2>
              <div class="sub" style="margin-top:4px;">子 Agent 上报裁决与 P2 白名单自愈记录</div>
            </div>
            <div class="seg" id="ledgerSeg">
              <button aria-selected="${state.ledgerFilter === "all"}" data-kind="all" type="button">全部</button>
              <button aria-selected="${state.ledgerFilter === "esc"}" data-kind="esc" type="button">裁决</button>
              <button aria-selected="${state.ledgerFilter === "heal"}" data-kind="heal" type="button">自愈</button>
            </div>
          </div>
          <div class="ledger-list">
            ${filteredLedger.slice(0, 8).map((item) => `
              <div class="led-row">
                <div class="led-top">
                  <span><b class="${item.tone}">${esc(item.badge)}</b> · ${esc(item.dept)}</span>
                  <span class="num">${esc(item.time)}</span>
                </div>
                <div class="led-title">${esc(item.title)}</div>
                <div class="led-note">${maskText(item.note)}</div>
              </div>`).join("") || `<div class="sub" style="padding-top:14px;">当前筛选下暂无记录</div>`}
          </div>
        </section>
      </div>

      <section class="glass sec">
        <div class="sec-head">
          <div>
            <h2 style="margin:0;">24h 自动节拍 & 五大宿主生态</h2>
            <div class="sub" style="margin-top:4px;">同一份零依赖双模 MCP（stdio + /mcp Streamable HTTP）打通 5 个 AI 客户端</div>
          </div>
          <button class="btn-ghost" id="btnOpenHostsInline" type="button">查看 5 端配置指南</button>
        </div>
        <div class="sched-grid">
          <div class="sched-axis">
            <span style="left:0%;">00:00</span>
            <span style="left:25%;">06:00</span>
            <span style="left:50%;">12:00</span>
            <span style="left:75%;">18:00</span>
            <span style="left:100%;">24:00</span>
          </div>
          <div class="sched-label">例行节拍</div>
          <div class="track">
            <div class="now-line" style="left:${nowPct.toFixed(1)}%;" title="当前时间"></div>
            ${(d.routines || []).map((r) => {
              const left = Math.max(2, Math.min(98, (Number(r.hour || 0) / 24) * 100));
              const cls = Number(r.hour || 0) <= nowHour ? "cy" : "future";
              return `<div class="s-dot ${cls}" style="left:${left.toFixed(1)}%;" title="${esc(r.label)}"></div>`;
            }).join("")}
          </div>
        </div>
        <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap;">
          ${(d.hosts || []).map((h) => `
            <div class="glass" style="padding:10px 14px;border-radius:11px;flex:1;min-width:170px;">
              <div style="font-weight:700;color:var(--text);">${esc(h.name)}</div>
              <div class="sub" style="margin-top:3px;">${esc(h.transport)}</div>
            </div>`).join("")}
        </div>
      </section>

      <section class="glass" style="overflow:hidden;">
        <button class="term-toggle" id="btnTermToggle" type="button" aria-expanded="${state.termOpen}">
          <div class="term-summary">
            <b style="color:var(--text);">实时同步终端日志</b>
            <span class="sub">共 ${(d.terminalLogs || []).length} 条 · 默认折叠</span>
            <span class="term-preview">${maskText(d.terminalLogs?.[0]?.summary || "暂无日志")}</span>
          </div>
          <span class="sub">${state.termOpen ? "收起 ▲" : "展开 ▼"}</span>
        </button>
        <div class="term-body ${state.termOpen ? "" : "hidden"}" id="termBody">
          <div class="term-log">
            ${(d.terminalLogs || []).map((l) => `
              <div class="t-line ${l.source === "ceo" ? "ok" : ""}">
                <span class="t-ts num">${esc(l.time)} · ${esc(l.source)}</span>
                <span class="t-dept">${esc(l.tag)}</span>
                <span class="t-msg">${maskText(l.summary)}</span>
              </div>`).join("")}
          </div>
        </div>
      </section>
    </div>
  `;

  $("founderNode")?.addEventListener("click", () => openDecideSheet());
  $("ceoNode")?.addEventListener("click", () => openDecideSheet());
  $("btnRefreshBrief")?.addEventListener("click", async () => {
    try {
      await api("/api/ceo/brief", { method: "POST", body: "{}" });
      toast("CEO 简报已刷新");
      await loadCommandCenter();
    } catch (e) {
      toast(`刷新失败：${e.message}`, "error");
    }
  });
  $("btnOpenHostsInline")?.addEventListener("click", () => openHostsGuideSheet());
  $("btnTermToggle")?.addEventListener("click", () => {
    state.termOpen = !state.termOpen;
    renderTopology();
  });
  host.querySelectorAll("[data-open-decide]").forEach((el) => el.addEventListener("click", () => openDecideSheet()));
  host.querySelectorAll("#ledgerSeg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.ledgerFilter = b.dataset.kind;
      renderTopology();
    });
  });
  host.querySelectorAll(".agent[data-dept-id]").forEach((card) => {
    card.addEventListener("click", () => openDeptSheet(card.dataset.deptId));
  });

  requestAnimationFrame(drawRail);
}

function openDeptSheet(deptId) {
  const dept = (state.commandData?.departments || []).find((x) => x.id === deptId);
  if (!dept) return;
  $("dsMeta").textContent = `${dept.modelBadge} · ${dept.rule}`;
  $("dsTitle").textContent = `${dept.name}（${dept.id}）`;
  $("deptBody").innerHTML = `
    <div class="ins-item warn"><b>隔离红线：</b>${esc(dept.redline)}</div>
    <div class="field">
      <div class="field-label">部门北极星指标</div>
      <div class="field-box"><b>${maskText(dept.northStar?.value || "-")}</b> · ${esc(dept.northStar?.label || "")}<div class="sub" style="margin-top:4px;">${maskText(dept.northStar?.delta || "")}</div></div>
    </div>
    <div class="field">
      <div class="field-label">归属项目（${(dept.subProjects || []).length}）</div>
      ${(dept.subProjects || []).map((sp) => `
        <div class="dq-item" style="margin-top:8px;cursor:pointer;" data-jump-proj="${esc(sp.projectId)}">
          <div class="dq-top"><b>${esc(sp.name)}</b><span class="sub">待拍 ${sp.counts.waiting} · 在跑 ${sp.counts.inProgress} · 交付 ${sp.counts.done}</span></div>
          <div class="dq-sub">${maskText(sp.latestNote)}</div>
        </div>`).join("") || `<div class="sub">暂无项目，可在任务看板侧栏新建。</div>`}
    </div>
    <div class="field">
      <div class="field-label">最近动作</div>
      ${(dept.recentLogs || []).map((l) => `<div class="dq-sub" style="margin-top:6px;"><span class="num">${esc(l.time)}</span> · ${maskText(l.text)}</div>`).join("") || `<div class="sub">暂无近期动作</div>`}
    </div>
  `;
  $("deptBody").querySelectorAll("[data-jump-proj]").forEach((el) => {
    el.addEventListener("click", () => {
      bridge().closeSheets?.();
      bridge().jumpToKanbanProject?.(el.dataset.jumpProj);
    });
  });
  bridge().openSheet?.("deptSheet");
}

function renderGrowth() {
  const host = $("view-growth");
  const g = state.growthData;
  if (!host || !g) return;

  const ws = g.worksSummary || {};
  const win = g.worksWindow || { key: "7d", label: "最近 7 天" };
  const isCustomN = win.type === "count";
  const maxDaily = Math.max(1, ...(g.dailySeries || []).map((d) => Math.abs(d.total || 0)));
  const maxFollowers = Math.max(1, ...(g.accounts || []).map((a) => a.followersTotal || 0));

  // 真实比例转化漏斗（无夸大放大系数，无硬编码兜底 55.6）
  const views = ws.views || 0;
  const likesFavs = (ws.likes || 0) + (ws.favorites || 0);
  const funnelRows = [
    { label: "① 窗口总播放", val: views ? `${views.toLocaleString()} 次` : "暂无数据", pct: views > 0 ? 100 : 0, tone: "var(--g1)" },
    { label: "② 2s 留存（100% - 2s 跳出）", val: ws.avgStay2sPct !== null && ws.avgStay2sPct !== undefined ? `${ws.avgStay2sPct}%` : "暂无数据", pct: ws.avgStay2sPct ?? 0, tone: "var(--cyan)" },
    { label: "③ 5s 完播均值", val: ws.avgStay5sPct !== null && ws.avgStay5sPct !== undefined ? `${ws.avgStay5sPct}%` : "暂无数据", pct: ws.avgStay5sPct ?? 0, tone: "var(--cyan)" },
    { label: "④ 点赞 + 收藏转化（真实占比）", val: ws.likeFavRatePct !== null ? `${likesFavs} 次 (${ws.likeFavRatePct}%)` : "暂无数据", pct: ws.likeFavRatePct ?? 0, tone: "var(--red)" },
    { label: "⑤ 评论率（真实占比）", val: ws.commentRatePct !== null ? `${ws.comments || 0} 条 (${ws.commentRatePct}%)` : "暂无数据", pct: ws.commentRatePct ?? 0, tone: "var(--g1)" },
    { label: "⑥ 分享率（真实占比）", val: ws.shareRatePct !== null ? `${ws.shares || 0} 次 (${ws.shareRatePct}%)` : "暂无数据", pct: ws.shareRatePct ?? 0, tone: "var(--g1)" }
  ];

  host.innerHTML = `
    <div class="page">
      <div class="page-head">
        <div>
          <h1 style="margin:0;font-size:26px;">数据增长中心</h1>
          <div class="sub" style="margin-top:4px;">${esc(g.coverageNote)} · 可通过 REST API <code>/api/growth/snapshots</code> 与 <code>/api/growth/works</code> 接入任意平台数据</div>
        </div>
        <div class="head-actions">
          <div class="seg" id="growthRangeSeg">
            ${["7d", "14d", "30d"].map((r) => `<button type="button" data-range="${r}" aria-selected="${state.growthRange === r}">近 ${r.replace("d", "")} 天</button>`).join("")}
          </div>
          <div class="works-win-ctrl">
            <div class="seg" id="worksWinSeg">
              ${[["1d", "近 1 天"], ["3d", "近 3 天"], ["7d", "近 7 天"], ["30d", "近 30 天"]].map(
                ([k, lbl]) => `<button type="button" data-win="${k}" aria-selected="${win.key === k}">${lbl}</button>`
              ).join("")}
            </div>
            <label class="works-n-box ${isCustomN ? "active" : ""}" title="按最近 N 稿筛选作品明细与互动汇总">
              <span>最近</span>
              <input id="inpWorksN" type="number" min="1" max="200" value="${isCustomN ? win.value : 10}" />
              <span>稿</span>
            </label>
          </div>
        </div>
      </div>

      <div class="kpis">
        <div class="glass kpi">
          <div class="kpi-label"><span>全渠道总粉丝</span><span class="num">${g.accountsWithTotalCount}/${g.totalAccountsCount} 账号</span></div>
          <div class="kpi-val num">${maskText(g.totalFollowersSum.toLocaleString())}<small>+${maskText(g.totalDeltaSum)}</small></div>
          <div class="kpi-foot"><span>统计区间：<b>近 ${g.rangeDays} 天</b></span></div>
        </div>
        <div class="glass kpi">
          <div class="kpi-label"><span>作品总播放</span><span>${esc(win.label)} · ${ws.count || 0} 稿</span></div>
          <div class="kpi-val num">${maskText((ws.views || 0).toLocaleString())}</div>
          <div class="kpi-foot"><span>点赞 <b>${maskText(ws.likes || 0)}</b></span><span>收藏 <b>${maskText(ws.favorites || 0)}</b></span></div>
        </div>
        <div class="glass kpi">
          <div class="kpi-label"><span>2s 留存均值</span><span>${esc(win.label)}</span></div>
          <div class="kpi-val num">${ws.avgStay2sPct !== null && ws.avgStay2sPct !== undefined ? `${ws.avgStay2sPct}%` : "暂无数据"}</div>
          <div class="kpi-foot"><span>5s 完播：<b>${ws.avgStay5sPct !== null && ws.avgStay5sPct !== undefined ? `${ws.avgStay5sPct}%` : "暂无数据"}</b></span></div>
        </div>
        <div class="glass kpi">
          <div class="kpi-label"><span>互动总计（赞/藏/评/转）</span><span>${esc(win.label)}</span></div>
          <div class="kpi-val num">${maskText((likesFavs + (ws.comments || 0) + (ws.shares || 0)).toLocaleString())}</div>
          <div class="kpi-foot"><span>评论 <b>${maskText(ws.comments || 0)}</b></span><span>分享 <b>${maskText(ws.shares || 0)}</b></span></div>
        </div>
      </div>

      <div class="grid-12">
        <section class="glass card col-7">
          <div class="card-head">
            <div><h3 style="margin:0;">每日粉丝净增走势</h3><div class="sub">近 ${g.rangeDays} 天全渠道合并日净增</div></div>
          </div>
          <div style="display:flex;align-items:flex-end;gap:8px;height:210px;padding-top:16px;">
            ${(g.dailySeries || []).map((pt) => {
              const h = Math.max(4, Math.round((Math.max(0, pt.total) / maxDaily) * 100));
              return `
                <div style="flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:6px;" title="${esc(pt.date)}：+${pt.total} 粉（${esc(pt.driver)}）">
                  <span class="sub num" style="font-size:11px;">${pt.total > 0 ? `+${pt.total}` : ""}</span>
                  <div style="width:100%;height:${h}%;background:${pt.total > 0 ? "var(--cyan)" : "var(--bar-track)"};border-radius:4px 4px 2px 2px;opacity:${pt.total > 0 ? 0.88 : 0.4};"></div>
                  <span class="sub num" style="font-size:11px;">${esc(pt.day)}</span>
                </div>`;
            }).join("")}
          </div>
        </section>

        <section class="glass card col-5">
          <div class="card-head">
            <div><h3 style="margin:0;">渠道账号矩阵（${(g.accounts || []).length}）</h3><div class="sub">支持通过 API 推送真实采集快照</div></div>
          </div>
          <div class="fleet">
            ${(g.accounts || []).map((a) => {
              const barPct = a.followersTotal ? Math.max(4, Math.round((a.followersTotal / maxFollowers) * 100)) : 0;
              return `
                <div class="fl">
                  <div style="min-width:0;">
                    <div class="fl-name">${esc(a.name)}</div>
                    <div class="fl-group">${esc(a.groupLabel)} · ${esc(a.syncLabel)}</div>
                    <div class="fl-bar"><i style="width:${barPct}%;"></i></div>
                  </div>
                  <div class="fl-total num ${a.followersTotal === null ? "na" : ""}">${a.followersTotal === null ? "未提供" : maskText(a.followersTotal.toLocaleString())}</div>
                  <div class="fl-delta num ${a.followersDelta > 0 ? "up" : ""}">${a.followersDelta === null ? "基线中" : `${a.followersDelta >= 0 ? "+" : ""}${a.followersDelta}`}</div>
                </div>`;
            }).join("")}
          </div>
        </section>
      </div>

      <div class="grid-12">
        <section class="glass card col-5">
          <div class="card-head">
            <div><h3 style="margin:0;">真实比例转化漏斗</h3><div class="sub">严格按当前口径「${esc(win.label)}」实算，无人工放大系数</div></div>
          </div>
          <div class="funnel">
            ${funnelRows.map((row) => `
              <div>
                <div class="fn-row"><span>${esc(row.label)}</span><b class="num">${maskText(row.val)}</b></div>
                <div class="fn-bar"><i style="width:${row.pct > 0 ? Math.max(2, Math.min(100, row.pct)) : 0}%;background:${row.tone};"></i></div>
              </div>`).join("")}
          </div>
          <div class="fn-scale-note">条宽 = 真实占比（仅对非零极小值保留 2% 可见条，缺数据时直报「暂无数据」）。</div>
        </section>

        <section class="glass card col-7">
          <div class="card-head">
            <div><h3 style="margin:0;">作品互动明细（${esc(win.label)} · 共 ${ws.count || 0} 稿）</h3><div class="sub">库内共 ${g.worksTotalInDb || 0} 稿，切换上方口径实时重算</div></div>
          </div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>作品</th><th>播放</th><th>赞</th><th>藏</th><th>评</th><th>转</th><th>2s 跳出</th><th>5s 完播</th></tr>
              </thead>
              <tbody>
                ${(g.works || []).map((w) => `
                  <tr>
                    <td class="w-title">${esc(w.title)}<div class="w-sub num">${esc(w.publishedAt)}</div></td>
                    <td class="strong num">${maskText(w.views.toLocaleString())}</td>
                    <td class="num">${maskText(w.likes)}</td>
                    <td class="num">${maskText(w.favorites)}</td>
                    <td class="num">${maskText(w.comments)}</td>
                    <td class="num">${maskText(w.shares)}</td>
                    <td class="num ${w.bounce2sPct !== null && w.bounce2sPct > 45 ? "lo" : "hi"}">${w.bounce2sPct === null ? "—" : `${w.bounce2sPct}%`}</td>
                    <td class="num ${w.stay5sPct !== null && w.stay5sPct >= 30 ? "hi" : ""}">${w.stay5sPct === null ? "—" : `${w.stay5sPct}%`}</td>
                  </tr>`).join("") || `<tr><td colspan="8" style="text-align:center;padding:24px;" class="sub">当前时间窗口内暂无作品记录</td></tr>`}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  `;

  host.querySelectorAll("#growthRangeSeg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.growthRange = b.dataset.range;
      localStorage.setItem("oas_growth_range", state.growthRange);
      loadGrowthMetrics();
    });
  });
  host.querySelectorAll("#worksWinSeg button").forEach((b) => {
    b.addEventListener("click", () => {
      state.worksWindow = b.dataset.win;
      localStorage.setItem("oas_works_window", state.worksWindow);
      loadGrowthMetrics();
    });
  });
  $("inpWorksN")?.addEventListener("change", (e) => {
    const n = Math.max(1, Math.min(200, Number(e.target.value) || 10));
    state.worksWindow = `n:${n}`;
    localStorage.setItem("oas_works_window", state.worksWindow);
    loadGrowthMetrics();
  });
}

// ==================== 等你拍板抽屉（支持单卡与全局模型选择） ====================

export async function openDecideSheet() {
  await loadCommandCenter();
  renderDecideBody();
  bridge().openSheet?.("decideSheet");
}

function renderDispatchQueueHtml(jobs = [], modelOptions = [], agBridge = null, cliRunners = [], runningCliJobs = {}) {
  const visible = jobs.filter((j) => j.status !== "cancelled").slice(0, 6);
  if (!visible.length) return "";
  const isBridgeOk = Boolean(agBridge?.connected);
  const readyCli = (cliRunners || []).filter((r) => r.ready);
  const statusMap = {
    queued: ["排队待接单", "queued"],
    claimed: ["正在执行中...", "queued"],
    dispatched: ["已拉起/完成", "dispatched"],
    failed: ["执行失败", "failed"]
  };
  return `
    <div class="dq-section">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
        <b style="font-size:var(--fs-body);">最近自动派工进度</b>
        <span class="sub">${isBridgeOk ? "Antigravity 直连秒拉起" : "Antigravity 未直连"}${readyCli.length ? ` · CLI 就绪 ${readyCli.map((r) => r.id).join("/")}` : " · MCP 可主动接单"}</span>
      </div>
      <div class="dq-list">
        ${visible.map((j) => {
          const activeCli = runningCliJobs?.[j.id];
          const [stLabelRaw, stCls] = statusMap[j.status] || [j.status, "queued"];
          const stLabel = activeCli ? `CLI 后台执行中 (PID ${activeCli.pid})` : j.mode === "cli_runner" && j.status === "dispatched" ? "CLI 执行完成" : stLabelRaw;
          const runnerLabel = (cliRunners || []).find((r) => r.id === j.runnerId)?.label || j.runnerId || "CLI";
          const modeLabel = j.mode === "reuse_session"
            ? "原会话续跑（沿用原模型）"
            : j.mode === "cli_runner"
              ? `CLI 后台 · ${runnerLabel}`
              : `新会话 · ${modelShortLabel(j.model, modelOptions)}`;
          const ts = String(j.dispatchedAt || j.createdAt || "").slice(5, 16).replace("T", " ");
          let subHtml = "";
          if (activeCli) {
            subHtml = `${esc(modeLabel)} · 正在后台运行（已耗时 ${Math.max(1, Math.round((activeCli.durationMs || 0) / 1000))}s），可点击「查看输出」或「中止进程」。`;
          } else if (j.status === "dispatched") {
            subHtml = `${j.mode === "cli_runner" ? "执行器" : "会话名称"}：<span class="maskable">${esc(j.conversationTitle || j.conversationId.slice(0, 12) || "已接单")}</span> · ${esc(modeLabel)}`;
          } else if (j.status === "failed") {
            subHtml = `错误：${esc(j.error || "本地执行器或会话服务暂不可达")}`;
          } else if (j.mode === "cli_runner") {
            subHtml = `${esc(modeLabel)} · 点击下方「立即执行」将由看板后台直接启动 CLI 推进。`;
          } else if (j.mode === "new_session" && isBridgeOk) {
            subHtml = `Antigravity 直连已就绪，点击下方「立即拉起」即可秒开新会话。`;
          } else {
            subHtml = `模式：${esc(modeLabel)} · 等待活跃宿主 Hook / MCP 接单，或点击「复制派工口令」粘贴到任意 AI 客户端。`;
          }
          return `
            <div class="dq-item ${stCls}">
              <div class="dq-top">
                <span class="dq-badge ${stCls}">${esc(stLabel)} · ${esc(j.taskId)}（方案 ${esc(j.choice)}）</span>
                <span class="sub num">${esc(ts)}</span>
              </div>
              <div class="dq-title">${esc(j.taskTitle || j.taskId)}</div>
              <div class="dq-sub">${subHtml}</div>
              <div class="dq-acts">
                ${j.status === "queued" && (j.mode === "new_session" || j.mode === "cli_runner") ? `<button type="button" class="dq-btn-primary" data-dq-now="${esc(j.id)}">${j.mode === "cli_runner" ? "立即执行" : "立即拉起"}</button>` : ""}
                ${activeCli ? `<button type="button" data-dq-kill="${esc(j.id)}">中止进程</button>` : ""}
                ${j.mode === "cli_runner" ? `<button type="button" data-dq-output="${esc(j.id)}">查看输出</button>` : ""}
                ${j.status === "queued" ? `<button type="button" data-dq-cancel="${esc(j.id)}">撤回派工</button>` : ""}
                ${j.status === "failed" ? `<button type="button" class="dq-btn-primary" data-dq-retry="${esc(j.id)}">${j.mode === "cli_runner" ? "重试执行" : "重试拉起"}</button>` : ""}
                ${j.promptText ? `<button type="button" data-dq-copy="${esc(j.id)}">复制派工口令</button>` : ""}
              </div>
            </div>`;
        }).join("")}
      </div>
    </div>`;
}

function renderDecideBody() {
  const board = bridge().getBoard?.();
  const cmd = state.commandData;
  const waiting = (board?.tasks || cmd?.waitingTasks || [])
    .filter((t) => t.status === "waiting")
    .sort((a, b) => (a.priority || "P2").localeCompare(b.priority || "P2"));
  const settings = cmd?.dispatchSettings || {
    autoEnabled: true,
    defaultModel: "gemini-4-neon-xhigh",
    modelOptions: [{ id: "gemini-4-neon-xhigh", label: "Neon ExtraHigh（默认）", short: "Neon ExtraHigh", group: "Gemini 4 Neon" }]
  };
  const defaultShort = modelShortLabel(settings.defaultModel, settings.modelOptions);
  const dispatchJobs = cmd?.dispatchQueue || [];
  const jobById = new Map(dispatchJobs.map((j) => [j.id, j]));
  const escs = cmd?.escalations || [];
  const agBridge = cmd?.bridge || { connected: false, lsAddress: "", lastError: "" };
  const isBridgeOk = Boolean(agBridge.connected);
  const cliRunners = cmd?.cliRunners || [];
  const readyCliRunners = cliRunners.filter((r) => r.ready);
  const runningCliJobs = cmd?.runningCliJobs || {};

  $("decideSheetTitle").textContent = waiting.length ? `等你拍板 · ${waiting.length} 件` : "等你拍板 · 已清空";

  const ctrlBarHtml = `
    <div class="dispatch-ctrl">
      <div class="dispatch-ctrl-row">
        <label class="dispatch-toggle">
          <input type="checkbox" id="chkAutoDispatch" ${settings.autoEnabled ? "checked" : ""} />
          <span>拍板后自动派工（${settings.autoEnabled ? "已开启" : "已暂停"}）</span>
        </label>
        <select class="dispatch-model-select" id="selDispatchModel" aria-label="新会话全局默认模型" ${settings.autoEnabled ? "" : "disabled"}>
          ${renderModelOptionsHtml(settings.modelOptions || [], settings.defaultModel, "默认：")}
        </select>
      </div>
      <div class="dispatch-bridge-bar ${isBridgeOk ? "is-ok" : "is-off"}">
        <span class="dispatch-bridge-dot">${isBridgeOk ? "● Antigravity 直连就绪" : "○ Antigravity 未直连"}</span>
        <span>${isBridgeOk ? `新会话拍板将 1 秒内直接拉起（${esc(agBridge.lsAddress || "127.0.0.1")}）` : esc(agBridge.lastError || "启用 Antigravity Hook 或调用一次 MCP 后自动激活秒级直连")}</span>
      </div>
      <div class="dispatch-bridge-bar ${readyCliRunners.length ? "is-ok" : "is-off"}" style="margin-top:6px;">
        <span class="dispatch-bridge-dot">${readyCliRunners.length ? `● CLI 后台执行就绪 (${readyCliRunners.length})` : "○ CLI 后台执行未开启"}</span>
        <span>${readyCliRunners.length ? `已就绪：${esc(readyCliRunners.map((r) => r.label).join(" / "))}` : "可在 company.config.json 开启 codex / dsh / claude Runner；WorkBuddy/豆包可调 oas_claim_dispatch 接单"}</span>
      </div>
      <div class="sub">「新会话」默认用 ${esc(defaultShort)} 秒级直连拉起；「CLI 后台」直接在项目目录 spawn 本地代理推进；「原会话续跑」沿用原模型并注入 P0 红线护栏。</div>
    </div>`;

  const listHtml = waiting.length
    ? waiting.map((t, i) => {
        const escItem = escs.find((x) => x.taskId === t.id && (x.recommendedA || x.alternativeB));
        const optA = escItem?.recommendedA || "按当前最新进展直接放行，交由对应 Agent 转入「进行中」继续执行";
        const optB = escItem?.alternativeB || "直接拍板收口完成，归档至「已完成」列";
        const optBTarget = escItem?.alternativeB ? "in_progress" : "done";
        const hasOrigSess = Boolean(t.lastSessionId);
        const sessLabel = t.lastSessionTitle || (t.lastSessionId ? t.lastSessionId.slice(0, 12) : "");

        return `
          <div class="q" data-q-card="${i}">
            <span class="q-id ${t.priority === "P0" ? "" : "p1"}">${esc(t.priority)} ${esc(t.id)} · ${esc(t.projectName || "")}</span>
            <div class="q-title">${esc(t.title)}</div>
            <div class="q-why">${maskText(t.progressNote || t.description || "等待创始人确认方向后继续推进")}</div>
            <div class="opts">
              <label class="opt sel">
                <input type="radio" name="dq_${i}" value="A" data-target="in_progress" data-plan="${esc(optA)}" checked />
                <div><b>推荐 A · 批准推进</b><span>${maskText(optA)}</span></div>
              </label>
              <label class="opt">
                <input type="radio" name="dq_${i}" value="B" data-target="${optBTarget}" data-plan="${esc(optB)}" />
                <div><b>备选 B · ${optBTarget === "done" ? "直接收口完成" : "按备选执行"}</b><span>${maskText(optB)}</span></div>
              </label>
            </div>
            ${settings.autoEnabled ? `
              <div class="q-mode-row">
                <div class="q-mode-top">
                  <span class="sub">执行方式：${hasOrigSess ? `原会话「<span class="maskable">${esc(sessLabel.slice(0, 18))}</span>」` : "新建会话或后台执行"}</span>
                  <div class="seg" data-mode-seg="${i}">
                    <button type="button" data-mode="new_session" aria-selected="true">新会话</button>
                    ${hasOrigSess ? `<button type="button" data-mode="reuse_session" aria-selected="false">原会话续跑</button>` : ""}
                    ${readyCliRunners.length ? `<button type="button" data-mode="cli_runner" aria-selected="false">CLI 后台</button>` : ""}
                  </div>
                </div>
                <div class="q-model-row" data-model-row="${i}">
                  <span class="sub" data-model-hint="${i}">新会话模型</span>
                  <select class="dispatch-model-select q-model-select" data-card-model="${i}" aria-label="选择本次新会话模型">
                    ${renderModelOptionsHtml(settings.modelOptions || [], settings.defaultModel)}
                  </select>
                </div>
                ${readyCliRunners.length ? `
                  <div class="q-model-row hidden" data-cli-row="${i}">
                    <span class="sub">本地 CLI 引擎</span>
                    <select class="dispatch-model-select q-model-select" data-card-runner="${i}" aria-label="选择本地 CLI 执行器">
                      ${readyCliRunners.map((r) => `<option value="${esc(r.id)}">${esc(r.label)}</option>`).join("")}
                    </select>
                  </div>` : ""}
              </div>` : ""}
            <div class="q-act">
              <button class="btn-ghost" data-view-task="${esc(t.id)}" type="button">详情</button>
              <button class="btn-ghost" data-done-id="${esc(t.id)}" type="button">直接收口</button>
              ${settings.autoEnabled
                ? `<button class="btn-ghost" data-approve-only="${esc(t.id)}" data-q-idx="${i}" type="button">仅改状态</button>
                   <button class="btn-primary" data-approve-dispatch="${esc(t.id)}" data-q-idx="${i}" type="button">${isBridgeOk ? "批准并拉起新会话" : "批准并派工"}</button>`
                : `<button class="btn-primary" data-approve-only="${esc(t.id)}" data-q-idx="${i}" type="button">按所选方案批准</button>`}
            </div>
          </div>`;
      }).join("")
    : `<div style="padding:32px 0;text-align:center;"><h3 style="color:var(--cyan);">所有待拍板事项已批复</h3><p class="sub" style="margin-top:8px;">各专职 Agent 正在自主推进中。</p></div>`;

  $("decideBody").innerHTML = ctrlBarHtml + listHtml + renderDispatchQueueHtml(dispatchJobs, settings.modelOptions, agBridge, cliRunners, runningCliJobs);

  $("chkAutoDispatch")?.addEventListener("change", async (e) => {
    await api("/api/dispatch-settings", { method: "PATCH", body: JSON.stringify({ autoEnabled: Boolean(e.target.checked) }) });
    toast(e.target.checked ? "已开启自动派工队列" : "已暂停自动派工");
    await loadCommandCenter();
    renderDecideBody();
  });

  $("selDispatchModel")?.addEventListener("change", async (e) => {
    await api("/api/dispatch-settings", { method: "PATCH", body: JSON.stringify({ defaultModel: e.target.value }) });
    toast(`全局默认模型已切换为 ${modelShortLabel(e.target.value, settings.modelOptions)}`);
    await loadCommandCenter();
    renderDecideBody();
  });

  $("decideBody").querySelectorAll(".opt input").forEach((inp) => {
    inp.addEventListener("change", () => {
      inp.closest(".opts").querySelectorAll(".opt").forEach((o) => o.classList.toggle("sel", o.contains(inp)));
    });
  });

  $("decideBody").querySelectorAll("[data-mode-seg]").forEach((seg) => {
    const idx = seg.dataset.modeSeg;
    const row = $("decideBody").querySelector(`[data-model-row="${idx}"]`);
    const cliRow = $("decideBody").querySelector(`[data-cli-row="${idx}"]`);
    const sel = $("decideBody").querySelector(`[data-card-model="${idx}"]`);
    const hint = $("decideBody").querySelector(`[data-model-hint="${idx}"]`);
    const primaryBtn = $("decideBody").querySelector(`[data-approve-dispatch][data-q-idx="${idx}"]`);
    seg.querySelectorAll("button").forEach((b) => {
      b.addEventListener("click", () => {
        seg.querySelectorAll("button").forEach((x) => x.setAttribute("aria-selected", x === b ? "true" : "false"));
        const isReuse = b.dataset.mode === "reuse_session";
        const isCli = b.dataset.mode === "cli_runner";
        if (row) {
          row.classList.toggle("hidden", isCli);
          row.classList.toggle("is-disabled", isReuse);
        }
        if (cliRow) cliRow.classList.toggle("hidden", !isCli);
        if (sel) sel.disabled = isReuse || isCli;
        if (hint) hint.textContent = isReuse ? "续跑将沿用原会话模型" : "新会话模型";
        if (primaryBtn) {
          primaryBtn.textContent = isCli
            ? "批准并启动 CLI 推进"
            : isReuse
              ? "写入原会话待办"
              : isBridgeOk
                ? "批准并拉起新会话"
                : "批准并派工";
        }
      });
    });
  });

  $("decideBody").querySelectorAll("[data-view-task]").forEach((b) => b.addEventListener("click", () => bridge().openTaskSheet?.(b.dataset.viewTask)));
  $("decideBody").querySelectorAll("[data-done-id]").forEach((b) => {
    b.addEventListener("click", async () => {
      await api(`/api/tasks/${encodeURIComponent(b.dataset.doneId)}/progress`, {
        method: "POST",
        body: JSON.stringify({ note: "创始人拍板收口完成", status: "done", source: "manual" })
      });
      toast(`${b.dataset.doneId} 已收口完成`);
      await bridge().refreshEverything?.();
      renderDecideBody();
    });
  });

  const submitApprove = async (tid, qi, shouldDispatch) => {
    const picked = $("decideBody").querySelector(`input[name="dq_${qi}"]:checked`);
    const choice = picked?.value || "A";
    const nextStatus = picked?.dataset.target || "in_progress";
    const planText = picked?.dataset.plan || "";
    const modeBtn = $("decideBody").querySelector(`[data-mode-seg="${qi}"] button[aria-selected="true"]`);
    const mode = modeBtn?.dataset.mode || "new_session";
    const runnerId = mode === "cli_runner" ? ($("decideBody").querySelector(`[data-card-runner="${qi}"]`)?.value || readyCliRunners[0]?.id || "") : "";
    const model = $("decideBody").querySelector(`[data-card-model="${qi}"]`)?.value || settings.defaultModel;
    const label = modelShortLabel(model, settings.modelOptions);
    const res = await api(`/api/tasks/${encodeURIComponent(tid)}/approve-and-dispatch`, {
      method: "POST",
      body: JSON.stringify({ choice, planText, nextStatus, dispatch: shouldDispatch, mode, model, runnerId, source: "manual" })
    });
    if (res.deduped) toast(`${tid} 5 分钟内已有排队工单，已自动防重`);
    else if (res.dispatchedImmediately && res.via === "cli_runner") toast(`${tid} 已启动 CLI(${runnerId}) 后台推进（PID ${res.pid || "-"}）`);
    else if (res.dispatchedImmediately) toast(`${tid} 已直连拉起 Antigravity 新会话（${label}），正在推进`);
    else if (res.directDispatchError) toast(`${tid} 已批准入队，直连拉起失败：${res.directDispatchError}`, "error");
    else if (res.dispatchedToQueue) toast(mode === "reuse_session" ? `${tid} 已入队，等待原会话续跑` : `${tid} 已批准并入队（${label}）`);
    else toast(`${tid} 已按方案 ${choice} 批复`);
    await bridge().refreshEverything?.();
    renderDecideBody();
  };

  $("decideBody").querySelectorAll("[data-approve-only]").forEach((b) => b.addEventListener("click", () => submitApprove(b.dataset.approveOnly, b.dataset.qIdx, false)));
  $("decideBody").querySelectorAll("[data-approve-dispatch]").forEach((b) => b.addEventListener("click", () => submitApprove(b.dataset.approveDispatch, b.dataset.qIdx, true)));

  $("decideBody").querySelectorAll("[data-dq-now]").forEach((b) => {
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const res = await api(`/api/dispatch-queue/${encodeURIComponent(b.dataset.dqNow)}/dispatch-now`, { method: "POST", body: "{}" });
        toast(res.via === "cli_runner" ? `已启动 CLI 后台执行（PID ${res.pid || "-"}）` : "已直连拉起新会话，正在推进");
        await bridge().refreshEverything?.();
        renderDecideBody();
      } catch (err) {
        toast(`立即执行失败：${err.message}`, "error");
        await loadCommandCenter();
        renderDecideBody();
      }
    });
  });
  $("decideBody").querySelectorAll("[data-dq-kill]").forEach((b) => {
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        await api(`/api/dispatch-queue/${encodeURIComponent(b.dataset.dqKill)}/kill`, { method: "POST", body: "{}" });
        toast("已发送中止信号给后台 CLI 进程");
        await loadCommandCenter();
        renderDecideBody();
      } catch (err) {
        toast(`中止失败：${err.message}`, "error");
      }
    });
  });
  $("decideBody").querySelectorAll("[data-dq-output]").forEach((b) => {
    b.addEventListener("click", async () => {
      try {
        const data = await api(`/api/dispatch-queue/${encodeURIComponent(b.dataset.dqOutput)}/output`);
        const run = data.run;
        const job = data.job;
        const txt = run?.output?.trim() || job?.error || "暂无实时输出";
        if ($("formSheet") && $("fsBody") && $("fsTitle")) {
          $("fsTitle").textContent = `CLI 执行输出 · ${job?.taskId || b.dataset.dqOutput}`;
          if ($("fsSub")) $("fsSub").textContent = `${run?.runnerLabel || job?.runnerId || "CLI"} · PID ${run?.pid || "-"}`;
          $("fsBody").innerHTML = `
            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
              <span class="sub">状态：${esc(run?.status || job?.status || "-")} · PID：${esc(run?.pid || "-")}</span>
              <span class="sub">耗时：${run?.durationMs ? `${(run.durationMs / 1000).toFixed(1)}s` : "-"}</span>
            </div>
            <pre style="margin:0;padding:12px;border-radius:10px;background:var(--bg-1);border:1px solid var(--line-2);max-height:65vh;overflow:auto;white-space:pre-wrap;word-break:break-word;font-size:12px;line-height:1.55;">${esc(txt)}</pre>`;
          bridge().openSheet?.("formSheet");
        }
      } catch (err) {
        toast(`读取输出失败：${err.message}`, "error");
      }
    });
  });
  $("decideBody").querySelectorAll("[data-dq-cancel]").forEach((b) => {
    b.addEventListener("click", async () => {
      await api(`/api/dispatch-queue/${encodeURIComponent(b.dataset.dqCancel)}/cancel`, { method: "POST", body: "{}" });
      toast("已撤回派工单");
      await loadCommandCenter();
      renderDecideBody();
    });
  });
  $("decideBody").querySelectorAll("[data-dq-retry]").forEach((b) => {
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        const res = await api(`/api/dispatch-queue/${encodeURIComponent(b.dataset.dqRetry)}/retry`, { method: "POST", body: "{}" });
        toast(res.dispatchedImmediately ? (res.via === "cli_runner" ? "已重新启动 CLI 执行" : "已直连拉起新会话") : "已重新入队等待接单");
        await loadCommandCenter();
        renderDecideBody();
      } catch (err) {
        toast(`重试失败：${err.message}`, "error");
      }
    });
  });
  $("decideBody").querySelectorAll("[data-dq-copy]").forEach((b) => {
    b.addEventListener("click", async () => {
      const job = jobById.get(b.dataset.dqCopy);
      if (job?.promptText) {
        await navigator.clipboard.writeText(job.promptText);
        toast("已复制派工口令，可直接粘贴到任意 AI 客户端");
      }
    });
  });
}

export function openHostsGuideSheet() {
  const origin = window.location.origin;
  $("fsTitle").textContent = "五大宿主生态接入指南";
  $("fsSub").textContent = "零依赖双模 MCP（stdio + Streamable HTTP）一键打通";
  $("fsBody").innerHTML = `
    <div class="ins-item good">
      <b>最快方式（推荐）：</b>在仓库目录运行 <code>node scripts/setup.mjs</code> 自动生成配置，或直接把 <code>skills/onemore-agent-studio/SKILL.md</code> 丢给你的 AI 客户端说「帮我装好这套看板」。
    </div>
    <div class="field">
      <div class="field-label">Streamable HTTP MCP 端点（DeepSeek Harness / WorkBuddy 直连）</div>
      <div class="field-box"><code class="num">${esc(origin)}/mcp</code></div>
    </div>
    <div class="field">
      <div class="field-label">五大宿主支持矩阵</div>
      <div class="dq-list">
        <div class="dq-item dispatched"><b>1. Antigravity</b><div class="dq-sub">stdio MCP + 完整生命周期 Hook（自动认卡、呼吸灯、拍板自动拉起新会话/原会话续跑）。目录：<code>adapters/antigravity/</code></div></div>
        <div class="dq-item"><b>2. OpenAI Codex</b><div class="dq-sub">stdio MCP（<code>~/.codex/config.toml</code>）+ <code>AGENTS.md</code> 里程碑协作规范。目录：<code>adapters/codex/</code></div></div>
        <div class="dq-item"><b>3. DeepSeek Harness (dsh)</b><div class="dq-sub"><code>@deepseek-ai/dsh-mcp-client</code> 支持 <code>stdio</code> 与 <code>streamable-http</code> 双模 + Cordis 呼吸灯插件。目录：<code>adapters/deepseek-harness/</code></div></div>
        <div class="dq-item"><b>4. 腾讯 WorkBuddy</b><div class="dq-sub"><code>~/.workbuddy/mcp.json</code> 支持 <code>stdio</code> / <code>streamableHttp</code> + Skill 目录。目录：<code>adapters/workbuddy/</code></div></div>
        <div class="dq-item"><b>5. 豆包电脑版（豆包工作）</b><div class="dq-sub">客户端「连接器管理 → 新建自定义连接器（本地 stdio）」+ 粘贴口语化中文 Skill 引导词。目录：<code>adapters/doubao/</code></div></div>
      </div>
    </div>
  `;
  bridge().openSheet?.("formSheet");
}
