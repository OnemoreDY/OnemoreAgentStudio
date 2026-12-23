/**
 * DeepSeek Harness (Cordis) 实时呼吸灯桥接插件模板
 * 在工具执行开始/结束时自动通知 OnemoreAgentStudio 点亮或熄灭任务卡片脉冲灯。
 */
export const name = "oas-live-bridge";

export function apply(ctx, config = {}) {
  const baseUrl = String(config.baseUrl || process.env.OAS_URL || "http://127.0.0.1:18765").replace(/\/+$/, "");

  async function reportLive(taskId, running, step = "") {
    if (!taskId) return;
    try {
      await fetch(`${baseUrl}/api/tasks/${encodeURIComponent(taskId)}/live`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          running,
          step: step || "DeepSeek Harness 推进中",
          hostClient: "deepseek-harness"
        })
      });
    } catch {
      // 看板离线时静默忽略，不阻塞主链路
    }
  }

  return {
    onToolStart: ({ taskId, toolName }) => reportLive(taskId, true, `执行 ${toolName}`),
    onToolEnd: ({ taskId }) => reportLive(taskId, false)
  };
}
