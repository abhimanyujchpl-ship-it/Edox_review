import { requireValue } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const waitForUrlAction: ActionExecutor = async (ctx) => {
  const expected = requireValue(ctx);
  await ctx.page.waitForURL((url) => url.toString().includes(expected), {
    timeout: ctx.step.timeout_ms,
  });
  return {
    output: { url: ctx.page.url() },
    message: `URL contains ${expected}`,
  };
};

