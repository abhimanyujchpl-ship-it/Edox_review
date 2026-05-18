import fs from "node:fs/promises";
import path from "node:path";

import type { Page } from "playwright";

import { env } from "../../config/env.js";

function timestampSafe(): string {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export async function captureFailureScreenshot(page: Page, runId: number, stepId: number | null): Promise<string> {
  const dir = path.resolve(env.outputRoot, "screenshots");
  await fs.mkdir(dir, { recursive: true });
  const fileName = `run-${runId}-step-${stepId ?? "na"}-${timestampSafe()}.png`;
  const filePath = path.resolve(dir, fileName);
  await page.screenshot({ path: filePath, fullPage: true });
  return filePath;
}

