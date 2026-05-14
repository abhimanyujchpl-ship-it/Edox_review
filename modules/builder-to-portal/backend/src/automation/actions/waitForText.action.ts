import { requireValue } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const waitForTextAction: ActionExecutor = async (ctx) => {
  const value = requireValue(ctx);
  const locator = ctx.frame ? ctx.frame.getByText(value) : ctx.page.getByText(value);
  await locator.first().waitFor({ state: "visible", timeout: ctx.step.timeout_ms });
  return {
    message: `Text visible: ${value}`,
  };
};

