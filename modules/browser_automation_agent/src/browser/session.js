import fs from "node:fs/promises";
import path from "node:path";
import { chromium } from "playwright";

function safePart(value, fallback = "job") {
  const text = String(value || fallback).trim();
  return text.replace(/[^a-zA-Z0-9_.-]+/g, "_").slice(0, 120) || fallback;
}

export async function createBrowserSession({ config, job, logger }) {
  const jobId = safePart(job.id || `${Date.now()}`);
  const runRoot = path.join(config.workDir, "runs", jobId);
  const profileDir = path.join(runRoot, "profile");
  const downloadsDir = path.join(runRoot, "downloads");
  await fs.mkdir(profileDir, { recursive: true });
  await fs.mkdir(downloadsDir, { recursive: true });

  const headless = typeof job.headless === "boolean" ? job.headless : config.defaultHeadless;
  const launchOptions = {
    headless,
    acceptDownloads: true,
    downloadsPath: downloadsDir,
    viewport: { width: 1366, height: 768 },
    args: ["--disable-blink-features=AutomationControlled", "--disable-dev-shm-usage"],
  };
  if (config.browserChannel) {
    launchOptions.channel = config.browserChannel;
  }

  logger.info("Opening browser context", { jobId, headless, channel: config.browserChannel || "bundled" });
  const context = await chromium.launchPersistentContext(profileDir, launchOptions);
  const page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(Number(job.timeout_ms || 60000));

  return {
    context,
    page,
    runRoot,
    downloadsDir,
    async close() {
      await context.close().catch(() => {});
    },
  };
}
