import { randomUUID } from "crypto";
import { closeBrowserContext, openBrowserContext } from "./browserContext.service.js";
import {
  clickPortalElement,
  findVisiblePortalLocator,
  hasPortalCaptchaOrOtpChallenge,
  isPortalAuthenticationErrorVisible,
  loginToPortal,
  showClickMarker,
} from "./portalLogin.service.js";
import { capturePortalDiagnostics } from "./portalDiagnostics.service.js";
import {
  collectFiledReturnsAssessmentYearsFromAllPages,
  expandGlobalViewMoreUntilStable,
  getVisibleFiledReturnStartYears,
  navigateToFiledReturns,
} from "./filedReturns.service.js";
import {
  continueEpayTaxSelection,
  downloadEpayPaymentHistoryDocument,
  openEpayTaxDashboard,
  syncEpayTaxData,
} from "./epayTax.service.js";
import {
  downloadFiledFormDetailDocument,
  fetchFiledFormsViewAllDetails,
  syncFiledFormsData,
} from "./filedForms.service.js";
import {
  dismissPortalLogoutConfirmationPopup,
  dismissPortalInterruptions,
  handlePortalExternalNavigationConfirm,
  handlePortalPopup,
  hasAuthenticatedDashboardSignals,
  waitForPortalDashboard,
} from "./portalNavigation.service.js";
import { bulkDownloadItrDocuments, downloadItrDocument, normalizeItrDownloadKind } from "./itrDownload.service.js";
import {
  downloadForm26AsFromSession,
  exportForm26AsPdf,
  prepareForm26AsFromSession,
} from "./form26asDownload.service.js";
import { exportAisOrTis } from "./aisDownload.service.js";
import { logError, logInfo, logWarn } from "../../utils/logger.js";
import { normalizeSafeFileName } from "../../utils/safePath.js";
import {
  INCOME_TAX_SESSION_STATUS,
  buildIncomeTaxSessionKey,
  clearIncomeTaxSession,
  getIncomeTaxSession,
  maskPortalUserId,
  normalizeIncomeTaxWorkflowType,
  toPublicIncomeTaxSession,
  touchIncomeTaxSession,
  upsertIncomeTaxSession,
} from "./incomeTaxSessionStore.service.js";
import { getIncomeTaxSessionHealth, isIncomeTaxSessionStatusActive } from "./incomeTaxSessionHealth.service.js";

const SESSION_INACTIVE_ERROR = "Income Tax session is inactive. Please login using Income TAX Session Manager.";
const SESSION_BUSY_ERROR = "Income Tax session is currently busy. Please wait for the running process to finish.";
const SESSION_EXPIRED_ERROR = "Income Tax session expired. Please login again using Income TAX Session Manager.";
const SESSION_REQUIRED_CODE = "SESSION_REQUIRED";
const SESSION_BUSY_CODE = "SESSION_BUSY";
const SESSION_EXPIRED_CODE = "SESSION_EXPIRED";
const SESSION_PORTAL_POPUP_WATCHERS = new Map();

function nowIso() {
  return new Date().toISOString();
}

function toErrorCode(error, fallback = "INCOME_TAX_SESSION_ERROR") {
  return String(error?.code || fallback);
}

function toErrorMessage(error, fallback = "Income Tax session error") {
  return String(error?.message || error || fallback);
}

function ensureSessionKey(edoxUserId, companyId, workflowType) {
  const sessionKey = buildIncomeTaxSessionKey(edoxUserId, companyId, workflowType);
  if (!sessionKey || sessionKey.split(":").filter(Boolean).length < 3) {
    const error = new Error("Session scope is required");
    error.code = "SESSION_SCOPE_REQUIRED";
    throw error;
  }
  return sessionKey;
}

function isWaitingChallengeCode(errorCode = "") {
  const code = String(errorCode || "").toUpperCase();
  return code === "WAITING_FOR_USER" || code === "WAITING_FOR_USER_TIMEOUT";
}

function isContextGoneError(error = null) {
  const message = toErrorMessage(error, "").toLowerCase();
  return message.includes("target page, context or browser has been closed")
    || message.includes("browser has been closed")
    || message.includes("context closed")
    || message.includes("page closed");
}

function buildSessionRequiredError(message = SESSION_INACTIVE_ERROR) {
  const error = new Error(String(message || SESSION_INACTIVE_ERROR));
  error.code = SESSION_REQUIRED_CODE;
  return error;
}

function buildSessionBusyError() {
  const error = new Error(SESSION_BUSY_ERROR);
  error.code = SESSION_BUSY_CODE;
  return error;
}

function buildSessionExpiredError(message = SESSION_EXPIRED_ERROR) {
  const error = new Error(String(message || SESSION_EXPIRED_ERROR));
  error.code = SESSION_EXPIRED_CODE;
  return error;
}

function isSessionExpireUrl(url = "") {
  const token = String(url || "").trim().toLowerCase();
  return token.includes("/sessionexpire")
    || token.includes("/feedback/logout");
}

export async function detectIncomeTaxSessionExpired(page = null) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    return false;
  }

  const currentUrl = String(page.url() || "");
  if (isSessionExpireUrl(currentUrl)) {
    return true;
  }

  const bodyText = String((await page.textContent("body").catch(() => "")) || "").toLowerCase();
  return (
    bodyText.includes("session expired")
    || bodyText.includes("your session has expired")
  );
}

async function waitForIncomeTaxSessionExpireAfterLogout(page, timeoutMs = 120000) {
  const deadline = Date.now() + Math.max(3000, Number(timeoutMs || 120000));
  while (Date.now() < deadline) {
    if (await detectIncomeTaxSessionExpired(page)) {
      return true;
    }

    const confirmControl = await findVisiblePortalLocator(page, [
      "[role='dialog'] button:has-text('Yes')",
      "[role='dialog'] [role='button']:has-text('Yes')",
      "[role='dialog'] button:has-text('Logout')",
      "[role='dialog'] [role='button']:has-text('Logout')",
      "[role='dialog'] button:has-text('Log Out')",
      "[role='dialog'] [role='button']:has-text('Log Out')",
      "[role='dialog'] button:has-text('OK')",
      "[role='dialog'] [role='button']:has-text('OK')",
      ".modal button:has-text('Yes')",
      ".modal [role='button']:has-text('Yes')",
      ".modal button:has-text('Logout')",
      ".modal [role='button']:has-text('Logout')",
      ".modal button:has-text('Log Out')",
      ".modal [role='button']:has-text('Log Out')",
      ".modal button:has-text('OK')",
      ".modal [role='button']:has-text('OK')",
      ".mat-mdc-dialog-container button:has-text('Yes')",
      ".mat-mdc-dialog-container button:has-text('Logout')",
      ".mat-mdc-dialog-container button:has-text('Log Out')",
      ".mat-mdc-dialog-container button:has-text('OK')",
      "button:has-text('Yes')",
      "button:has-text('Logout')",
      "button:has-text('Log Out')",
      "button:has-text('OK')",
      "[role='button']:has-text('Yes')",
      "[role='button']:has-text('Logout')",
      "[role='button']:has-text('Log Out')",
      "[role='button']:has-text('OK')",
    ]);
    if (confirmControl) {
      await showClickMarker(page, confirmControl, "Confirm Logout").catch(() => {});
      await clickPortalElement(confirmControl).catch(() => {});
      await page.waitForTimeout(500).catch(() => {});
      continue;
    }

    await page.waitForTimeout(700).catch(() => {});
  }
  return false;
}

async function performIncomeTaxPortalLogout(page = null) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    const error = new Error("No active portal page available for logout.");
    error.code = "SESSION_NOT_FOUND";
    throw error;
  }

  await page.evaluate(() => {
    window.__itxAllowLogoutConfirmation = true;
    window.__itxDisableAutoLogoutNoGuard = true;
  }).catch(() => {});

  try {
    if (await detectIncomeTaxSessionExpired(page)) {
      return {
        loggedOut: true,
        status: INCOME_TAX_SESSION_STATUS.EXPIRED,
        code: SESSION_EXPIRED_CODE,
        message: SESSION_EXPIRED_ERROR,
      };
    }

    await handlePortalPopup(page).catch(() => {});
    await handlePortalExternalNavigationConfirm(page).catch(() => {});
    await dismissPortalInterruptions(page).catch(() => {});

    const profileTrigger = await findVisiblePortalLocator(page, [
      "header button[aria-haspopup='menu']",
      "button[aria-haspopup='menu']",
      "[aria-haspopup='menu']",
      "header .mat-mdc-menu-trigger",
      ".mat-mdc-menu-trigger",
      "button:has-text('My Profile')",
      "button:has-text('Profile')",
      "button:has-text('PAN')",
    ]);
    if (!profileTrigger) {
      const error = new Error("Could not open profile menu.");
      error.code = "LOGOUT_MENU_NOT_FOUND";
      throw error;
    }

    await showClickMarker(page, profileTrigger, "Profile Menu").catch(() => {});
    await clickPortalElement(profileTrigger).catch(async () => {
      await profileTrigger.click({ timeout: 10000, force: true }).catch(async () => {
        await profileTrigger.press("Enter").catch(() => {});
      });
    });
    await page.waitForTimeout(600).catch(() => {});

    const logoutControl = await findVisiblePortalLocator(page, [
      "button[mat-menu-item]:has-text('Log Out')",
      "button[mat-menu-item]:has-text('Logout')",
      "[role='menuitem']:has-text('Log Out')",
      "[role='menuitem']:has-text('Logout')",
      ".profileMenuPanel button:has-text('Log Out')",
      ".profileMenuPanel button:has-text('Logout')",
      "button:has-text('Log Out')",
      "button:has-text('Logout')",
    ]);
    if (!logoutControl) {
      const error = new Error("Could not find Log Out button.");
      error.code = "LOGOUT_BUTTON_NOT_FOUND";
      throw error;
    }

    await showClickMarker(page, logoutControl, "Log Out").catch(() => {});
    await clickPortalElement(logoutControl).catch(async () => {
      await logoutControl.click({ timeout: 10000, force: true }).catch(async () => {
        await logoutControl.press("Enter").catch(() => {});
      });
    });
    await page.waitForTimeout(500).catch(() => {});
    const reachedSessionExpire = await waitForIncomeTaxSessionExpireAfterLogout(page, 120000);
    if (!reachedSessionExpire) {
      const error = new Error("Logout click did not reach session expire page.");
      error.code = "LOGOUT_NAVIGATION_TIMEOUT";
      throw error;
    }

    return {
      loggedOut: true,
      status: INCOME_TAX_SESSION_STATUS.EXPIRED,
      code: null,
      message: "Income Tax portal logout completed.",
    };
  } finally {
    await page.evaluate(() => {
      window.__itxAllowLogoutConfirmation = false;
      window.__itxDisableAutoLogoutNoGuard = false;
    }).catch(() => {});
  }
}

function stopPortalPopupWatcher(sessionKey = "") {
  const key = String(sessionKey || "").trim();
  if (!key) return;
  const watcher = SESSION_PORTAL_POPUP_WATCHERS.get(key);
  if (!watcher) return;
  clearInterval(watcher.timer);
  SESSION_PORTAL_POPUP_WATCHERS.delete(key);
}

function ensurePortalPopupWatcher(sessionKey = "") {
  const key = String(sessionKey || "").trim();
  if (!key || SESSION_PORTAL_POPUP_WATCHERS.has(key)) return;

  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const session = getIncomeTaxSession(key);
      if (!session || !session.context) {
        stopPortalPopupWatcher(key);
        return;
      }

      const pages = [];
      if (session.page && !(typeof session.page.isClosed === "function" && session.page.isClosed())) {
        pages.push(session.page);
      }
      const contextPages = typeof session.context.pages === "function" ? session.context.pages() : [];
      for (const candidate of contextPages) {
        if (!candidate || pages.includes(candidate)) continue;
        if (typeof candidate.isClosed === "function" && candidate.isClosed()) continue;
        pages.push(candidate);
      }

      for (const page of pages) {
        const handledByLocator = await dismissPortalLogoutConfirmationPopup(page).catch(() => false);
        if (handledByLocator) continue;

        await page.evaluate(() => {
          if (Boolean((window && window.__itxAllowLogoutConfirmation) || (window && window.__itxDisableAutoLogoutNoGuard))) {
            return false;
          }

          const normalizeText = (value) => String(value || "")
            .replace(/\s+/g, " ")
            .trim()
            .toLowerCase();
          const isElementVisible = (element) => {
            if (!(element instanceof HTMLElement)) return false;
            const style = window.getComputedStyle(element);
            if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
              return false;
            }
            const rect = element.getBoundingClientRect();
            return rect.width > 0 && rect.height > 0;
          };

          const warningA = "disabled back, forward and refresh actions";
          const warningB = "are you sure you want to logout";
          const modals = Array.from(document.querySelectorAll("div.modal-content, .modal-content"));
          for (const modal of modals) {
            if (!isElementVisible(modal)) continue;
            const text = normalizeText(modal?.textContent || "");
            if (!text.includes(warningA) || !text.includes(warningB)) continue;
            const buttons = Array.from(modal.querySelectorAll("button, [role='button']"));
            for (const button of buttons) {
              if (normalizeText(button?.textContent || "") !== "no") continue;
              if (button instanceof HTMLElement && isElementVisible(button)) {
                button.focus?.();
                button.click?.();
                return true;
              }
            }
          }
          return false;
        }).catch(() => false);
      }
    } finally {
      running = false;
    }
  }, 900);

  if (typeof timer.unref === "function") {
    timer.unref();
  }

  SESSION_PORTAL_POPUP_WATCHERS.set(key, { timer });
}

async function emitProgress(onProgress, payload = {}) {
  if (typeof onProgress !== "function") return;
  await Promise.resolve(onProgress({
    at: nowIso(),
    ...payload,
  })).catch(() => {});
}

function normalizePortalSessionTime(value = "") {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  const match = text.match(/(\d{1,2})\s*:\s*(\d{1,2})/);
  if (!match) return null;
  const minutes = String(match[1]).padStart(2, "0");
  const seconds = String(match[2]).padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function formatAssessmentYearFromStartYear(startYear) {
  const year = Number(startYear);
  if (!Number.isFinite(year) || year < 2000) return "";
  const endYear = String((year + 1) % 100).padStart(2, "0");
  return `A.Y. ${year}-${endYear}`;
}

function normalizeAssessmentYearLabel(value = "") {
  const token = String(value || "").trim().replace(/\s+/g, " ");
  const match = token.match(/(20\d{2})\s*-\s*(\d{2})/);
  if (!match) return "";
  return `A.Y. ${match[1]}-${match[2]}`;
}

function sortAndDedupeAssessmentYears(values = []) {
  const seen = new Set();
  const rows = [];
  for (const value of values) {
    const normalized = normalizeAssessmentYearLabel(value);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    rows.push(normalized);
  }
  rows.sort((left, right) => {
    const leftYear = Number((left.match(/(20\d{2})/) || [])[1] || 0);
    const rightYear = Number((right.match(/(20\d{2})/) || [])[1] || 0);
    return rightYear - leftYear;
  });
  return rows;
}

async function readPortalSessionTime(page = null) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) return null;
  try {
    const raw = await page.evaluate(() => {
      const containers = Array.from(document.querySelectorAll([
        ".ml-auto.sessionTimer",
        ".sessionTimer",
        ".sessionTimerSection",
      ].join(",")));

      const parseFromContainer = (node) => {
        if (!node) return "";
        const digitNodes = Array.from(node.querySelectorAll(".sessionTime, .sessionTimeHeader"));
        const digits = digitNodes
          .map((item) => String(item.textContent || "").replace(/\D/g, ""))
          .join("");
        if (digits.length >= 4) {
          const minutes = digits.slice(0, 2);
          const seconds = digits.slice(2, 4);
          return `${minutes}:${seconds}`;
        }
        return String(node.textContent || "");
      };

      for (const container of containers) {
        const parsed = parseFromContainer(container);
        if (parsed) return parsed;
      }

      return "";
    }).catch(() => "");
    return normalizePortalSessionTime(raw);
  } catch {
    return null;
  }
}

async function evaluateSessionAuthentication(session = null, options = {}) {
  if (!session || !session.context || !session.page) {
    return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "missing_context_or_page", portalSessionTime: null };
  }

  const page = session.page;
  if (typeof page.isClosed === "function" && page.isClosed()) {
    return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "page_closed", portalSessionTime: null };
  }

  try {
    await handlePortalPopup(page).catch(() => {});
    await handlePortalExternalNavigationConfirm(page).catch(() => {});
    await dismissPortalInterruptions(page).catch(() => {});
  } catch {
    // best-effort interruption cleanup
  }

  const portalSessionTime = await readPortalSessionTime(page);

  try {
    if (await detectIncomeTaxSessionExpired(page)) {
      return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "session_expire", portalSessionTime };
    }

    if (await hasPortalCaptchaOrOtpChallenge(page)) {
      return { status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER, reason: "captcha_or_otp", portalSessionTime };
    }

    if (await hasAuthenticatedDashboardSignals(page)) {
      return { status: INCOME_TAX_SESSION_STATUS.ACTIVE, reason: "dashboard_signal", portalSessionTime };
    }

    if (await isPortalAuthenticationErrorVisible(page)) {
      return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "auth_error", portalSessionTime };
    }

    const bodyText = String((await page.textContent("body").catch(() => "")) || "").toLowerCase();
    const url = String(page.url() || "").toLowerCase();
    const onLoginLikeSurface = (
      url.includes("/login")
      || bodyText.includes("login")
      || bodyText.includes("request is not authenticated")
    );
    if (onLoginLikeSurface) {
      return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "login_surface", portalSessionTime };
    }

    const probeTimeoutMs = Math.max(3000, Number(options.probeTimeoutMs || 7000));
    await waitForPortalDashboard(page, probeTimeoutMs);
    const refreshedSessionTime = await readPortalSessionTime(page);
    return { status: INCOME_TAX_SESSION_STATUS.ACTIVE, reason: "dashboard_probe", portalSessionTime: refreshedSessionTime || portalSessionTime };
  } catch (error) {
    const message = toErrorMessage(error, "").toLowerCase();
    if (/captcha|otp|verification/i.test(message)) {
      return { status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER, reason: "captcha_or_otp", portalSessionTime };
    }
    if (isContextGoneError(error)) {
      return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "context_closed", portalSessionTime };
    }
    return { status: INCOME_TAX_SESSION_STATUS.EXPIRED, reason: "probe_failed", portalSessionTime };
  }
}

async function markSessionExpiredAndCleanup(sessionKey, session, reason = "expired") {
  stopPortalPopupWatcher(sessionKey);
  await closeBrowserContext(session?.context || null, { profilePath: session?.profileDir || "" }).catch(() => {});
  return upsertIncomeTaxSession(sessionKey, {
    status: INCOME_TAX_SESSION_STATUS.EXPIRED,
    context: null,
    page: null,
    profileDir: "",
    portalSessionTime: null,
    currentJobId: null,
    challengeType: null,
    error: reason,
    lastActiveAt: nowIso(),
  });
}

export async function closeIncomeTaxSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  const sessionKey = ensureSessionKey(options.edoxUserId, options.companyId, workflowType);
  stopPortalPopupWatcher(sessionKey);
  const existing = getIncomeTaxSession(sessionKey);
  if (!existing) {
    return {
      success: true,
      status: INCOME_TAX_SESSION_STATUS.INACTIVE,
      code: "SESSION_NOT_FOUND",
      message: "No active session found.",
      session: toPublicIncomeTaxSession(null, sessionKey),
    };
  }

  const currentStatus = String(existing.status || "").trim().toLowerCase();
  if (currentStatus === INCOME_TAX_SESSION_STATUS.BUSY) {
    return {
      success: false,
      status: INCOME_TAX_SESSION_STATUS.BUSY,
      code: SESSION_BUSY_CODE,
      message: SESSION_BUSY_ERROR,
      session: toPublicIncomeTaxSession(existing, sessionKey),
    };
  }

  upsertIncomeTaxSession(sessionKey, {
    status: INCOME_TAX_SESSION_STATUS.CLOSING,
    error: null,
    currentJobId: null,
    challengeType: null,
  });

  let logoutResult = {
    loggedOut: false,
    status: INCOME_TAX_SESSION_STATUS.INACTIVE,
    code: null,
    message: "Income Tax portal session logged out.",
  };

  try {
    const page = existing.page || null;
    if (page && !(typeof page.isClosed === "function" && page.isClosed())) {
      logoutResult = await performIncomeTaxPortalLogout(page);
    } else {
      logoutResult = {
        loggedOut: false,
        status: INCOME_TAX_SESSION_STATUS.EXPIRED,
        code: SESSION_EXPIRED_CODE,
        message: SESSION_EXPIRED_ERROR,
      };
    }

    await closeBrowserContext(existing.context, { profilePath: existing.profileDir }).catch(() => {});
    clearIncomeTaxSession(sessionKey);
    return {
      success: true,
      status: logoutResult.status || INCOME_TAX_SESSION_STATUS.INACTIVE,
      code: logoutResult.code || null,
      message: logoutResult.message || "Income Tax portal session logged out.",
      session: toPublicIncomeTaxSession({
        ...existing,
        status: logoutResult.status || INCOME_TAX_SESSION_STATUS.INACTIVE,
        context: null,
        page: null,
        profileDir: "",
        currentJobId: null,
        error: null,
        challengeType: null,
        portalSessionTime: null,
        lastActiveAt: nowIso(),
      }, sessionKey),
    };
  } catch (error) {
    const current = getIncomeTaxSession(sessionKey) || existing;
    const code = toErrorCode(error, "LOGOUT_FAILED");
    const message = toErrorMessage(error, "Income Tax logout failed.");

    if (String(code || "").toUpperCase() === "LOGOUT_NAVIGATION_TIMEOUT") {
      await closeBrowserContext(current?.context || null, { profilePath: current?.profileDir || "" }).catch(() => {});
      clearIncomeTaxSession(sessionKey);
      return {
        success: false,
        status: INCOME_TAX_SESSION_STATUS.INACTIVE,
        code,
        message,
        session: toPublicIncomeTaxSession({
          ...current,
          status: INCOME_TAX_SESSION_STATUS.INACTIVE,
          context: null,
          page: null,
          profileDir: "",
          currentJobId: null,
          error: message,
          challengeType: null,
          portalSessionTime: null,
          lastActiveAt: nowIso(),
        }, sessionKey),
      };
    }

    upsertIncomeTaxSession(sessionKey, {
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      error: message,
      currentJobId: null,
      challengeType: null,
      lastActiveAt: nowIso(),
    });
    return {
      success: false,
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      code,
      message,
      session: toPublicIncomeTaxSession(getIncomeTaxSession(sessionKey) || current, sessionKey),
    };
  }
}

export async function getIncomeTaxSessionStatus(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  const sessionKey = ensureSessionKey(options.edoxUserId, options.companyId, workflowType);
  const session = getIncomeTaxSession(sessionKey);
  if (!session) {
    return {
      success: true,
      session: toPublicIncomeTaxSession(null, sessionKey),
      message: SESSION_INACTIVE_ERROR,
    };
  }

  const health = getIncomeTaxSessionHealth(session, {
    maxIdleMs: Number(options.maxIdleMs || 0) || undefined,
  });
  if (!health.healthy && health.reason === "idle_timeout") {
    await closeIncomeTaxSession({ edoxUserId: options.edoxUserId, companyId: options.companyId, workflowType });
    return {
      success: true,
      session: toPublicIncomeTaxSession(null, sessionKey),
      message: SESSION_INACTIVE_ERROR,
    };
  }

  if (!health.healthy && health.reason === "missing_context_or_page") {
    const expired = await markSessionExpiredAndCleanup(sessionKey, session, "missing_context_or_page");
    return {
      success: true,
      session: toPublicIncomeTaxSession(expired, sessionKey),
      healthy: false,
      healthReason: "missing_context_or_page",
      message: SESSION_INACTIVE_ERROR,
    };
  }

  if (session.page && typeof session.page.isClosed === "function" && session.page.isClosed()) {
    const expired = await markSessionExpiredAndCleanup(sessionKey, session, "page_closed");
    return {
      success: true,
      session: toPublicIncomeTaxSession(expired, sessionKey),
      healthy: false,
      healthReason: "page_closed",
      message: SESSION_INACTIVE_ERROR,
    };
  }

  return {
    success: true,
    session: toPublicIncomeTaxSession(session, sessionKey),
    healthy: health.healthy,
    healthReason: health.reason,
  };
}

export async function refreshIncomeTaxSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  const sessionKey = ensureSessionKey(options.edoxUserId, options.companyId, workflowType);
  await getIncomeTaxSessionStatus(options);
  const session = getIncomeTaxSession(sessionKey);
  if (!session) {
    return {
      success: true,
      status: INCOME_TAX_SESSION_STATUS.INACTIVE,
      session: toPublicIncomeTaxSession(null, sessionKey),
      message: SESSION_INACTIVE_ERROR,
    };
  }

  if (String(session.status || "").toLowerCase() === INCOME_TAX_SESSION_STATUS.BUSY) {
    const updatedBusy = upsertIncomeTaxSession(sessionKey, { lastActiveAt: nowIso() });
    return {
      success: true,
      status: INCOME_TAX_SESSION_STATUS.BUSY,
      session: toPublicIncomeTaxSession(updatedBusy, sessionKey),
    };
  }

  const probe = await evaluateSessionAuthentication(session, {
    probeTimeoutMs: Number(options.probeTimeoutMs || 7000),
  });

  if (probe.status === INCOME_TAX_SESSION_STATUS.ACTIVE) {
    const updated = upsertIncomeTaxSession(sessionKey, {
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      error: null,
      challengeType: null,
      portalSessionTime: probe.portalSessionTime || session.portalSessionTime || null,
      lastActiveAt: nowIso(),
    });
    return {
      success: true,
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      session: toPublicIncomeTaxSession(updated, sessionKey),
    };
  }

  if (probe.status === INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER) {
    const updated = upsertIncomeTaxSession(sessionKey, {
      status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
      error: "Portal requires manual CAPTCHA/OTP completion.",
      challengeType: "captcha_or_otp",
      portalSessionTime: probe.portalSessionTime || session.portalSessionTime || null,
      lastActiveAt: nowIso(),
    });
    return {
      success: true,
      status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
      session: toPublicIncomeTaxSession(updated, sessionKey),
    };
  }

  const expired = await markSessionExpiredAndCleanup(sessionKey, session, probe.reason || "expired");
  return {
    success: true,
    status: INCOME_TAX_SESSION_STATUS.EXPIRED,
    session: toPublicIncomeTaxSession(expired, sessionKey),
    message: SESSION_INACTIVE_ERROR,
  };
}

export async function startIncomeTaxSession(options = {}) {
  const edoxUserId = String(options.edoxUserId || "").trim();
  const companyId = String(options.companyId || "").trim();
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  const portalUserId = String(options.portalUserId || "").trim();
  const portalPassword = String(options.portalPassword || "");
  const runId = String(options.runId || randomUUID());
  const sessionKey = ensureSessionKey(edoxUserId, companyId, workflowType);

  if (!portalUserId || !portalPassword) {
    const error = new Error("portalUserId and portalPassword are required");
    error.code = "VALIDATION_ERROR";
    throw error;
  }

  const existing = getIncomeTaxSession(sessionKey);
  if (existing && String(existing.status || "").toLowerCase() === INCOME_TAX_SESSION_STATUS.BUSY) {
    throw buildSessionBusyError();
  }

  if (existing && isIncomeTaxSessionStatusActive(existing.status)) {
    ensurePortalPopupWatcher(sessionKey);
    touchIncomeTaxSession(sessionKey);
    return {
      success: true,
      status: String(existing.status || INCOME_TAX_SESSION_STATUS.ACTIVE),
      dashboardReached: true,
      session: toPublicIncomeTaxSession(getIncomeTaxSession(sessionKey), sessionKey),
    };
  }

  if (existing && String(existing.status || "").toLowerCase() === INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER) {
    ensurePortalPopupWatcher(sessionKey);
    touchIncomeTaxSession(sessionKey);
    return {
      success: false,
      status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
      dashboardReached: false,
      error: "Portal is waiting for manual CAPTCHA/OTP completion in the active browser window.",
      code: "WAITING_FOR_USER",
      session: toPublicIncomeTaxSession(getIncomeTaxSession(sessionKey), sessionKey),
    };
  }

  if (existing) {
    await closeIncomeTaxSession({ edoxUserId, companyId, workflowType }).catch(() => {});
  }

  upsertIncomeTaxSession(sessionKey, {
    sessionId: runId,
    edoxUserId,
    companyId,
    workflowType,
    portalUserIdMasked: maskPortalUserId(portalUserId),
    status: INCOME_TAX_SESSION_STATUS.STARTING,
    createdAt: nowIso(),
    lastActiveAt: nowIso(),
    currentJobId: null,
    error: null,
    challengeType: null,
    context: null,
    page: null,
    profileDir: "",
  });

  let context = null;
  let page = null;
  let profileDir = "";

  try {
    await emitProgress(options.onProgress, { step: "opening_browser", runId });
    const opened = await openBrowserContext({
      scope: {
        userId: normalizeSafeFileName(edoxUserId, "0"),
        entityId: normalizeSafeFileName(companyId, "0"),
        workflowType: normalizeSafeFileName(workflowType, "deductor"),
        runId,
      },
      optimizeResources: false,
    });
    context = opened.context;
    page = opened.page;
    profileDir = String(opened.profilePath || "");

    upsertIncomeTaxSession(sessionKey, {
      status: INCOME_TAX_SESSION_STATUS.LOGGING_IN,
      context,
      page,
      profileDir,
      error: null,
      challengeType: null,
      lastActiveAt: nowIso(),
    });
    ensurePortalPopupWatcher(sessionKey);

    await emitProgress(options.onProgress, { step: "logging_in", runId });
    const loggedInPage = await loginToPortal(page, { portalUserId, portalPassword }, {
      supervisedMode: true,
      steps: [],
      onProgress: options.onProgress,
      loginFlowTimeoutMs: 180000,
      dashboardTimeoutMs: 180000,
    });
    page = loggedInPage || page;
    const portalSessionTime = await readPortalSessionTime(page);

    upsertIncomeTaxSession(sessionKey, {
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      error: null,
      challengeType: null,
      portalSessionTime,
      currentJobId: null,
      lastActiveAt: nowIso(),
      context,
      page,
      profileDir,
    });
    logInfo("Income Tax session became active", { sessionKey, runId });

    return {
      success: true,
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      dashboardReached: true,
      session: toPublicIncomeTaxSession(getIncomeTaxSession(sessionKey), sessionKey),
    };
  } catch (error) {
    const code = toErrorCode(error);
    const message = toErrorMessage(error, "Income Tax login failed");

    if (isWaitingChallengeCode(code)) {
      const portalSessionTime = await readPortalSessionTime(page);
      upsertIncomeTaxSession(sessionKey, {
        status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
        error: message,
        challengeType: "captcha_or_otp",
        portalSessionTime,
        lastActiveAt: nowIso(),
        context,
        page,
        profileDir,
      });
      logWarn("Income Tax session waiting for user challenge", { sessionKey, runId, code });
      return {
        success: false,
        status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
        dashboardReached: false,
        error: message,
        code,
        session: toPublicIncomeTaxSession(getIncomeTaxSession(sessionKey), sessionKey),
      };
    }

    const diagnostics = await capturePortalDiagnostics(page, "income-tax-session-login-failed", {
      redactions: [portalUserId, portalPassword],
      extraMeta: { runId, sessionKey, edoxUserId, companyId, workflowType },
    }).catch(() => null);

    await closeBrowserContext(context, { profilePath: profileDir }).catch(() => {});
    stopPortalPopupWatcher(sessionKey);
    clearIncomeTaxSession(sessionKey);

    logError("Income Tax session login failed", { sessionKey, runId, code, message });
    return {
      success: false,
      status: INCOME_TAX_SESSION_STATUS.FAILED,
      dashboardReached: false,
      error: message,
      code,
      diagnostics: diagnostics
        ? { screenshotPath: diagnostics.screenshotPath, htmlPath: diagnostics.htmlPath }
        : null,
      session: toPublicIncomeTaxSession(null, sessionKey),
    };
  }
}

export async function getRequiredActiveIncomeTaxSession(options = {}) {
  const edoxUserId = String(options.edoxUserId || "").trim();
  const companyId = String(options.companyId || "").trim();
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  const sessionKey = ensureSessionKey(edoxUserId, companyId, workflowType);
  const session = getIncomeTaxSession(sessionKey);
  const health = getIncomeTaxSessionHealth(session);
  if (!session || !health.healthy || !isIncomeTaxSessionStatusActive(session.status)) {
    throw buildSessionRequiredError();
  }

  if (session.page && typeof session.page.isClosed === "function" && session.page.isClosed()) {
    await markSessionExpiredAndCleanup(sessionKey, session, "page_closed");
    throw buildSessionRequiredError();
  }

  if (options.verifyAuthenticated !== false) {
    const probe = await evaluateSessionAuthentication(session, {
      probeTimeoutMs: Number(options.probeTimeoutMs || 6000),
    });
    if (probe.status === INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER) {
      const waiting = new Error("Income Tax session is waiting for manual CAPTCHA/OTP completion.");
      waiting.code = "WAITING_FOR_USER";
      throw waiting;
    }
    if (probe.status !== INCOME_TAX_SESSION_STATUS.ACTIVE) {
      await markSessionExpiredAndCleanup(sessionKey, session, probe.reason || "expired");
      if (String(probe.reason || "").toLowerCase() === "session_expire") {
        throw buildSessionExpiredError();
      }
      throw buildSessionRequiredError();
    }
  }

  ensurePortalPopupWatcher(sessionKey);

  return { sessionKey, session: getIncomeTaxSession(sessionKey) || session };
}

export async function runWithIncomeTaxSessionLock(options = {}) {
  const { edoxUserId, companyId, jobId } = options;
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  const action = options.action;
  if (typeof action !== "function") {
    const error = new Error("Session action callback is required.");
    error.code = "VALIDATION_ERROR";
    throw error;
  }

  const { sessionKey, session } = await getRequiredActiveIncomeTaxSession({
    edoxUserId,
    companyId,
    workflowType,
    verifyAuthenticated: true,
  });
  ensurePortalPopupWatcher(sessionKey);

  const latest = getIncomeTaxSession(sessionKey) || session;
  const latestStatus = String(latest.status || "").toLowerCase();
  const existingJobId = String(latest.currentJobId || "").trim();
  const requestedJobId = String(jobId || "").trim();
  if (latestStatus === INCOME_TAX_SESSION_STATUS.BUSY && (!requestedJobId || existingJobId !== requestedJobId)) {
    throw buildSessionBusyError();
  }

  upsertIncomeTaxSession(sessionKey, {
    status: INCOME_TAX_SESSION_STATUS.BUSY,
    currentJobId: requestedJobId || existingJobId || null,
    error: null,
    challengeType: null,
    lastActiveAt: nowIso(),
  });

  try {
    const activeSession = getIncomeTaxSession(sessionKey) || latest;
    if (await detectIncomeTaxSessionExpired(activeSession?.page || null)) {
      await markSessionExpiredAndCleanup(sessionKey, activeSession, "session_expire");
      throw buildSessionExpiredError();
    }

    const result = await action({ sessionKey, session: activeSession });
    if (await detectIncomeTaxSessionExpired((getIncomeTaxSession(sessionKey) || activeSession)?.page || null)) {
      await markSessionExpiredAndCleanup(sessionKey, getIncomeTaxSession(sessionKey) || activeSession, "session_expire");
      throw buildSessionExpiredError();
    }
    const resultStatus = String(result?.status || "").toLowerCase();
    const resultError = String(result?.error || "").trim();

    if (resultStatus === INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER || /captcha|otp|verification/i.test(resultError)) {
      upsertIncomeTaxSession(sessionKey, {
        status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
        currentJobId: null,
        error: resultError || "Session is waiting for manual challenge resolution.",
        challengeType: "captcha_or_otp",
        lastActiveAt: nowIso(),
      });
      return result;
    }

    if (result?.success === false) {
      const current = getIncomeTaxSession(sessionKey);
      const probe = await evaluateSessionAuthentication(current || activeSession, { probeTimeoutMs: 5000 });
      if (probe.status === INCOME_TAX_SESSION_STATUS.ACTIVE) {
        upsertIncomeTaxSession(sessionKey, {
          status: INCOME_TAX_SESSION_STATUS.ACTIVE,
          currentJobId: null,
          error: resultError || null,
          challengeType: null,
          portalSessionTime: probe.portalSessionTime || current?.portalSessionTime || activeSession?.portalSessionTime || null,
          lastActiveAt: nowIso(),
        });
      } else if (probe.status === INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER) {
        upsertIncomeTaxSession(sessionKey, {
          status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
          currentJobId: null,
          error: resultError || "Portal requires manual CAPTCHA/OTP completion.",
          challengeType: "captcha_or_otp",
          portalSessionTime: probe.portalSessionTime || current?.portalSessionTime || activeSession?.portalSessionTime || null,
          lastActiveAt: nowIso(),
        });
      } else {
        await markSessionExpiredAndCleanup(sessionKey, current || activeSession, probe.reason || "expired_after_action");
        if (String(probe.reason || "").toLowerCase() === "session_expire") {
          const expiredError = buildSessionExpiredError();
          throw expiredError;
        }
      }
      return result;
    }

    upsertIncomeTaxSession(sessionKey, {
      status: INCOME_TAX_SESSION_STATUS.ACTIVE,
      currentJobId: null,
      error: null,
      challengeType: null,
      portalSessionTime: String((getIncomeTaxSession(sessionKey)?.portalSessionTime || "")).trim() || null,
      lastActiveAt: nowIso(),
    });
    return result;
  } catch (error) {
    const code = toErrorCode(error);
    const message = toErrorMessage(error, "Income Tax session action failed");

    if (String(code || "").toUpperCase() === SESSION_EXPIRED_CODE) {
      const current = getIncomeTaxSession(sessionKey) || session;
      await markSessionExpiredAndCleanup(sessionKey, current, "session_expire");
      throw error;
    }

    if (isWaitingChallengeCode(code) || /captcha|otp|verification/i.test(message)) {
      upsertIncomeTaxSession(sessionKey, {
        status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
        currentJobId: null,
        error: message,
        challengeType: "captcha_or_otp",
        portalSessionTime: String((getIncomeTaxSession(sessionKey)?.portalSessionTime || "")).trim() || null,
        lastActiveAt: nowIso(),
      });
      throw error;
    }

    if (isContextGoneError(error)) {
      const current = getIncomeTaxSession(sessionKey) || session;
      await closeBrowserContext(current?.context || null, { profilePath: current?.profileDir || "" }).catch(() => {});
      upsertIncomeTaxSession(sessionKey, {
        status: INCOME_TAX_SESSION_STATUS.FAILED,
        context: null,
        page: null,
        profileDir: "",
        portalSessionTime: null,
        currentJobId: null,
        error: message,
        challengeType: null,
        lastActiveAt: nowIso(),
      });
      throw error;
    }

    const current = getIncomeTaxSession(sessionKey) || session;
    const probe = await evaluateSessionAuthentication(current, { probeTimeoutMs: 5000 });
    if (probe.status === INCOME_TAX_SESSION_STATUS.ACTIVE) {
      upsertIncomeTaxSession(sessionKey, {
        status: INCOME_TAX_SESSION_STATUS.ACTIVE,
        currentJobId: null,
        error: message,
        challengeType: null,
        portalSessionTime: probe.portalSessionTime || current?.portalSessionTime || null,
        lastActiveAt: nowIso(),
      });
    } else if (probe.status === INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER) {
      upsertIncomeTaxSession(sessionKey, {
        status: INCOME_TAX_SESSION_STATUS.WAITING_FOR_USER,
        currentJobId: null,
        error: message,
        challengeType: "captcha_or_otp",
        portalSessionTime: probe.portalSessionTime || current?.portalSessionTime || null,
        lastActiveAt: nowIso(),
      });
    } else {
      await markSessionExpiredAndCleanup(sessionKey, current, probe.reason || "expired_after_failure");
      if (String(probe.reason || "").toLowerCase() === "session_expire") {
        const expiredError = buildSessionExpiredError();
        throw expiredError;
      }
    }

    throw error;
  }
}

export async function runItrDownloadWithSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
    const payload = {
      ...options,
      workflowType,
      userId: session.edoxUserId,
      entityId: session.companyId,
      companyId: session.companyId,
      company_id: session.companyId,
      portalUserId: "",
      portalPassword: "",
      context: session.context,
      page: session.page,
      profilePath: session.profileDir,
      reuseActiveSession: true,
      skipPortalLogin: true,
      documentKind: normalizeItrDownloadKind(options.documentKind),
    };
    return downloadItrDocument(payload);
    },
  });
}

export async function runItrBulkDownloadWithSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
    const payload = {
      ...options,
      workflowType,
      userId: session.edoxUserId,
      entityId: session.companyId,
      companyId: session.companyId,
      company_id: session.companyId,
      portalUserId: "",
      portalPassword: "",
      context: session.context,
      page: session.page,
      profilePath: session.profileDir,
      reuseActiveSession: true,
      skipPortalLogin: true,
      documentKind: normalizeItrDownloadKind(options.documentKind),
    };
    return bulkDownloadItrDocuments(payload);
    },
  });
}

export async function runForm26AsExportWithSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
    const payload = {
      ...options,
      workflowType,
      userId: session.edoxUserId,
      entityId: session.companyId,
      companyId: session.companyId,
      company_id: session.companyId,
      portalUserId: "",
      portalPassword: "",
      context: session.context,
      page: session.page,
      profilePath: session.profileDir,
      reuseActiveSession: true,
      skipPortalLogin: true,
    };
    return exportForm26AsPdf(payload);
    },
  });
}

export async function runForm26AsPrepareWithSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => prepareForm26AsFromSession({
      ...options,
      workflowType,
      userId: session.edoxUserId,
      entityId: session.companyId,
      companyId: session.companyId,
      company_id: session.companyId,
      portalUserId: "",
      portalPassword: "",
      context: session.context,
      page: session.page,
      profilePath: session.profileDir,
      reuseActiveSession: true,
      skipPortalLogin: true,
    }),
  });
}

export async function runForm26AsDownloadWithSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => downloadForm26AsFromSession({
      ...options,
      workflowType,
      userId: session.edoxUserId,
      entityId: session.companyId,
      companyId: session.companyId,
      company_id: session.companyId,
      portalUserId: "",
      portalPassword: "",
      context: session.context,
      page: session.page,
      profilePath: session.profileDir,
      reuseActiveSession: true,
      skipPortalLogin: true,
    }),
  });
}

export async function runAisExportWithSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
    const payload = {
      ...options,
      workflowType,
      userId: session.edoxUserId,
      entityId: session.companyId,
      companyId: session.companyId,
      company_id: session.companyId,
      portalUserId: "",
      portalPassword: "",
      context: session.context,
      page: session.page,
      profilePath: session.profileDir,
      reuseActiveSession: true,
      skipPortalLogin: true,
    };
    return exportAisOrTis(payload);
    },
  });
}

export async function listAssessmentYearsFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      await emitProgress(options.onProgress, { step: "opening_filed_returns" });
      await navigateToFiledReturns(page, {
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "opening_filed_returns";
          await emitProgress(options.onProgress, { step });
        },
      });

      await emitProgress(options.onProgress, { step: "expanding_view_more" });
      await expandGlobalViewMoreUntilStable(page, { maxAttempts: 10 }).catch(() => false);

      await emitProgress(options.onProgress, { step: "reading_filed_returns" });
      let years = await collectFiledReturnsAssessmentYearsFromAllPages(page, {
        maxPages: 100,
        onPageScan: async ({ pageNumber, totalPages }) => {
          await emitProgress(options.onProgress, {
            step: "reading_filed_returns",
            pageNumber: Number(pageNumber || 1),
            totalPages: Number(totalPages || 1),
          });
        },
      }).catch(() => []);

      if (!Array.isArray(years) || years.length === 0) {
        const startYears = await getVisibleFiledReturnStartYears(page).catch(() => []);
        years = sortAndDedupeAssessmentYears(
          Array.isArray(startYears) ? startYears.map((value) => formatAssessmentYearFromStartYear(value)) : [],
        );
      }

      return {
        success: true,
        status: "completed",
        years,
        source: "portal_filed_returns",
      };
    },
  });
}

export async function openEpayTaxFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const opened = await openEpayTaxDashboard(page, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "opening_efile_menu";
          await emitProgress(options.onProgress, { step });
        },
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        dashboardUrl: String(opened?.dashboardUrl || page.url() || ""),
        content: opened?.content || {
          heading: "Select Applicable Income Tax Act",
          options: [],
          currentUrl: String(page.url() || ""),
        },
      };
    },
  });
}

export async function continueEpayTaxFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const selectedActCode = String(options.selectedActCode || "").trim();
      const selectedInputId = String(options.selectedInputId || "").trim();
      const selectedTitle = String(options.selectedTitle || "").trim();
      if (!selectedActCode && !selectedInputId && !selectedTitle) {
        const error = new Error("selectedActCode or selectedInputId is required.");
        error.code = "VALIDATION_ERROR";
        throw error;
      }

      const result = await continueEpayTaxSelection(page, {
        selectedActCode,
        selectedInputId,
        selectedTitle,
      }, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        tabs: Array.isArray(options.tabs) ? options.tabs : undefined,
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "selecting_income_tax_act";
          await emitProgress(options.onProgress, { step });
        },
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        currentUrl: String(result?.currentUrl || page.url() || ""),
        message: String(result?.message || "Income Tax Act selection submitted."),
        selectedAct: result?.selectedAct || null,
        content: {
          currentUrl: String(result?.currentUrl || page.url() || ""),
          tableData: result?.tableData || {
            capturedAt: new Date().toISOString(),
            currentUrl: String(page.url() || ""),
            tabs: [],
            rowsByTab: {},
            filterOptions: { taxYears: [], paymentTypes: [] },
          },
        },
      };
    },
  });
}

export async function syncEpayTaxFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const result = await syncEpayTaxData(page, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        applicableActKey: String(options?.applicableActKey || "").trim() || undefined,
        applicableActLabel: String(options?.applicableActLabel || "").trim() || undefined,
        tabs: Array.isArray(options?.tabs) ? options.tabs : undefined,
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "syncing_epay_tax";
          await emitProgress(options.onProgress, { step });
        },
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        syncStatus: String(result?.syncStatus || "success"),
        acts: Array.isArray(result?.acts) ? result.acts : [],
        results: Array.isArray(result?.results) ? result.results : [],
        currentUrl: String(result?.currentUrl || page.url() || ""),
      };
    },
  });
}

export async function downloadEpayPaymentHistoryFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const result = await downloadEpayPaymentHistoryDocument(page, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        edoxUserId: session.edoxUserId,
        userId: session.edoxUserId,
        portalUserId: session.portalUserIdMasked || "",
        applicableActKey: String(options?.applicableActKey || "").trim() || undefined,
        applicableActLabel: String(options?.applicableActLabel || "").trim() || undefined,
        cin: String(options?.cin || "").trim() || undefined,
        bankReferenceNumber: String(options?.bankReferenceNumber || "").trim() || undefined,
        assessmentYear: String(options?.assessmentYear || "").trim() || undefined,
        typeOfPayment: String(options?.typeOfPayment || "").trim() || undefined,
        amount: String(options?.amount || "").trim() || undefined,
        paymentDateTime: String(options?.paymentDateTime || "").trim() || undefined,
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        file: result?.file || null,
        applicableActKey: String(result?.applicableActKey || options?.applicableActKey || ""),
        applicableActLabel: String(result?.applicableActLabel || options?.applicableActLabel || ""),
      };
    },
  });
}

export async function syncFiledFormsFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const result = await syncFiledFormsData(page, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        applicableFormActKey: String(options?.applicableFormActKey || "").trim() || undefined,
        applicableFormActLabel: String(options?.applicableFormActLabel || "").trim() || undefined,
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "syncing_filed_forms";
          await emitProgress(options.onProgress, { step });
        },
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        syncStatus: String(result?.syncStatus || "success"),
        applicableFormActKey: String(result?.applicableFormActKey || options?.applicableFormActKey || ""),
        applicableFormActLabel: String(result?.applicableFormActLabel || options?.applicableFormActLabel || ""),
        rows: Array.isArray(result?.rows) ? result.rows : [],
        currentUrl: String(result?.currentUrl || page.url() || ""),
      };
    },
  });
}

export async function filedFormsViewAllFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const result = await fetchFiledFormsViewAllDetails(page, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        applicableFormActKey: String(options?.applicableFormActKey || "").trim() || undefined,
        applicableFormActLabel: String(options?.applicableFormActLabel || "").trim() || undefined,
        formType: String(options?.formType || "").trim() || undefined,
        formName: String(options?.formName || "").trim() || undefined,
        statementDescription: String(options?.statementDescription || "").trim() || undefined,
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "reading_filed_form_details";
          await emitProgress(options.onProgress, { step });
        },
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        applicableFormActKey: String(result?.applicableFormActKey || options?.applicableFormActKey || ""),
        applicableFormActLabel: String(result?.applicableFormActLabel || options?.applicableFormActLabel || ""),
        details: Array.isArray(result?.details) ? result.details : [],
        currentUrl: String(result?.currentUrl || page.url() || ""),
      };
    },
  });
}

export async function downloadFiledFormsDetailsDocumentFromSession(options = {}) {
  const workflowType = normalizeIncomeTaxWorkflowType(options.workflowType);
  return runWithIncomeTaxSessionLock({
    ...options,
    workflowType,
    action: async ({ session }) => {
      const page = session?.page || null;
      if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
        throw buildSessionRequiredError();
      }

      const result = await downloadFiledFormDetailDocument(page, {
        companyId: session.companyId,
        company_id: session.companyId,
        workflowType,
        edoxUserId: session.edoxUserId,
        userId: session.edoxUserId,
        portalUserId: session.portalUserIdMasked || "",
        applicableFormActKey: String(options?.applicableFormActKey || "").trim() || undefined,
        applicableFormActLabel: String(options?.applicableFormActLabel || "").trim() || undefined,
        formType: String(options?.formType || "").trim() || undefined,
        formName: String(options?.formName || "").trim() || undefined,
        statementDescription: String(options?.statementDescription || "").trim() || undefined,
        assessmentYear: String(options?.assessmentYear || "").trim() || undefined,
        assessmentYearDisplay: String(options?.assessmentYearDisplay || "").trim() || undefined,
        filingType: String(options?.filingType || "").trim() || undefined,
        filingDate: String(options?.filingDate || "").trim() || undefined,
        acknowledgementNo: String(options?.acknowledgementNo || "").trim() || undefined,
        documentType: String(options?.documentType || "").trim() || "form",
        onProgress: async (event = {}) => {
          const step = String(event.step || "").trim() || "downloading_filed_form_document";
          await emitProgress(options.onProgress, { step });
        },
      });

      return {
        success: true,
        status: "completed",
        workflowType,
        documentType: String(result?.documentType || options?.documentType || "form"),
        applicableFormActKey: String(result?.applicableFormActKey || options?.applicableFormActKey || ""),
        applicableFormActLabel: String(result?.applicableFormActLabel || options?.applicableFormActLabel || ""),
        file: result?.file || null,
      };
    },
  });
}

export function getIncomeTaxSessionInactiveMessage() {
  return SESSION_INACTIVE_ERROR;
}
