import { nowLocalIso, todayLocalDate } from "./db.mjs";

async function probeUrl(site, timeoutMs = 4000) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(site.url, { method: "GET", signal: controller.signal });
    return {
      name: site.name,
      url: site.url,
      ok: res.status >= 200 && res.status < 400,
      status: res.status,
      ms: Date.now() - started
    };
  } catch (err) {
    return {
      name: site.name,
      url: site.url,
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error: String(err?.message || err).slice(0, 120)
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runHealthPatrol(db, { trigger = "manual", skipNetwork = false } = {}) {
  const sites = (db.config.monitoredSites || []).filter((s) => s && s.enabled !== false && s.url);
  const siteChecks = skipNetwork ? [] : await Promise.all(sites.map((s) => probeUrl(s)));
  const overview = db.getOverview();
  const today = todayLocalDate();
  const overdue = overview.dueTodayOrOverdue.filter((t) => t.dueDate && t.dueDate.slice(0, 10) < today);

  const findings = [];
  const failedSites = siteChecks.filter((s) => !s.ok);
  if (failedSites.length > 0) findings.push(`服务异常 ${failedSites.map((s) => s.name).join("/")}`);
  if (overview.waiting.length > 0) findings.push(`待创始人拍板 ${overview.waiting.length} 件`);
  if (overdue.length > 0) findings.push(`逾期任务 ${overdue.length} 项`);

  const okSites = siteChecks.filter((s) => s.ok).length;
  const siteSummary = siteChecks.length ? `受控服务 ${okSites}/${siteChecks.length} 绿灯 · ` : "";
  const summary = `例行巡视：${siteSummary}在跑 ${overview.inProgress.length} / 待拍 ${overview.waiting.length}${findings.length ? ` · ${findings.join("，")}` : " · 全盘平稳"}`;

  const result = {
    ok: failedSites.length === 0,
    trigger,
    runAt: nowLocalIso(),
    waitingCount: overview.waiting.length,
    inProgressCount: overview.inProgress.length,
    overdueCount: overdue.length,
    siteChecks,
    findings,
    summary
  };

  db.setMetaJson("last_patrol", result);
  db.recordCronRun({
    routineKey: "patrol",
    routineLabel: "例行巡视",
    status: result.ok ? "ok" : "alert",
    summary,
    details: result
  });
  return result;
}
