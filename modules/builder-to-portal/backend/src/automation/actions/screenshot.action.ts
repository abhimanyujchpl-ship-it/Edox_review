import { captureFailureScreenshot } from "../core/screenshot-manager.js";
import type { ActionExecutor } from "../shared/types.js";

export const screenshotAction: ActionExecutor = async (ctx) => {
  const runId = Number(ctx.runtime.runtimeInputs.__run_id || 0);
  const path = await captureFailureScreenshot(ctx.page, runId, ctx.step.id);
  return {
    output: { screenshot_path: path },
    message: "Screenshot captured.",
  };
};

