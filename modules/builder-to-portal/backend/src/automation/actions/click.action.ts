import { pickTarget, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const clickAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  await pickTarget(ctx, selector).click({ timeout: ctx.step.timeout_ms });
  return {
    message: `Clicked ${selector}`,
  };
};

