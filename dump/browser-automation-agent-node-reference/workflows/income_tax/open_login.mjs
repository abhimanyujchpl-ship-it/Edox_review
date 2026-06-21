const MODULE_KEY = "income_tax";
const PORTAL_URL = "https://eportal.incometax.gov.in/iec/foservices/#/login";

export const workflowVersion = "income-tax-open-login-2026-05-26";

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
