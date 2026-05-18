import { pickTarget, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const waitForSelectorAction: ActionExecutor = async (ctx) => {
  const selector = resolveSelectorOrThrow(ctx);
  await pickTarget(ctx, selector).waitFor({
    state: "visible",
    timeout: ctx.step.timeout_ms,
  });
  return {
    message: `Selector visible: ${selector}`,
  };
};

