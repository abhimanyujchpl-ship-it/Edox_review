import { assertSafeUrl } from "../../modules/builder-to-portal/utils/security.js";
import type { ActionExecutor } from "../shared/types.js";

export const openUrlAction: ActionExecutor = async (ctx) => {
  const targetUrl = ctx.step.url || ctx.resolvedValue || "";
  assertSafeUrl(targetUrl);
  await ctx.page.goto(targetUrl, {
    waitUntil: "domcontentloaded",
    timeout: ctx.step.timeout_ms,
  });
  return {
    output: {
      url: ctx.page.url(),
    },
    message: `Opened ${targetUrl}`,
  };
};

