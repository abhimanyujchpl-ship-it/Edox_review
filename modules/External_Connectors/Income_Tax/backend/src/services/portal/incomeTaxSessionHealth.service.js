import {
  INCOME_TAX_SESSION_STATUS,
  isOpenIncomeTaxPlaywrightSession,
} from "./incomeTaxSessionStore.service.js";

export const DEFAULT_INCOME_TAX_SESSION_IDLE_TIMEOUT_MS = 20 * 60 * 1000;

export function isIncomeTaxSessionStatusActive(status = "") {
  const token = String(status || "").trim().toLowerCase();
  return token === INCOME_TAX_SESSION_STATUS.ACTIVE || token === INCOME_TAX_SESSION_STATUS.BUSY;
}

export function getIncomeTaxSessionHealth(session = null, options = {}) {
  if (!session) {
    return { healthy: false, reason: "missing_session" };
  }

  const status = String(session.status || "").trim().toLowerCase();
  if (status === INCOME_TAX_SESSION_STATUS.INACTIVE || status === INCOME_TAX_SESSION_STATUS.EXPIRED || status === INCOME_TAX_SESSION_STATUS.FAILED) {
    return { healthy: false, reason: `status_${status || "inactive"}` };
  }

  if (!isOpenIncomeTaxPlaywrightSession(session)) {
    return { healthy: false, reason: "missing_context_or_page" };
  }

  const maxIdleMs = Number(options.maxIdleMs || DEFAULT_INCOME_TAX_SESSION_IDLE_TIMEOUT_MS);
  if (maxIdleMs > 0 && session.lastActiveAt) {
    const lastActiveMs = Date.parse(String(session.lastActiveAt));
    if (Number.isFinite(lastActiveMs) && (Date.now() - lastActiveMs) > maxIdleMs) {
      return { healthy: false, reason: "idle_timeout" };
    }
  }

  return { healthy: true, reason: "ok" };
}
