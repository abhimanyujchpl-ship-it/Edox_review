import { pickTarget, requireValue, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const selectAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  const value = requireValue(ctx);
  await pickTarget(ctx, selector).selectOption({ value }, { timeout: ctx.step.timeout_ms });
  return {
    message: `Selected option for ${selector}`,
  };
};

