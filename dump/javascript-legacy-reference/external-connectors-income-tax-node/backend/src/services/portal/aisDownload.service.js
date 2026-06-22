import path from "path";
import { randomUUID } from "crypto";
import {
  AIS_DETAILS_URL,
  AIS_HOME_URL,
  PORTAL_NAVIGATION_TIMEOUT_MS,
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
} from "./portalLogin.service.js";
import { hasPortalCaptchaOrOtpChallenge } from "./captcha.service.js";
import { waitForPortalDashboard, gotoPortalPage } from "./portalNavigation.service.js";
import { capturePortalDiagnostics } from "./portalDiagnostics.service.js";
import {
  startPortalDownload,
  extractPortalDownloadBuffer,
  resolveDownloadFallback,
} from "./portalDownload.service.js";
import { saveScopedFile } from "../storage/fileStore.service.js";
import { buildAisFileName } from "../../utils/fileNames.js";
import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";

const AIS_ALLOWED_TYPES = new Set(["AIS", "TIS"]);

function normalizeFinancialYearLabel(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const match = raw.match(/(?:F\.?\s*Y\.?\s*|FY\s*)(\d{4})\s*-\s*(\d{2})/i)
    || raw.match(/\b(20\d{2})\s*-\s*(\d{2})\b/i);
  if (!match) return "";
  const startYear = Number(match[1]);
  const endYear = String(match[2]).padStart(2, "0");
  if (!Number.isFinite(startYear)) return "";
  return `FY ${startYear}-${endYear}`;
}

function compactFinancialYear(value = "") {
  return String(normalizeFinancialYearLabel(value)).replace(/^FY\s*/i, "").trim();
}

function normalizeAisDocumentType(value = "") {
  const raw = String(value || "").trim().toUpperCase();
  if (raw === "AIS" || raw.includes("ANNUAL INFORMATION STATEMENT")) return "AIS";
  if (raw === "TIS" || raw.includes("TAXPAYER INFORMATION SUMMARY")) return "TIS";
  return "";
}

function ensureFinancialYear(value = "") {
  const normalized = normalizeFinancialYearLabel(value);
  if (!normalized) throw new Error("financialYear is required");
  return normalized;
}

function ensureDocumentType(value = "") {
  const normalized = normalizeAisDocumentType(value);
  if (!AIS_ALLOWED_TYPES.has(normalized)) {
    throw new Error("documentType must be AIS or TIS");
  }
  return normalized;
}

function ensureCredentials(portalUserId = "", portalPassword = "") {
  const userId = String(portalUserId || "").trim();
  const password = String(portalPassword || "");
  if (!userId || !password) {
    throw new Error("portalUserId and portalPassword are required");
  }
  return { portalUserId: userId, portalPassword: password };
}

function maskPortalUserId(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length <= 3) return "***";
  return `${raw.slice(0, 2)}${"*".repeat(Math.max(1, raw.length - 4))}${raw.slice(-2)}`;
}

function buildScope(payload = {}) {
  const workflowType = String(payload.workflowType || "").trim().toLowerCase() === "tax_payer" ? "tax_payer" : "deductor";
  return {
    userId: String(payload.userId || "0"),
    entityId: String(payload.entityId || payload.companyId || payload.company_id || "0"),
    workflowType,
  };
}

async function reportProgress(onProgress, step, extra = {}) {
  if (typeof onProgress !== "function") return;
  await Promise.resolve(onProgress({ step, at: new Date().toISOString(), ...extra })).catch(() => {});
}

function escapeForRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function waitForFirstPortalEvent(page, events, timeoutMs = 3000) {
  if (!events.length) return null;
  return Promise.race([
    ...events.map(({ kind, promise }) => promise.then((value) => {
      if (!value) return new Promise(() => {});
      return { kind, value };
    })),
    page.waitForTimeout(timeoutMs).then(() => null),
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
  await page.waitForTimeout(800);
  return true;
}

export async function clickPortalNestedMenuItem(page, parentPatterns, itemPatterns) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const parentOpened = await hoverPortalMenuControl(page, parentPatterns).catch(() => false);
    if (!parentOpened) {
      await dismissPortalInterruptions(page);
      await page.waitForTimeout(650);
      continue;
    }
    await page.waitForTimeout(1000);
    const itemClicked = await clickPortalControl(page, itemPatterns, {
      optional: true,
      preferOverlay: true,
    }).catch(() => false);
    if (itemClicked) {
      await page.waitForTimeout(900);
      return true;
    }
    const fallbackClicked = await clickPortalControl(page, itemPatterns, { optional: true }).catch(() => false);
    if (fallbackClicked) {
      await page.waitForTimeout(900);
      return true;
    }
    await dismissPortalInterruptions(page);
    await page.waitForTimeout(700);
  }
  return false;
}

export async function navigateToAisPortalFlow(page) {
  await waitForPortalDashboard(page);
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);

  const viaMenu = await openAisViaMenu(page).catch(() => null);
  if (viaMenu) return viaMenu;

  const directPage = await openAisDirectly(page);
  if (directPage) return directPage;

  throw new Error("Unable to open AIS from the portal dashboard.");
}

export async function openAisViaMenu(page) {
  const eFilePatterns = [/^e-file$/i, /e-file/i];
  const aisPatterns = [
    /ais and reporting portal/i,
    /annual information statement/i,
    /\bais\b/i,
  ];

  const openedByNestedFlow = await clickPortalNestedMenuItem(page, eFilePatterns, aisPatterns).catch(() => false);
  if (openedByNestedFlow) {
    await page.waitForTimeout(800);
    const openedAisFromNested = await clickPortalControl(page, aisPatterns, {
      optional: true,
      preferOverlay: true,
    }).catch(() => false);
    if (openedAisFromNested) {
      const landed = await waitForAisEntryPage(page, 40000);
      if (landed) return landed;
    }
  }

  await hoverPortalMenuControl(page, eFilePatterns).catch(() => false);
  await page.waitForTimeout(700);
  const directAis = await clickPortalControl(page, aisPatterns, {
    optional: true,
    preferOverlay: true,
  }).catch(() => false);
  if (directAis) {
    const landed = await waitForAisEntryPage(page, 40000);
    if (landed) return landed;
  }
  return null;
}

export async function openAisDirectly(page) {
  await gotoPortalPage(page, AIS_HOME_URL).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  await handlePortalPopup(page);
  await handlePortalExternalNavigationConfirm(page).catch(() => false);
  await dismissPortalInterruptions(page);
  if (await isAisPortalWindow(page) || await isOnAisMainPage(page)) {
    return page;
  }

  const hashRoutes = [
    "#/dashboard/ais",
    "#/dashboard/ais-reporting",
    "#/dashboard/e-file/ais",
    "#/dashboard/e-file/annual-information-statement",
  ];
  for (const hashRoute of hashRoutes) {
    await page.evaluate((targetHash) => {
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }, hashRoute).catch(() => {});
    await page.waitForTimeout(1800);
    await page.waitForLoadState("networkidle", { timeout: 12000 }).catch(() => {});
    await handlePortalPopup(page);
    await handlePortalExternalNavigationConfirm(page).catch(() => false);
    await dismissPortalInterruptions(page);
    if (await isAisPortalWindow(page) || await isOnAisMainPage(page)) {
      return page;
    }
  }

  await gotoPortalPage(page, AIS_DETAILS_URL).catch(() => {});
  await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {});
  if (await isAisPortalWindow(page) || await isOnAisMainPage(page) || await isAisDetailsPage(page)) {
    return page;
  }
  return null;
}

export async function waitForAisPortalWindow(page, sourcePage = page) {
  const context = sourcePage.context();
  const deadline = Date.now() + 45000;

  while (Date.now() < deadline) {
    const discoveredPage = await findAisContextPage(context);
    if (discoveredPage) {
      await discoveredPage.bringToFront().catch(() => {});
      return discoveredPage;
    }
    if (await isAisPortalWindow(sourcePage) || await isOnAisMainPage(sourcePage)) {
      await sourcePage.bringToFront().catch(() => {});
      return sourcePage;
    }
    if (sourcePage.url() !== "about:blank") {
      const popupPage = await waitForAisPopupFromPage(sourcePage, 4000).catch(() => null);
      if (popupPage) {
        await popupPage.bringToFront().catch(() => {});
        return popupPage;
      }
    }
    await sourcePage.waitForTimeout(1200);
  }
  return null;
}

export async function waitForAisPopupFromPage(page, timeoutMs = 4000) {
  const context = page.context();
  const popupPromise = page.waitForEvent("popup", { timeout: timeoutMs }).catch(() => null);
  const contextPagePromise = context.waitForEvent("page", { timeout: timeoutMs }).catch(() => null);
  const firstEvent = await waitForFirstPortalEvent(page, [
    { kind: "popup", promise: popupPromise },
    { kind: "page", promise: contextPagePromise },
  ], timeoutMs);

  const nextPage = firstEvent?.value || await popupPromise || await contextPagePromise;
  if (!nextPage || nextPage === page) return null;
  if (await isAisPortalWindow(nextPage)) {
    await nextPage.waitForLoadState("domcontentloaded", { timeout: 15000 }).catch(() => {});
    return nextPage;
  }
  return null;
}

export async function findAisContextPage(context) {
  const pages = context.pages();
  for (const candidate of pages) {
    if (await isAisPortalWindow(candidate) || await isOnAisMainPage(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function findAisHomeContextPage(context) {
  const pages = context.pages();
  for (const candidate of pages) {
    if (await isAisHomePage(candidate)) {
      return candidate;
    }
  }
  return null;
}

export async function isAisPortalWindow(page) {
  const url = page.url().toLowerCase();
  const title = ((await page.title().catch(() => "")) || "").toLowerCase();
  if (title.includes("dashboard")) return false;

  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  const aisContextText = [
    "annual information statement",
    "taxpayer information summary",
    "ais and reporting portal",
    "financial year",
    "instructions",
    "download ais/tis",
    "view / download",
    "open dialog",
    "download",
    "summary",
  ].some((marker) => bodyText.includes(marker));

  return (
    url.includes("/complianceportal/ais")
    || title.includes("ais")
    || aisContextText
  );
}

export async function isOnAisMainPage(page) {
  return isAisHomePage(page);
}

export async function isAisHomePage(page) {
  const url = page.url().toLowerCase();
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  const selectCount = await page.locator("select").count().catch(() => 0);
  const isAisRoute = url.includes("/complianceportal/ais/home")
    || url.includes("/complianceportal/ais/summary")
    || url.includes("/complianceportal/ais/");
  const hasAisWorkspaceText = bodyText.includes("annual information statement")
    || bodyText.includes("taxpayer information summary")
    || bodyText.includes("ais")
    || bodyText.includes("summary");

  return (
    selectCount >= 2
    && bodyText.includes("financial year")
    && (bodyText.includes("pan/user") || bodyText.includes("user"))
    && !bodyText.includes("instructions")
    && isAisRoute
    && hasAisWorkspaceText
  );
}

export async function proceedToAisMainPage(page) {
  await page.waitForTimeout(1500);
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);

  if (await isAisInstructionsPage(page)) {
    const homePage = await clickAisTabOnInstructionsPage(page);
    if (homePage) return homePage;
  }

  const aisTabPatterns = [
    "[role='tab']:has-text('AIS')",
    "button[role='tab']:has-text('AIS')",
    "a[role='tab']:has-text('AIS')",
    "button:has-text('Annual Information Statement')",
    "a:has-text('Annual Information Statement')",
    "button:has-text('Taxpayer Information Summary')",
    "a:has-text('Taxpayer Information Summary')",
    "button:has-text('AIS and Reporting Portal')",
    "a:has-text('AIS and Reporting Portal')",
    /^AIS$/i,
  ];

  const aisControl = await clickPortalControl(page, aisTabPatterns, {
    optional: true,
    preferOverlay: true,
  }).catch(() => false);

  if (!aisControl) {
    const fallbackAisControl = await clickPortalControl(page, [
      "AIS and Reporting Portal",
      "Annual Information Statement",
      "Taxpayer Information Summary",
      "Download AIS/TIS",
      "AIS",
    ], { optional: true }).catch(() => false);

    if (fallbackAisControl) {
      const landed = await waitForAisEntryPage(page, 40000);
      if (landed) return landed;
    }
    const homePage = await waitForAisHomeContextPage(page, 45000);
    if (homePage) return homePage;
    throw new Error("AIS home page did not open correctly.");
  }

  await page.waitForTimeout(1500);
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);

  if (await isAisInstructionsPage(page) || !await isOnAisMainPage(page)) {
    const homePage = await clickAisTabOnInstructionsPage(page);
    if (homePage) return homePage;
  }

  const homePage = await waitForAisHomeContextPage(page, 45000);
  if (homePage) return homePage;
  throw new Error("AIS home page did not open correctly.");
}

export async function applyAisSelectionFilters(page, { financialYear, documentType, portalUserId }) {
  let currentPage = await ensureAisHomePage(page, 15000);
  if (!currentPage) throw new Error("AIS home page did not remain open after navigation.");

  const yearSelected = await selectAisFinancialYear(currentPage, financialYear);
  if (!yearSelected) throw new Error("Unable to select the AIS financial year.");

  currentPage = await ensureAisHomePage(currentPage, 15000);
  if (!currentPage) throw new Error("AIS home page changed after selecting the financial year.");

  if (String(portalUserId || "").trim()) {
    const userSelected = await selectAisUser(currentPage, portalUserId);
    if (!userSelected) throw new Error("Unable to select the AIS user.");
    currentPage = await ensureAisHomePage(currentPage, 15000);
    if (!currentPage) throw new Error("AIS home page changed after selecting the user.");
  }

  const selectedDocumentType = ensureDocumentType(documentType);
  const documentTypeReady = await selectAisDocumentType(currentPage, selectedDocumentType);
  if (!documentTypeReady) {
    throw new Error(`Unable to locate the AIS ${selectedDocumentType} selection.`);
  }

  currentPage = await ensureAisDetailsPage(currentPage, 30000);
  if (!currentPage) throw new Error("AIS details page did not open correctly.");
  return currentPage;
}

export async function ensureAisHomePage(page, timeoutMs = 15000) {
  let currentPage = (await waitForAisHomeContextPage(page, timeoutMs).catch(() => null)) || page;
  if (await isAisHomePage(currentPage)) return currentPage;

  const currentUrl = currentPage.url().toLowerCase();
  if (currentUrl.includes("/iec/foportal/") || currentUrl.includes("incometax.gov.in")) {
    await currentPage.goto(AIS_HOME_URL, {
      waitUntil: "domcontentloaded",
      timeout: PORTAL_NAVIGATION_TIMEOUT_MS,
    }).catch(() => {});
    const restoredPage = await waitForAisHomeContextPage(currentPage, timeoutMs).catch(() => null);
    if (restoredPage && await isAisHomePage(restoredPage)) return restoredPage;
  }

  if (await isAisHomePage(currentPage)) return currentPage;
  return null;
}

export async function waitForAisMainControls(page, timeoutMs = 45000) {
  await page.waitForFunction(() => {
    const selects = document.querySelectorAll("select");
    const bodyText = (document.body?.innerText || "").replace(/\s+/g, " ").toLowerCase();
    const hasFinancialYear = bodyText.includes("financial year") || bodyText.includes("f.y.");
    const hasUserSelect = bodyText.includes("pan/user") || bodyText.includes("user");
    return Boolean(selects.length >= 2 && hasFinancialYear && hasUserSelect && !bodyText.includes("instructions"));
  }, { timeout: timeoutMs }).catch(() => {});
}

export async function waitForAisEntryPage(page, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);

    if (await isAisInstructionsPage(page) || await isAisHomePage(page)) {
      await page.bringToFront().catch(() => {});
      return page;
    }

    const pages = page.context().pages();
    for (const candidate of pages) {
      if (candidate === page) continue;
      if (await isAisInstructionsPage(candidate) || await isAisHomePage(candidate)) {
        await candidate.bringToFront().catch(() => {});
        return candidate;
      }
    }
    await page.waitForTimeout(800);
  }
  return null;
}

export async function waitForAisHomePage(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    if (await isAisHomePage(page)) return true;
    await page.waitForTimeout(800);
  }
  return false;
}

export async function waitForAisHomeContextPage(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    if (await isAisHomePage(page)) {
      await page.bringToFront().catch(() => {});
      return page;
    }
    const discoveredPage = await findAisHomeContextPage(page.context());
    if (discoveredPage) {
      await discoveredPage.bringToFront().catch(() => {});
      return discoveredPage;
    }
    await page.waitForTimeout(1000);
  }
  return null;
}

export async function isAisDetailsPage(page) {
  const url = page.url().toLowerCase();
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  return (
    url.includes("/complianceportal/ais/details/ais-form-26-as")
    && (bodyText.includes("annual information statement") || bodyText.includes("taxpayer information summary"))
    && bodyText.includes("download")
  );
}

export async function findAisDetailsContextPage(context) {
  for (const candidate of context.pages()) {
    if (await isAisDetailsPage(candidate)) return candidate;
  }
  return null;
}

export async function waitForAisDetailsContextPage(page, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    if (await isAisDetailsPage(page)) {
      await page.bringToFront().catch(() => {});
      return page;
    }
    const discoveredPage = await findAisDetailsContextPage(page.context());
    if (discoveredPage) {
      await discoveredPage.bringToFront().catch(() => {});
      return discoveredPage;
    }
    await page.waitForTimeout(1000);
  }
  return null;
}

export async function ensureAisDetailsPage(page, timeoutMs = 30000) {
  let currentPage = (await waitForAisDetailsContextPage(page, timeoutMs).catch(() => null)) || page;
  if (await isAisDetailsPage(currentPage)) return currentPage;

  const currentUrl = currentPage.url().toLowerCase();
  if (currentUrl.includes("ais.insight.gov.in/complianceportal/ais")) {
    await currentPage.goto(AIS_DETAILS_URL, {
      waitUntil: "domcontentloaded",
      timeout: PORTAL_NAVIGATION_TIMEOUT_MS,
    }).catch(() => {});
    const restoredPage = await waitForAisDetailsContextPage(currentPage, timeoutMs).catch(() => null);
    if (restoredPage && await isAisDetailsPage(restoredPage)) return restoredPage;
  }

  if (await isAisDetailsPage(currentPage)) return currentPage;
  return null;
}

export async function isAisInstructionsPage(page) {
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").toLowerCase();
  const selectCount = await page.locator("select").count().catch(() => 0);
  const url = page.url().toLowerCase();
  return (
    selectCount < 2
    && bodyText.includes("instructions")
    && bodyText.includes("ais")
    && bodyText.includes("download ais/tis")
    && url.includes("/complianceportal/ais/instructions")
  );
}

export async function clickAisTabOnInstructionsPage(page) {
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);

  const tab = await findExactAisTopTab(page).catch(() => null);
  if (!tab) {
    const fallbackTab = await findVisiblePortalLocator(page, [
      "button:has-text('Annual Information Statement')",
      "a:has-text('Annual Information Statement')",
      "button:has-text('Taxpayer Information Summary')",
      "a:has-text('Taxpayer Information Summary')",
      "button:has-text('AIS and Reporting Portal')",
      "a:has-text('AIS and Reporting Portal')",
      "button:has-text('AIS')",
      "a:has-text('AIS')",
    ]).catch(() => null);
    if (!fallbackTab) return null;
    await clickPortalElement(fallbackTab).catch(() => {});
    const openedPage = await waitForAisPopupFromPage(page, 8000).catch(() => null);
    const homePage = openedPage || page;
    const discoveredHomePage = await waitForAisHomeContextPage(homePage, 30000);
    if (!discoveredHomePage) {
      await homePage.goto(AIS_HOME_URL, { waitUntil: "domcontentloaded", timeout: PORTAL_NAVIGATION_TIMEOUT_MS }).catch(() => {});
      const fallbackHomePage = await waitForAisHomeContextPage(homePage, 30000);
      if (fallbackHomePage) {
        await closeExtraAisPortalPages(fallbackHomePage).catch(() => {});
        return fallbackHomePage;
      }
    }
    const finalHomePage = discoveredHomePage || (await waitForAisHomeContextPage(homePage, 5000).catch(() => null));
    if (finalHomePage) {
      await closeExtraAisPortalPages(finalHomePage).catch(() => {});
      return finalHomePage;
    }
    return null;
  }

  await clickPortalElement(tab).catch(() => {});
  const openedPage = await waitForAisPopupFromPage(page, 8000).catch(() => null);
  const homePage = openedPage || page;
  const discoveredHomePage = await waitForAisHomeContextPage(homePage, 30000);
  if (!discoveredHomePage) {
    await homePage.goto(AIS_HOME_URL, { waitUntil: "domcontentloaded", timeout: PORTAL_NAVIGATION_TIMEOUT_MS }).catch(() => {});
    const fallbackHomePage = await waitForAisHomeContextPage(homePage, 30000);
    if (fallbackHomePage) {
      await closeExtraAisPortalPages(fallbackHomePage).catch(() => {});
      return fallbackHomePage;
    }
  }
  const finalHomePage = discoveredHomePage || (await waitForAisHomeContextPage(homePage, 5000).catch(() => null));
  if (finalHomePage) {
    await closeExtraAisPortalPages(finalHomePage).catch(() => {});
    return finalHomePage;
  }
  return null;
}

export async function findExactAisTopTab(page) {
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ").trim().toLowerCase();
  if (!bodyText.includes("instructions") || !bodyText.includes("ais")) return null;

  const tabLists = page.locator("[role='tablist'], .mat-tab-labels, .tab-strip, nav, header");
  const tabListCount = await tabLists.count().catch(() => 0);
  for (let listIndex = 0; listIndex < tabListCount; listIndex += 1) {
    const tabList = tabLists.nth(listIndex);
    if (!await tabList.isVisible().catch(() => false)) continue;
    const tabs = tabList.locator(["[role='tab']", "button", "a", "[role='button']"].join(", "));
    const count = await tabs.count().catch(() => 0);
    let instructionsSeen = false;
    let aisCandidate = null;
    for (let index = 0; index < count; index += 1) {
      const candidate = tabs.nth(index);
      if (!await candidate.isVisible().catch(() => false)) continue;
      const text = ((await candidate.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
      if (/^instructions?$/i.test(text)) {
        instructionsSeen = true;
        continue;
      }
      if (/^AIS$/i.test(text)) aisCandidate = candidate;
    }
    if (instructionsSeen && aisCandidate) return aisCandidate;
  }

  const fallbackCandidates = page.locator(["[role='tab']", "button", "a", "[role='button']"].join(", "));
  const count = await fallbackCandidates.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const candidate = fallbackCandidates.nth(index);
    if (!await candidate.isVisible().catch(() => false)) continue;
    const text = ((await candidate.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (!/^AIS$/i.test(text)) continue;
    const nearestTabContainer = await candidate.evaluate((element) => {
      const tabList = element.closest("[role='tablist']");
      const tabAncestor = element.closest("[role='tab']");
      return Boolean(tabList || tabAncestor);
    }).catch(() => false);
    if (!nearestTabContainer) continue;
    return candidate;
  }
  return null;
}

export async function selectAisFinancialYear(page, financialYear) {
  const normalizedYear = normalizeFinancialYearLabel(financialYear);
  if (!normalizedYear) return false;
  const yearLabel = normalizedYear.replace(/^FY\s*/i, "");
  const targetValues = Array.from(new Set([
    normalizedYear,
    normalizedYear.replace(/^FY\s*/i, "F.Y. "),
    normalizedYear.replace(/^FY\s*/i, "FY"),
    yearLabel,
    `FY ${yearLabel}`,
    `F.Y. ${yearLabel}`,
    `Assessment Year ${yearLabel}`,
  ].map((value) => String(value || "").trim()).filter(Boolean)));

  const nativeSelect = await findVisiblePortalLocator(page, [
    ".ais-filter-row label:has-text('Financial Year') select",
    ".ais-filter-row label:has-text('Assessment Year') select",
    ".ais-filter-row label:has-text('F.Y.') select",
    ".ais-filter-row label:has-text('FY') select",
    "label:has-text('Financial Year') select",
    "label:has-text('Assessment Year') select",
    "label:has-text('F.Y.') select",
    "label:has-text('FY') select",
    "select[name*='year' i]",
    "select[id*='year' i]",
    "select[aria-label*='Financial Year' i]",
    "select[aria-label*='Assessment Year' i]",
    "select[aria-label*='F.Y.' i]",
    "select[aria-label*='FY' i]",
  ]).catch(() => null);
  if (nativeSelect && await selectPortalNativeOption(nativeSelect, targetValues)) return true;

  const combobox = await findVisiblePortalLocator(page, [
    ".ais-filter-row label:has-text('Financial Year') [role='combobox']",
    ".ais-filter-row label:has-text('Assessment Year') [role='combobox']",
    ".ais-filter-row label:has-text('Financial Year') mat-select",
    ".ais-filter-row label:has-text('Assessment Year') mat-select",
    ".ais-filter-row label:has-text('Financial Year') .mat-select-trigger",
    ".ais-filter-row label:has-text('Assessment Year') .mat-select-trigger",
    ".ais-filter-row label:has-text('Financial Year') .mat-mdc-select-trigger",
    ".ais-filter-row label:has-text('Assessment Year') .mat-mdc-select-trigger",
    ".ais-filter-row [aria-label*='Financial Year' i]",
    ".ais-filter-row [aria-label*='Assessment Year' i]",
    ".ais-filter-row [aria-label*='F.Y.' i]",
    ".ais-filter-row [aria-label*='FY' i]",
    ".ais-filter-row [aria-label*='year' i]",
    ".ais-filter-row mat-select",
    ".ais-filter-row [role='combobox']",
    ".ais-filter-row .mat-select-trigger",
    ".ais-filter-row .mat-mdc-select-trigger",
    ".ais-filter-row button[aria-haspopup='listbox']",
    ".ais-filter-row [data-testid*='year' i]",
    ".ais-filter-row [class*='year' i]",
  ]).catch(() => null);
  if (combobox && await selectPortalComboboxOption(page, combobox, targetValues)) return true;

  const filterRow = await findVisiblePortalLocator(page, [".ais-filter-row"]).catch(() => null);
  if (filterRow) {
    const rowCombobox = filterRow.locator([
      "select",
      "[role='combobox']",
      "mat-select",
      ".mat-select-trigger",
      ".mat-mdc-select-trigger",
      "button[aria-haspopup='listbox']",
      "[data-testid*='year' i]",
      "[class*='year' i]",
    ].join(", ")).first();
    if (rowCombobox && await rowCombobox.isVisible().catch(() => false)) {
      if (await selectPortalComboboxOption(page, rowCombobox, targetValues)) return true;
    }
  }

  const genericVisibleSelect = await findVisiblePortalLocator(page, ["select"]).catch(() => null);
  if (genericVisibleSelect && await selectPortalNativeOption(genericVisibleSelect, targetValues)) return true;
  return false;
}

export async function selectAisUser(page, portalUserId) {
  if (!portalUserId) return false;
  const lowerPortalUserId = String(portalUserId).trim().toLowerCase();

  const nativeSelect = await findVisiblePortalLocator(page, [
    ".ais-filter-row label:has-text('PAN/User') select",
    ".ais-filter-row label:has-text('User') select",
    "label:has-text('PAN/User') select",
    "label:has-text('User') select",
    ".ais-filter-row label:has-text('PAN') select",
    "label:has-text('PAN') select",
  ]).catch(() => null);
  if (nativeSelect) {
    const options = await nativeSelect.locator("option").evaluateAll((nodes) => nodes.map((node) => ({
      value: String(node.value || ""),
      text: String(node.textContent || "").replace(/\s+/g, " ").trim(),
    }))).catch(() => []);
    const match = options.find((option) => {
      const value = option.value.toLowerCase();
      const text = option.text.toLowerCase();
      return value.includes(lowerPortalUserId) || text.includes(lowerPortalUserId);
    });
    if (match?.value) {
      await nativeSelect.selectOption(match.value).catch(() => {});
      return true;
    }
  }

  const combobox = await findVisiblePortalLocator(page, [
    ".ais-filter-row label:has-text('PAN/User') [role='combobox']",
    ".ais-filter-row label:has-text('User') [role='combobox']",
    ".ais-filter-row label:has-text('PAN') [role='combobox']",
    ".ais-filter-row label:has-text('PAN/User') mat-select",
    ".ais-filter-row label:has-text('User') mat-select",
    ".ais-filter-row [aria-label*='PAN/User' i]",
    ".ais-filter-row [aria-label*='User' i]",
    ".ais-filter-row [aria-label*='PAN' i]",
  ]).catch(() => null);
  if (combobox && await selectPortalComboboxOption(page, combobox, [lowerPortalUserId])) {
    return true;
  }
  return false;
}

export async function selectAisDocumentType(page, documentType) {
  const normalizedType = ensureDocumentType(documentType);
  const selectors = normalizedType === "TIS"
    ? [
      "article:has-text('Taxpayer Information Summary')",
      "section:has-text('Taxpayer Information Summary')",
      "button:has-text('Taxpayer Information Summary')",
      "a:has-text('Taxpayer Information Summary')",
      "[role='button']:has-text('Taxpayer Information Summary')",
      "[role='tab']:has-text('Taxpayer Information Summary')",
      "article:has-text('TIS')",
      "section:has-text('TIS')",
      "button:has-text('TIS')",
      "a:has-text('TIS')",
      "[role='button']:has-text('TIS')",
      "[role='tab']:has-text('TIS')",
      "[title*='TIS' i]",
      "[aria-label*='TIS' i]",
      "[data-testid*='tis' i]",
    ]
    : [
      "article:has-text('Annual Information Statement')",
      "section:has-text('Annual Information Statement')",
      "button:has-text('Annual Information Statement')",
      "a:has-text('Annual Information Statement')",
      "[role='button']:has-text('Annual Information Statement')",
      "[role='tab']:has-text('Annual Information Statement')",
      "article:has-text('AIS')",
      "section:has-text('AIS')",
      "button:has-text('AIS')",
      "a:has-text('AIS')",
      "[role='button']:has-text('AIS')",
      "[role='tab']:has-text('AIS')",
      "[title*='AIS' i]",
      "[aria-label*='AIS' i]",
      "[data-testid*='ais' i]",
    ];

  const control = await findVisiblePortalLocator(page, selectors).catch(() => null)
    || await waitForVisiblePortalLocator(page, selectors, 30000)
    || await findVisiblePortalLocator(page, [
      "[class*='ais' i]",
      "[class*='tis' i]",
      "[data-testid*='ais' i]",
      "[data-testid*='tis' i]",
    ]).catch(() => null);
  if (!control) return false;

  await clickAisDocumentChoice(page, control, normalizedType);
  const detailsPage = await ensureAisDetailsPage(page, 30000);
  return detailsPage || page;
}

export async function clickAisDocumentChoice(page, control, normalizedType) {
  await waitForPortalLocatorReady(control, 30000);
  const clickable = control.locator("button, a, [role='button'], [role='tab']").first();
  if (await clickable.isVisible().catch(() => false)) {
    await clickPortalElement(clickable).catch(async () => {
      await clickPortalElement(control).catch(() => {});
    });
  } else {
    await control.evaluate((element) => {
      if (!(element instanceof HTMLElement)) return;
      const target = element.closest("article, section, div, button, a, [role='button'], [role='tab']") || element;
      if (target instanceof HTMLElement) target.click();
    }).catch(async () => {
      await clickPortalElement(control).catch(() => {});
    });
  }
  await waitForAisDetailsContextPage(page, normalizedType === "TIS" ? 30000 : 30000);
}

export async function selectPortalNativeOption(selectLocator, targetValues) {
  const values = Array.from(new Set((Array.isArray(targetValues) ? targetValues : [targetValues])
    .map((value) => String(value || "").trim()).filter(Boolean)));
  if (!values.length) return false;

  const options = await selectLocator.locator("option").evaluateAll((nodes) => nodes.map((node) => ({
    value: String(node.value || ""),
    text: String(node.textContent || "").replace(/\s+/g, " ").trim(),
  }))).catch(() => []);
  const match = options.find((option) => {
    const value = option.value.toLowerCase();
    const text = option.text.toLowerCase();
    return values.some((target) => {
      const normalized = target.toLowerCase();
      return value.includes(normalized) || text.includes(normalized);
    });
  });
  if (!match?.value) return false;

  await selectLocator.selectOption(match.value).catch(async () => {
    const handle = await selectLocator.elementHandle().catch(() => null);
    if (!handle) return;
    await handle.evaluate((element, value) => {
      if (!(element instanceof HTMLSelectElement)) return;
      const option = Array.from(element.options).find((candidate) => candidate.value === value || candidate.textContent === value);
      if (!option) return;
      element.value = option.value;
      element.dispatchEvent(new Event("input", { bubbles: true }));
      element.dispatchEvent(new Event("change", { bubbles: true }));
    }, match.value).catch(() => {});
  });
  return true;
}

export async function selectPortalComboboxOption(page, control, targetValues) {
  const values = Array.from(new Set((Array.isArray(targetValues) ? targetValues : [targetValues])
    .map((value) => String(value || "").trim()).filter(Boolean)));
  if (!values.length) return false;

  await waitForPortalLocatorReady(control, 30000);
  await clickPortalElement(control).catch(() => {});
  await waitForPortalDropdownOpen(page, 10000);

  const optionLocator = [
    "mat-option",
    "[role='option']",
    ".mat-option",
    ".mat-mdc-option",
    "li[role='option']",
    ".mat-option-text",
    ".mat-mdc-option .mdc-list-item__primary-text",
    ".mat-mdc-option .mat-mdc-option-text",
    "[class*='mat-option-text']",
    "[class*='mdc-list-item__primary-text']",
  ].join(", ");

  for (const value of values) {
    const exactPattern = new RegExp(`^\\s*${escapeForRegExp(value)}\\s*$`, "i");
    const loosePattern = new RegExp(escapeForRegExp(value), "i");
    const exactOption = page.locator(optionLocator).filter({ hasText: exactPattern }).first();
    const looseOption = page.locator(optionLocator).filter({ hasText: loosePattern }).first();
    const option = await exactOption.isVisible().catch(() => false)
      ? exactOption
      : (await looseOption.isVisible().catch(() => false) ? looseOption : null);
    if (!option) continue;
    await waitForPortalLocatorReady(option, 10000);
    await clickPortalElement(option).catch(() => {});
    if (await waitForPortalControlText(control, values, 5000)) return true;
  }

  for (const value of values) {
    const optionText = page.getByText(new RegExp(`^\\s*${escapeForRegExp(value)}\\s*$`, "i")).first();
    if (await optionText.isVisible().catch(() => false)) {
      await waitForPortalLocatorReady(optionText, 10000);
      await clickPortalElement(optionText).catch(() => {});
      if (await waitForPortalControlText(control, values, 5000)) return true;
    }
  }

  for (const value of values) {
    const exactRoleOption = page.getByRole("option", { name: new RegExp(`^\\s*${escapeForRegExp(value)}\\s*$`, "i") }).first();
    if (await exactRoleOption.isVisible().catch(() => false)) {
      await waitForPortalLocatorReady(exactRoleOption, 10000);
      await clickPortalElement(exactRoleOption).catch(() => {});
      if (await waitForPortalControlText(control, values, 5000)) return true;
    }
  }

  for (let attempt = 0; attempt < 6; attempt += 1) {
    await page.keyboard.press("ArrowDown").catch(() => {});
    await page.waitForTimeout(150);
  }
  await page.keyboard.press("Enter").catch(() => {});
  if (await waitForPortalControlText(control, values, 5000)) return true;
  await page.waitForTimeout(500);
  if (await waitForPortalControlText(control, values, 5000)) return true;
  return false;
}

export async function waitForPortalControlText(control, targetValues, timeoutMs = 5000) {
  const values = Array.from(new Set((Array.isArray(targetValues) ? targetValues : [targetValues])
    .map((value) => String(value || "").trim()).filter(Boolean)));
  if (!values.length) return false;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const text = (
      ((await control.textContent().catch(() => "")) || "").trim()
      || ((await control.getAttribute("aria-label").catch(() => "")) || "").trim()
      || ((await control.getAttribute("title").catch(() => "")) || "").trim()
    ).toLowerCase();
    if (values.some((value) => text.includes(String(value).toLowerCase()))) {
      return true;
    }
    await control.page().waitForTimeout(250);
  }
  return false;
}

export async function waitForPortalLocatorReady(locator, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await locator.isVisible().catch(() => false)) {
      const disabled = await isPortalControlDisabled(locator).catch(() => false);
      if (!disabled) return true;
    }
    await locator.page().waitForFunction(() => true, null).catch(() => {});
  }
  return false;
}

export async function waitForPortalDropdownOpen(page, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  const dropdownSelectors = [
    "mat-option",
    "[role='option']",
    ".mat-option",
    ".mat-mdc-option",
    "li[role='option']",
  ];
  while (Date.now() < deadline) {
    for (const selector of dropdownSelectors) {
      const option = page.locator(selector).first();
      if (await option.isVisible().catch(() => false)) return true;
    }
    await page.waitForTimeout(200);
  }
  return false;
}

export async function closeExtraAisPortalPages(keepPage) {
  const context = keepPage.context();
  const keepUrl = keepPage.url();
  for (const candidate of context.pages()) {
    if (candidate === keepPage) continue;
    const candidateUrl = candidate.url().toLowerCase();
    if (!candidateUrl.includes("ais.insight.gov.in/complianceportal/ais")) continue;
    if (candidateUrl === keepUrl.toLowerCase()) continue;
    await candidate.close({ runBeforeUnload: true }).catch(() => {});
  }
}

export async function triggerAisPortalDocumentDownload(page, documentType) {
  const normalizedType = ensureDocumentType(documentType);
  const openerSelectors = normalizedType === "TIS"
    ? [
      "article:has-text('Taxpayer Information Summary') button:has-text('Download Summary')",
      "section:has-text('Taxpayer Information Summary') button:has-text('Download Summary')",
      "div:has-text('Taxpayer Information Summary') button:has-text('Download Summary')",
      "article:has-text('Taxpayer Information Summary') button:has-text('Download')",
      "section:has-text('Taxpayer Information Summary') button:has-text('Download')",
      "div:has-text('Taxpayer Information Summary') button:has-text('Download')",
    ]
    : [
      "article:has-text('Annual Information Statement') button:has-text('Open Dialog')",
      "section:has-text('Annual Information Statement') button:has-text('Open Dialog')",
      "div:has-text('Annual Information Statement') button:has-text('Open Dialog')",
      "article:has-text('Annual Information Statement') button:has-text('Download')",
      "section:has-text('Annual Information Statement') button:has-text('Download')",
      "div:has-text('Annual Information Statement') button:has-text('Download')",
    ];
  const textPatterns = normalizedType === "TIS"
    ? [/download.*summary/i, /taxpayer information summary/i, /\btis\b/i, /summary pdf/i, /\bpdf\b/i]
    : [/download/i, /proceed/i, /generate/i, /annual information statement/i, /\bais\b/i, /pdf/i, /save as pdf/i];
  const selectorPatterns = normalizedType === "TIS"
    ? [
      ...openerSelectors,
      "button[title*='Download Summary' i]",
      "button[aria-label*='Download Summary' i]",
      "button[title*='Download' i]",
      "button[aria-label*='Download' i]",
      "button[title*='PDF' i]",
      "button[aria-label*='PDF' i]",
    ]
    : [
      "button[title*='Download' i]",
      "button[aria-label*='Download' i]",
      "button[title*='Proceed' i]",
      "button[aria-label*='Proceed' i]",
      "button[title*='Generate' i]",
      "button[aria-label*='Generate' i]",
      "button[title*='Continue' i]",
      "button[aria-label*='Continue' i]",
      "button[title*='PDF' i]",
      "button[aria-label*='PDF' i]",
      "[role='dialog'] button:has-text('Download')",
      "[role='dialog'] button:has-text('Proceed')",
      "[role='dialog'] button:has-text('Generate')",
      "[role='dialog'] button:has-text('Continue')",
      "[role='dialog'] button:has-text('PDF')",
      ".modal button:has-text('Download')",
      ".modal button:has-text('Proceed')",
      ".modal button:has-text('Generate')",
      ".modal button:has-text('Continue')",
      ".modal button:has-text('PDF')",
      "button[title*='Annual Information Statement' i]",
      "button[aria-label*='Annual Information Statement' i]",
      "a[title*='Annual Information Statement' i]",
      "a[aria-label*='Annual Information Statement' i]",
      "button[title*='Open Dialog' i]",
      "button[aria-label*='Open Dialog' i]",
      "button[title*='Download PDF' i]",
      "button[aria-label*='Download PDF' i]",
    ];

  let downloadControl = await findPortalControl(page, textPatterns, { preferOverlay: true }).catch(() => null)
    || await findVisiblePortalLocator(page, selectorPatterns).catch(() => null)
    || await waitForVisiblePortalLocator(page, selectorPatterns, 45000);

  if (!downloadControl && normalizedType === "AIS") {
    const openerControl = await findPortalControl(page, [/open dialog/i, /annual information statement/i, /\bais\b/i], { preferOverlay: true }).catch(() => null)
      || await findVisiblePortalLocator(page, openerSelectors).catch(() => null)
      || await waitForVisiblePortalLocator(page, openerSelectors, 30000);
    if (openerControl) {
      await clickPortalElement(openerControl).catch(() => {});
      await page.waitForTimeout(1200);
      downloadControl = await findPortalControl(page, textPatterns, { preferOverlay: true }).catch(() => null)
        || await findVisiblePortalLocator(page, selectorPatterns).catch(() => null)
        || await waitForVisiblePortalLocator(page, selectorPatterns, 45000);
    }
  }

  if (!downloadControl) {
    throw new Error(`Download button was not found for ${normalizedType}.`);
  }
  return downloadControl;
}

async function saveAisFile({ payload = {}, financialYear = "", documentType = "AIS", file = {} }) {
  const scope = buildScope(payload);
  const companyId = String(payload.companyId || payload.company_id || scope.entityId || "").trim() || scope.entityId;
  const extension = String(path.extname(String(file.fileName || "")).replace(/^\./, "") || "pdf").toLowerCase();
  const storageFileName = buildAisFileName({ financialYear, documentType, extension });
  const fileId = `itxfile_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const downloadedAt = new Date().toISOString();

  const saveResult = await saveScopedFile({
    scope,
    category: "ais",
    fileName: storageFileName,
    buffer: file.buffer,
    mimeType: file.contentType || getMimeTypeByFileName(storageFileName),
    metadata: {
      fileId,
      id: fileId,
      userId: scope.userId,
      entityId: scope.entityId,
      workflowType: scope.workflowType,
      edoxUserId: scope.userId,
      companyId,
      financialYear: compactFinancialYear(financialYear),
      documentType: ensureDocumentType(documentType),
      portalUserIdMasked: maskPortalUserId(payload.portalUserId),
      originalFileName: String(file.fileName || storageFileName),
      downloadedAt,
      source: "ais_portal",
      mimeType: file.contentType || getMimeTypeByFileName(storageFileName),
    },
  });

  if (!saveResult?.success) {
    throw new Error(String(saveResult?.error || "Unable to save AIS/TIS file"));
  }

  const record = saveResult.record || {};
  return {
    fileId: String(record.fileId || fileId),
    id: String(record.fileId || fileId),
    storedFileName: String(record.storedFileName || ""),
    originalFileName: String(record.originalFileName || file.fileName || storageFileName),
    fileName: String(record.fileName || storageFileName),
    mimeType: String(record.mimeType || file.contentType || getMimeTypeByFileName(storageFileName)),
    size: Number(record.fileSize || file.buffer?.length || 0),
    downloadedAt: String(record.downloadedAt || downloadedAt),
    financialYear: String(record.financialYear || compactFinancialYear(financialYear)),
    documentType: String(record.documentType || ensureDocumentType(documentType)),
    source: String(record.source || "ais_portal"),
    companyId: String(record.companyId || companyId),
    workflowType: String(record.workflowType || scope.workflowType || "deductor"),
    portalUserIdMasked: String(record.portalUserIdMasked || maskPortalUserId(payload.portalUserId)),
    storagePath: String(record.storagePath || saveResult.storagePath || ""),
  };
}

export async function downloadAisDocumentFromPortal({
  financialYear,
  documentType,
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
  const resolvedFinancialYear = ensureFinancialYear(financialYear);
  const resolvedDocumentType = ensureDocumentType(documentType);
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

    if (await hasPortalCaptchaOrOtpChallenge(activePage)) {
      throw new Error("The official portal requested CAPTCHA/OTP before AIS/TIS export.");
    }

    await reportProgress(onProgress, "Opening AIS");
    const aisPage = await navigateToAisPortalFlow(activePage);
    diagnosticsPage = aisPage || activePage;

    await reportProgress(onProgress, "Opening AIS main page");
    const mainPage = await proceedToAisMainPage(diagnosticsPage);
    diagnosticsPage = mainPage || diagnosticsPage;

    await closeExtraAisPortalPages(diagnosticsPage).catch(() => {});

    await reportProgress(onProgress, "Selecting filters");
    diagnosticsPage = await applyAisSelectionFilters(diagnosticsPage, {
      financialYear: resolvedFinancialYear,
      documentType: resolvedDocumentType,
      portalUserId: credentials.portalUserId,
    }) || diagnosticsPage;

    await reportProgress(onProgress, "Triggering download");
    const downloadControl = await triggerAisPortalDocumentDownload(diagnosticsPage, resolvedDocumentType);
    let download = await startPortalDownload(
      diagnosticsPage,
      downloadControl,
      `${resolvedDocumentType} download`,
      resolvedDocumentType === "TIS" ? [/download/i, /summary/i, /tis/i, /pdf/i] : [/download/i, /ais/i, /pdf/i],
    );

    let file = null;
    try {
      file = await extractPortalDownloadBuffer(download, `${resolvedDocumentType}_${compactFinancialYear(resolvedFinancialYear)}`, "pdf");
    } catch {
      const fallback = await resolveDownloadFallback(activeContext, {
        timeoutMs: 20000,
        fallbackName: `${resolvedDocumentType}_${compactFinancialYear(resolvedFinancialYear)}.pdf`,
      });
      if (!fallback?.success || !fallback?.download) {
        throw new Error("AIS/TIS portal download started but file extraction failed.");
      }
      download = fallback.download;
      file = await extractPortalDownloadBuffer(download, `${resolvedDocumentType}_${compactFinancialYear(resolvedFinancialYear)}`, "pdf");
    }

    return {
      success: true,
      status: "completed",
      runId: resolvedRunId,
      financialYear: compactFinancialYear(resolvedFinancialYear),
      documentType: resolvedDocumentType,
      file: {
        buffer: file.buffer,
        fileName: file.fileName,
        contentType: file.contentType || "application/octet-stream",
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
    const diagnostics = await capturePortalDiagnostics(diagnosticsPage || activePage, `ais-export-${resolvedDocumentType}-${compactFinancialYear(resolvedFinancialYear) || "unknown"}-failed`, {
      redactions: [credentials.portalUserId, credentials.portalPassword],
      extraMeta: { runId: resolvedRunId, financialYear: resolvedFinancialYear, documentType: resolvedDocumentType },
    }).catch(() => null);

    if (ownsContext) {
      await closeBrowserContext(activeContext, { profilePath: activeProfilePath }).catch(() => {});
    }

    return {
      success: false,
      status: "failed",
      runId: resolvedRunId,
      financialYear: compactFinancialYear(resolvedFinancialYear),
      documentType: resolvedDocumentType,
      file: null,
      context: null,
      page: null,
      profilePath: "",
      ownsContext: false,
      diagnostics: diagnostics
        ? { screenshotPath: diagnostics.screenshotPath, htmlPath: diagnostics.htmlPath }
        : null,
      error: String(error?.message || error || "Unable to export AIS/TIS"),
      code: "AIS_EXPORT_FAILED",
    };
  }
}

export async function exportAisOrTis(payload = {}) {
  const resolvedFinancialYear = ensureFinancialYear(payload.financialYear);
  const resolvedDocumentType = ensureDocumentType(payload.documentType);
  const skipPortalLogin = Boolean(payload.skipPortalLogin || payload.reuseActiveSession);
  const credentials = skipPortalLogin
    ? { portalUserId: String(payload.portalUserId || "").trim(), portalPassword: "" }
    : ensureCredentials(payload.portalUserId, payload.portalPassword);
  const scope = buildScope(payload);
  const runId = String(payload.runId || randomUUID());
  const onProgress = payload.onProgress;

  let session = null;
  try {
    session = await downloadAisDocumentFromPortal({
      financialYear: resolvedFinancialYear,
      documentType: resolvedDocumentType,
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
        financialYear: compactFinancialYear(resolvedFinancialYear),
        documentType: resolvedDocumentType,
        file: null,
        diagnostics: session?.diagnostics || null,
        error: session?.error || "AIS/TIS export failed",
        code: session?.code || "AIS_EXPORT_FAILED",
      };
    }

    await reportProgress(onProgress, "Saving file", {
      financialYear: compactFinancialYear(resolvedFinancialYear),
      documentType: resolvedDocumentType,
    });
    const saved = await saveAisFile({
      payload,
      financialYear: resolvedFinancialYear,
      documentType: resolvedDocumentType,
      file: session.file,
    });
    await reportProgress(onProgress, "Saved", {
      fileId: saved.fileId,
      financialYear: saved.financialYear,
      documentType: saved.documentType,
    });

    return {
      success: true,
      status: "completed",
      runId,
      financialYear: saved.financialYear,
      documentType: saved.documentType,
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
