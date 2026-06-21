import { notWired, openPortalSmoke } from "./commonPortal.js";

const TRACES_LOGIN_URL = "https://traces.tdscpc.gov.in/auth/login/loginScreen";

export const tracesAdapter = {
  key: "traces",
  actions: ["smoke_open_portal", "open_login"],
  workflowVersion: "server-workflow-not-migrated",

  async run(context) {
    const action = String(context.job.action || "").trim();
    if (action === "smoke_open_portal" || action === "open_login") {
      return openPortalSmoke({ ...context, portalUrl: TRACES_LOGIN_URL, moduleKey: "traces" });
    }
    throw notWired("traces", context.job);
  },
};
