export async function openPortalSmoke({ config, job, logger, api, portalUrl, moduleKey }) {
  const { createBrowserSession } = await import("../browser/session.js");
  const session = await createBrowserSession({ config, job, logger });
  try {
    await api.updateJob(job.id, {
      state: "browser_opened",
      message: `Opening ${moduleKey} portal.`,
      module: moduleKey,
    });
    await session.page.goto(portalUrl, { waitUntil: "domcontentloaded", timeout: Number(job.timeout_ms || 60000) });
    await session.page.waitForTimeout(1000);
    return {
      success: true,
      module: moduleKey,
      action: job.action,
      final_url: session.page.url(),
      title: await session.page.title().catch(() => ""),
      downloads_dir: session.downloadsDir,
    };
  } finally {
    await session.close();
  }
}

export function notWired(moduleKey, job) {
  const action = String(job.action || "").trim() || "unknown";
  const error = new Error(`${moduleKey} action '${action}' has not been migrated to the local browser agent yet.`);
  error.code = "ADAPTER_NOT_WIRED";
  error.details = { module: moduleKey, action };
  return error;
}
