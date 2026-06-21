const MODULE_KEY = "gst";
const PORTAL_URL = "https://services.gst.gov.in/services/login";

export const workflowVersion = "gst-open-login-2026-05-26";

export async function run(context) {
  const action = String(context.job.action || "").trim();
  if (action !== "open_login" && action !== "smoke_open_portal") {
    throw context.helpers.notWired(MODULE_KEY, context.job);
  }
  return context.helpers.openPortalSmoke({
    ...context,
    portalUrl: PORTAL_URL,
    moduleKey: MODULE_KEY,
  });
}
