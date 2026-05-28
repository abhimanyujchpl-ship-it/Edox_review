import { randomUUID } from "crypto";
import {
  JOB_STATUS,
  PORTAL_DIRECT_LOGIN_URL,
  PORTAL_HOME_URL,
  PORTAL_LOGIN_TIMEOUT_MS,
  PORTAL_OPEN_TIMEOUT_MS,
  PORTAL_USER_CHALLENGE_TIMEOUT_MS,
} from "../../utils/constants.js";
import { closeBrowserContext, openBrowserContext } from "./browserContext.service.js";
import { hasPortalCaptchaOrOtpChallenge as detectPortalCaptchaOrOtpChallenge, waitForManualPortalChallengeResolution } from "./captcha.service.js";
import { capturePortalDiagnostics } from "./portalDiagnostics.service.js";
import {
  dismissPortalInterruptions as dismissPortalInterruptionsInner,
  gotoPortalPage,
  handlePortalExternalNavigationConfirm as handlePortalExternalNavigationConfirmInner,
  handlePortalPopup as handlePortalPopupInner,
  waitForPortalShellToSettle as waitForPortalShellToSettleInner,
} from "./portalNavigation.service.js";
import {
  getPortalAuthErrorSelectors,
  getPortalCaptchaRefreshSelectors as getPortalCaptchaRefreshSelectorsInner,
  getPortalPasswordSelectors,
  getPortalUserIdSelectors as getPortalUserIdSelectorsInner,
} from "./portalSelectors.service.js";

const PORTAL_DASHBOARD_URL = "https://eportal.incometax.gov.in/iec/foservices/#/dashboard";
const LOGIN_NAVIGATION_TIMEOUT_MS = 120000;
const LOGIN_FLOW_TIMEOUT_MS = 180000;
const DASHBOARD_WAIT_TIMEOUT_MS = 180000;

function buildPortalError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function addStep(steps, step, meta = {}) {
  steps.push({
    at: new Date().toISOString(),
    step,
    ...meta,
  });
}

function normalizePortalUserId(value = "") {
  return String(value || "").trim().toUpperCase();
}

async function executeWithTimeout(task, timeoutMs, code = "PORTAL_TIMEOUT", message = "Portal operation timed out.") {
  let timeoutId = null;
  try {
    return await Promise.race([
      Promise.resolve().then(task),
      new Promise((_, reject) => {
        timeoutId = setTimeout(() => {
          reject(buildPortalError(code, message));
        }, Math.max(1000, Number(timeoutMs || LOGIN_FLOW_TIMEOUT_MS)));
      }),
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

async function pause(ms) {
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, Number(ms || 0))));
}

async function emitLoginProgress(options = {}, step, meta = {}) {
  if (typeof options?.onProgress !== "function") return;
  await Promise.resolve(options.onProgress({
    at: new Date().toISOString(),
    step,
    ...meta,
  })).catch(() => {});
}

async function resolveLocatorByStrategies(page, strategies = []) {
  for (const strategy of strategies) {
    const locator = typeof strategy === "function" ? strategy(page) : page.locator(String(strategy || ""));
    if (!locator) continue;
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      if (await candidate.isVisible({ timeout: 150 }).catch(() => false)) {
        return candidate;
      }
    }
  }
  return null;
}

function isPortalPageClosedError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return (
    message.includes("target page, context or browser has been closed")
    || message.includes("browser has been closed")
    || message.includes("context closed")
    || message.includes("page closed")
  );
}

async function resolveActivePortalPage(page) {
  if (page && typeof page.isClosed === "function" && !page.isClosed()) {
    return page;
  }

  const context = typeof page?.context === "function" ? page.context() : null;
  const pages = context?.pages?.() || [];
  const livePages = pages.filter((candidate) => (
    !(typeof candidate?.isClosed === "function" && candidate.isClosed())
  ));
  if (!livePages.length) {
    if (context && typeof context.newPage === "function") {
      const spawnedPage = await context.newPage().catch(() => null);
      if (spawnedPage) {
        await spawnedPage.bringToFront().catch(() => {});
        return spawnedPage;
      }
    }
    return null;
  }

  for (let index = livePages.length - 1; index >= 0; index -= 1) {
    const candidate = livePages[index];
    const url = String(candidate?.url?.() || "").toLowerCase();
    if (url.includes("incometax.gov.in") || url.includes("eportal.incometax.gov.in")) {
      await candidate.bringToFront().catch(() => {});
      return candidate;
    }
  }

  const fallback = livePages[livePages.length - 1];
  await fallback.bringToFront().catch(() => {});
  return fallback;
}

export async function showClickMarker(page, locatorOrElement, label = "") {
  try {
    const markerTarget = locatorOrElement?.elementHandle
      ? await locatorOrElement.elementHandle().catch(() => null)
      : locatorOrElement || null;
    if (!markerTarget) return false;
    const box = locatorOrElement?.boundingBox
      ? await locatorOrElement.boundingBox().catch(() => null)
      : await markerTarget.boundingBox?.().catch(() => null);
    if (!box) return false;

    const markerId = `itx-marker-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    await page.evaluate(({ markerId: id, x, y, width, height, labelText }) => {
      try {
        const marker = document.createElement("div");
        marker.id = id;
        marker.style.position = "fixed";
        marker.style.left = `${Math.max(0, x - 4)}px`;
        marker.style.top = `${Math.max(0, y - 4)}px`;
        marker.style.width = `${Math.max(8, width + 8)}px`;
        marker.style.height = `${Math.max(8, height + 8)}px`;
        marker.style.border = "3px solid #ef4444";
        marker.style.borderRadius = "8px";
        marker.style.pointerEvents = "none";
        marker.style.zIndex = "2147483647";
        marker.style.boxShadow = "0 0 0 4px rgba(239,68,68,0.2)";
        marker.style.animation = "itxMarkerPulse 0.75s ease-in-out 1";

        const labelNode = document.createElement("div");
        labelNode.textContent = String(labelText || "");
        labelNode.style.position = "absolute";
        labelNode.style.left = "0";
        labelNode.style.top = "-22px";
        labelNode.style.background = "#ef4444";
        labelNode.style.color = "#ffffff";
        labelNode.style.fontSize = "11px";
        labelNode.style.fontWeight = "600";
        labelNode.style.padding = "2px 6px";
        labelNode.style.borderRadius = "999px";
        labelNode.style.maxWidth = "220px";
        labelNode.style.whiteSpace = "nowrap";
        labelNode.style.overflow = "hidden";
        labelNode.style.textOverflow = "ellipsis";
        if (!labelNode.textContent) {
          labelNode.style.display = "none";
        }
        marker.appendChild(labelNode);

        let styleNode = document.getElementById("itx-marker-style");
        if (!styleNode) {
          styleNode = document.createElement("style");
          styleNode.id = "itx-marker-style";
          styleNode.textContent = "@keyframes itxMarkerPulse {0%{opacity:0.25;transform:scale(0.98)}50%{opacity:1;transform:scale(1)}100%{opacity:0.4;transform:scale(0.99)}}";
          document.head.appendChild(styleNode);
        }

        document.body.appendChild(marker);
        window.setTimeout(() => {
          const existing = document.getElementById(id);
          if (existing) existing.remove();
        }, 850);
      } catch {
        // marker rendering is best-effort
      }
    }, {
      markerId,
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      labelText: String(label || "").trim(),
    }).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

async function detectPortalNetworkAccessIssue(page) {
  const url = String(page?.url?.() || "").toLowerCase();
  const bodyText = String((await page?.textContent?.("body").catch(() => "")) || "").toLowerCase();
  const title = String((await page?.title?.().catch(() => "")) || "").toLowerCase();

  const hasEdgeNetworkErrorSignal = (
    url.includes("chrome-error://chromewebdata/")
    || bodyText.includes("err_network_access_denied")
    || bodyText.includes("internet access is blocked")
    || bodyText.includes("firewall or antivirus software may have blocked the connection")
    || title.includes("internet access is blocked")
  );

  if (!hasEdgeNetworkErrorSignal) return null;

  return "The Income Tax portal is blocked by local network/firewall/antivirus settings (ERR_NETWORK_ACCESS_DENIED).";
}

export async function runPortalLoginTest(payload = {}) {
  const portalUserId = String(payload.portalUserId || "").trim();
  const portalPassword = String(payload.portalPassword || "");
  const userId = String(payload.userId || "").trim() || "0";
  const entityId = String(payload.entityId || payload.company_id || payload.companyId || "").trim() || "0";
  const supervisedMode = payload.supervisedMode !== false;
  const steps = [];
  const runId = String(payload.runId || randomUUID());
  let context = null;
  let page = null;
  let profilePath = "";
  let diagnostics = null;

  if (!portalUserId || !portalPassword) {
    return {
      success: false,
      status: JOB_STATUS.FAILED,
      dashboardReached: false,
      steps,
      diagnostics: null,
      error: "portalUserId and portalPassword are required",
      code: "VALIDATION_ERROR",
    };
  }

  try {
    addStep(steps, "launch_browser_context");
    const opened = await openBrowserContext({
      scope: { userId, entityId, runId },
      optimizeResources: false,
    });
    context = opened.context;
    page = opened.page;
    profilePath = opened.profilePath;
    addStep(steps, "open_portal_login_page");

    await loginToPortal(page, { portalUserId, portalPassword }, {
      steps,
      supervisedMode,
      userChallengeTimeoutMs: Number(payload.userChallengeTimeoutMs || PORTAL_USER_CHALLENGE_TIMEOUT_MS),
      loginFlowTimeoutMs: LOGIN_FLOW_TIMEOUT_MS,
      dashboardTimeoutMs: DASHBOARD_WAIT_TIMEOUT_MS,
    });

    addStep(steps, "dashboard_detected", { status: JOB_STATUS.COMPLETED });
    return {
      success: true,
      status: JOB_STATUS.COMPLETED,
      dashboardReached: true,
      steps,
      diagnostics: null,
      error: null,
      code: null,
    };
  } catch (error) {
    diagnostics = await capturePortalDiagnostics(page, "portal-login-failed", {
      redactions: [portalUserId, portalPassword],
      extraMeta: { runId, entityId, userId },
    }).catch(() => null);

    addStep(steps, "login_failed", {
      status: JOB_STATUS.FAILED,
      code: String(error?.code || "PORTAL_LOGIN_FAILED"),
      message: String(error?.message || "Portal login failed"),
    });

    return {
      success: false,
      status: error?.code === "WAITING_FOR_USER" ? JOB_STATUS.WAITING_FOR_USER : JOB_STATUS.FAILED,
      dashboardReached: false,
      steps,
      diagnostics: diagnostics ? {
        screenshotPath: diagnostics.screenshotPath,
        htmlPath: diagnostics.htmlPath,
      } : null,
      error: String(error?.message || "Portal login failed"),
      code: String(error?.code || "PORTAL_LOGIN_FAILED"),
    };
  } finally {
    await closeBrowserContext(context, { profilePath }).catch(() => {});
  }
}

export async function loginToPortal(page, { portalUserId, portalPassword }, options = {}) {
  const steps = Array.isArray(options.steps) ? options.steps : [];
  const loginFlowTimeoutMs = Math.max(
    LOGIN_FLOW_TIMEOUT_MS,
    Number(options.loginFlowTimeoutMs || 0) || 0,
  );
  const dashboardTimeoutMs = Math.max(
    DASHBOARD_WAIT_TIMEOUT_MS,
    Number(options.dashboardTimeoutMs || 0) || 0,
  );

  page.setDefaultTimeout(LOGIN_NAVIGATION_TIMEOUT_MS);
  page.setDefaultNavigationTimeout(LOGIN_NAVIGATION_TIMEOUT_MS);

  let activePage = page;

  await executeWithTimeout(async () => {
    activePage = (await resolveActivePortalPage(activePage)) || activePage;
    if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
      throw buildPortalError("PORTAL_PAGE_CLOSED", "Portal page was closed before login started.");
    }

    addStep(steps, "opening_login_page");
    await emitLoginProgress(options, "opening_login_page");
    activePage = await openPortalLoginPage(activePage);

    let passwordStepReady = false;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      addStep(steps, "filling_user_id", { attempt });
      await emitLoginProgress(options, "filling_user_id", { attempt });
      await submitPortalUserId(activePage, portalUserId);

      addStep(steps, "waiting_password_page", { attempt });
      await emitLoginProgress(options, "waiting_password_page", { attempt });

      try {
        activePage = await waitForPortalPasswordPage(activePage);
        passwordStepReady = true;
        break;
      } catch (error) {
        const code = String(error?.code || "");
        if (code === "PORTAL_PAGE_CLOSED" && attempt < 3) {
          addStep(steps, "retry_after_page_closed", { attempt });
          await emitLoginProgress(options, "retry_after_page_closed", { attempt });
          activePage = (await resolveActivePortalPage(activePage)) || activePage;
          activePage = await openPortalLoginPage(activePage);
          continue;
        }
        throw error;
      }
    }
    if (!passwordStepReady) {
      throw buildPortalError("PORTAL_PASSWORD_PAGE_TIMEOUT", "The official portal password page did not appear after submitting the user ID.");
    }

    addStep(steps, "checking_secure_checkbox");
    await emitLoginProgress(options, "checking_secure_checkbox");
    await confirmPortalSecureAccess(activePage);

    addStep(steps, "filling_password");
    await emitLoginProgress(options, "filling_password");
    await fillPortalPassword(activePage, portalPassword);

    addStep(steps, "clicking_password_continue");
    await emitLoginProgress(options, "clicking_password_continue");
    await clickPasswordContinueAndAdvance(activePage);

    addStep(steps, "checking_dual_login_popup");
    await emitLoginProgress(options, "checking_dual_login_popup");
    const dualLoginHandled = await handleDualLoginPopupIfPresent(activePage);
    if (dualLoginHandled) {
      addStep(steps, "dual_login_login_here_clicked");
      await emitLoginProgress(options, "dual_login_login_here_clicked");
    }

    addStep(steps, "waiting_for_dashboard");
    await emitLoginProgress(options, "waiting_for_dashboard");
    activePage = await waitForPortalLoginCompletion(activePage, {
      supervisedMode: options.supervisedMode !== false,
      userChallengeTimeoutMs: Number(options.userChallengeTimeoutMs || PORTAL_USER_CHALLENGE_TIMEOUT_MS),
      dashboardTimeoutMs,
    });
  }, loginFlowTimeoutMs, "PORTAL_TIMEOUT", "Portal login timed out before dashboard was detected.");

  return activePage;
}

export async function openPortalLoginPage(page) {
  let activePage = page;
  activePage = (await resolveActivePortalPage(activePage)) || activePage;
  if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
    throw buildPortalError("PORTAL_PAGE_CLOSED", "Portal page was closed before opening login URL.");
  }

  activePage.setDefaultTimeout(LOGIN_NAVIGATION_TIMEOUT_MS);
  activePage.setDefaultNavigationTimeout(LOGIN_NAVIGATION_TIMEOUT_MS);
  await activePage.goto(PORTAL_DIRECT_LOGIN_URL, {
    waitUntil: "domcontentloaded",
    timeout: LOGIN_NAVIGATION_TIMEOUT_MS,
  });
  await activePage.waitForSelector("body", { timeout: LOGIN_NAVIGATION_TIMEOUT_MS }).catch(() => {});
  await waitForPortalShellToSettle(activePage, 20000);
  await dismissPortalInterruptions(activePage).catch(() => {});
  await handlePortalExternalNavigationConfirm(activePage).catch(() => false);
  await assertPortalNotBlocked(activePage);

  const networkIssue = await detectPortalNetworkAccessIssue(activePage);
  if (networkIssue) {
    await capturePortalDiagnostics(activePage, "portal-login-network-blocked").catch(() => null);
    throw buildPortalError("PORTAL_NETWORK_ACCESS_DENIED", networkIssue);
  }

  const loginSurface = await waitForPortalLoginSurface(activePage, LOGIN_NAVIGATION_TIMEOUT_MS);
  if (loginSurface) return activePage;

  const userIdReady = await resolveLocatorByStrategies(activePage, getPortalUserIdSelectors());
  if (userIdReady) return activePage;
  const passwordReady = await resolveLocatorByStrategies(activePage, getPortalPasswordSelectors());
  if (passwordReady) return activePage;

  await capturePortalDiagnostics(activePage, "portal-login-open-failed").catch(() => null);
  throw buildPortalError("PORTAL_LOGIN_SURFACE_NOT_FOUND", "The official portal login page did not open correctly.");
}

export async function submitPortalUserId(page, portalUserId) {
  const passwordInput = await findVisiblePortalLocator(page, getPortalPasswordSelectors());
  if (passwordInput) {
    return;
  }

  const input = await waitForVisiblePortalLocator(page, getPortalUserIdSelectors(), LOGIN_NAVIGATION_TIMEOUT_MS);
  if (!input) {
    throw buildPortalError("PORTAL_USER_ID_NOT_FOUND", "Portal user ID field was not found.");
  }
  await showClickMarker(page, input, "Fill PAN");
  const normalizedUserId = normalizePortalUserId(portalUserId);
  await setPortalFieldValue(page, input, normalizedUserId, { delayMs: 65 });
  const filled = String(await input.inputValue().catch(() => "") || "").trim().toUpperCase();
  if (filled !== normalizedUserId) {
    throw buildPortalError("PORTAL_USER_ID_NOT_FILLED", "Portal user ID value could not be verified after fill.");
  }

  const continueButton = await resolveLocatorByStrategies(page, [
    "button.large-button-primary.width.marTop16",
    'button:has-text("Continue")',
    '[role="button"]:has-text("Continue")',
    (p) => p.getByRole("button", { name: /continue/i }).first(),
    (p) => p.locator("button").filter({ hasText: "Continue" }).first(),
  ]);
  if (!continueButton) {
    throw buildPortalError("PORTAL_CONTINUE_NOT_FOUND", "Portal continue button after user ID was not found.");
  }
  await showClickMarker(page, continueButton, "Continue");
  await clickPortalElement(continueButton);

  // Fail fast when portal rejects the entered User ID.
  for (let attempt = 0; attempt < 12; attempt += 1) {
    if (await hasPortalInvalidUserIdSignal(page)) {
      throw buildPortalError("PORTAL_INVALID_USER_ID", "The portal rejected the provided user ID.");
    }
    const passwordField = await findVisiblePortalLocator(page, getPortalPasswordSelectors());
    if (passwordField) {
      return;
    }
    await pause(250);
  }
}

export async function waitForPortalPasswordPage(page) {
  let activePage = page;
  const PASSWORD_STEP_TIMEOUT_MS = 180000;
  const USER_ID_STUCK_TIMEOUT_MS = 30000;
  const deadline = Date.now() + Math.max(LOGIN_NAVIGATION_TIMEOUT_MS, PASSWORD_STEP_TIMEOUT_MS);
  let continueNudges = 0;
  let nextContinueNudgeAt = Date.now() + 4500;
  let userIdStuckSinceMs = 0;
  while (Date.now() < deadline) {
    try {
      activePage = (await resolveActivePortalPage(activePage)) || activePage;
      if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
        throw buildPortalError("PORTAL_PAGE_CLOSED", "Portal page closed while waiting for password step.");
      }

      await assertPortalNotBlocked(activePage);

      if (await isPortalAuthenticationErrorVisible(activePage)) {
        throw buildPortalError(
          "PORTAL_REQUEST_NOT_AUTHENTICATED",
          "The official portal returned 'Request is not authenticated' before the password step completed."
        );
      }

      if (await hasPortalInvalidUserIdSignal(activePage)) {
        throw buildPortalError("PORTAL_INVALID_USER_ID", "The portal rejected the provided user ID.");
      }

      const currentUrl = String(activePage.url() || "").toLowerCase();
      if (currentUrl.includes("/login/password")) {
        const hasPasswordDom = await activePage.locator("#loginPasswordField").count().then((count) => count > 0).catch(() => false);
        const hasCheckboxDom = await activePage.locator("#passwordCheckBox-input").count().then((count) => count > 0).catch(() => false);
        if (hasPasswordDom || hasCheckboxDom) {
          return activePage;
        }
      }

      const hasPasswordDom = await activePage.locator("#loginPasswordField").count().then((count) => count > 0).catch(() => false);
      const hasCheckboxDom = await activePage.locator("#passwordCheckBox-input").count().then((count) => count > 0).catch(() => false);
      if (hasPasswordDom || hasCheckboxDom) {
        return activePage;
      }

      const passwordInput = await resolveLocatorByStrategies(activePage, [
        "#loginPasswordField",
        'input[name="loginPasswordField"]',
        'input[type="password"]',
        ...getPortalPasswordSelectors(),
      ]);
      const checkbox = await resolveLocatorByStrategies(activePage, [
        "#passwordCheckBox-input",
        'input[type="checkbox"]#passwordCheckBox-input',
        'input.mdc-checkbox__native-control[type="checkbox"]',
      ]);
      if (passwordInput || checkbox) {
        return activePage;
      }

      const userIdField = await resolveLocatorByStrategies(activePage, getPortalUserIdSelectors());
      const userIdValue = String(await userIdField?.inputValue().catch(() => "") || "").trim();
      if (userIdField && userIdValue) {
        if (!userIdStuckSinceMs) {
          userIdStuckSinceMs = Date.now();
        } else if ((Date.now() - userIdStuckSinceMs) >= USER_ID_STUCK_TIMEOUT_MS) {
          throw buildPortalError("PORTAL_INVALID_USER_ID", "The portal rejected the provided user ID.");
        }
      } else {
        userIdStuckSinceMs = 0;
      }

      // Portal sometimes ignores the first Continue click on slow sessions.
      // If still on user-id step, re-trigger Continue a few times before timing out.
      if (Date.now() >= nextContinueNudgeAt && continueNudges < 3) {
        if (userIdField && userIdValue) {
          const continueButton = await resolveLocatorByStrategies(activePage, [
            "button.large-button-primary.width.marTop16",
            'button:has-text("Continue")',
            '[role="button"]:has-text("Continue")',
            (p) => p.getByRole("button", { name: /continue/i }).first(),
            (p) => p.locator("button").filter({ hasText: "Continue" }).first(),
          ]);
          if (continueButton) {
            await showClickMarker(activePage, continueButton, "Continue");
            await clickPortalElement(continueButton).catch(() => {});
            continueNudges += 1;
          }
        }
        nextContinueNudgeAt = Date.now() + 4500;
      }

      await pause(250);
    } catch (error) {
      if (isPortalPageClosedError(error)) {
        const recovered = await resolveActivePortalPage(activePage);
        if (recovered) {
          activePage = recovered;
          continue;
        }
        await pause(450);
        continue;
      }
      throw error;
    }
  }

  const finalInvalidUserIdSignal = await hasPortalInvalidUserIdSignal(activePage).catch(() => false);
  if (finalInvalidUserIdSignal) {
    throw buildPortalError("PORTAL_INVALID_USER_ID", "The portal rejected the provided user ID.");
  }

  const finalPasswordField = await resolveLocatorByStrategies(activePage, getPortalPasswordSelectors());
  if (!finalPasswordField) {
    const finalUserIdField = await resolveLocatorByStrategies(activePage, getPortalUserIdSelectors());
    const finalUserIdValue = String(await finalUserIdField?.inputValue().catch(() => "") || "").trim();
    if (finalUserIdField && finalUserIdValue) {
      throw buildPortalError("PORTAL_INVALID_USER_ID", "The portal rejected the provided user ID.");
    }
  }

  throw buildPortalError(
    "PORTAL_PASSWORD_PAGE_TIMEOUT",
    "The official portal password page did not appear after submitting the user ID."
  );
}

export async function confirmPortalSecureAccess(page) {
  const checkbox = await waitForVisiblePortalLocator(page, [
    "#passwordCheckBox-input",
    'input[type="checkbox"]#passwordCheckBox-input',
    'input.mdc-checkbox__native-control[type="checkbox"]',
    'label:has-text("secure access") >> xpath=ancestor-or-self::*[1]//input[@type="checkbox"]',
    'label:has-text("Please confirm") >> xpath=ancestor-or-self::*[1]//input[@type="checkbox"]',
    'input[type="checkbox"]',
  ], 6000);
  if (!checkbox) {
    throw buildPortalError("PORTAL_SECURE_CHECKBOX_NOT_FOUND", "Portal secure-access confirmation checkbox was not found.");
  }

  const secureMessageControl = await resolveLocatorByStrategies(page, [
    'label[for="passwordCheckBox-input"]',
    'label.mdc-label[for="passwordCheckBox-input"]',
    (p) => p.locator('label[for="passwordCheckBox-input"]').filter({ hasText: /please confirm your secure access message displayed above/i }).first(),
    (p) => p.locator('label.mdc-label').filter({ hasText: /please confirm your secure access message displayed above/i }).first(),
    'span:has-text("Please confirm your secure access message displayed above")',
  ]);

  const pressEnterTwice = async (gapMs = 50, settleMs = 90) => {
    await checkbox.focus().catch(() => {});
    await checkbox.press("Enter").catch(async () => {
      await page.keyboard.press("Enter").catch(() => {});
    });
    await pause(gapMs);
    await checkbox.press("Enter").catch(async () => {
      await page.keyboard.press("Enter").catch(() => {});
    });
    await pause(settleMs);
  };

  const clickSecureMessageControl = async () => {
    if (!secureMessageControl) return false;
    await showClickMarker(page, secureMessageControl, "Check");
    await secureMessageControl.scrollIntoViewIfNeeded().catch(() => {});
    await clickPortalElement(secureMessageControl).catch(() => {});
    await secureMessageControl.evaluate((element) => {
      if (!(element instanceof HTMLElement)) return;
      element.click();
      const target = document.getElementById("passwordCheckBox-input");
      if (target instanceof HTMLInputElement) {
        target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        target.dispatchEvent(new Event("input", { bubbles: true }));
        target.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }).catch(() => {});
    await pause(70);
    return true;
  };

  await checkbox.scrollIntoViewIfNeeded().catch(() => {});
  await checkbox.focus().catch(() => {});

  // Fast path: if already checked, continue immediately.
  let checked = await checkbox.isChecked().catch(() => false);
  if (checked) return;

  // Primary path requested: click the label message and use Enter twice.
  await clickSecureMessageControl();
  checked = await checkbox.isChecked().catch(() => false);
  if (!checked) {
    await showClickMarker(page, checkbox, "Check");
    await clickPortalElement(checkbox).catch(() => {});
    await pressEnterTwice();
    checked = await checkbox.isChecked().catch(() => false);
  }

  // Final fallback when portal blocks normal input events.
  if (!checked) {
    await checkbox.check({ timeout: 2500, force: true }).catch(() => {});
    await pause(60);
    checked = await checkbox.isChecked().catch(() => false);
  }

  if (!checked) {
    throw buildPortalError("PORTAL_SECURE_CHECKBOX_NOT_CHECKED", "Portal secure-access checkbox could not be checked.");
  }
}

export async function fillPortalPassword(page, portalPassword) {
  const passwordInput = await waitForVisiblePortalLocator(page, [
    "#loginPasswordField",
    'input[name="loginPasswordField"]',
    'input[type="password"]',
    'input[autocomplete="off"][type="password"]',
    ...getPortalPasswordSelectors(),
  ], 25000);
  if (!passwordInput) {
    throw buildPortalError("PORTAL_PASSWORD_NOT_FOUND", "Portal password field was not found.");
  }

  await showClickMarker(page, passwordInput, "Fill Password");
  await setPortalFieldValue(page, passwordInput, String(portalPassword || ""), {
    delayMs: 15,
    settleMs: 80,
    sendTab: true,
  });
  return passwordInput;
}

export async function clickPortalContinueButton(page, options = {}) {
  return clickPortalActionButton(page, ["Continue"], options);
}

export async function clickPortalLoginButton(page, options = {}) {
  return clickPortalActionButton(page, ["Login"], options);
}

export async function clickPortalActionButton(page, labels = [], options = {}) {
  const optional = Boolean(options.optional);
  const selectors = labels.flatMap((label) => ([
    `button:has-text("${label}")`,
    `[role="button"]:has-text("${label}")`,
    `button:has(span:text-is("${label}"))`,
    `[role="button"]:has(span:text-is("${label}"))`,
    `a:has-text("${label}")`,
  ]));

  const submitControl = await waitForVisiblePortalLocator(page, [
    ...selectors,
    'input[type="submit"]',
    'button[type="submit"]',
  ], optional ? 1500 : 30000);

  if (!submitControl) {
    if (optional) return false;
    throw buildPortalError("PORTAL_SUBMIT_CONTROL_NOT_FOUND", "Portal action button was not found.");
  }

  await submitControl.click({ timeout: 10000 }).catch(async () => {
    await submitControl.press("Enter").catch(() => {});
  });
  return true;
}

async function waitForPasswordContinueButton(page, timeoutMs = 15000) {
  const deadline = Date.now() + Math.max(1000, Number(timeoutMs || 0));
  while (Date.now() < deadline) {
    const button = await resolveLocatorByStrategies(page, [
      'button.large-button-primary.width.marTop26:has(span.marR4:has-text("Continue"))',
      "button.large-button-primary.width.marTop26",
      (p) => p.locator("button.large-button-primary.width.marTop26").filter({ hasText: /continue/i }).first(),
      (p) => p.getByRole("button", { name: /^continue$/i }).last(),
      (p) => p.locator("button").filter({ hasText: /^continue$/i }).last(),
      'button:has-text("Continue")',
    ]);

    if (button && !await isPortalControlDisabled(button)) {
      return button;
    }
    await pause(120);
  }
  return null;
}

async function waitForPostPasswordContinueSignal(page, timeoutMs = 4500) {
  const deadline = Date.now() + Math.max(800, Number(timeoutMs || 0));
  while (Date.now() < deadline) {
    const url = String(page.url() || "").toLowerCase();
    if (!url.includes("/login/password")) {
      return true;
    }

    const loginHereButton = await resolveLocatorByStrategies(page, [
      "button.defaultButton.primaryButton.primaryBtnMargin",
      'button.defaultButton.primaryBtnMargin:has-text("Login Here")',
      (p) => p.locator("button").filter({ hasText: /login here/i }).first(),
    ]);
    if (loginHereButton) {
      return true;
    }

    const bodyText = String((await page.textContent("body").catch(() => "")) || "").toLowerCase();
    if (
      bodyText.includes("dual login detected")
      || bodyText.includes("your session is currently active")
      || bodyText.includes("login here")
    ) {
      return true;
    }

    await pause(120);
  }
  return false;
}

async function hasPortalInvalidPasswordSignal(page) {
  const visibleErrorText = await getVisiblePortalErrorText(page);
  return /invalid password|incorrect password/i.test(visibleErrorText);
}

async function hasPortalInvalidUserIdSignal(page) {
  const visibleErrorText = await getVisiblePortalErrorText(page);
  if (/invalid\s+user\s*id/i.test(visibleErrorText)) {
    return true;
  }
  const bodyText = String((await page.textContent("body").catch(() => "")) || "").toLowerCase();
  return /invalid\s+user\s*id/i.test(bodyText);
}

export async function clickPasswordContinueAndAdvance(page) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const passwordContinueButton = await waitForPasswordContinueButton(page, 7000);
    if (!passwordContinueButton) {
      throw buildPortalError("PORTAL_LOGIN_CONTINUE_NOT_FOUND", "Portal continue button on password step was not found.");
    }

    await showClickMarker(page, passwordContinueButton, "Continue");
    await clickPortalElement(passwordContinueButton);

    if (await waitForPostPasswordContinueSignal(page, 4500)) {
      return true;
    }

    if (await hasPortalInvalidPasswordSignal(page)) {
      throw buildPortalError("PORTAL_INVALID_PASSWORD", "The portal rejected the provided password.");
    }

    await passwordContinueButton.focus().catch(() => {});
    await passwordContinueButton.press("Enter").catch(async () => {
      await page.keyboard.press("Enter").catch(() => {});
    });

    if (await waitForPostPasswordContinueSignal(page, 2600)) {
      return true;
    }

    if (await hasPortalInvalidPasswordSignal(page)) {
      throw buildPortalError("PORTAL_INVALID_PASSWORD", "The portal rejected the provided password.");
    }

    if (attempt < 3) {
      await pause(200);
    }
  }

  throw buildPortalError(
    "PORTAL_LOGIN_CONTINUE_NOT_CLICKED",
    "Portal continue button on password step did not proceed after retries."
  );
}

export async function handleDualLoginPopupIfPresent(page) {
  const bodyText = String((await page.textContent("body").catch(() => "")) || "").toLowerCase();
  const hasDualLoginSignal = (
    bodyText.includes("dual login detected")
    || bodyText.includes("your session is currently active")
    || bodyText.includes("login here")
  );
  const hasDualLoginModalTitle = await page
    .locator("#backButtonPopupTitle")
    .filter({ hasText: /dual login detected/i })
    .first()
    .isVisible({ timeout: 150 })
    .catch(() => false);
  const hasDualLoginModal = await page
    .locator("div.modal-content")
    .filter({ hasText: /dual login detected/i })
    .first()
    .isVisible({ timeout: 150 })
    .catch(() => false);

  if (!hasDualLoginSignal && !hasDualLoginModalTitle && !hasDualLoginModal) {
    return false;
  }

  const loginHereButton = await waitForVisiblePortalLocator(page, [
    'div.modal-content button.defaultButton.primaryButton.primaryBtnMargin:has-text("Login Here")',
    "button.defaultButton.primaryButton.primaryBtnMargin",
    'button.defaultButton.primaryButton.primaryBtnMargin:has-text("Login Here")',
    (p) => p.locator("button").filter({ hasText: /login here/i }).first(),
  ], 7000);
  if (!loginHereButton) {
    return false;
  }

  await showClickMarker(page, loginHereButton, "Login Here");
  let clicked = false;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await loginHereButton.scrollIntoViewIfNeeded().catch(() => {});
      await loginHereButton.click({ timeout: 3000, force: true });
      clicked = true;
    } catch {
      await clickPortalElement(loginHereButton).catch(() => {});
      await loginHereButton.evaluate((element) => {
        if (element instanceof HTMLElement) element.click();
      }).catch(() => {});
      clicked = true;
    }

    await pause(220);
    const stillVisible = await loginHereButton.isVisible({ timeout: 150 }).catch(() => false);
    if (!stillVisible) break;
  }

  // Wait briefly for modal to close or page transition.
  for (let i = 0; i < 14; i += 1) {
    const modalStillVisible = await page
      .locator("div.modal-content")
      .filter({ hasText: /dual login detected/i })
      .first()
      .isVisible({ timeout: 150 })
      .catch(() => false);
    if (!modalStillVisible) break;
    await pause(150);
  }

  return clicked;
}

export async function waitForPortalLoginCompletion(page, options = {}) {
  let activePage = page;
  const supervisedMode = options.supervisedMode !== false;
  const userChallengeTimeoutMs = Number(options.userChallengeTimeoutMs || PORTAL_USER_CHALLENGE_TIMEOUT_MS);
  const dashboardTimeoutMs = Math.max(DASHBOARD_WAIT_TIMEOUT_MS, Number(options.dashboardTimeoutMs || 0) || 0);
  const deadline = Date.now() + dashboardTimeoutMs;

  while (Date.now() < deadline) {
    try {
      activePage = (await resolveActivePortalPage(activePage)) || activePage;
      if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
        throw buildPortalError("PORTAL_PAGE_CLOSED", "Portal page was closed while waiting for dashboard.");
      }

      await handleDualLoginPopupIfPresent(activePage).catch(() => false);
      const url = activePage.url();
      const bodyText = ((await activePage.textContent("body").catch(() => "")) || "").toLowerCase();
      const visibleErrorText = await getVisiblePortalErrorText(activePage);

      if (await hasPortalCaptchaOrOtpChallenge(activePage)) {
        if (!supervisedMode) {
          throw buildPortalError(
            "WAITING_FOR_USER",
            "The official portal requested CAPTCHA/OTP. Manual completion is required before continuing."
          );
        }

        const resolved = await waitForManualPortalChallengeResolution(activePage, {
          timeoutMs: Math.min(userChallengeTimeoutMs, Math.max(30000, deadline - Date.now())),
        });
        if (resolved?.dashboardReached) {
          return activePage;
        }
        throw buildPortalError(
          "WAITING_FOR_USER_TIMEOUT",
          "CAPTCHA/OTP challenge was not completed before timeout."
        );
      }

      if (bodyText.includes("permission denied")) {
        throw buildPortalError("PORTAL_PERMISSION_DENIED", "The official portal denied automated access during login.");
      }

      if (/request is not authenticated/i.test(visibleErrorText)) {
        throw buildPortalError(
          "PORTAL_REQUEST_NOT_AUTHENTICATED",
          "The official portal returned 'Request is not authenticated' after password submission."
        );
      }

      const hasInvalidPasswordSignal = /invalid password|incorrect password/i.test(visibleErrorText);

      if (hasInvalidPasswordSignal) {
        throw buildPortalError("PORTAL_INVALID_PASSWORD", "The portal rejected the provided password.");
      }

      if (/blocked|account locked|invalid credentials/i.test(visibleErrorText)) {
        throw buildPortalError("PORTAL_LOGIN_FAILED", "The portal rejected login credentials or blocked access.");
      }

      const hasDashboardUrl = url.toLowerCase().includes("/iec/foservices/#/dashboard")
        || url.toLowerCase().includes(PORTAL_DASHBOARD_URL.toLowerCase());
      if (hasDashboardUrl) {
        await dismissPortalInterruptions(activePage);
        return activePage;
      }

      await pause(1100);
    } catch (error) {
      if (isPortalPageClosedError(error)) {
        const recovered = await resolveActivePortalPage(activePage);
        if (recovered) {
          activePage = recovered;
          continue;
        }
        await pause(450);
        continue;
      }
      throw error;
    }
  }

  await capturePortalDiagnostics(activePage, "portal-login-timeout");
  throw buildPortalError("PORTAL_TIMEOUT", "Timed out waiting for portal dashboard.");
}

export async function assertPortalNotBlocked(page) {
  const bodyText = (await page.textContent("body").catch(() => "")) || "";
  if (/permission denied/i.test(bodyText)) {
    throw buildPortalError(
      "PORTAL_BLOCKED",
      "The official Income Tax portal is blocking automated login with 'Permission Denied'."
    );
  }
}

export async function hasPortalCaptchaOrOtpChallenge(page) {
  return detectPortalCaptchaOrOtpChallenge(page);
}

export async function isPortalAuthenticationErrorVisible(page) {
  const visibleErrorText = await getVisiblePortalErrorText(page);
  return /request is not authenticated/i.test(visibleErrorText);
}

export async function waitForPortalLoginSurface(page, timeoutMs) {
  const deadline = Date.now() + Number(timeoutMs || PORTAL_OPEN_TIMEOUT_MS);

  while (Date.now() < deadline) {
    const networkIssue = await detectPortalNetworkAccessIssue(page);
    if (networkIssue) {
      throw buildPortalError("PORTAL_NETWORK_ACCESS_DENIED", networkIssue);
    }

    await waitForPortalShellToSettle(page);
    await preferPortalUserIdLogin(page);

    if (await isNetBankingPage(page)) {
      await recoverFromNetBankingPage(page);
      await preferPortalUserIdLogin(page);
    }

    await assertPortalNotBlocked(page);
    await dismissPortalInterruptions(page);
    await ensurePortalUserIdMode(page, true);

    const userIdField = await findVisiblePortalLocator(page, getPortalUserIdSelectors());
    if (userIdField) {
      return userIdField;
    }

    const loginButton = await findVisiblePortalLocator(page, [
      'a:has-text("Login")',
      'button:has-text("Login")',
      '[role="button"]:has-text("Login")',
      'a[href*="login" i]',
      'button[aria-label*="login" i]',
    ]);
    if (loginButton) {
      await loginButton.click({ timeout: 10000 }).catch(async () => {
        await loginButton.press("Enter").catch(() => {});
      });
      await page.waitForTimeout(2500);
      continue;
    }

    await page.waitForTimeout(1000);
  }

  return null;
}

export async function waitForPortalShellToSettle(page, timeoutMs = 12000) {
  return waitForPortalShellToSettleInner(page, timeoutMs);
}

export async function ensurePortalUserIdMode(page, soft = false) {
  const userIdField = await findVisiblePortalLocator(page, getPortalUserIdSelectors());
  if (userIdField) {
    return true;
  }

  if (await isNetBankingPage(page)) {
    if (soft) return false;
    const details = await capturePortalDiagnostics(page, "portal-net-banking-mode");
    throw buildPortalError(
      "PORTAL_NET_BANKING_MODE",
      `The official portal opened the Net Banking login path instead of User ID mode. Debug screenshot saved at ${details?.screenshotPath || "n/a"}.`
    );
  }

  return false;
}

export async function preferPortalUserIdLogin(page) {
  const userIdField = await findVisiblePortalLocator(page, getPortalUserIdSelectors());
  if (userIdField) {
    await userIdField.scrollIntoViewIfNeeded().catch(() => {});
    await userIdField.click({ timeout: 5000 }).catch(() => {});
    await userIdField.focus().catch(() => {});
    return true;
  }

  const selectors = [
    "button:has-text('Login with User ID')",
    "[role='button']:has-text('Login with User ID')",
    "[role='tab']:has-text('Login with User ID')",
    "a:has-text('Login with User ID')",
    "button:has-text('User ID')",
    "[role='button']:has-text('User ID')",
    "[role='tab']:has-text('User ID')",
    "a:has-text('User ID')",
    "button:has-text('PAN/ Aadhaar/ Other User ID')",
    "[role='button']:has-text('PAN/ Aadhaar/ Other User ID')",
    "a:has-text('PAN/ Aadhaar/ Other User ID')",
  ];

  const control = await findVisiblePortalLocator(page, selectors);
  if (!control) return false;
  await clickPortalElement(control);
  await page.waitForTimeout(1500);
  return true;
}

export async function isNetBankingPage(page) {
  if (await hasPortalCredentialLogin(page)) return false;
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").toLowerCase();
  return (
    bodyText.includes("login with net banking")
    || bodyText.includes("choose your bank")
    || bodyText.includes("other banks")
  );
}

export async function recoverFromNetBankingPage(page) {
  if (!await isNetBankingPage(page)) {
    return false;
  }

  const backButton = await waitForVisiblePortalLocator(page, [
    "button:has-text('Back')",
    "[role='button']:has-text('Back')",
    "a:has-text('Back')",
  ], 3000);

  if (backButton) {
    await clickPortalElement(backButton);
    await page.waitForTimeout(2000);
  } else {
    await gotoPortalPage(page, PORTAL_HOME_URL).catch(() => {});
    await page.waitForTimeout(1000);
  }

  return true;
}

export async function hasPortalCredentialLogin(page) {
  const userIdField = await findVisiblePortalLocator(page, getPortalUserIdSelectors());
  if (userIdField) return true;
  const passwordField = await findVisiblePortalLocator(page, getPortalPasswordSelectors());
  return Boolean(passwordField);
}

export function getPortalUserIdSelectors() {
  return getPortalUserIdSelectorsInner();
}

export function getPortalCaptchaRefreshSelectors() {
  return getPortalCaptchaRefreshSelectorsInner();
}

export { capturePortalDiagnostics };

export async function getVisiblePortalErrorText(page) {
  const selectors = getPortalAuthErrorSelectors();
  const messages = [];

  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      if (!await candidate.isVisible().catch(() => false)) continue;
      const text = ((await candidate.textContent().catch(() => "")) || "").trim();
      if (text) messages.push(text);
    }
  }

  return messages.join(" ").toLowerCase();
}

export async function clickClosestPortalSubmitControl(fieldLocator, labelPatterns = []) {
  const controls = fieldLocator.locator(
    "xpath=ancestor-or-self::*[self::form or @role='form' or contains(@class,'form') or contains(@class,'login')][1]//*[self::button or self::a or @role='button' or self::input[@type='submit']]"
  );
  const count = await controls.count().catch(() => 0);

  for (let index = 0; index < count; index += 1) {
    const candidate = controls.nth(index);
    if (!await candidate.isVisible().catch(() => false)) continue;

    const text = (
      ((await candidate.textContent().catch(() => "")) || "").trim()
      || ((await candidate.getAttribute("value").catch(() => "")) || "").trim()
      || ((await candidate.getAttribute("aria-label").catch(() => "")) || "").trim()
    );

    if (!labelPatterns.some((pattern) => pattern.test(text))) continue;
    await candidate.scrollIntoViewIfNeeded().catch(() => {});
    await candidate.click({ timeout: 10000 }).catch(async () => {
      await candidate.press("Enter").catch(() => {});
    });
    return true;
  }

  return false;
}

export async function clickPortalElement(locator) {
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.hover().catch(() => {});
  await locator.click({ timeout: 10000 }).catch(async () => {
    const clickableAncestor = locator.locator(
      "xpath=ancestor-or-self::*[self::button or self::a or @role='button' or @role='link'][1]"
    ).first();

    if (await clickableAncestor.isVisible().catch(() => false)) {
      await clickableAncestor.click({ timeout: 10000 }).catch(async () => {
        await clickableAncestor.press("Enter").catch(() => {});
      });
      return;
    }

    await locator.evaluate((element) => {
      if (!(element instanceof HTMLElement)) return;
      const clickable = element.closest("button, a, [role='button'], [role='link']");
      if (clickable instanceof HTMLElement) {
        clickable.click();
        return;
      }
      element.click();
    }).catch(async () => {
      await locator.press("Enter").catch(() => {});
    });
  });
}

export async function isPortalControlDisabled(locator) {
  const disabledAttr = await locator.getAttribute("disabled").catch(() => null);
  const ariaDisabled = await locator.getAttribute("aria-disabled").catch(() => null);
  const ariaCurrent = await locator.getAttribute("aria-current").catch(() => null);
  return disabledAttr !== null || ariaDisabled === "true" || ariaCurrent === "page";
}

export async function findVisiblePortalLocator(page, selectors = []) {
  const roots = [page, ...page.frames().filter((frame) => frame !== page.mainFrame())];
  for (const root of roots) {
    for (const selector of selectors) {
      const locator = root.locator(selector);
      const count = await locator.count().catch(() => 0);
      for (let index = 0; index < count; index += 1) {
        const candidate = locator.nth(index);
        if (await candidate.isVisible({ timeout: 150 }).catch(() => false)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

export async function waitForVisiblePortalLocator(page, selectors = [], timeoutMs = 15000) {
  const deadline = Date.now() + Number(timeoutMs || 15000);
  while (Date.now() < deadline) {
    const locator = await findVisiblePortalLocator(page, selectors);
    if (locator) return locator;
    await page.waitForTimeout(500);
  }
  return null;
}

export async function setPortalFieldValue(page, locator, value, options = {}) {
  const delayMs = Number(options.delayMs || 35);
  const settleMs = Math.max(0, Number(options.settleMs ?? 120));
  const sendTab = Boolean(options.sendTab);
  const normalizedValue = String(value || "");

  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.click({ timeout: 5000 }).catch(() => {});
  await locator.focus().catch(() => {});
  await locator.fill("").catch(() => {});
  await locator.fill(normalizedValue).catch(() => {});

  let appliedValue = "";
  try {
    appliedValue = await locator.inputValue();
  } catch {
    appliedValue = "";
  }

  if (normalizedValue && appliedValue !== normalizedValue) {
    await locator.fill("").catch(() => {});
    for (const character of normalizedValue) {
      await locator.type(character, { delay: delayMs }).catch(async () => {
        await page.keyboard.type(character, { delay: delayMs }).catch(() => {});
      });
    }
  }

  if (settleMs > 0) {
    await page.waitForTimeout(settleMs);
  }

  if (sendTab) {
    await locator.press("Tab").catch(async () => {
      await page.keyboard.press("Tab").catch(() => {});
    });
  }

  const elementHandle = await locator.elementHandle().catch(() => null);
  if (elementHandle) {
    await page.evaluate((element) => {
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
        return;
      }
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
      element.dispatchEvent(new Event("blur", { bubbles: true }));
    }, elementHandle).catch(() => {});
  }
}

export async function dismissPortalInterruptions(page) {
  return dismissPortalInterruptionsInner(page);
}

export async function handlePortalPopup(page) {
  return handlePortalPopupInner(page);
}

export async function handlePortalExternalNavigationConfirm(page) {
  return handlePortalExternalNavigationConfirmInner(page);
}
