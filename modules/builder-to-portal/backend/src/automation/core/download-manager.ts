import fs from "node:fs/promises";
import path from "node:path";

import type { Download, Page } from "playwright";

import { env } from "../../config/env.js";

function timestampSafe(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export async function saveDownload(download: Download, runId: number): Promise<{
  filePath: string;
  fileName: string;
}> {
  const folder = path.resolve(env.outputRoot, "downloads", `run-${runId}`);
  await fs.mkdir(folder, { recursive: true });
  const suggested = download.suggestedFilename();
  const finalName = `${timestampSafe()}-${suggested}`;
  const finalPath = path.resolve(folder, finalName);
  await download.saveAs(finalPath);
  return {
    filePath: finalPath,
    fileName: finalName,
  };
}

export async function waitForDownload(
  page: Page,
  timeoutMs: number,
  trigger: () => Promise<void>
): Promise<Download> {
  const waitPromise = page.waitForEvent("download", { timeout: timeoutMs });
  await trigger();
  return waitPromise;
}

