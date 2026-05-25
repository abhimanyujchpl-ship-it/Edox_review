export type TracesSessionEvent = {
  at?: string;
  state?: string;
  message?: string;
  url?: string;
};

export type TracesSessionSnapshot = {
  sessionId: string;
  state: string;
  message: string;
  currentUrl: string;
  updatedAt: string;
  serviceBuild: string;
  captchaImage: string;
  browserVisible: boolean;
  authenticated: boolean;
  events: TracesSessionEvent[];
};

const TERMINAL_STATES = new Set([
  "authenticated_session_ready",
  "invalid_credentials",
  "permission_denied",
  "stopped",
  "session_not_found",
  "start_failed",
  "post_login_navigation_failed",
  "pan_verification_submitted",
  "pan_verification_submit_failed",
  "failed",
  "error",
]);

export function isTerminalTracesState(state: string): boolean {
  return TERMINAL_STATES.has(String(state || "").trim().toLowerCase());
}

export function normalizeTracesSessionSnapshot(raw: unknown): TracesSessionSnapshot {
  const source = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const state = String(source.state || "");
  const events = Array.isArray(source.events)
    ? source.events.map((event) => {
      const e = (event && typeof event === "object" ? event : {}) as Record<string, unknown>;
      return {
        at: String(e.at || ""),
        state: String(e.state || ""),
        message: String(e.message || ""),
        url: String(e.url || ""),
      } as TracesSessionEvent;
    })
    : [];
  return {
    sessionId: String(source.sessionId || source.session_id || ""),
    state,
    message: String(source.message || ""),
    currentUrl: String(source.currentUrl || source.current_url || ""),
    updatedAt: String(source.updatedAt || source.updated_at || ""),
    serviceBuild: String(source.serviceBuild || source.service_build || ""),
    captchaImage: String(source.captchaImage || source.captcha_image || ""),
    browserVisible: Boolean(source.browserVisible ?? source.browser_visible ?? false),
    authenticated:
      String(state || "").trim().toLowerCase() === "authenticated_session_ready"
      || Boolean(source.authenticated || false),
    events,
  };
}

export type BrowserActivityBadge = {
  label: string;
  tone: "info" | "success" | "warning" | "danger";
};

export function getBrowserActivityBadge(snapshot: TracesSessionSnapshot): BrowserActivityBadge {
  const normalized = String(snapshot.state || "").trim().toLowerCase();
  if (!snapshot.sessionId) {
    return { label: "Idle", tone: "info" };
  }
  if (snapshot.authenticated) {
    return { label: "Active", tone: "success" };
  }
  if (normalized === "authenticated_session_ready") {
    return { label: "Active", tone: "success" };
  }
  if (normalized === "invalid_credentials" || normalized === "permission_denied" || normalized === "start_failed") {
    return { label: "Attention", tone: "danger" };
  }
  if (normalized === "post_login_navigation_failed") {
    return { label: "Attention", tone: "warning" };
  }
  if (normalized === "pan_verification_submitted") {
    return { label: "Submitted", tone: "success" };
  }
  if (normalized === "pan_verification_submit_failed") {
    return { label: "Attention", tone: "danger" };
  }
  if (normalized === "awaiting_captcha" || normalized === "captcha_invalid" || normalized === "refreshing_captcha") {
    return { label: "Waiting", tone: "warning" };
  }
  if (normalized === "stopped") {
    return { label: "Stopped", tone: "info" };
  }
  return { label: "Running", tone: "info" };
}
