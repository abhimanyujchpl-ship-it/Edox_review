import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import {
  PATHS,
  PORTAL_NAVIGATION_TIMEOUT_MS,
  PORTAL_VIEW_26AS_DIRECT_URLS,
  TRACES_26AS_WINDOW_URL,
} from "../../utils/constants.js";
import { openBrowserContext, closeBrowserContext } from "./browserContext.service.js";
import {
  loginToPortal,
  clickPortalElement,
  findVisiblePortalLocator,
  waitForVisiblePortalLocator,
  isPortalControlDisabled,
  dismissPortalInterruptions,
  handlePortalPopup,
  handlePortalExternalNavigationConfirm,
  showClickMarker,
} from "./portalLogin.service.js";
import { hasPortalCaptchaOrOtpChallenge } from "./captcha.service.js";
import { waitForPortalDashboard, gotoPortalPage } from "./portalNavigation.service.js";
import { capturePortalDiagnostics } from "./portalDiagnostics.service.js";
import {
  isPdfLikeResponse,
  waitForPdfResponseFromContext,
  isPortalServerErrorResponse,
  formatPortalServerFailureMessage,
  responseToDownloadLike,
  extractFilenameFromContentDisposition,
} from "./portalDownload.service.js";
import { saveScopedFile } from "../storage/fileStore.service.js";
import { buildForm26AsFileName } from "../../utils/fileNames.js";
import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";

const FORM26AS_ALLOWED_VIEW_AS = new Set(["HTML", "TEXT", "PDF"]);
const FORM26AS_DEFAULT_TIMEOUT_MS = 120000;
const FORM26AS_TRACES_TIMEOUT_MS = 180000;
const FORM26AS_LARGE_ON_DEMAND_CODE = "FORM26AS_LARGE_ON_DEMAND_REQUIRED";
const FORM26AS_LARGE_ON_DEMAND_MESSAGE = "This Form 26AS is too large to download directly. Please login to TRACES and submit an on-demand Text download request.";
const FORM26AS_LARGE_ON_DEMAND_PATTERNS = [
  /Due to large size of Annual Tax Statement\/Form 26AS/i,
  /processed on-demand/i,
  /submit download request/i,
  /made available to you in text format/i,
];

function normalizeAssessmentYearLabel(value = "") {
  const compact = String(value || "").replace(/^A\.Y\.\s*/i, "").trim();
  const match = compact.match(/\b(20\d{2})\s*-\s*(\d{2})\b/);
  if (!match) return compact || String(value || "").trim();
  return `A.Y. ${match[1]}-${match[2]}`;
}

function compactAssessmentYear(value = "") {
  return String(normalizeAssessmentYearLabel(value) || "")
    .replace(/^A\.Y\.\s*/i, "")
    .replace(/\s+/g, "")
    .trim();
}

function normalizeViewAs(value = "") {
  const normalized = String(value || "HTML").trim().toUpperCase();
  if (!FORM26AS_ALLOWED_VIEW_AS.has(normalized)) {
    throw new Error("viewAs must be one of HTML, TEXT, PDF");
  }
  return normalized;
}

function normalizeAssessmentYearValue(value = "") {
  const token = String(value || "").trim();
  if (!token) return "";
  const match = token.match(/(20\d{2})/);
  if (match) return match[1];
  return token;
}

function normalizeAssessmentYearLabelForTraces(value = "") {
  const compact = compactAssessmentYear(value);
  const match = compact.match(/(20\d{2})-(\d{2})/);
  if (!match) return compact;
  return `${match[1]}-${match[2]}`;
}

function ensureCredentials(portalUserId = "", portalPassword = "") {
  const userId = String(portalUserId || "").trim();
  const password = String(portalPassword || "");
  if (!userId || !password) {
    throw new Error("portalUserId and portalPassword are required");
  }
  return { portalUserId: userId, portalPassword: password };
}

function buildScope(payload = {}) {
  const workflowType = String(payload.workflowType || "").trim().toLowerCase() === "tax_payer" ? "tax_payer" : "deductor";
  return {
    userId: String(payload.userId || "0"),
    entityId: String(payload.entityId || payload.companyId || payload.company_id || "0"),
    workflowType,
  };
}

function build26AsPdfFileName(assessmentYear) {
  const safeYear = String(compactAssessmentYear(assessmentYear) || "unknown").replace(/[^\d-]/g, "");
  return `26AS_${safeYear || "unknown"}.pdf`;
}

function escapeForRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function reportProgress(onProgress, step, extra = {}) {
  if (typeof onProgress !== "function") return;
  await Promise.resolve(onProgress({ step, at: new Date().toISOString(), ...extra })).catch(() => {});
}

async function safeWaitForTimeout(target, timeoutMs = 0) {
  const waitMs = Number.isFinite(Number(timeoutMs)) ? Number(timeoutMs) : 0;
  if (waitMs <= 0) return;
  const fallbackSleep = () => new Promise((resolve) => setTimeout(resolve, waitMs));
  if (!target || typeof target.waitForTimeout !== "function") {
    await fallbackSleep();
    return;
  }
  try {
    await target.waitForTimeout(waitMs);
  } catch {
    await fallbackSleep();
  }
}

async function resolveLivePage(page) {
  if (page && !(typeof page.isClosed === "function" && page.isClosed())) {
    await page.bringToFront().catch(() => {});
    return page;
  }
  const context = typeof page?.context === "function" ? page.context() : null;
  const fallback = context?.pages?.().find((candidate) => !(typeof candidate?.isClosed === "function" && candidate.isClosed())) || null;
  if (fallback) {
    await fallback.bringToFront().catch(() => {});
  }
  return fallback;
}

function normalizeTracesSelectOption(option = {}) {
  return {
    value: String(option?.value || "").trim(),
    label: String(option?.label || option?.text || "").replace(/\s+/g, " ").trim(),
    selected: Boolean(option?.selected),
    disabled: Boolean(option?.disabled),
  };
}

async function findFrameWithSelector(page, selector) {
  const frames = [page.mainFrame(), ...page.frames().filter((frame) => frame !== page.mainFrame())];
  for (const frame of frames) {
    const exists = await frame.evaluate((targetSelector) => Boolean(document.querySelector(targetSelector)), selector).catch(() => false);
    if (exists) return frame;
  }
  return null;
}

async function readSelectOptionsBySelector(page, selector) {
  const frame = await findFrameWithSelector(page, selector);
  if (!frame) return null;
  const payload = await frame.evaluate((targetSelector) => {
    const select = document.querySelector(targetSelector);
    if (!(select instanceof HTMLSelectElement)) return null;
    const options = Array.from(select.options || []).map((option) => ({
      value: String(option.value || ""),
      label: String(option.textContent || option.label || ""),
      selected: Boolean(option.selected),
      disabled: Boolean(option.disabled),
    }));
    return {
      value: String(select.value || ""),
      options,
    };
  }, selector).catch(() => null);
  if (!payload || !Array.isArray(payload.options)) return null;
  return {
    frame,
    value: String(payload.value || "").trim(),
    options: payload.options.map((option) => normalizeTracesSelectOption(option)),
  };
}

function toNonEmptyTracesOptions(options = []) {
  return options
    .map((option) => normalizeTracesSelectOption(option))
    .filter((option) => option.value && option.label && !option.disabled && option.label.toLowerCase() !== "--select--");
}

async function selectOptionByValueInFrame(frame, selector, value) {
  const exists = await frame.evaluate((targetSelector) => Boolean(document.querySelector(targetSelector)), selector).catch(() => false);
  if (!exists) return false;

  const locator = frame.locator(selector).first();
  const markerPage = frame.page();
  await showClickMarker(markerPage, locator, "Select").catch(() => {});

  const targetRaw = String(value || "").trim();
  const resolvedValue = await frame.evaluate(({ targetSelector, targetValue }) => {
    const select = document.querySelector(targetSelector);
    if (!(select instanceof HTMLSelectElement)) return null;
    const normalizedTarget = String(targetValue || "").trim().toLowerCase();
    if (!normalizedTarget) return null;
    const option = Array.from(select.options || []).find((candidate) => {
      const candidateValue = String(candidate.value || "").trim();
      const candidateLabel = String(candidate.textContent || candidate.label || "").trim();
      return (
        candidateValue === targetValue
        || candidateValue.toLowerCase() === normalizedTarget
        || candidateLabel.toLowerCase() === normalizedTarget
      );
    });
    return option ? String(option.value || "") : null;
  }, { targetSelector: selector, targetValue: targetRaw }).catch(() => null);
  const selectionValue = String(resolvedValue || targetRaw).trim();
  if (!selectionValue) return false;

  try {
    await frame.selectOption(selector, { value: selectionValue });
    await safeWaitForTimeout(frame, 500);
    return true;
  } catch {
    const changed = await frame.evaluate(({ targetSelector, targetValue }) => {
      const select = document.querySelector(targetSelector);
      if (!(select instanceof HTMLSelectElement)) return false;
      const normalizedTarget = String(targetValue || "").trim().toLowerCase();
      const option = Array.from(select.options || []).find((candidate) => {
        const candidateValue = String(candidate.value || "").trim();
        const candidateLabel = String(candidate.textContent || candidate.label || "").trim();
        return (
          candidateValue === String(targetValue || "").trim()
          || candidateValue.toLowerCase() === normalizedTarget
          || candidateLabel.toLowerCase() === normalizedTarget
        );
      });
      if (!option) return false;
      select.value = String(option.value || "");
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }, { targetSelector: selector, targetValue: selectionValue }).catch(() => false);
    if (changed) {
      await safeWaitForTimeout(frame, 500);
      return true;
    }
  }
  return false;
}

async function waitForFirstPortalEvent(page, events, timeoutMs = 3000) {
  if (!events.length) return null;
  return Promise.race([
    ...events.map(({ kind, promise }) => promise.then((value) => {
      if (!value) return new Promise(() => {});
      return { kind, value };
    })),
    new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs)),
  ]);
}

async function getPortalControlText(locator) {
  const textContent = ((await locator.textContent().catch(() => "")) || "").trim();
  if (textContent) return textContent;
  const value = ((await locator.getAttribute("value").catch(() => "")) || "").trim();
  if (value) return value;
  const ariaLabel = ((await locator.getAttribute("aria-label").catch(() => "")) || "").trim();
  if (ariaLabel) return ariaLabel;
  const title = ((await locator.getAttribute("title").catch(() => "")) || "").trim();
  return title || "";
}

async function isPortalControlTextLikelyMatch(locator, pattern) {
  const text = await getPortalControlText(locator);
  if (!text) return false;
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || !pattern.test(normalized)) return false;
  if (normalized.length > 180) return false;
  const bounds = await locator.boundingBox().catch(() => null);
  if (bounds && (bounds.width < 4 || bounds.height < 4)) return false;
  return true;
}

async function findPortalControl(page, patterns, options = {}) {
  const { preferHeader = false, preferOverlay = false } = options;
  const candidatePatterns = Array.isArray(patterns) ? patterns : [patterns];
  const normalizedPatterns = candidatePatterns
    .map((pattern) => (pattern instanceof RegExp ? pattern : new RegExp(escapeForRegExp(String(pattern || "")), "i")))
    .filter(Boolean);
  if (!normalizedPatterns.length) return null;

  const clickableSelector = [
    "a",
    "button",
    "[role='button']",
    "[role='menuitem']",
    "[role='link']",
    "[role='tab']",
    "input[type='button']",
    "input[type='submit']",
    "[mat-menu-item]",
    ".mat-mdc-menu-item",
    ".mat-menu-item",
    ".mdc-list-item",
  ].join(", ");

  const headerScopes = ["header", "app-header", ".header", ".navbar", "nav", "[class*='header']", "[class*='navbar']"];
  const overlayScopes = [
    ".cdk-overlay-container",
    ".cdk-overlay-pane",
    ".mat-mdc-menu-panel",
    ".mat-menu-panel",
    "[role='menu']",
    ".dropdown-menu",
    "mat-menu",
  ];
  const globalScopes = ["body"];
  const orderedScopes = preferHeader
    ? Array.from(new Set([...headerScopes, ...overlayScopes, ...globalScopes]))
    : preferOverlay
      ? Array.from(new Set([...overlayScopes, ...headerScopes, ...globalScopes]))
      : Array.from(new Set([...overlayScopes, ...headerScopes, ...globalScopes]));

  for (const scope of orderedScopes) {
    const scopedSelector = scope === "body" ? clickableSelector : `${scope} ${clickableSelector}`;
    for (const pattern of normalizedPatterns) {
      const candidates = page.locator(scopedSelector).filter({ hasText: pattern });
      const count = Math.min(25, await candidates.count().catch(() => 0));
      for (let index = 0; index < count; index += 1) {
        const candidate = candidates.nth(index);
        if (!await candidate.isVisible().catch(() => false)) continue;
        if (await isPortalControlDisabled(candidate).catch(() => false)) continue;
        if (!await isPortalControlTextLikelyMatch(candidate, pattern)) continue;
        return candidate;
      }
    }
  }
  return null;
}

async function clickPortalControl(page, patterns, options = {}) {
  const control = await findPortalControl(page, patterns, options);
  if (!control) {
    if (options.optional) return false;
    throw new Error(`Unable to find portal control for: ${patterns.map(String).join(", ")}`);
  }
  await clickPortalElement(control);
  return true;
}

export async function clickPortalControlAndCapturePage(page, patterns, options = {}) {
  const control = await findPortalControl(page, patterns, options);
  if (!control) {
    if (options.optional) return null;
    throw new Error(`Unable to find portal control for: ${patterns.map(String).join(", ")}`);
  }
  return clickPortalElementAndCapturePage(page, control);
}

export async function clickPortalElementAndCapturePage(page, locator) {
  const context = page.context();
  const popupPromise = page.waitForEvent("popup", { timeout: 12000 }).catch(() => null);
  const contextPagePromise = context.waitForEvent("page", { timeout: 12000 }).catch(() => null);
  await clickPortalElement(locator);

  const firstEvent = await waitForFirstPortalEvent(page, [
    { kind: "popup", promise: popupPromise },
    { kind: "page", promise: contextPagePromise },
  ], 3000);

  const candidatePage = firstEvent?.value || await popupPromise || await contextPagePromise;
  if (candidatePage && candidatePage !== page) {
    await candidatePage.waitForLoadState("domcontentloaded", { timeout: 30000 }).catch(() => {});
    await candidatePage.bringToFront().catch(() => {});
    return candidatePage;
  }
  return null;
}

export async function hoverPortalMenuControl(page, patterns) {
  const control = await findPortalControl(page, patterns, { preferHeader: true });
  if (!control) return false;
  await control.scrollIntoViewIfNeeded().catch(() => {});
  const box = await control.boundingBox().catch(() => null);
  if (box) {
    await page.mouse.move(box.x + Math.max(5, box.width / 2), box.y + Math.max(5, box.height / 2)).catch(() => {});
  }
  await control.hover({ force: true }).catch(() => {});
  await control.click({ timeout: 5000, force: true }).catch(() => {});
  await safeWaitForTimeout(page, 800);
  return true;
}

export async function clickPortalNestedMenuItem(page, parentPatterns, itemPatterns) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const parentOpened = await hoverPortalMenuControl(page, parentPatterns).catch(() => false);
    if (!parentOpened) {
      await dismissPortalInterruptions(page).catch(() => {});
      await safeWaitForTimeout(page, 650);
      continue;
    }

    await safeWaitForTimeout(page, 1000);
    const itemClicked = await clickPortalControl(page, itemPatterns, {
      optional: true,
      preferOverlay: true,
    }).catch(() => false);
    if (itemClicked) {
      await safeWaitForTimeout(page, 900);
      return true;
    }

    const fallbackClicked = await clickPortalControl(page, itemPatterns, { optional: true }).catch(() => false);
    if (fallbackClicked) {
      await safeWaitForTimeout(page, 900);
      return true;
    }

    await dismissPortalInterruptions(page).catch(() => {});
    await safeWaitForTimeout(page, 700);
  }
  return false;
}

export function isLikely26AsUrl(urlValue) {
  const url = String(urlValue || "").toLowerCase();
  if (!url) return false;
  return (
    url.includes("26as")
    || url.includes("traces")
    || url.includes("tdscpc")
    || url.includes("viewtaxcredit")
    || url.includes("taxcredit")
    || url.includes("annualtaxstatement")
    || url.includes("form26as")
    || url.includes("tax-statement")
  );
}

export async function pageHasLikely26AsFrame(page) {
  return page.frames().some((frame) => frame !== page.mainFrame() && isLikely26AsUrl(frame.url()));
}

export async function isOn26AsLandingPage(page) {
  const url = page.url().toLowerCase();
  const title = ((await page.title().catch(() => "")) || "").toLowerCase();
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  const hasFrameMatch = await pageHasLikely26AsFrame(page);
  return (
    isLikely26AsUrl(url)
    || hasFrameMatch
    || title.includes("annual tax statement")
    || title.includes("traces")
    || bodyText.includes("proceed to view annual tax statement")
    || bodyText.includes("proceed to view form 26as")
    || bodyText.includes("annual tax statement")
    || bodyText.includes("view / download")
    || bodyText.includes("export as pdf")
  );
}

export async function isOn26AsStatementSelectionPage(page) {
  const url = page.url().toLowerCase();
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  const hasFrameMatch = await pageHasLikely26AsFrame(page);
  const has26AsContext = (
    isLikely26AsUrl(url)
    || hasFrameMatch
    || bodyText.includes("annual tax statement")
    || bodyText.includes("view / download")
    || bodyText.includes("export as pdf")
  );
  if (has26AsContext && (bodyText.includes("assessment year") || bodyText.includes("financial year")) && bodyText.includes("view as")) {
    return true;
  }
  if (!has26AsContext) return false;

  const yearControl = await findVisiblePortalLocator(page, [
    "label:has-text('Assessment Year')",
    "span:has-text('Assessment Year')",
    "div:has-text('Assessment Year')",
    "[aria-label*='Assessment Year' i]",
    "input[aria-label*='Assessment Year' i]",
    "input[placeholder*='Assessment Year' i]",
    "select[name*='assessment' i]",
  ]);
  if (!yearControl) return false;

  const viewControl = await findVisiblePortalLocator(page, [
    "label:has-text('View As')",
    "span:has-text('View As')",
    "div:has-text('View As')",
    "[aria-label*='View As' i]",
    "input[aria-label*='View As' i]",
    "input[placeholder*='View As' i]",
    "select[name*='view' i]",
  ]);
  return Boolean(viewControl);
}

export async function findOpen26AsContextPage(context) {
  const pages = context.pages();
  for (const page of pages) {
    await page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(() => {});
    if (await isOn26AsStatementSelectionPage(page) || await isTraces26AsWindow(page)) {
      await page.bringToFront().catch(() => {});
      return page;
    }
    if (isLikely26AsUrl(page.url())) {
      await page.bringToFront().catch(() => {});
      return page;
    }
    const frameUrls = page.frames().map((frame) => frame.url()).filter(Boolean);
    if (frameUrls.some((frameUrl) => isLikely26AsUrl(frameUrl))) {
      await page.bringToFront().catch(() => {});
      return page;
    }
  }
  return null;
}

export async function findOpen26AsContextPageWithWait(context, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const page = await findOpen26AsContextPage(context);
    if (page) return page;
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  return null;
}

export async function isTraces26AsWindow(page) {
  const url = page.url().toLowerCase();
  if (url.includes(TRACES_26AS_WINDOW_URL.toLowerCase())) return true;
  const title = ((await page.title().catch(() => "")) || "").toLowerCase();
  if (title.includes("dashboard")) return false;
  if (title.includes("traces")) return true;
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  return (
    bodyText.includes("proceed to view annual tax statement")
    || bodyText.includes("proceed to view form 26as")
    || bodyText.includes("annual tax statement")
    || bodyText.includes("view / download")
    || bodyText.includes("export as pdf")
  );
}

export async function findTraces26AsContextPage(context) {
  const pages = context.pages();
  for (const candidate of pages) {
    if (await isTraces26AsWindow(candidate)) return candidate;
  }
  return null;
}

export async function waitForTracesPopupFromPage(page, timeoutMs = 4000) {
  const context = page.context();
  const popupPromise = page.waitForEvent("popup", { timeout: timeoutMs }).catch(() => null);
  const contextPagePromise = context.waitForEvent("page", { timeout: timeoutMs }).catch(() => null);
  const firstEvent = await waitForFirstPortalEvent(page, [
    { kind: "popup", promise: popupPromise },
    { kind: "page", promise: contextPagePromise },
  ], timeoutMs);

  const nextPage = firstEvent?.value || await popupPromise || await contextPagePromise;
  if (!nextPage || nextPage === page) return null;
  if (await isTraces26AsWindow(nextPage)) {
    await nextPage.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
    return nextPage;
  }
  return null;
}

export async function waitForTraces26AsWindow(page, sourcePage = page) {
  let activePage = sourcePage;
  const context = sourcePage.context();
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
      const replacement = context.pages().find((candidate) => !(typeof candidate?.isClosed === "function" && candidate.isClosed())) || null;
      if (!replacement) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        continue;
      }
      activePage = replacement;
    }

    const discoveredPage = await findTraces26AsContextPage(context);
    if (discoveredPage) {
      await discoveredPage.bringToFront().catch(() => {});
      return discoveredPage;
    }
    if (await isTraces26AsWindow(activePage)) {
      await activePage.bringToFront().catch(() => {});
      return activePage;
    }
    if (activePage.url() !== "about:blank") {
      const popupPage = await waitForTracesPopupFromPage(activePage, 4000).catch(() => null);
      if (popupPage) {
        await popupPage.bringToFront().catch(() => {});
        return popupPage;
      }
    }
    await activePage.waitForTimeout(1200).catch(() => {});
  }
  return null;
}

export async function openForm26AsDirectly(page) {
  let activePage = await resolveLivePage(page);
  if (!activePage) return null;

  for (const targetUrl of PORTAL_VIEW_26AS_DIRECT_URLS) {
    activePage = await resolveLivePage(activePage) || activePage;
    await gotoPortalPage(activePage, targetUrl).catch(() => {});
    await activePage.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
    await handlePortalPopup(activePage).catch(() => {});
    await handlePortalExternalNavigationConfirm(activePage).catch(() => false);
    await dismissPortalInterruptions(activePage).catch(() => {});
    if (await isTraces26AsWindow(activePage).catch(() => false) || await isOn26AsStatementSelectionPage(activePage).catch(() => false)) {
      return activePage;
    }
  }

  const hashRoutes = [
    "#/dashboard/e-file/income-tax-returns/view-form-26as",
    "#/dashboard/e-file/income-tax-return/view-form-26as",
    "#/dashboard/e-file/view-form-26as",
    "#/dashboard/viewForm26AS",
    "#/dashboard/form26as",
  ];

  for (const hashRoute of hashRoutes) {
    activePage = await resolveLivePage(activePage) || activePage;
    await activePage.evaluate((targetHash) => {
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }, hashRoute).catch(() => {});
    await activePage.waitForTimeout(1800).catch(() => {});
    await activePage.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
    await handlePortalPopup(activePage).catch(() => {});
    await handlePortalExternalNavigationConfirm(activePage).catch(() => false);
    await dismissPortalInterruptions(activePage).catch(() => {});
    if (await isTraces26AsWindow(activePage).catch(() => false) || await isOn26AsStatementSelectionPage(activePage).catch(() => false)) {
      return activePage;
    }
  }
  return null;
}

async function findVisibleMenuControl(page, selectors = []) {
  for (const selector of selectors) {
    const locator = page.locator(selector).first();
    const visible = await locator.isVisible().catch(() => false);
    if (visible) return locator;
  }
  return null;
}

async function clickMenuWithMarker(page, locator, label = "") {
  if (!locator) return false;
  await locator.scrollIntoViewIfNeeded().catch(() => {});
  await showClickMarker(page, locator, label).catch(() => {});
  await locator.hover({ force: true }).catch(() => {});
  await page.waitForTimeout(220).catch(() => {});
  await locator.click({ force: true }).catch(() => {});
  await page.waitForTimeout(700).catch(() => {});
  return true;
}

async function openForm26AsViaStrictMenu(page) {
  let activePage = await resolveLivePage(page);
  if (!activePage) {
    const error = new Error("Portal page is unavailable while opening Form 26AS.");
    error.code = "SESSION_REQUIRED";
    throw error;
  }

  const efileTrigger = await findVisibleMenuControl(activePage, [
    "#e-File",
    "a#e-File",
    "a:has-text('e-File')",
    "[role='menuitem']:has-text('e-File')",
  ]);
  if (!efileTrigger) {
    const error = new Error("e-File menu was not found on the Income Tax portal.");
    error.code = "EFILE_MENU_NOT_FOUND";
    throw error;
  }
  await clickMenuWithMarker(activePage, efileTrigger, "e-File");

  activePage = await resolveLivePage(activePage) || activePage;

  const incomeTaxReturns = await findVisibleMenuControl(activePage, [
    "button[mat-menu-item]:has-text('Income Tax Returns')",
    "[role='menuitem']:has-text('Income Tax Returns')",
    "button:has-text('Income Tax Returns')",
  ]);
  if (!incomeTaxReturns) {
    const error = new Error("Income Tax Returns menu was not found on the Income Tax portal.");
    error.code = "INCOME_TAX_RETURNS_MENU_NOT_FOUND";
    throw error;
  }
  await clickMenuWithMarker(activePage, incomeTaxReturns, "Income Tax Returns");

  activePage = await resolveLivePage(activePage) || activePage;

  const viewForm26AsButton = await findVisibleMenuControl(activePage, [
    "button[mat-menu-item]:has-text('View Form 26AS')",
    "[role='menuitem']:has-text('View Form 26AS')",
    "button:has-text('View Form 26AS')",
  ]);
  if (!viewForm26AsButton) {
    const error = new Error("View Form 26AS menu was not found on the Income Tax portal.");
    error.code = "VIEW_FORM_26AS_MENU_NOT_FOUND";
    throw error;
  }

  const popupPromise = activePage.waitForEvent("popup", { timeout: 25000 }).catch(() => null);
  const contextPagePromise = activePage.context().waitForEvent("page", { timeout: 25000 }).catch(() => null);
  await clickMenuWithMarker(activePage, viewForm26AsButton, "View Form 26AS");

  const event = await waitForFirstPortalEvent(activePage, [
    { kind: "popup", promise: popupPromise },
    { kind: "page", promise: contextPagePromise },
  ], 9000);
  const candidate = event?.value || await popupPromise || await contextPagePromise;
  if (candidate && candidate !== page) {
    await candidate.waitForLoadState("domcontentloaded", { timeout: 30000 }).catch(() => {});
    await candidate.bringToFront().catch(() => {});
    return candidate;
  }
  return activePage;
}

export async function openForm26AsViaMenu(page) {
  const eFilePatterns = [/^e-file$/i, /e-file/i];
  const itrPatterns = [/income tax returns?/i, /tax returns?/i, /itr/i];
  const view26AsPatterns = [
    /view form 26as/i,
    /view 26as/i,
    /form 26as/i,
    /annual tax statement/i,
    /tax credit statement/i,
    /\b26as\b/i,
  ];

  const openedByNestedFlow = await clickPortalNestedMenuItem(page, eFilePatterns, itrPatterns).catch(() => false);
  if (openedByNestedFlow) {
    await safeWaitForTimeout(page, 800);
    const opened26AsFromNested = await clickPortalControlAndCapturePage(page, view26AsPatterns, {
      optional: true,
      preferOverlay: true,
    }).catch(() => null);
    const tracesPageFromNested = await waitForTraces26AsWindow(page, opened26AsFromNested || page).catch(() => null);
    if (tracesPageFromNested || await handlePortalExternalNavigationConfirm(page).catch(() => false)) {
      const discovered = tracesPageFromNested || await findOpen26AsContextPageWithWait(page.context(), 40000);
      if (discovered) return discovered;
    }
  }

  await hoverPortalMenuControl(page, eFilePatterns).catch(() => false);
  await safeWaitForTimeout(page, 700);
  const directViewFromEFile = await clickPortalControlAndCapturePage(page, view26AsPatterns, {
    optional: true,
    preferOverlay: true,
  }).catch(() => null);
  const tracesPageFromDirectView = await waitForTraces26AsWindow(page, directViewFromEFile || page).catch(() => null);
  if (tracesPageFromDirectView || await handlePortalExternalNavigationConfirm(page).catch(() => false)) {
    const discovered = tracesPageFromDirectView || await findOpen26AsContextPageWithWait(page.context(), 40000);
    if (discovered) return discovered;
  }

  await hoverPortalMenuControl(page, eFilePatterns).catch(() => false);
  await safeWaitForTimeout(page, 650);
  await clickPortalControl(page, itrPatterns, { optional: true, preferOverlay: true }).catch(() => false);
  await safeWaitForTimeout(page, 650);
  const popupPage = await clickPortalControlAndCapturePage(page, view26AsPatterns, {
    optional: true,
    preferOverlay: true,
  }).catch(() => null);
  await handlePortalExternalNavigationConfirm(page).catch(() => false);

  const targetPage = (await waitForTraces26AsWindow(page, popupPage || page).catch(() => null)) || popupPage || page;
  await targetPage.waitForLoadState("domcontentloaded", { timeout: 30000 }).catch(() => {});
  await safeWaitForTimeout(targetPage, 1200);
  await handlePortalPopup(targetPage).catch(() => {});
  await dismissPortalInterruptions(targetPage).catch(() => {});

  if (await isTraces26AsWindow(targetPage) || await isOn26AsStatementSelectionPage(targetPage)) {
    return targetPage;
  }
  const discoveredPage = await findOpen26AsContextPageWithWait(targetPage.context(), 50000);
  if (discoveredPage) return discoveredPage;
  if (await isTraces26AsWindow(targetPage) || await isOn26AsStatementSelectionPage(targetPage)) {
    return targetPage;
  }
  throw new Error("Portal dashboard is open, but View Form 26AS did not open from menu navigation.");
}

export async function navigateToForm26AsPortalFlow(page) {
  const activePage = await resolveLivePage(page);
  if (!activePage) {
    throw buildForm26AsError("Active Income Tax portal page is unavailable.", "SESSION_REQUIRED");
  }

  activePage.setDefaultTimeout(FORM26AS_DEFAULT_TIMEOUT_MS);
  activePage.setDefaultNavigationTimeout(FORM26AS_DEFAULT_TIMEOUT_MS);
  await waitForPortalDashboard(activePage);
  await handlePortalPopup(activePage).catch(() => {});
  await dismissPortalInterruptions(activePage).catch(() => {});

  const strictMenuPage = await openForm26AsViaStrictMenu(activePage).catch(() => null);
  if (strictMenuPage) {
    const strictTracesPage = await waitForTraces26AsWindow(strictMenuPage, strictMenuPage).catch(() => null);
    if (strictTracesPage) return strictTracesPage;
    if (await isTraces26AsWindow(strictMenuPage).catch(() => false)) return strictMenuPage;
  }

  const viaMenu = await openForm26AsViaMenu(activePage).catch(() => null);
  if (viaMenu) return viaMenu;
  const directPage = await openForm26AsDirectly(activePage);
  if (directPage) return directPage;
  throw new Error("Unable to open View Form 26AS from the portal dashboard.");
}

export async function find26AsProceedControl(page) {
  const selectors = [
    "button:has-text('Proceed to View Annual Tax Statement')",
    "[role='button']:has-text('Proceed to View Annual Tax Statement')",
    "a:has-text('Proceed to View Annual Tax Statement')",
    "input[type='button'][value*='Proceed to View Annual Tax Statement' i]",
    "input[type='submit'][value*='Proceed to View Annual Tax Statement' i]",
    "input[value*='Proceed to View Annual Tax Statement' i]",
    "button:has-text('Proceed to View Form 26AS')",
    "[role='button']:has-text('Proceed to View Form 26AS')",
    "a:has-text('Proceed to View Form 26AS')",
    "input[type='button'][value*='Proceed to View Form 26AS' i]",
    "input[type='submit'][value*='Proceed to View Form 26AS' i]",
    "input[value*='Proceed to View Form 26AS' i]",
    "button:has-text('View Annual Tax Statement')",
    "a:has-text('View Annual Tax Statement')",
    "input[value*='View Annual Tax Statement' i]",
    "button:has-text('Annual Tax Statement')",
    "a:has-text('Annual Tax Statement')",
    "input[value*='Annual Tax Statement' i]",
    "button:has-text('Proceed')",
    "[role='button']:has-text('Proceed')",
    "a:has-text('Proceed')",
    "input[type='button'][value*='Proceed' i]",
    "input[type='submit'][value*='Proceed' i]",
  ];

  const pageControl = await findVisiblePortalLocator(page, selectors);
  if (pageControl) return pageControl;
  for (const frame of page.frames()) {
    for (const selector of selectors) {
      const control = frame.locator(selector).first();
      if (await control.isVisible().catch(() => false)) return control;
    }
  }
  return null;
}

export async function forceClick26AsProceed(page) {
  const clickInPage = async (targetPage) => targetPage.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    const matches = (text) => {
      const value = normalize(text);
      return (
        value.includes("proceed to view annual tax statement")
        || value.includes("proceed to view form 26as")
        || value === "proceed"
        || value.includes("view annual tax statement")
      );
    };
    const isVisible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
    };
    const clickable = Array.from(document.querySelectorAll("button, a, input, [role='button'], [role='link'], div, span"))
      .find((node) => {
        if (!(node instanceof HTMLElement) || !isVisible(node)) return false;
        const text = node.innerText || node.textContent || node.getAttribute("value") || node.getAttribute("aria-label") || "";
        return matches(text);
      });
    if (!clickable) return false;
    const target = clickable.closest("button, a, [role='button'], [role='link']") || clickable;
    target.click();
    return true;
  }).catch(() => false);

  if (await clickInPage(page)) return true;
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    if (await clickInPage(frame).catch(() => false)) return true;
  }
  return false;
}

export async function waitFor26AsSelectionControls(page, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
      return false;
    }
    if (await isOn26AsStatementSelectionPage(page).catch(() => false)) return true;
    const control = await findVisiblePortalLocator(page, [
      "select",
      "mat-select",
      "[role='combobox']",
      ".mat-select-trigger",
      ".mat-mdc-select-trigger",
      "input[aria-haspopup='listbox']",
      "input[aria-label*='Assessment Year' i]",
      "input[aria-label*='View As' i]",
    ]);
    if (control) return true;
    await page.waitForTimeout(900).catch(() => {});
  }
  return false;
}

export async function openTraces26AsTab(context) {
  const tracesPage = await context.newPage();
  await tracesPage.goto(TRACES_26AS_WINDOW_URL, { waitUntil: "domcontentloaded", timeout: 45000 }).catch(() => {});
  await tracesPage.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
  await tracesPage.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await handlePortalPopup(tracesPage).catch(() => {});
  await handlePortalExternalNavigationConfirm(tracesPage).catch(() => false);
  await dismissPortalInterruptions(tracesPage).catch(() => {});
  await tracesPage.bringToFront().catch(() => {});

  const enteredPage = await enterTracesProceedFlow(tracesPage).catch(() => null);
  if (enteredPage && (await isOn26AsStatementSelectionPage(enteredPage) || await isTraces26AsWindow(enteredPage))) {
    return enteredPage;
  }
  if (await isTraces26AsWindow(tracesPage) || await isOn26AsStatementSelectionPage(tracesPage)) {
    return tracesPage;
  }
  return null;
}

export async function enterTracesProceedFlow(page) {
  let activePage = page;
  const deadline = Date.now() + (90 * 1000);
  while (Date.now() < deadline) {
    if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
      const replacement = await findOpen26AsContextPageWithWait(page.context(), 5000);
      if (!replacement) {
        await page.waitForTimeout(700).catch(() => {});
        continue;
      }
      activePage = replacement;
    }
    await activePage.bringToFront().catch(() => {});
    await activePage.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
    await handlePortalPopup(activePage).catch(() => false);
    await handlePortalExternalNavigationConfirm(activePage).catch(() => false);
    await dismissPortalInterruptions(activePage).catch(() => {});

    if (await isOn26AsStatementSelectionPage(activePage)) return activePage;
    const proceedControl = await find26AsProceedControl(activePage);
    if (proceedControl) {
      const switchedPage = await clickPortalElementAndCapturePage(activePage, proceedControl);
      if (switchedPage) activePage = switchedPage;
      await activePage.bringToFront().catch(() => {});
      await handlePortalExternalNavigationConfirm(activePage).catch(() => false);
      await waitFor26AsSelectionControls(activePage, 20000).catch(() => false);
      if (await isOn26AsStatementSelectionPage(activePage)) return activePage;
    }

    const discoveredPage = await findOpen26AsContextPageWithWait(activePage.context(), 3000);
    if (discoveredPage && discoveredPage !== activePage) {
      activePage = discoveredPage;
      continue;
    }
    await activePage.waitForTimeout(1200).catch(() => {});
  }
  return activePage;
}

export async function proceedToAnnualTaxStatementPage(page) {
  let activePage = page;
  const deadline = Date.now() + (2 * 60 * 1000);
  const selectionPageOpen = await isOn26AsStatementSelectionPage(activePage).catch(() => false);

  if (!selectionPageOpen) {
    const tracesPage = await openTraces26AsTab(activePage.context()).catch(() => null);
    if (tracesPage) activePage = tracesPage;
  }

  while (Date.now() < deadline) {
    if (!activePage || (typeof activePage.isClosed === "function" && activePage.isClosed())) {
      const replacement = await findOpen26AsContextPageWithWait(page.context(), 6000);
      if (!replacement) {
        await page.waitForTimeout(900).catch(() => {});
        continue;
      }
      activePage = replacement;
    }

    const discovered = await findOpen26AsContextPage(activePage.context());
    if (discovered && discovered !== activePage) activePage = discovered;

    await activePage.waitForLoadState("domcontentloaded", { timeout: 20000 }).catch(() => {});
    await handlePortalPopup(activePage).catch(() => {});
    await dismissPortalInterruptions(activePage).catch(() => {});

    if (await hasPortalCaptchaOrOtpChallenge(activePage)) {
      throw new Error("The official portal requested CAPTCHA/OTP before Annual Tax Statement.");
    }

    if (await isOn26AsStatementSelectionPage(activePage)) return activePage;

    const strictProceedFrame = await findFrameWithSelector(activePage, "input[type='submit'][value='Proceed to View Annual Tax Statement']");
    if (strictProceedFrame) {
      const strictProceedControl = strictProceedFrame.locator("input[type='submit'][value='Proceed to View Annual Tax Statement']").first();
      await showClickMarker(activePage, strictProceedControl, "Proceed").catch(() => {});
      const switchedPage = await clickPortalElementAndCapturePage(activePage, strictProceedControl).catch(() => null);
      if (switchedPage) activePage = switchedPage;
      await waitFor26AsSelectionControls(activePage, 30000);
      continue;
    }

    const forcedProceed = await forceClick26AsProceed(activePage).catch(() => false);
    if (forcedProceed) {
      await waitFor26AsSelectionControls(activePage, 30000);
      continue;
    }

    const proceedControl = await find26AsProceedControl(activePage);
    if (proceedControl) {
      const switchedPage = await clickPortalElementAndCapturePage(activePage, proceedControl);
      if (switchedPage) activePage = switchedPage;
      await waitFor26AsSelectionControls(activePage, 30000);
      continue;
    }

    const discoveredPage = await findOpen26AsContextPageWithWait(activePage.context(), 5000);
    if (discoveredPage && discoveredPage !== activePage) {
      activePage = discoveredPage;
      continue;
    }
    await activePage.waitForTimeout(1200).catch(() => {});
  }

  throw new Error("TRACES annual tax statement page did not open automatically.");
}

export async function open26AsViewAsControl(page) {
  const control = await findPortalControl(page, [
    "label:has-text('View As')",
    "span:has-text('View As')",
    "div:has-text('View As')",
    "[role='combobox'][aria-label*='View As' i]",
    "[role='combobox']:has-text('View As')",
    "[aria-label*='View As' i]",
    "input[aria-label*='View As' i]",
    "input[placeholder*='View As' i]",
  ], { preferOverlay: true }).catch(() => null)
    || await findVisiblePortalLocator(page, [
      "label:has-text('View As')",
      "span:has-text('View As')",
      "div:has-text('View As')",
      "[aria-label*='View As' i]",
      "input[aria-label*='View As' i]",
      "input[placeholder*='View As' i]",
      "[role='combobox']",
    ]).catch(() => null);

  if (!control) return false;
  await clickPortalElement(control).catch(() => {});
  await safeWaitForTimeout(page, 700);
  return true;
}

export async function trySelectNativePortalOption(page, targetValue) {
  const normalizedTarget = String(targetValue || "").trim().toLowerCase();
  if (!normalizedTarget) return false;
  const selected = await page.evaluate((target) => {
    const isVisible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(element);
      return style.display !== "none" && style.visibility !== "hidden" && element.getClientRects().length > 0;
    };
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    const selects = Array.from(document.querySelectorAll("select"));
    for (const select of selects) {
      if (!isVisible(select)) continue;
      const option = Array.from(select.options).find((candidate) => {
        const optionText = normalize(candidate.textContent);
        const optionLabel = normalize(candidate.label);
        const optionValue = normalize(candidate.value);
        return optionText === target || optionLabel === target || optionValue === target
          || optionText.includes(target) || optionLabel.includes(target);
      });
      if (!option) continue;
      select.value = option.value;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    }
    return false;
  }, normalizedTarget).catch(() => false);
  if (selected) await safeWaitForTimeout(page, 400);
  return Boolean(selected);
}

export async function select26AsDropdownOption(page, targetValues) {
  const values = Array.from(new Set((Array.isArray(targetValues) ? targetValues : [targetValues])
    .map((value) => String(value || "").trim())
    .filter(Boolean)));
  if (!values.length) return false;

  const roots = [page, ...page.frames().filter((frame) => frame !== page.mainFrame())];
  for (const root of roots) {
    for (const value of values) {
      if (await trySelectNativePortalOption(root, value)) {
        return true;
      }
    }
  }

  const optionLocator = "mat-option, [role='option'], .mat-option, .mat-mdc-option, li[role='option']";
  for (const root of roots) {
    const comboboxes = root.locator("mat-select, [role='combobox'], .mat-select-trigger, .mat-mdc-select-trigger, input[aria-haspopup='listbox']");
    const count = await comboboxes.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const combobox = comboboxes.nth(index);
      if (!await combobox.isVisible().catch(() => false)) continue;
      await clickPortalElement(combobox).catch(() => {});
      await safeWaitForTimeout(page, 800);

      for (const value of values) {
        const exactPattern = new RegExp(`^\\s*${escapeForRegExp(value)}\\s*$`, "i");
        const loosePattern = new RegExp(escapeForRegExp(value), "i");
        const exactOption = root.locator(optionLocator).filter({ hasText: exactPattern }).first();
        const looseOption = root.locator(optionLocator).filter({ hasText: loosePattern }).first();
        const option = await exactOption.isVisible().catch(() => false)
          ? exactOption
          : (await looseOption.isVisible().catch(() => false) ? looseOption : null);
        if (!option) continue;
        await clickPortalElement(option).catch(() => {});
        await safeWaitForTimeout(page, 700);
        return true;
      }

      await page.keyboard.press("Escape").catch(() => {});
      await safeWaitForTimeout(page, 350);
    }
  }
  return false;
}

export async function apply26AsSelectionFilters(page, { assessmentYear, viewAs, onStep = null }) {
  await waitFor26AsSelectionControls(page, 30000);
  const compactYear = compactAssessmentYear(assessmentYear);
  const yearTargets = [compactYear, `A.Y. ${compactYear}`, `AY ${compactYear}`, compactYear.replace("-", " - ")];
  if (typeof onStep === "function") {
    onStep("Selecting year");
  }
  const yearSelected = await select26AsDropdownOption(page, yearTargets);
  if (!yearSelected) {
    throw new Error(`Could not select Assessment Year ${compactYear} on the portal.`);
  }

  await waitFor26AsSelectionControls(page, 10000);
  await open26AsViewAsControl(page);
  const normalizedViewAs = normalizeViewAs(viewAs);
  const viewTargets = [normalizedViewAs, normalizedViewAs.toLowerCase(), normalizedViewAs.toUpperCase()];
  const viewSelected = await select26AsDropdownOption(page, viewTargets);
  if (!viewSelected) {
    throw new Error(`Could not select View As ${normalizedViewAs} on the portal.`);
  }
  await safeWaitForTimeout(page, 600);
}

async function waitFor26AsPortalPdfReady(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frames = [page.mainFrame(), ...page.frames().filter((frame) => frame !== page.mainFrame())];
    for (const frame of frames) {
      const ready = await frame.evaluate(() => {
        const pdfBtn = document.getElementById("pdfBtn");
        const year = document.getElementById("AssessmentYearDropDown");
        const view = document.getElementById("viewType");
        const hasPdfData = typeof window.pdfData !== "undefined" && window.pdfData !== null;
        const gridWrapperA = document.getElementById("gridWrapperA");
        const navgrid = document.getElementById("navgrid");
        const htmlRows = navgrid ? navgrid.querySelectorAll("tr[role='row']").length : 0;
        return Boolean(
          pdfBtn
          && !pdfBtn.disabled
          && year
          && year.value
          && view
          && view.value
          && String(view.value).toUpperCase() === "HTML"
          && hasPdfData
          && gridWrapperA
          && getComputedStyle(gridWrapperA).display !== "none"
          && htmlRows > 0
        );
      }).catch(() => false);
      if (ready) return true;
    }
    await safeWaitForTimeout(page, 450);
  }
  return false;
}

async function waitForEnabledPortalLocator(page, selectors, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const locator = await findVisiblePortalLocator(page, selectors);
    if (locator && !await isPortalControlDisabled(locator).catch(() => false)) {
      return locator;
    }
    const frames = page.frames().filter((frame) => frame !== page.mainFrame());
    for (const frame of frames) {
      for (const selector of selectors) {
        const frameLocator = frame.locator(selector).first();
        const visible = await frameLocator.isVisible().catch(() => false);
        if (!visible) continue;
        if (await isPortalControlDisabled(frameLocator).catch(() => false)) continue;
        return frameLocator;
      }
    }
    await safeWaitForTimeout(page, 500);
  }
  return null;
}

export async function install26AsPdfCaptureHook(page) {
  const installOnRoot = async (root) => root.evaluate(() => {
    if (window.__codex26AsPdfCaptureHookInstalled) return true;
    const tryInstallPdfCaptureHook = () => {
      if (window.__codex26AsPdfCaptureHookInstalled) return true;
      if (!window.pdfMake || typeof window.pdfMake.createPdf !== "function") return false;
      const originalCreatePdf = window.pdfMake.createPdf.bind(window.pdfMake);
      window.pdfMake.createPdf = function(...args) {
        const pdfDoc = originalCreatePdf(...args);
        const originalDownload = typeof pdfDoc.download === "function" ? pdfDoc.download.bind(pdfDoc) : null;
        pdfDoc.download = function(fileName) {
          const captureToBlob = () => new Promise((resolve, reject) => {
            try {
              if (typeof pdfDoc.getBlob === "function") {
                pdfDoc.getBlob((blob) => resolve({ blob, fileName }));
                return;
              }
              if (typeof pdfDoc.getBuffer === "function") {
                pdfDoc.getBuffer((buffer) => {
                  const bytes = buffer instanceof Uint8Array
                    ? buffer
                    : buffer instanceof ArrayBuffer
                      ? new Uint8Array(buffer)
                      : Array.isArray(buffer)
                        ? Uint8Array.from(buffer)
                        : null;
                  if (!bytes) {
                    reject(new Error("Unable to capture PDF buffer."));
                    return;
                  }
                  resolve({ blob: new Blob([bytes], { type: "application/pdf" }), fileName });
                });
                return;
              }
              reject(new Error("pdfMake capture helpers are unavailable."));
            } catch (error) {
              reject(error);
            }
          });

          const capturePromise = captureToBlob().then(({ blob, fileName: captureName }) => new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => {
              window.__codex26AsPdfCapture = {
                fileName: String(captureName || fileName || "portal-download.pdf"),
                dataUrl: String(reader.result || ""),
              };
              resolve(window.__codex26AsPdfCapture);
            };
            reader.onerror = () => reject(reader.error || new Error("Unable to read captured PDF."));
            reader.readAsDataURL(blob);
          }));

          if (originalDownload) {
            Promise.resolve().then(() => originalDownload(fileName)).catch(() => {});
          }
          return capturePromise;
        };
        if (originalDownload) {
          pdfDoc.__codexOriginalDownload = originalDownload;
        }
        return pdfDoc;
      };
      window.__codex26AsPdfCaptureHookInstalled = true;
      return true;
    };

    if (tryInstallPdfCaptureHook()) return true;
    if (!window.__codex26AsPdfCapturePoller) {
      window.__codex26AsPdfCapturePoller = setInterval(() => {
        if (tryInstallPdfCaptureHook()) {
          clearInterval(window.__codex26AsPdfCapturePoller);
          window.__codex26AsPdfCapturePoller = null;
        }
      }, 250);
    }
    return true;
  }).catch(() => false);

  let installed = await installOnRoot(page).catch(() => false);
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    installed = await installOnRoot(frame).catch(() => installed) || installed;
  }
  return installed;
}

export async function waitFor26AsPdfCapture(page, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for (const frame of page.frames()) {
      const capture = await frame.evaluate(() => window.__codex26AsPdfCapture || null).catch(() => null);
      if (capture && capture.dataUrl) return capture;
    }
    await safeWaitForTimeout(page, 300);
  }
  return null;
}

export async function captureToDownloadLike(capture, fallbackName = "portal-download.pdf") {
  const dataUrl = String(capture?.dataUrl || "");
  if (!dataUrl.startsWith("data:application/pdf;base64,")) return null;
  const base64 = dataUrl.slice("data:application/pdf;base64,".length);
  const buffer = Buffer.from(base64, "base64");
  if (!buffer.length) return null;
  const fileName = path.basename(String(capture?.fileName || fallbackName || "portal-download.pdf"));
  const tempPath = path.join(
    PATHS.tmpRoot,
    `portal-capture-${Date.now()}-${Math.floor(Math.random() * 100000)}-${fileName}`,
  );
  fs.mkdirSync(PATHS.tmpRoot, { recursive: true });
  fs.writeFileSync(tempPath, buffer);

  return {
    path: async () => tempPath,
    suggestedFilename: () => fileName,
    saveAs: async (targetPath) => {
      fs.copyFileSync(tempPath, targetPath);
    },
    delete: async () => {
      fs.rmSync(tempPath, { force: true });
    },
  };
}

export async function waitForForm26AsPortalPdfResponse(page, timeoutMs = 30000) {
  return page.waitForResponse((response) => isPdfLikeResponse(response), { timeout: timeoutMs }).catch(() => null);
}

async function resolveDownloadFromSecondaryPage(secondaryPage) {
  if (!secondaryPage) return null;
  await secondaryPage.bringToFront().catch(() => {});
  await secondaryPage.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
  await safeWaitForTimeout(secondaryPage, 800);
  await handlePortalPopup(secondaryPage).catch(() => {});

  const directDownloadPromise = secondaryPage.waitForEvent("download", { timeout: 5000 }).catch(() => null);
  const directDownload = await waitForFirstPortalEvent(secondaryPage, [{ kind: "download", promise: directDownloadPromise }], 1200);
  if (directDownload?.value) return directDownload.value;

  const button = await findVisiblePortalLocator(secondaryPage, [
    "button:has-text('Download Receipt')",
    "button:has-text('Receipt')",
    "button:has-text('Download')",
    "a:has-text('Download Receipt')",
    "a:has-text('Receipt')",
    "a:has-text('Download')",
    "button[class*='download' i]",
    "a[class*='download' i]",
  ]);
  if (!button) return directDownloadPromise;

  const downloadPromise = secondaryPage.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  await clickPortalElement(button);
  const followUpDownload = await waitForFirstPortalEvent(secondaryPage, [{ kind: "download", promise: downloadPromise }], 2500);
  return followUpDownload?.value || downloadPromise;
}

export async function extractPortalDownloadBuffer(download, assessmentYear) {
  const fallbackName = build26AsPdfFileName(assessmentYear);
  const suggestedName = typeof download?.suggestedFilename === "function" ? download.suggestedFilename() : "";
  const fileName = path.basename(String(suggestedName || fallbackName));

  let buffer = Buffer.alloc(0);
  const downloadPath = await download.path().catch(() => null);
  if (downloadPath && fs.existsSync(downloadPath)) {
    buffer = fs.readFileSync(downloadPath);
  } else {
    const tempPath = path.join(PATHS.tmpRoot, `tmp-form26as-${Date.now()}-${Math.floor(Math.random() * 100000)}.pdf`);
    fs.mkdirSync(PATHS.tmpRoot, { recursive: true });
    await download.saveAs(tempPath).catch(() => {});
    if (fs.existsSync(tempPath)) {
      buffer = fs.readFileSync(tempPath);
      fs.unlinkSync(tempPath);
    }
  }

  if (!buffer.length) {
    throw new Error("Form 26AS PDF download completed without a file.");
  }
  return { buffer, fileName };
}

export function isPdfBuffer(buffer) {
  return Buffer.isBuffer(buffer) && buffer.length >= 4 && buffer.subarray(0, 4).toString("utf8") === "%PDF";
}

export async function export26AsPdfFromPortalPage(page, assessmentYear, exportControl = null) {
  const pdfButton = exportControl || await waitForEnabledPortalLocator(page, ["#pdfBtn"], 45000);
  if (!pdfButton) {
    throw new Error("Export as PDF button was visible but never became enabled after the HTML statement rendered.");
  }

  let lastError = null;
  const exportWaitMs = 30000;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    await page.bringToFront().catch(() => {});
    const responsePromise = waitForForm26AsPortalPdfResponse(page, exportWaitMs).catch(() => null);
    const contextResponsePromise = waitForPdfResponseFromContext(page.context(), exportWaitMs).catch(() => null);
    const downloadPromise = page.waitForEvent("download", { timeout: exportWaitMs }).catch(() => null);
    const popupPromise = page.waitForEvent("popup", { timeout: exportWaitMs }).catch(() => null);
    const contextPagePromise = page.context().waitForEvent("page", { timeout: exportWaitMs }).catch(() => null);
    const capturePromise = waitFor26AsPdfCapture(page, exportWaitMs).catch(() => null);
    const navigationPromise = page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: exportWaitMs }).catch(() => null);

    await clickPortalElement(pdfButton);
    await safeWaitForTimeout(page, 1200);
    await handlePortalPopup(page).catch(() => {});
    await dismissPortalInterruptions(page).catch(() => {});

    const firstEvent = await waitForFirstPortalEvent(page, [
      { kind: "download", promise: downloadPromise },
      { kind: "popup", promise: popupPromise },
      { kind: "page", promise: contextPagePromise },
      { kind: "capture", promise: capturePromise },
      { kind: "response", promise: responsePromise },
      { kind: "context-response", promise: contextResponsePromise },
      { kind: "navigation", promise: navigationPromise },
    ], exportWaitMs);

    if (firstEvent?.kind === "download" && firstEvent.value) {
      return extractPortalDownloadBuffer(firstEvent.value, assessmentYear);
    }
    if (firstEvent?.kind === "popup") {
      const popupDownload = await resolveDownloadFromSecondaryPage(firstEvent.value).catch(() => null);
      if (popupDownload) return extractPortalDownloadBuffer(popupDownload, assessmentYear);
    }
    if (firstEvent?.kind === "page" && firstEvent.value && firstEvent.value !== page) {
      const secondaryDownload = await resolveDownloadFromSecondaryPage(firstEvent.value).catch(() => null);
      if (secondaryDownload) return extractPortalDownloadBuffer(secondaryDownload, assessmentYear);
    }
    if (firstEvent?.kind === "capture") {
      const captureDownload = await captureToDownloadLike(firstEvent.value, build26AsPdfFileName(assessmentYear));
      if (captureDownload) return extractPortalDownloadBuffer(captureDownload, assessmentYear);
    }
    if (firstEvent?.kind === "response") {
      const response = firstEvent.value;
      if (await isPortalServerErrorResponse(response)) {
        lastError = new Error(await formatPortalServerFailureMessage("Form 26AS export", response));
        await safeWaitForTimeout(page, 3000);
        continue;
      }
      const responseDownload = await responseToDownloadLike(response, build26AsPdfFileName(assessmentYear));
      if (responseDownload) return responseDownload;
      lastError = new Error("Export as PDF returned a response without downloadable PDF content.");
      await safeWaitForTimeout(page, 3000);
      continue;
    }
    if (firstEvent?.kind === "context-response") {
      const response = firstEvent.value;
      if (await isPortalServerErrorResponse(response)) {
        lastError = new Error(await formatPortalServerFailureMessage("Form 26AS export", response));
        await safeWaitForTimeout(page, 3000);
        continue;
      }
      const responseDownload = await responseToDownloadLike(response, build26AsPdfFileName(assessmentYear));
      if (responseDownload) return responseDownload;
      lastError = new Error("Export as PDF returned a context response without downloadable PDF content.");
      await safeWaitForTimeout(page, 3000);
      continue;
    }

    const [download, popup, contextPage, response, contextResponse] = await Promise.all([
      downloadPromise,
      popupPromise,
      contextPagePromise,
      responsePromise,
      contextResponsePromise,
    ]);
    if (download) return extractPortalDownloadBuffer(download, assessmentYear);
    if (popup) {
      const popupDownload = await resolveDownloadFromSecondaryPage(popup).catch(() => null);
      if (popupDownload) return extractPortalDownloadBuffer(popupDownload, assessmentYear);
    }
    if (contextPage && contextPage !== page) {
      const secondaryDownload = await resolveDownloadFromSecondaryPage(contextPage).catch(() => null);
      if (secondaryDownload) return extractPortalDownloadBuffer(secondaryDownload, assessmentYear);
    }
    if (response) {
      if (await isPortalServerErrorResponse(response)) {
        lastError = new Error(await formatPortalServerFailureMessage("Form 26AS export", response));
        await safeWaitForTimeout(page, 3000);
        continue;
      }
      const responseDownload = await responseToDownloadLike(response, build26AsPdfFileName(assessmentYear));
      if (responseDownload) return responseDownload;
    }
    if (contextResponse) {
      if (await isPortalServerErrorResponse(contextResponse)) {
        lastError = new Error(await formatPortalServerFailureMessage("Form 26AS export", contextResponse));
        await safeWaitForTimeout(page, 3000);
        continue;
      }
      const responseDownload = await responseToDownloadLike(contextResponse, build26AsPdfFileName(assessmentYear));
      if (responseDownload) return responseDownload;
    }
    const capture = await capturePromise;
    if (capture) {
      const captureDownload = await captureToDownloadLike(capture, build26AsPdfFileName(assessmentYear));
      if (captureDownload) return extractPortalDownloadBuffer(captureDownload, assessmentYear);
    }

    lastError = new Error("Export as PDF click succeeded but no browser download or PDF response started.");
    await safeWaitForTimeout(page, 3000);
  }

  throw lastError || new Error("Export as PDF click succeeded but no browser download or PDF response started.");
}

export async function trigger26AsPortalPdfDownload(page, assessmentYear, onStep = null) {
  if (await hasPortalCaptchaOrOtpChallenge(page)) {
    throw new Error("The official portal requested CAPTCHA/OTP before 26AS export.");
  }

  const exportSelectors = [
    "button:has-text('Export as PDF')",
    "[role='button']:has-text('Export as PDF')",
    "button:has-text('Export PDF')",
    "[role='button']:has-text('Export PDF')",
    "a:has-text('Export as PDF')",
    "button:has-text('Download PDF')",
  ];

  const viewControl = await findVisiblePortalLocator(page, [
    "button:text-is('View / Download')",
    "button:text-is('View/Download')",
    "button:text-is('View or Download')",
    "[role='button']:text-is('View / Download')",
    "[role='button']:text-is('View/Download')",
    "[role='button']:text-is('View or Download')",
    "a:text-is('View / Download')",
    "a:text-is('View/Download')",
  ]) || await findPortalControl(page, [/^View\s*\/\s*Download$/i, /^View\/Download$/i, /^View or Download$/i], { preferOverlay: true });
  if (!viewControl) {
    throw new Error("View / Download button was not found on the Form 26AS page.");
  }

  if (typeof onStep === "function") onStep("Exporting PDF");
  await clickPortalElement(viewControl);
  await safeWaitForTimeout(page, 2000);
  await handlePortalPopup(page).catch(() => {});
  await dismissPortalInterruptions(page).catch(() => {});
  await waitFor26AsPortalPdfReady(page, 45000);
  await install26AsPdfCaptureHook(page);

  if (await hasPortalCaptchaOrOtpChallenge(page)) {
    throw new Error("The official portal requested CAPTCHA/OTP after loading 26AS data.");
  }

  const exportControl = await waitForEnabledPortalLocator(page, ["#pdfBtn"], 45000)
    || await findVisiblePortalLocator(page, [
      "button:text-is('Export as PDF')",
      "button:text-is('Export PDF')",
      "button:text-is('Download PDF')",
      "[role='button']:text-is('Export as PDF')",
      "[role='button']:text-is('Export PDF')",
      "[role='button']:text-is('Download PDF')",
      "a:text-is('Export as PDF')",
      "a:text-is('Export PDF')",
    ])
    || await findPortalControl(page, [/^Export as PDF$/i, /^Export PDF$/i, /^Download PDF$/i], { preferOverlay: true })
    || await waitForVisiblePortalLocator(page, exportSelectors, 45000);
  if (!exportControl) {
    throw new Error("Export as PDF button was not found after loading Form 26AS data.");
  }

  return export26AsPdfFromPortalPage(page, assessmentYear, exportControl);
}

async function saveForm26AsFile({
  payload = {},
  assessmentYear = "",
  assessmentYearValue = "",
  assessmentYearLabel = "",
  viewAs = "HTML",
  file = {},
  downloadStatus = "downloaded",
}) {
  const scope = buildScope(payload);
  const companyId = String(payload.companyId || payload.company_id || scope.entityId || "").trim() || scope.entityId;
  const extension = String(path.extname(String(file.fileName || "")).replace(/^\./, "") || "bin").toLowerCase();
  const storageFileName = buildForm26AsFileName({ assessmentYear, extension });
  const fileId = `itxfile_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const downloadedAt = new Date().toISOString();
  const normalizedAssessmentYearLabel = normalizeAssessmentYearLabelForTraces(
    assessmentYearLabel || assessmentYear || assessmentYearValue
  );
  const compactYear = compactAssessmentYear(assessmentYearLabel || assessmentYear || normalizedAssessmentYearLabel);
  const normalizedViewAs = normalizeViewAs(viewAs);
  const normalizedMimeType = String(file.contentType || getMimeTypeByFileName(file.fileName || storageFileName) || "application/octet-stream");
  const normalizedFileType = extension || (normalizedMimeType.includes("pdf") ? "pdf" : (normalizedMimeType.includes("zip") ? "zip" : "bin"));

  const saveResult = await saveScopedFile({
    scope,
    category: "form26as",
    fileName: storageFileName,
    buffer: file.buffer,
    mimeType: normalizedMimeType,
    metadata: {
      fileId,
      id: fileId,
      userId: scope.userId,
      entityId: scope.entityId,
      workflowType: scope.workflowType,
      edoxUserId: scope.userId,
      companyId,
      assessmentYear: compactYear,
      assessmentYearDisplay: compactYear ? `A.Y.  ${compactYear}` : null,
      assessmentYearLabel: normalizedAssessmentYearLabel,
      assessmentYearValue: normalizeAssessmentYearValue(assessmentYearValue || normalizedAssessmentYearLabel),
      viewAs: normalizedViewAs,
      originalFileName: String(file.fileName || storageFileName),
      fileType: normalizedFileType,
      documentKind: normalizedViewAs.toLowerCase(),
      documentType: normalizedFileType,
      sourceModule: "form_26as",
      downloadStatus: String(downloadStatus || "downloaded").trim().toLowerCase() || "downloaded",
      downloadedAt,
      source: "form26as",
      mimeType: normalizedMimeType,
    },
  });

  if (!saveResult?.success) {
    throw new Error(String(saveResult?.error || "Unable to save Form 26AS file"));
  }

  const record = saveResult.record || {};
  return {
    fileId: String(record.fileId || fileId),
    id: String(record.fileId || fileId),
    storedFileName: String(record.storedFileName || ""),
    originalFileName: String(record.originalFileName || file.fileName || storageFileName),
    fileName: String(record.fileName || storageFileName),
    mimeType: String(record.mimeType || normalizedMimeType),
    size: Number(record.fileSize || file.buffer?.length || 0),
    downloadedAt: String(record.downloadedAt || downloadedAt),
    assessmentYear: String(record.assessmentYear || compactYear),
    assessmentYearLabel: String(record.assessmentYearLabel || normalizedAssessmentYearLabel || compactYear),
    assessmentYearValue: String(record.assessmentYearValue || normalizeAssessmentYearValue(assessmentYearValue || normalizedAssessmentYearLabel || compactYear)),
    viewAs: String(record.viewAs || normalizedViewAs),
    fileType: String(record.fileType || normalizedFileType),
    downloadStatus: String(record.downloadStatus || downloadStatus || "downloaded"),
    source: String(record.source || "form26as"),
    sourceModule: String(record.sourceModule || "form_26as"),
    companyId: String(record.companyId || companyId),
    workflowType: String(record.workflowType || scope.workflowType || "deductor"),
    storagePath: String(record.storagePath || saveResult.storagePath || ""),
  };
}

function buildForm26AsError(message, code = "FORM26AS_DOWNLOAD_FAILED") {
  const error = new Error(String(message || "Form 26AS flow failed"));
  error.code = code;
  return error;
}

function getResponseHeaderValue(response, name) {
  const headers = response?.headers?.() || {};
  const key = String(name || "").toLowerCase();
  return Object.entries(headers).find(([header]) => String(header || "").toLowerCase() === key)?.[1] || "";
}

function isLikelyTextDownloadResponse(response) {
  if (!response) return false;
  const url = String(response.url?.() || "").toLowerCase();
  const contentType = String(getResponseHeaderValue(response, "content-type") || "").toLowerCase();
  const disposition = String(getResponseHeaderValue(response, "content-disposition") || "").toLowerCase();
  return (
    disposition.includes("attachment")
    || contentType.includes("application/zip")
    || contentType.includes("application/octet-stream")
    || contentType.includes("text/plain")
    || /\.zip(?:[?#].*)?$/i.test(url)
    || url.includes("download")
  );
}

async function responseToGenericDownloadLike(response, fallbackName = "form26as-text.zip") {
  if (!response) return null;
  const buffer = await response.body().catch(() => null);
  if (!buffer || !buffer.length) return null;

  const disposition = String(getResponseHeaderValue(response, "content-disposition") || "");
  const contentType = String(getResponseHeaderValue(response, "content-type") || "").toLowerCase();
  const derivedName = extractFilenameFromContentDisposition(disposition);
  const fallbackExt = contentType.includes("pdf") ? "pdf" : (contentType.includes("zip") ? "zip" : "bin");
  const fallback = String(fallbackName || `form26as-${Date.now()}.${fallbackExt}`);
  const fileName = path.basename(String(derivedName || fallback));
  const tempPath = path.join(
    PATHS.tmpRoot,
    `portal-response-${Date.now()}-${Math.floor(Math.random() * 100000)}-${fileName}`,
  );
  fs.mkdirSync(PATHS.tmpRoot, { recursive: true });
  fs.writeFileSync(tempPath, buffer);
  return {
    path: async () => tempPath,
    suggestedFilename: () => fileName,
    saveAs: async (targetPath) => {
      fs.copyFileSync(tempPath, targetPath);
    },
    delete: async () => {
      fs.rmSync(tempPath, { force: true });
    },
  };
}

function isLargeForm26AsPortalMessage(text = "") {
  const normalized = String(text || "").replace(/\s+/g, " ").trim();
  if (!normalized) return false;
  return FORM26AS_LARGE_ON_DEMAND_PATTERNS.some((pattern) => pattern.test(normalized));
}

function buildLargeForm26AsOnDemandResult({ portalMessage = "", assessmentYearLabel = "", viewType = "" } = {}) {
  return {
    success: false,
    status: "on_demand_required",
    code: FORM26AS_LARGE_ON_DEMAND_CODE,
    error: FORM26AS_LARGE_ON_DEMAND_MESSAGE,
    data: {
      modal: {
        title: "Large Form 26AS Request",
        message: FORM26AS_LARGE_ON_DEMAND_MESSAGE,
        buttonText: "OK",
      },
      portalMessage: String(portalMessage || "").trim(),
      assessmentYearLabel: String(assessmentYearLabel || "").trim(),
      viewType: String(viewType || "").trim(),
      status: "on_demand_required",
    },
  };
}

async function clickLargeForm26AsOnDemandOkButton(page, timeoutMs = 5000) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) return false;
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  const selectors = [
    ".ui-dialog[aria-describedby='sbmt_modal'] .ui-dialog-buttonset button:has-text('OK')",
    "div[role='dialog'][aria-describedby='sbmt_modal'] .ui-dialog-buttonset button:has-text('OK')",
    "div[role='dialog'][aria-describedby='sbmt_modal'] button:has-text('OK')",
    ".ui-dialog[aria-describedby='sbmt_modal'] button:has-text('OK')",
  ];
  const dialogSelectors = [
    ".ui-dialog[aria-describedby='sbmt_modal']",
    "div[role='dialog'][aria-describedby='sbmt_modal']",
  ];

  const isDialogVisible = async () => {
    const dialogControl = await findVisiblePortalLocator(page, dialogSelectors).catch(() => null);
    return Boolean(dialogControl);
  };

  const clickByDomFallback = async () => {
    const roots = [page.mainFrame(), ...page.frames().filter((frame) => frame !== page.mainFrame())];
    for (const root of roots) {
      const clicked = await root.evaluate(() => {
        const dialogs = Array.from(
          document.querySelectorAll(".ui-dialog[aria-describedby='sbmt_modal'], div[role='dialog'][aria-describedby='sbmt_modal']"),
        );
        const isVisible = (node) => {
          if (!(node instanceof HTMLElement)) return false;
          const style = window.getComputedStyle(node);
          return style.display !== "none"
            && style.visibility !== "hidden"
            && node.getClientRects().length > 0;
        };

        for (const dialog of dialogs) {
          if (!isVisible(dialog)) continue;
          const buttons = Array.from(dialog.querySelectorAll("button"));
          for (const button of buttons) {
            const text = String(button.innerText || button.textContent || "").replace(/\s+/g, " ").trim().toUpperCase();
            if (text !== "OK") continue;
            (button instanceof HTMLElement ? button : dialog).click();
            return true;
          }
        }
        return false;
      }).catch(() => false);

      if (clicked) {
        return true;
      }
    }
    return false;
  };

  while (Date.now() <= deadline) {
    const okControl = await findVisiblePortalLocator(page, selectors).catch(() => null);
    if (okControl) {
      await showClickMarker(page, okControl, "Form 26AS On-demand OK").catch(() => {});
      await clickPortalElement(okControl).catch(async () => {
        await okControl.click({ timeout: 2000, force: true }).catch(async () => {
          await okControl.press("Enter").catch(() => {});
        });
      });
      await safeWaitForTimeout(page, 500);
      if (!(await isDialogVisible())) return true;
    }

    const clickedViaDom = await clickByDomFallback().catch(() => false);
    if (clickedViaDom) {
      await safeWaitForTimeout(page, 500);
      if (!(await isDialogVisible())) return true;
    }
    await safeWaitForTimeout(page, 200);
  }

  return !(await isDialogVisible());
}

async function buildLargeForm26AsOnDemandResultWithPortalCleanup(page, {
  portalMessage = "",
  assessmentYearLabel = "",
  viewType = "",
} = {}) {
  await clickLargeForm26AsOnDemandOkButton(page, 5000).catch(() => {});
  return buildLargeForm26AsOnDemandResult({
    portalMessage,
    assessmentYearLabel,
    viewType,
  });
}

async function readLargeForm26AsMessageFromRoot(root) {
  return root.evaluate(() => {
    const isVisible = (node) => {
      if (!(node instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(node);
      return style.display !== "none"
        && style.visibility !== "hidden"
        && node.getClientRects().length > 0;
    };

    const collectText = (selector) => {
      const nodes = Array.from(document.querySelectorAll(selector));
      for (const node of nodes) {
        if (!isVisible(node)) continue;
        const text = String(node.innerText || node.textContent || "").replace(/\s+/g, " ").trim();
        if (text) return text;
      }
      return "";
    };

    const selectors = [
      "#message",
      "#sbmt_modal #subcontent_amt p",
      "#sbmt_modal p",
      "#sbmt_modal",
      "#subcontent_amt p",
      ".ui-dialog[aria-describedby='sbmt_modal'] .ui-dialog-content p",
      ".ui-dialog[aria-describedby='sbmt_modal'] .ui-dialog-content",
      "div[role='dialog'][aria-describedby='sbmt_modal'] .ui-dialog-content p",
      "div[role='dialog'][aria-describedby='sbmt_modal'] .ui-dialog-content",
      ".ui-dialog .ui-dialog-content p",
      ".ui-dialog .ui-dialog-content",
    ];

    for (const selector of selectors) {
      const text = collectText(selector);
      if (text) return text;
    }
    return null;
  }).catch(() => null);
}

async function detectLargeForm26AsMessage(page, timeoutMs = 5000) {
  const deadline = Date.now() + Math.max(0, Number(timeoutMs) || 0);
  while (Date.now() <= deadline) {
    if (!page || (typeof page.isClosed === "function" && page.isClosed())) return null;
    const roots = [page.mainFrame(), ...page.frames().filter((frame) => frame !== page.mainFrame())];
    for (const root of roots) {
      const messageText = await readLargeForm26AsMessageFromRoot(root);
      if (!messageText) continue;
      if (isLargeForm26AsPortalMessage(messageText)) {
        return messageText;
      }
    }
    await safeWaitForTimeout(page, 250);
  }
  return null;
}

function toPrepareAssessmentYears(options = []) {
  return options.map((option) => ({
    value: String(option.value || "").trim(),
    label: String(option.label || "").replace(/\s+/g, " ").trim(),
  })).filter((option) => option.value && option.label);
}

function toPrepareViewTypes(options = []) {
  return options
    .map((option) => ({
      value: normalizeViewAs(option.value || option.label || ""),
      label: normalizeViewAs(option.label || option.value || ""),
    }))
    .filter((option) => option.value && option.label);
}

function resolveAssessmentYearSelection(options = [], requestedValue = "", requestedLabel = "") {
  const valueToken = String(requestedValue || "").trim();
  const labelToken = String(requestedLabel || "").replace(/\s+/g, " ").trim();
  const compactLabel = normalizeAssessmentYearLabelForTraces(labelToken);

  let match = null;
  if (valueToken) {
    match = options.find((option) => String(option.value || "").trim() === valueToken) || null;
  }
  if (!match && compactLabel) {
    match = options.find((option) => normalizeAssessmentYearLabelForTraces(option.label || "") === compactLabel) || null;
  }
  if (!match && valueToken) {
    const compactFromValue = normalizeAssessmentYearLabelForTraces(valueToken);
    if (compactFromValue) {
      match = options.find((option) => normalizeAssessmentYearLabelForTraces(option.label || "") === compactFromValue) || null;
    }
  }
  return match;
}

function resolveViewTypeSelection(options = [], viewType = "") {
  const normalizedView = normalizeViewAs(viewType || "HTML");
  return options.find((option) => normalizeViewAs(option.value || option.label || "") === normalizedView) || null;
}

async function clickViewDownloadControl(page) {
  const strictFrame = await findFrameWithSelector(page, "#btnSubmit");
  if (strictFrame) {
    const control = strictFrame.locator("#btnSubmit").first();
    await showClickMarker(page, control, "View / Download").catch(() => {});
    await clickPortalElement(control);
    return control;
  }

  const fallbackControl = await findVisiblePortalLocator(page, [
    "input[type='button'][value='View / Download']",
    "input[type='button'][value*='View / Download']",
    "input[value*='View / Download']",
    "#btnSubmit",
  ]);
  if (!fallbackControl) {
    throw buildForm26AsError("View / Download button was not found on TRACES page.", "FORM26AS_DOWNLOAD_FAILED");
  }
  await showClickMarker(page, fallbackControl, "View / Download").catch(() => {});
  await clickPortalElement(fallbackControl);
  return fallbackControl;
}

async function ensurePreparedSelectionContext(page, onProgress = null) {
  const workingPage = await resolveLivePage(page);
  if (!workingPage) {
    throw buildForm26AsError("Active Income Tax portal page is unavailable.", "SESSION_REQUIRED");
  }

  workingPage.setDefaultTimeout(FORM26AS_DEFAULT_TIMEOUT_MS);
  workingPage.setDefaultNavigationTimeout(FORM26AS_DEFAULT_TIMEOUT_MS);

  await reportProgress(onProgress, "opening_efile_menu");
  const form26AsPage = await navigateToForm26AsPortalFlow(workingPage).catch((error) => {
    if (String(error?.code || "") === "EFILE_MENU_NOT_FOUND") throw error;
    if (String(error?.code || "") === "INCOME_TAX_RETURNS_MENU_NOT_FOUND") throw error;
    if (String(error?.code || "") === "VIEW_FORM_26AS_MENU_NOT_FOUND") throw error;
    throw buildForm26AsError(String(error?.message || "Unable to open View Form 26AS from portal menu."), "VIEW_FORM_26AS_MENU_NOT_FOUND");
  });

  const tracesPage = await waitForTraces26AsWindow(form26AsPage, form26AsPage).catch(() => null);
  const targetPage = tracesPage || form26AsPage;
  if (!targetPage) {
    throw buildForm26AsError("TRACES Form 26AS page did not open.", "TRACES_PAGE_NOT_OPENED");
  }
  targetPage.setDefaultTimeout(FORM26AS_TRACES_TIMEOUT_MS);
  targetPage.setDefaultNavigationTimeout(FORM26AS_TRACES_TIMEOUT_MS);

  await reportProgress(onProgress, "opening_traces_26as");
  const statementPage = await proceedToAnnualTaxStatementPage(targetPage).catch((error) => {
    const message = String(error?.message || "");
    if (/proceed/i.test(message)) {
      throw buildForm26AsError(message || "Proceed button was not found on TRACES page.", "TRACES_PROCEED_BUTTON_NOT_FOUND");
    }
    throw error;
  });
  if (!statementPage) {
    throw buildForm26AsError("Unable to open annual tax statement page.", "TRACES_PAGE_NOT_OPENED");
  }

  await reportProgress(onProgress, "reading_dropdown_options");
  const assessmentYearPayload = await readSelectOptionsBySelector(statementPage, "#AssessmentYearDropDown");
  const viewTypePayload = await readSelectOptionsBySelector(statementPage, "#viewType");
  if (!assessmentYearPayload || !viewTypePayload) {
    throw buildForm26AsError("Assessment Year or View As dropdown was not found on TRACES page.", "FORM26AS_DROPDOWN_NOT_FOUND");
  }

  const assessmentYears = toPrepareAssessmentYears(toNonEmptyTracesOptions(assessmentYearPayload.options));
  const viewTypes = toPrepareViewTypes(toNonEmptyTracesOptions(viewTypePayload.options));
  if (!assessmentYears.length || !viewTypes.length) {
    throw buildForm26AsError("TRACES dropdown options are unavailable for Form 26AS.", "FORM26AS_DROPDOWN_NOT_FOUND");
  }

  return {
    page: statementPage,
    assessmentYearFrame: assessmentYearPayload.frame,
    viewTypeFrame: viewTypePayload.frame,
    assessmentYears,
    viewTypes,
  };
}

async function applySelectionByDropdownIds({
  page,
  assessmentYearFrame,
  viewTypeFrame,
  selectedAssessmentYearValue,
  selectedViewType,
}) {
  const selectedYear = await selectOptionByValueInFrame(assessmentYearFrame, "#AssessmentYearDropDown", selectedAssessmentYearValue);
  if (!selectedYear) {
    throw buildForm26AsError("Selected assessment year option is not available on TRACES page.", "FORM26AS_ASSESSMENT_YEAR_NOT_FOUND");
  }

  const selectedView = await selectOptionByValueInFrame(viewTypeFrame, "#viewType", selectedViewType);
  if (!selectedView) {
    throw buildForm26AsError("Selected view type is not available on TRACES page.", "FORM26AS_VIEW_TYPE_NOT_FOUND");
  }

  await safeWaitForTimeout(page, 1200);
}

async function runTextDownloadFromSelectionPage(page, assessmentYearLabel, selectedViewType = "TEXT") {
  const downloadPromise = page.waitForEvent("download", { timeout: FORM26AS_TRACES_TIMEOUT_MS }).catch(() => null);
  const popupPromise = page.waitForEvent("popup", { timeout: FORM26AS_TRACES_TIMEOUT_MS }).catch(() => null);
  const contextPagePromise = page.context().waitForEvent("page", { timeout: FORM26AS_TRACES_TIMEOUT_MS }).catch(() => null);
  const responsePromise = page.waitForResponse((response) => isLikelyTextDownloadResponse(response), {
    timeout: FORM26AS_TRACES_TIMEOUT_MS,
  }).catch(() => null);

  await clickViewDownloadControl(page);
  await safeWaitForTimeout(page, 1200);
  const immediateLargeMessage = await detectLargeForm26AsMessage(page, 5000);
  if (immediateLargeMessage) {
    return {
      onDemandRequired: true,
      result: await buildLargeForm26AsOnDemandResultWithPortalCleanup(page, {
        portalMessage: immediateLargeMessage,
        assessmentYearLabel,
        viewType: selectedViewType,
      }),
    };
  }
  await handlePortalPopup(page).catch(() => {});
  await dismissPortalInterruptions(page).catch(() => {});
  const largeMessage = await detectLargeForm26AsMessage(page, 5000);
  if (largeMessage) {
    return {
      onDemandRequired: true,
      result: await buildLargeForm26AsOnDemandResultWithPortalCleanup(page, {
        portalMessage: largeMessage,
        assessmentYearLabel,
        viewType: selectedViewType,
      }),
    };
  }

  const firstEvent = await waitForFirstPortalEvent(page, [
    { kind: "download", promise: downloadPromise },
    { kind: "popup", promise: popupPromise },
    { kind: "page", promise: contextPagePromise },
    { kind: "response", promise: responsePromise },
  ], 10000);

  if (firstEvent?.kind === "download" && firstEvent.value) {
    return {
      onDemandRequired: false,
      downloadedFile: await extractPortalDownloadBuffer(firstEvent.value, assessmentYearLabel),
    };
  }
  if (firstEvent?.kind === "popup" && firstEvent.value) {
    const popupDownload = await resolveDownloadFromSecondaryPage(firstEvent.value).catch(() => null);
    if (popupDownload) {
      return {
        onDemandRequired: false,
        downloadedFile: await extractPortalDownloadBuffer(popupDownload, assessmentYearLabel),
      };
    }
  }
  if (firstEvent?.kind === "page" && firstEvent.value && firstEvent.value !== page) {
    const pageDownload = await resolveDownloadFromSecondaryPage(firstEvent.value).catch(() => null);
    if (pageDownload) {
      return {
        onDemandRequired: false,
        downloadedFile: await extractPortalDownloadBuffer(pageDownload, assessmentYearLabel),
      };
    }
  }
  if (firstEvent?.kind === "response" && firstEvent.value) {
    const responseDownload = await responseToGenericDownloadLike(firstEvent.value, `form26as-${Date.now()}-text.zip`);
    if (responseDownload) {
      return {
        onDemandRequired: false,
        downloadedFile: await extractPortalDownloadBuffer(responseDownload, assessmentYearLabel),
      };
    }
  }

  const [download, popup, contextPage, response] = await Promise.all([
    downloadPromise,
    popupPromise,
    contextPagePromise,
    responsePromise,
  ]);

  if (download) {
    return {
      onDemandRequired: false,
      downloadedFile: await extractPortalDownloadBuffer(download, assessmentYearLabel),
    };
  }
  if (popup) {
    const popupDownload = await resolveDownloadFromSecondaryPage(popup).catch(() => null);
    if (popupDownload) {
      return {
        onDemandRequired: false,
        downloadedFile: await extractPortalDownloadBuffer(popupDownload, assessmentYearLabel),
      };
    }
  }
  if (contextPage && contextPage !== page) {
    const contextDownload = await resolveDownloadFromSecondaryPage(contextPage).catch(() => null);
    if (contextDownload) {
      return {
        onDemandRequired: false,
        downloadedFile: await extractPortalDownloadBuffer(contextDownload, assessmentYearLabel),
      };
    }
  }
  if (response) {
    const responseDownload = await responseToGenericDownloadLike(response, `form26as-${Date.now()}-text.zip`);
    if (responseDownload) {
      return {
        onDemandRequired: false,
        downloadedFile: await extractPortalDownloadBuffer(responseDownload, assessmentYearLabel),
      };
    }
  }

  const delayedLargeMessage = await detectLargeForm26AsMessage(page, 3000);
  if (delayedLargeMessage) {
    return {
      onDemandRequired: true,
      result: await buildLargeForm26AsOnDemandResultWithPortalCleanup(page, {
        portalMessage: delayedLargeMessage,
        assessmentYearLabel,
        viewType: selectedViewType,
      }),
    };
  }

  throw buildForm26AsError("Form 26AS download failed. Please try again.", "FORM26AS_DOWNLOAD_FAILED");
}

export async function prepareForm26AsFromSession(payload = {}) {
  const page = payload.page || null;
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    throw buildForm26AsError("Income Tax session page is not active.", "SESSION_REQUIRED");
  }

  const prepared = await ensurePreparedSelectionContext(page, payload.onProgress || null);
  return {
    success: true,
    status: "ready",
    workflowType: String(payload.workflowType || "deductor"),
    assessmentYears: prepared.assessmentYears,
    viewTypes: prepared.viewTypes,
    currentUrl: String(prepared.page?.url?.() || ""),
  };
}

export async function downloadForm26AsFromSession(payload = {}) {
  const page = payload.page || null;
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    throw buildForm26AsError("Income Tax session page is not active.", "SESSION_REQUIRED");
  }

  const prepared = await ensurePreparedSelectionContext(page, payload.onProgress || null);
  const selectedYear = resolveAssessmentYearSelection(
    prepared.assessmentYears,
    payload.assessmentYearValue,
    payload.assessmentYearLabel,
  );
  if (!selectedYear) {
    throw buildForm26AsError("Selected assessment year was not found on TRACES page.", "FORM26AS_ASSESSMENT_YEAR_NOT_FOUND");
  }

  const selectedView = resolveViewTypeSelection(prepared.viewTypes, payload.viewType || payload.viewAs || "HTML");
  if (!selectedView) {
    throw buildForm26AsError("Selected view type was not found on TRACES page.", "FORM26AS_VIEW_TYPE_NOT_FOUND");
  }

  await reportProgress(payload.onProgress, "selecting_assessment_year", {
    assessmentYearValue: selectedYear.value,
    assessmentYearLabel: selectedYear.label,
  });
  await applySelectionByDropdownIds({
    page: prepared.page,
    assessmentYearFrame: prepared.assessmentYearFrame,
    viewTypeFrame: prepared.viewTypeFrame,
    selectedAssessmentYearValue: selectedYear.value,
    selectedViewType: selectedView.value,
  });

  let downloadedFile = null;
  if (normalizeViewAs(selectedView.value) === "HTML") {
    await reportProgress(payload.onProgress, "submitting_view_download", {
      assessmentYearLabel: selectedYear.label,
      viewType: selectedView.value,
    });
    await clickViewDownloadControl(prepared.page);
    const largeMessage = await detectLargeForm26AsMessage(prepared.page, 5000);
    if (largeMessage) {
      return buildLargeForm26AsOnDemandResultWithPortalCleanup(prepared.page, {
        portalMessage: largeMessage,
        assessmentYearLabel: selectedYear.label,
        viewType: selectedView.value,
      });
    }
    await waitFor26AsPortalPdfReady(prepared.page, FORM26AS_TRACES_TIMEOUT_MS);

    const pdfControl = await waitForEnabledPortalLocator(prepared.page, ["#pdfBtn"], FORM26AS_TRACES_TIMEOUT_MS);
    if (!pdfControl) {
      throw buildForm26AsError("Export as PDF button was not enabled.", "FORM26AS_PDF_BUTTON_NOT_ENABLED");
    }
    await showClickMarker(prepared.page, pdfControl, "Export as PDF").catch(() => {});
    downloadedFile = await export26AsPdfFromPortalPage(prepared.page, selectedYear.label, pdfControl);
    if (!isPdfBuffer(downloadedFile?.buffer)) {
      throw buildForm26AsError("Form 26AS download did not return a valid PDF file.", "FORM26AS_DOWNLOAD_FAILED");
    }
  } else {
    await reportProgress(payload.onProgress, "submitting_view_download", {
      assessmentYearLabel: selectedYear.label,
      viewType: selectedView.value,
    });
    const textResult = await runTextDownloadFromSelectionPage(prepared.page, selectedYear.label, selectedView.value);
    if (textResult?.onDemandRequired) {
      return textResult.result;
    }
    downloadedFile = textResult?.downloadedFile || null;
    if (!downloadedFile?.buffer || !downloadedFile?.fileName) {
      throw buildForm26AsError("Form 26AS text download failed. Please try again.", "FORM26AS_DOWNLOAD_FAILED");
    }
  }

  const saved = await saveForm26AsFile({
    payload,
    assessmentYear: selectedYear.label,
    assessmentYearValue: selectedYear.value,
    assessmentYearLabel: selectedYear.label,
    viewAs: selectedView.value,
    file: {
      buffer: downloadedFile.buffer,
      fileName: downloadedFile.fileName || build26AsPdfFileName(selectedYear.label),
      contentType: getMimeTypeByFileName(downloadedFile.fileName || ""),
    },
    downloadStatus: "downloaded",
  });

  await reportProgress(payload.onProgress, "saved", {
    fileId: saved.fileId,
    assessmentYearValue: selectedYear.value,
    assessmentYearLabel: selectedYear.label,
    viewType: selectedView.value,
  });

  return {
    success: true,
    status: "completed",
    workflowType: String(payload.workflowType || "deductor"),
    assessmentYearValue: selectedYear.value,
    assessmentYearLabel: selectedYear.label,
    viewType: selectedView.value,
    file: saved,
  };
}

export async function download26AsPdfFromPortal({
  assessmentYear,
  viewAs,
  portalUserId,
  portalPassword,
  onProgress = null,
  context = null,
  page = null,
  profilePath = "",
  scope = null,
  runId = null,
  skipPortalLogin = false,
}) {
  const resolvedRunId = String(runId || randomUUID());
  const resolvedAssessmentYear = normalizeAssessmentYearLabel(assessmentYear);
  const resolvedViewAs = normalizeViewAs(viewAs);
  const credentials = skipPortalLogin
    ? { portalUserId: String(portalUserId || "").trim(), portalPassword: "" }
    : ensureCredentials(portalUserId, portalPassword);
  const resolvedScope = scope || { userId: "0", entityId: "0" };

  let activeContext = context;
  let activePage = page;
  let activeProfilePath = String(profilePath || "");
  let ownsContext = false;
  let diagnosticsPage = null;

  try {
    if (!activeContext || !activePage) {
      if (skipPortalLogin) {
        throw new Error("Active Income Tax session is required before starting this action.");
      }
      await reportProgress(onProgress, "Opening browser");
      const opened = await openBrowserContext({
        scope: {
          userId: String(resolvedScope.userId || "0"),
          entityId: String(resolvedScope.entityId || "0"),
          runId: resolvedRunId,
        },
        optimizeResources: true,
      });
      activeContext = opened.context;
      activePage = opened.page;
      activeProfilePath = opened.profilePath;
      ownsContext = true;
    }

    diagnosticsPage = activePage;
    if (!skipPortalLogin) {
      await reportProgress(onProgress, "Logging in");
      await loginToPortal(activePage, credentials, { supervisedMode: true });
    } else {
      await reportProgress(onProgress, "Using active session");
    }
    await waitForPortalDashboard(activePage);

    await reportProgress(onProgress, "Opening Form 26AS");
    const form26AsPage = await navigateToForm26AsPortalFlow(activePage);
    diagnosticsPage = form26AsPage || activePage;

    await reportProgress(onProgress, "Opening TRACES");
    const annualStatementPage = await proceedToAnnualTaxStatementPage(diagnosticsPage);
    diagnosticsPage = annualStatementPage || diagnosticsPage;

    await reportProgress(onProgress, "Selecting year");
    await apply26AsSelectionFilters(diagnosticsPage, {
      assessmentYear: resolvedAssessmentYear,
      viewAs: resolvedViewAs,
      onStep: (step) => reportProgress(onProgress, step),
    });

    await reportProgress(onProgress, "Exporting PDF");
    const downloadLike = await trigger26AsPortalPdfDownload(diagnosticsPage, resolvedAssessmentYear, (step) => reportProgress(onProgress, step));
    const file = await extractPortalDownloadBuffer(downloadLike, resolvedAssessmentYear);
    if (!isPdfBuffer(file.buffer)) {
      throw new Error("The portal download did not return a valid PDF.");
    }

    return {
      success: true,
      status: "completed",
      runId: resolvedRunId,
      assessmentYear: compactAssessmentYear(resolvedAssessmentYear),
      viewAs: resolvedViewAs,
      file: {
        buffer: file.buffer,
        fileName: file.fileName,
        contentType: getMimeTypeByFileName(file.fileName) || "application/pdf",
      },
      context: activeContext,
      page: diagnosticsPage,
      profilePath: activeProfilePath,
      ownsContext,
      diagnostics: null,
      error: null,
      code: null,
    };
  } catch (error) {
    const diagnostics = await capturePortalDiagnostics(diagnosticsPage || activePage, `form26as-export-${compactAssessmentYear(resolvedAssessmentYear) || "unknown"}-failed`, {
      redactions: [credentials.portalUserId, credentials.portalPassword],
      extraMeta: { runId: resolvedRunId, assessmentYear: resolvedAssessmentYear, viewAs: resolvedViewAs },
    }).catch(() => null);

    if (ownsContext) {
      await closeBrowserContext(activeContext, { profilePath: activeProfilePath }).catch(() => {});
    }

    return {
      success: false,
      status: "failed",
      runId: resolvedRunId,
      assessmentYear: compactAssessmentYear(resolvedAssessmentYear),
      viewAs: resolvedViewAs,
      file: null,
      context: null,
      page: null,
      profilePath: "",
      ownsContext: false,
      diagnostics: diagnostics
        ? { screenshotPath: diagnostics.screenshotPath, htmlPath: diagnostics.htmlPath }
        : null,
      error: String(error?.message || error || "Unable to export Form 26AS PDF"),
      code: "FORM26AS_EXPORT_FAILED",
    };
  }
}

export async function exportForm26AsPdf(payload = {}) {
  const resolvedAssessmentYear = normalizeAssessmentYearLabel(payload.assessmentYear);
  if (!resolvedAssessmentYear) {
    throw new Error("assessmentYear is required");
  }
  const resolvedViewAs = normalizeViewAs(payload.viewAs || payload.viewType || "HTML");
  const skipPortalLogin = Boolean(payload.skipPortalLogin || payload.reuseActiveSession);
  const credentials = skipPortalLogin
    ? { portalUserId: String(payload.portalUserId || "").trim(), portalPassword: "" }
    : ensureCredentials(payload.portalUserId, payload.portalPassword);
  const scope = buildScope(payload);
  const runId = String(payload.runId || randomUUID());
  const onProgress = payload.onProgress;

  let session = null;
  try {
    session = await download26AsPdfFromPortal({
      assessmentYear: resolvedAssessmentYear,
      viewAs: resolvedViewAs,
      portalUserId: credentials.portalUserId,
      portalPassword: credentials.portalPassword,
      onProgress,
      scope,
      runId,
      context: payload.context || null,
      page: payload.page || null,
      profilePath: String(payload.profilePath || ""),
      skipPortalLogin,
    });
    if (!session?.success || !session?.file?.buffer) {
      return {
        success: false,
        status: "failed",
        runId,
        assessmentYear: compactAssessmentYear(resolvedAssessmentYear),
        viewAs: resolvedViewAs,
        file: null,
        diagnostics: session?.diagnostics || null,
        error: session?.error || "Form 26AS export failed",
        code: session?.code || "FORM26AS_EXPORT_FAILED",
      };
    }

    await reportProgress(onProgress, "Saving file", {
      assessmentYear: compactAssessmentYear(resolvedAssessmentYear),
      viewAs: resolvedViewAs,
    });
    const saved = await saveForm26AsFile({
      payload,
      assessmentYear: resolvedAssessmentYear,
      viewAs: resolvedViewAs,
      file: session.file,
    });
    await reportProgress(onProgress, "Saved", {
      fileId: saved.fileId,
      assessmentYear: saved.assessmentYear,
      viewAs: saved.viewAs,
    });

    return {
      success: true,
      status: "completed",
      runId,
      assessmentYear: saved.assessmentYear,
      viewAs: saved.viewAs,
      file: saved,
      diagnostics: null,
      error: null,
      code: null,
    };
  } finally {
    if (session?.ownsContext) {
      await closeBrowserContext(session.context, { profilePath: session.profilePath }).catch(() => {});
    }
  }
}

export async function viewForm26As(payload = {}) {
  const enabled = String(payload.enableMocks || "").toLowerCase() === "true";
  if (!enabled) {
    return {
      success: false,
      status: "disabled",
      code: "FORM26AS_VIEW_DISABLED",
      error: "Form 26AS view is disabled in production. Use /26as/export-pdf for real portal output.",
    };
  }

  const assessmentYear = compactAssessmentYear(payload.assessmentYear || "");
  const viewAs = normalizeViewAs(payload.viewAs || payload.viewType || "HTML");
  return {
    success: true,
    status: "mock",
    isMock: true,
    data: {
      assessmentYear,
      viewAs,
      statement: "Development mock response. Not from portal.",
    },
  };
}

