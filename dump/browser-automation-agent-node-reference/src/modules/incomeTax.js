import { notWired, openPortalSmoke } from "./commonPortal.js";

const INCOME_TAX_LOGIN_URL = "https://eportal.incometax.gov.in/iec/foservices/#/login";

export const incomeTaxAdapter = {
  key: "income_tax",
  actions: ["smoke_open_portal", "open_login"],
  workflowVersion: "server-workflow-not-migrated",

  async run(context) {
    const action = String(context.job.action || "").trim();
    if (action === "smoke_open_portal" || action === "open_login") {
      return openPortalSmoke({ ...context, portalUrl: INCOME_TAX_LOGIN_URL, moduleKey: "income_tax" });
    }
    throw notWired("income_tax", context.job);
  },
};
