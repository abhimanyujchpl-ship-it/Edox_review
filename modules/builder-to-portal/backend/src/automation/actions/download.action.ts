import { saveDownload, waitForDownload } from "../core/download-manager.js";
import { pickTarget, resolveSelectorOrThrow } from "./actionHelpers.js";
import type { ActionExecutor } from "../shared/types.js";

export const downloadAction: ActionExecutor = async (ctx) => {
  const runId = Number(ctx.runtime.runtimeInputs.__run_id || 0);
  const selector = resolveSelectorOrThrow(ctx);
  const download = await waitForDownload(ctx.page, ctx.step.timeout_ms, async () => {
    await pickTarget(ctx, selector).click({ timeout: ctx.step.timeout_ms });
  });
  const saved = await saveDownload(download, runId);
  return {
    output: {
      download_started: true,
      file_path: saved.filePath,
      file_name: saved.fileName,
      mime_type: "application/octet-stream",
    },
    message: `Downloaded file: ${saved.fileName}`,
  };
};

