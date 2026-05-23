import {
  PORTAL_CHALLENGE_POLL_MS,
  PORTAL_DASHBOARD_SIGNALS,
  PORTAL_USER_CHALLENGE_TIMEOUT_MS,
} from "../../utils/constants.js";
import { getPortalCaptchaRefreshSelectors } from "./portalSelectors.service.js";
import { dismissPortalInterruptions, hasAuthenticatedDashboardSignals } from "./portalNavigation.service.js";

async function hasVisibleSelector(page, selectors = []) {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      if (await candidate.isVisible().catch(() => false)) {
        return true;
      }
    }
  }
  return false;
}

export async function hasPortalCaptchaOrOtpChallenge(page) {
  const bodyText = ((await page.textContent("body").catch(() => "")) || "")
    .replace(/\s+/g, " ")
    .toLowerCase();

  const textIndicators = [
    "captcha",
    "enter the code shown",
    "enter code shown",
    "one time password",
    "verification code",
    "enter otp",
    "mobile otp",
    "authentication code",
  ];
  if (textIndicators.some((value) => bodyText.includes(value))) {
    return true;
  }

  return hasVisibleSelector(page, [
    "input[name*='captcha' i]",
    "input[id*='captcha' i]",
    "input[placeholder*='captcha' i]",
    "img[src*='captcha' i]",
    "canvas[id*='captcha' i]",
    "input[name*='otp' i]",
    "input[id*='otp' i]",
    "input[placeholder*='otp' i]",
    "input[placeholder*='one time' i]",
    "input[name*='verification' i]",
  ]);
}

export async function refreshPortalCaptcha(payload = {}) {
  const page = payload.page || null;
  if (!page) {
    return { success: false, error: "Missing active portal page", captchaImage: null };
  }

  const selectors = getPortalCaptchaRefreshSelectors();
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    if (!await locator.isVisible().catch(() => false)) continue;
    await locator.click({ timeout: 5000 }).catch(async () => {
      await locator.press("Enter").catch(() => {});
    });
    await page.waitForTimeout(1200);
    const screenshotBuffer = await page.screenshot({ fullPage: true, type: "png" }).catch(() => null);
    return {
      success: true,
      error: null,
      captchaImage: screenshotBuffer ? screenshotBuffer.toString("base64") : null,
    };
  }

  return {
    success: false,
    error: "CAPTCHA refresh control not visible on portal page",
    captchaImage: null,
  };
}

export async function waitForManualPortalChallengeResolution(page, options = {}) {
  const timeoutMs = Number(options.timeoutMs || PORTAL_USER_CHALLENGE_TIMEOUT_MS);
  const onProgress = typeof options.onProgress === "function" ? options.onProgress : null;
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    await dismissPortalInterruptions(page);

    const dashboardReached = await hasAuthenticatedDashboardSignals(page).catch(() => false);
    const challengeVisible = await hasPortalCaptchaOrOtpChallenge(page).catch(() => false);
    const bodyText = ((await page.textContent("body").catch(() => "")) || "").toLowerCase();
    const dashboardHint = PORTAL_DASHBOARD_SIGNALS.some((item) => bodyText.includes(item));

    if (dashboardReached || (!challengeVisible && dashboardHint)) {
      return {
        success: true,
        resolved: true,
        dashboardReached: true,
        challengeDetected: true,
        timedOut: false,
      };
    }

    if (onProgress) {
      onProgress({
        status: "waiting_for_user",
        challengeVisible,
        remainingMs: Math.max(0, deadline - Date.now()),
      });
    }

    await page.waitForTimeout(PORTAL_CHALLENGE_POLL_MS);
  }

  return {
    success: false,
    resolved: false,
    dashboardReached: false,
    challengeDetected: true,
    timedOut: true,
  };
}
