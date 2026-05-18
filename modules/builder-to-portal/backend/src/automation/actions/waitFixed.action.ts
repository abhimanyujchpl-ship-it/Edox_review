import type { ActionExecutor } from "../shared/types.js";

export const waitFixedAction: ActionExecutor = async (ctx) => {
  const waitMs = Number(ctx.resolvedValue || ctx.step.fixed_value || "1000");
  const bounded = Number.isFinite(waitMs) ? Math.max(0, Math.min(waitMs, 120000)) : 1000;
  await ctx.page.waitForTimeout(bounded);
  return {
    message: `Waited ${bounded} ms`,
  };
};

