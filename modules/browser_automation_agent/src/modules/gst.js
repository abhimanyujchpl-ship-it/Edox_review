import { notWired, openPortalSmoke } from "./commonPortal.js";

const GST_LOGIN_URL = "https://services.gst.gov.in/services/login";

export const gstAdapter = {
  key: "gst",
  actions: ["smoke_open_portal", "open_login"],
  workflowVersion: "server-workflow-not-migrated",

  async run(context) {
    const action = String(context.job.action || "").trim();
    if (action === "smoke_open_portal" || action === "open_login") {
      return openPortalSmoke({ ...context, portalUrl: GST_LOGIN_URL, moduleKey: "gst" });
    }
    throw notWired("gst", context.job);
  },
};
