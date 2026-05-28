import {
  PORTAL_DASHBOARD_SIGNALS,
  PORTAL_LOGIN_TIMEOUT_MS,
  PORTAL_NAVIGATION_TIMEOUT_MS,
} from "../../utils/constants.js";
import { getPortalDashboardControlSelectors } from "./portalSelectors.service.js";

const LOGOUT_MODAL_WARNING_A = "for security reasons, we have disabled back, forward and refresh actions of the browser";
const LOGOUT_MODAL_WARNING_B = "are you sure you want to logout";

function normalizePortalText(value = "") {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

async function findVisibleLocator(page, selectors = []) {
  const roots = [page, ...page.frames().filter((frame) => frame !== page.mainFrame())];
  for (const root of roots) {
    for (const selector of selectors) {
      const locator = root.locator(selector);
      const count = await locator.count().catch(() => 0);
      const scanLimit = Math.min(count, 6);
      for (let index = 0; index < scanLimit; index += 1) {
        const candidate = locator.nth(index);
        if (await candidate.isVisible({ timeout: 150 }).catch(() => false)) {
          return candidate;
        }
      }
    }
  }
  return null;
}

async function clickLocator(locator) {
  if (!locator) return false;
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await locator.hover().catch(() => {});
  await locator.click({ timeout: 10000 }).catch(async () => {
    await locator.press("Enter").catch(() => {});
  });
  return true;
}

async function findLogoutConfirmationNoControl(page) {
  const modalSelector = "div.modal-content, .modal-content";
  const modalLocator = page.locator(modalSelector);
  const modalCount = await modalLocator.count().catch(() => 0);
  const scanLimit = Math.min(modalCount, 8);

  for (let index = 0; index < scanLimit; index += 1) {
    const modal = modalLocator.nth(index);
    const visible = await modal.isVisible({ timeout: 120 }).catch(() => false);
    if (!visible) continue;

    const text = normalizePortalText(await modal.textContent().catch(() => ""));
    if (!text.includes(LOGOUT_MODAL_WARNING_A) || !text.includes(LOGOUT_MODAL_WARNING_B)) {
      continue;
    }

    const noControl = modal
      .locator("button.normal-button-primary, button, [role='button']")
      .filter({ hasText: /^\s*no\s*$/i })
      .first();

    if (await noControl.isVisible({ timeout: 120 }).catch(() => false)) {
      return noControl;
    }
  }

  return null;
}

export async function dismissPortalLogoutConfirmationPopup(page) {
  const allowLogoutConfirmation = await page.evaluate(() => (
    Boolean((window && window.__itxAllowLogoutConfirmation) || (window && window.__itxDisableAutoLogoutNoGuard))
  )).catch(() => false);
  if (allowLogoutConfirmation) {
    return false;
  }

  const logoutNoButton = await findLogoutConfirmationNoControl(page).catch(() => null);
  if (!logoutNoButton) return false;
  await clickLocator(logoutNoButton);
  await page.waitForTimeout(650);
  return true;
}

export async function gotoPortalPage(page, url, options = {}) {
  const timeout = Number(options.timeout || PORTAL_NAVIGATION_TIMEOUT_MS);
  let lastError = null;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      await page.waitForSelector("body", { timeout: 15000 }).catch(() => {});
      return response;
    } catch (error) {
      lastError = error;
      await page.evaluate(() => window.stop()).catch(() => {});
      const bodyReady = await page.locator("body").isVisible().catch(() => false);
      const currentUrl = page.url();
      if (bodyReady && currentUrl && currentUrl !== "about:blank") {
        return null;
      }
      if (attempt < 2) {
        await page.waitForTimeout(700);
      }
    }
  }

  throw lastError;
}

export async function isPortalShellLoadingState(page) {
  const hasAppRoot = (await page.locator("app-root").count().catch(() => 0)) > 0;
  if (!hasAppRoot) {
    return false;
  }

  const hasLoginSurface = Boolean(await findVisibleLocator(page, [
    "#panAdhaarUserId",
    'input[name="panAdhaarUserId"]',
    "#loginPasswordField",
    'input[name="loginPasswordField"]',
    'button:has-text("Continue")',
  ]));
  if (hasLoginSurface) {
    return false;
  }

  const hasVisibleLoader = await page.locator(
    "app-root .loader-container:visible, app-root .loader:visible, app-root .loader-text:visible"
  ).count().then((count) => count > 0).catch(() => false);
  if (hasVisibleLoader) {
    return true;
  }

  const bodyText = ((await page.textContent("body").catch(() => "")) || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return bodyText.includes("loading");
}

export async function waitForPortalShellToSettle(page, timeoutMs = 12000) {
  const deadline = Date.now() + Number(timeoutMs || 12000);

  while (Date.now() < deadline) {
    if (!await isPortalShellLoadingState(page)) {
      return true;
    }
    await page.waitForTimeout(1000);
  }

  if (await isPortalShellLoadingState(page)) {
    await page.reload({ waitUntil: "domcontentloaded", timeout: PORTAL_NAVIGATION_TIMEOUT_MS }).catch(() => {});
    await page.waitForTimeout(2000);
  }

  return !await isPortalShellLoadingState(page);
}

export async function handlePortalPopup(page) {
  if (await dismissPortalLogoutConfirmationPopup(page).catch(() => false)) {
    return true;
  }

  const noButton = await findVisibleLocator(page, [
    "button:text-is('No')",
    "[role='button']:text-is('No')",
    "button:has-text('No')",
  ]);
  if (!noButton) return false;
  await clickLocator(noButton);
  await page.waitForTimeout(1000);
  return true;
}

export async function handlePortalExternalNavigationConfirm(page) {
  const confirmControl = await findVisibleLocator(page, [
    "#okBtnFooter1",
    "#okBtnFooter",
    "[role='dialog'] button:has-text('Confirm')",
    ".modal.show button:has-text('Confirm')",
    ".modal button:has-text('Confirm')",
    "[role='dialog'] [role='button']:has-text('Confirm')",
    "button:has-text('Confirm')",
  ]);
  if (!confirmControl) return false;
  await clickLocator(confirmControl);
  await page.waitForTimeout(1200);
  return true;
}

export async function dismissPortalInterruptions(page) {
  await handlePortalPopup(page);
  const dismissPatterns = [
    /^continue$/i,
    /^close$/i,
    /^no$/i,
    /^cancel$/i,
    /^ok$/i,
    /skip/i,
    /not now/i,
    /later/i,
  ];
  const overlaySelector = [
    "[role='dialog'] button",
    "[role='dialog'] [role='button']",
    ".modal button",
    ".modal [role='button']",
    "mat-dialog-container button",
    "mat-dialog-container [role='button']",
  ].join(", ");

  for (const pattern of dismissPatterns) {
    const action = page.locator(overlaySelector).filter({ hasText: pattern }).first();
    if (await action.isVisible({ timeout: 150 }).catch(() => false)) {
      await action.click({ timeout: 5000 }).catch(() => {});
      await page.waitForTimeout(400);
    }
  }

  const closeAction = page.locator("[aria-label*='close' i], [title*='close' i]").first();
  if (await closeAction.isVisible({ timeout: 150 }).catch(() => false)) {
    await closeAction.click({ timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(400);
  }
}

export async function hasAuthenticatedDashboardSignals(page) {
  const url = page.url().toLowerCase();
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").toLowerCase();
  const byText = PORTAL_DASHBOARD_SIGNALS.some((item) => bodyText.includes(item));
  const control = await findVisibleLocator(page, getPortalDashboardControlSelectors());
  const byControl = Boolean(control);

  if ((url.includes("dashboard") && !url.includes("/iec/foportal/")) || byText || byControl) {
    return true;
  }
  return false;
}

export async function waitForPortalDashboard(page, timeoutMs = 40000) {
  const deadline = Date.now() + Number(timeoutMs || PORTAL_LOGIN_TIMEOUT_MS);

  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    if (await hasAuthenticatedDashboardSignals(page)) {
      await dismissPortalInterruptions(page);
      return true;
    }
    await page.waitForTimeout(1000);
  }

  throw new Error("Portal dashboard did not load after login.");
}
