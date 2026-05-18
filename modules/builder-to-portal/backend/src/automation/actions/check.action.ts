import { pickTarget, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const checkAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  await pickTarget(ctx, selector).check({ timeout: ctx.step.timeout_ms });
  return {
    message: `Checked ${selector}`,
  };
};

