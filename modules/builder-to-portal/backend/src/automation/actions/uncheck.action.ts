import { pickTarget, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const uncheckAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  await pickTarget(ctx, selector).uncheck({ timeout: ctx.step.timeout_ms });
  return {
    message: `Unchecked ${selector}`,
  };
};

