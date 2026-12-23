import { nowLocalIso } from "./db.mjs";

export function generateCeoBrief(db, { slotLabel = "" } = {}) {
  const now = nowLocalIso();
  const hour = Number(now.slice(11, 13));
  const resolvedSlot = slotLabel || (hour < 12 ? "晨间简报" : hour < 18 ? "午间简报" : "晚间复盘");
  const overview = db.getOverview();
  const lastPatrol = db.getMetaJson("last_patrol", null);
  const growth = db.getGrowthMetricsPayload({ rangeDays: 7, worksWindow: "7d" });

  const waitingLine = overview.waiting.length
    ? `当前 ${overview.waiting.length} 件待创始人拍板：${overview.waiting.slice(0, 3).map((t) => `${t.id}「${t.title.slice(0, 16)}」`).join("；")}`
    : "当前待拍板队列已清空，各专职 Agent 自主稳态推进中";

  const growthLine = growth.accounts.length
    ? `全渠道总粉 ${growth.totalFollowersSum}（近 7 日净增 ${growth.totalDeltaSum >= 0 ? "+" : ""}${growth.totalDeltaSum}）`
    : "暂未接入增长渠道数据";

  const patrolLine = lastPatrol?.siteChecks?.length
    ? `受控服务 ${lastPatrol.siteChecks.filter((s) => s.ok).length}/${lastPatrol.siteChecks.length} 绿灯`
    : "本地底座运行正常";

  const brief = {
    generatedAt: now,
    slotLabel: resolvedSlot,
    summary: `${resolvedSlot}（${now.slice(11, 16)}）：${patrolLine}，在跑 ${overview.inProgress.length} 项；${growthLine}。${waitingLine}。`,
    counts: overview.counts,
    topWaiting: overview.waiting.slice(0, 5).map((t) => ({
      id: t.id,
      priority: t.priority,
      title: t.title,
      projectName: t.projectName,
      progressNote: t.progressNote
    }))
  };

  db.setMetaJson("last_brief", brief);
  db.recordCronRun({
    routineKey: "brief",
    routineLabel: resolvedSlot,
    status: "ok",
    summary: brief.summary.slice(0, 180)
  });
  return brief;
}
