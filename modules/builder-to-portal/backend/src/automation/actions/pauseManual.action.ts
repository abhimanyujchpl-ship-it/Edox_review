import type { ActionExecutor } from "../shared/types.js";

export const pauseManualAction: ActionExecutor = async (ctx) => {
  const configuredPollMs = Number(ctx.step.step_config?.manual_poll_ms || 800);
  const configuredMaxWaitMs = Number(ctx.step.step_config?.manual_max_wait_ms || 15 * 60 * 1000);
  const pollMs = Number.isFinite(configuredPollMs) ? Math.max(500, Math.min(configuredPollMs, 5000)) : 800;
  const maxWaitMs = Number.isFinite(configuredMaxWaitMs)
    ? Math.max(30_000, Math.min(configuredMaxWaitMs, 4 * 60 * 60 * 1000))
    : 15 * 60 * 1000;

  const start = Date.now();
  let continued = false;

  while (Date.now() - start < maxWaitMs) {
    if (ctx.control.isCancelRequested()) {
      throw new Error("Run cancelled while waiting for manual continuation.");
    }
    if (ctx.control.consumeManualContinueSignal()) {
      continued = true;
      break;
    }
    await ctx.page.waitForTimeout(pollMs);
  }

  const waitedMs = Date.now() - start;
  if (!continued) {
    throw new Error(
      `Manual intervention checkpoint timed out after ${waitedMs} ms. User must click Continue automation.`
    );
  }

  return {
    output: { manual_confirmed: true, wait_ms: waitedMs, continued },
    message: `Manual pause confirmed by user after ${waitedMs} ms.`,
  };
};
