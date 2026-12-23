import { todayLocalDate, nowLocalIso } from "./db.mjs";

/**
 * 为首次启动灌入一套 100% 脱敏、虚构但真实感拉满的一人公司 Demo 演示数据，
 * 帮助用户 3 秒看到液态玻璃三视图（神经拓扑 + 增长数据 + 任务看板）与拍板派工全貌。
 */
export function seedDemoIfEmpty(db) {
  const existing = db.listProjects();
  if (existing.length > 0) return { seeded: false, reason: "already_populated" };

  const today = todayLocalDate();
  const todayMs = Date.parse(`${today}T00:00:00+08:00`);
  const dayOffset = (delta) => new Date(todayMs + delta * 86400_000 + 8 * 3600_000).toISOString().slice(0, 10);

  const demoProjects = [
    {
      id: "proj_checkout",
      name: "自动发货与订阅收银台",
      category: "商业变现",
      agentId: "commerce",
      color: "#4CC4BC",
      workspacePath: "./workspaces/checkout-service",
      docPath: "./docs/checkout-handoff.md",
      description: "独立产品支付回调、自动发卡与订单对账流水线"
    },
    {
      id: "proj_content",
      name: "AI 技术频道内容工厂",
      category: "内容增长",
      agentId: "growth",
      color: "#4CC4BC",
      workspacePath: "./workspaces/content-pipeline",
      docPath: "./docs/content-handoff.md",
      description: "长视频脚本、动效包装、多平台发布与 +24h 数据复盘"
    },
    {
      id: "proj_saas",
      name: "SoloSaaS 桌面与 Web 端",
      category: "产品与工程",
      agentId: "product",
      color: "#4CC4BC",
      workspacePath: "./workspaces/solo-saas",
      docPath: "./docs/saas-handoff.md",
      description: "核心桌面端应用迭代、自动化测试与官网 SEO/GEO 优化"
    },
    {
      id: "proj_lab",
      name: "AI 交互与 3D 实验室",
      category: "创意与实验",
      agentId: "creative",
      color: "#4CC4BC",
      workspacePath: "./workspaces/creative-lab",
      docPath: "./docs/lab-handoff.md",
      description: "实时 WebGL 原型、Agent 工作流实验与新模型评测"
    },
    {
      id: "proj_ops",
      name: "知识库与多宿主基建",
      category: "知识库基建",
      agentId: "knowledge",
      color: "#4CC4BC",
      workspacePath: "./workspaces/knowledge-ops",
      docPath: "./docs/ops-handoff.md",
      description: "夜间交接文档同步、Skill 沉淀与 MCP/Hook 自动化维护"
    }
  ];

  for (const p of demoProjects) {
    db.createProject(p, { source: "seed" });
  }

  const demoTasks = [
    {
      projectId: "proj_checkout",
      title: "季度会员自动发卡渠道 ¥1 实单闭环验收",
      status: "waiting",
      priority: "P0",
      dueDate: today,
      progressNote: "沙箱回调与幂等锁 12/12 单测全绿，涉真实资金扣款触发 P0 红线，等待创始人扫码自测 1 笔确认上线。",
      sessionTitle: "Checkout Release Session",
      sessionId: "demo-session-commerce-01",
      checklist: [
        { text: "完成订单回调签名校验与防重放单测", done: true },
        { text: "生成独立虚拟测试 SKU 并绑定自动发卡模板", done: true },
        { text: "创始人本人完成 1 笔真实小额实单验收", done: false }
      ]
    },
    {
      projectId: "proj_content",
      title: "EP04《一人公司多 Agent 实战》四平台定时排期审核",
      status: "waiting",
      priority: "P1",
      dueDate: dayOffset(1),
      progressNote: "4K 60fps 母带、双封面与四平台公域话题已备齐；按内容红线不自动代发，等待创始人终审确认发布时间。",
      sessionTitle: "Video Production Agent",
      sessionId: "demo-session-growth-02",
      checklist: [
        { text: "完成 1.2x 加速、去口癖与 -16 LUFS 人声混音", done: true },
        { text: "输出手机优先单焦点动效成片与 16:9 / 3:4 封面", done: true },
        { text: "创始人确认各平台定时发布档期", done: false }
      ]
    },
    {
      projectId: "proj_saas",
      title: "v2.1 增量热更新与双模 MCP（stdio + HTTP）联调",
      status: "in_progress",
      priority: "P1",
      dueDate: dayOffset(2),
      progressNote: "核心 HTTP + SSE 通道与 8 工具 MCP 已通过隔离集成测试，正在补全多宿主配置生成器。",
      sessionTitle: "Core Engineering Session",
      sessionId: "demo-session-product-03",
      checklist: [
        { text: "实现零依赖 SQLite WAL 数据层与乐观锁校验", done: true },
        { text: "完成 stdio 与 Streamable HTTP 双模 MCP 兼容", done: true },
        { text: "完成五宿主适配向导与实屏 UI 验收", done: false }
      ]
    },
    {
      projectId: "proj_lab",
      title: "实时 WebGL 液态玻璃材质性能基准测试",
      status: "in_progress",
      priority: "P2",
      dueDate: dayOffset(4),
      progressNote: "1080p 与 4K 视口下 GPU 帧率稳定 60fps，正在验证非活跃标签页自动降帧节能策略。",
      sessionTitle: "Creative Lab Prototype",
      sessionId: "demo-session-lab-04",
      checklist: [
        { text: "完成暗黑与暖白双主题玻璃折射参数校准", done: true },
        { text: "页面不可见时自动暂停 rAF 动画循环", done: false }
      ]
    },
    {
      projectId: "proj_ops",
      title: "夜间知识库交接文档保鲜与脱敏扫描门禁",
      status: "done",
      priority: "P1",
      progressNote: "所有活跃项目交接文档已自动刷新至最新状态，隐私脱敏扫描 0 违规通过。",
      sessionTitle: "Nightly Knowledge Sync",
      sessionId: "demo-session-ops-05",
      checklist: [
        { text: "扫描最近 24h 活动日志并同步交接快照", done: true },
        { text: "执行隐私关键词门禁校验", done: true }
      ]
    },
    {
      projectId: "proj_saas",
      title: "开源版本中英双语文档与社区模板征集",
      status: "idea",
      priority: "P2",
      progressNote: "收集社区最常用的宿主组合（Antigravity / Codex / DeepSeek Harness / WorkBuddy / 豆包）。"
    }
  ];

  const createdIds = [];
  for (const t of demoTasks) {
    const res = db.createTask(t, { source: "seed", sessionId: t.sessionId || "", sessionTitle: t.sessionTitle || "" });
    createdIds.push(res.task.id);
  }

  // 演示 CEO 裁决推荐方案（给拍板抽屉展示推荐 A / 备选 B）
  db.recordEscalation({
    id: "esc_demo_checkout",
    taskId: createdIds[0],
    fromAgent: "commerce",
    severity: "P0",
    title: "支付通道实单验收触发涉钱红线",
    summary: "所有自动化单测已绿灯，仅剩 1 笔真实小额扫码验单。",
    status: "escalated_p0",
    recommendedA: "立即生成 ¥1 自测链接，扫码验证自动发卡与对账闭环后全量上线",
    alternativeB: "先保持现有支付通道运行，明日发布新版本前再补测",
    ceoModel: "Neon ExtraHigh"
  });

  db.recordEscalation({
    id: "esc_demo_content",
    taskId: createdIds[1],
    fromAgent: "growth",
    severity: "P1",
    title: "EP04 成片终审与发布档期拍板",
    summary: "成片质检与封面均已就绪，请决定今晚黄金档或明早发布。",
    status: "escalated_p0",
    recommendedA: "安排今晚 19:30 四平台同步定时发布，自动预约 +24h 复盘",
    alternativeB: "延后至明早 08:30 发布，顺手补充 1 张手机端首帧对比图",
    ceoModel: "Carbon High"
  });

  // 演示 2 条安全白名单自愈工单
  db.recordCeoDispatch({
    id: "disp_demo_health",
    agentId: "product",
    playbook: "ops_health_triage",
    title: "例行服务探活与 MCP 通道自检",
    priority: "P2",
    status: "verified",
    model: "0-Token Script",
    resultSummary: "受控服务 100% HTTP 200（平均响应 18ms），stdio 与 /mcp 双模就绪。"
  });
  db.recordCeoDispatch({
    id: "disp_demo_kb",
    agentId: "knowledge",
    playbook: "knowledge_handoff_catchup",
    title: "夜间交接文档保鲜同步与快照刷新",
    priority: "P2",
    status: "verified",
    model: "Neon High",
    resultSummary: "5/5 活跃项目交接文档保持新鲜（0 份超期陈旧），Markdown 快照已落盘。"
  });

  // 演示增长账户、14 天快照与近 14 天示例作品（可任意替换/接入真实 API）
  const demoAccounts = [
    { id: "acct_douyin", name: "抖音 · 主频道（示例）", platform: "douyin", groupLabel: "主力", handle: "@solo_ai_lab", syncLabel: "示例数据", note: "长短视频主力阵地（可通过 /api/growth/snapshots 写入真实数据）", sortOrder: 1 },
    { id: "acct_bili", name: "B 站 · 深度技术（示例）", platform: "bilibili", groupLabel: "主力", handle: "@SoloAILab", syncLabel: "示例数据", note: "4K 60fps 长评测与开源项目演示", sortOrder: 2 },
    { id: "acct_wechat", name: "公众号 · 深度专栏（示例）", platform: "wechat", groupLabel: "主力", handle: "SoloAI 专栏", syncLabel: "示例数据", note: "长文沉淀与架构复盘", sortOrder: 3 },
    { id: "acct_xhs", name: "小红书 · 视觉笔记（示例）", platform: "xiaohongshu", groupLabel: "矩阵", handle: "SoloAI 实验室", syncLabel: "示例数据", note: "图文拆解与效率工具卡", sortOrder: 4 },
    { id: "acct_github", name: "GitHub · 开源 Star（示例）", platform: "github", groupLabel: "开源", handle: "OnemoreAgentStudio", syncLabel: "公开 API 可直连", note: "开源资产与 GEO 外链复利", sortOrder: 5 }
  ];
  for (const a of demoAccounts) db.upsertGrowthAccount(a);

  const deltas = [3, 5, 2, 8, 6, 4, 11, 9, 7, 14, 12, 10, 16, 19];
  const baseTotals = { acct_douyin: 420, acct_bili: 280, acct_wechat: 190, acct_xhs: 160, acct_github: 85 };
  for (let i = 0; i < 14; i++) {
    const dt = dayOffset(i - 13);
    const totalDelta = deltas[i];
    const parts = {
      acct_douyin: Math.round(totalDelta * 0.42),
      acct_bili: Math.round(totalDelta * 0.22),
      acct_wechat: Math.round(totalDelta * 0.14),
      acct_xhs: Math.round(totalDelta * 0.12),
      acct_github: Math.max(0, totalDelta - Math.round(totalDelta * 0.9))
    };
    for (const [aid, dVal] of Object.entries(parts)) {
      baseTotals[aid] += dVal;
      db.upsertGrowthSnapshot({
        accountId: aid,
        snapshotDate: dt,
        followersTotal: baseTotals[aid],
        followersDelta: dVal,
        driverNote: i === 13 ? "EP04 预热与开源预告带动自然涨粉" : i === 9 ? "干货教程长尾流量爆发" : "",
        source: "seed"
      });
    }
  }

  const demoWorks = [
    { id: "wk_01", accountId: "acct_douyin", title: "EP04 预告：如何让 6 个 AI Agent 替你管一人公司", shortTitle: "EP04 多Agent架构", publishedAt: `${dayOffset(0)} 18:30`, views: 4820, likes: 312, favorites: 245, comments: 46, shares: 89, bounce2sPct: 36.4, stay5sPct: 38.2, avgPlaySec: 26.5 },
    { id: "wk_02", accountId: "acct_douyin", title: "EP03 实测：本地零依赖 MCP 如何同时打通 5 个 AI 客户端", shortTitle: "EP03 五端MCP实战", publishedAt: `${dayOffset(-2)} 19:00`, views: 3640, likes: 228, favorites: 198, comments: 31, shares: 64, bounce2sPct: 39.1, stay5sPct: 34.8, avgPlaySec: 23.1 },
    { id: "wk_03", accountId: "acct_douyin", title: "EP02 踩坑复盘：为什么你的 AI 看板总在编数据", shortTitle: "EP02 拒绝假数据", publishedAt: `${dayOffset(-5)} 20:00`, views: 2910, likes: 164, favorites: 142, comments: 22, shares: 41, bounce2sPct: 43.2, stay5sPct: 29.6, avgPlaySec: 19.4 },
    { id: "wk_04", accountId: "acct_douyin", title: "EP01 起步：从 0 搭建液态玻璃工作台与 88-10-2 视觉纪律", shortTitle: "EP01 液态玻璃设计", publishedAt: `${dayOffset(-11)} 19:30`, views: 6150, likes: 446, favorites: 388, comments: 58, shares: 132, bounce2sPct: 34.8, stay5sPct: 41.5, avgPlaySec: 31.2 }
  ];
  for (const w of demoWorks) db.upsertGrowthWork(w);

  db.recordCronRun({
    routineKey: "patrol",
    routineLabel: "例行巡视",
    status: "ok",
    summary: "示例初始化完成：全底座绿灯，2 项待创始人拍板"
  });

  db.setMetaJson("last_brief", {
    generatedAt: nowLocalIso(),
    slotLabel: "开箱示例简报",
    summary: "当前处于 OnemoreAgentStudio 开箱演示模式：2 件 P0/P1 事项待你拍板，2 项进行中，所有数据均可在 company.config.json 与 MCP 接入后无缝替换为你的真实业务。"
  });

  return { seeded: true, projects: demoProjects.length, tasks: demoTasks.length };
}
