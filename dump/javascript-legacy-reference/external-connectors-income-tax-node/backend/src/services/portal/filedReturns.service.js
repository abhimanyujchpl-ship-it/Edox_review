import {
  PORTAL_FILED_RETURNS_URL,
} from "../../utils/constants.js";
import { capturePortalDiagnostics } from "./portalDiagnostics.service.js";
import { gotoPortalPage, waitForPortalDashboard } from "./portalNavigation.service.js";
import {
  clickPortalElement,
  dismissPortalInterruptions,
  findVisiblePortalLocator,
  isPortalControlDisabled,
  waitForVisiblePortalLocator,
  handlePortalPopup,
  showClickMarker,
} from "./portalLogin.service.js";

const FILED_RETURNS_MAX_PAGES = 100;
const FILED_RETURNS_PAGE_TIMEOUT_MS = 180000;

function buildPortalFlowError(code, message) {
  const error = new Error(String(message || "Portal flow error"));
  error.code = String(code || "PORTAL_FLOW_ERROR");
  return error;
}

async function emitPortalStep(options = {}, step, details = {}) {
  if (typeof options?.onProgress !== "function") return;
  await Promise.resolve(options.onProgress({
    at: new Date().toISOString(),
    step,
    ...details,
  })).catch(() => {});
}

function parseAssessmentYearStart(value) {
  const match = String(value || "").match(/\b(20\d{2})\s*-\s*\d{2}\b/);
  return match ? Number(match[1]) : null;
}

function parseAssessmentYearEndShort(value) {
  const match = String(value || "").match(/\b20\d{2}\s*-\s*(\d{2})\b/);
  return match ? match[1] : null;
}

function escapeForRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const preferHeader = Boolean(options.preferHeader);
  const preferOverlay = Boolean(options.preferOverlay);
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
  const optional = Boolean(options.optional);
  const control = await findPortalControl(page, patterns, options);
  if (!control) {
    if (optional) return false;
    throw new Error(`Unable to find portal control for: ${patterns.map(String).join(", ")}`);
  }
  await showClickMarker(page, control, String(options.label || "Click")).catch(() => {});
  await clickPortalElement(control);
  return true;
}

async function hoverPortalControl(page, patterns, options = {}) {
  const optional = Boolean(options.optional);
  const control = await findPortalControl(page, patterns, options);
  if (!control) {
    if (optional) return null;
    throw new Error(`Unable to find portal control for: ${patterns.map(String).join(", ")}`);
  }
  await control.scrollIntoViewIfNeeded().catch(() => {});
  await showClickMarker(page, control, String(options.label || "Hover")).catch(() => {});
  await control.hover({ timeout: 10000 }).catch(async () => {
    await control.focus().catch(() => {});
  });
  return control;
}

async function isOnFiledReturnsPage(page) {
  const url = page.url().toLowerCase();
  const bodyText = ((await page.textContent("body").catch(() => "")) || "").toLowerCase();
  return (
    url.includes("filed-returns")
    || bodyText.includes("view filed returns")
    || bodyText.includes("acknowledgement")
    || bodyText.includes("itr-v")
  );
}

async function waitForManualFiledReturnsNavigation(page) {
  const deadline = Date.now() + FILED_RETURNS_PAGE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    if (await isOnFiledReturnsPage(page)) {
      await page.waitForLoadState("domcontentloaded", { timeout: 120000 }).catch(() => {});
      await waitForViewFiledReturnsHeader(page).catch(() => {});
      await waitForFiledReturnsTable(page).catch(() => {});
      return;
    }
    await page.waitForTimeout(700);
  }

  throw buildPortalFlowError("PORTAL_NAVIGATION_FAILED", "Portal login succeeded, but View Filed Returns did not open automatically.");
}

export async function navigateToFiledReturns(page, options = {}) {
  await waitForPortalDashboard(page, 120000);
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);

  const openedDirectly = await openFiledReturnsDirectly(page);
  if (openedDirectly) {
    return;
  }

  await emitPortalStep(options, "opening_efile_menu");
  await hoverPortalControl(page, [
    /^e-file$/i,
    /e-file/i,
    /e file/i,
  ], { preferHeader: true, label: "e-File" });
  await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('Income Tax Returns')",
    "[role='menuitem']:has-text('Income Tax Returns')",
    "button:has-text('Income Tax Returns')",
  ], 20000).catch(() => null);

  await emitPortalStep(options, "opening_income_tax_returns_menu");
  await hoverPortalControl(page, [/income tax returns/i, /tax returns/i], {
    preferOverlay: true,
    label: "Income Tax Returns",
  });
  await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('View Filed Forms')",
    "button[mat-menu-item]:has-text('View Filed Returns')",
    "[role='menuitem']:has-text('View Filed Forms')",
    "[role='menuitem']:has-text('View Filed Returns')",
  ], 20000).catch(() => null);

  await emitPortalStep(options, "opening_view_filed_forms");
  const clickedViewFiled = await clickPortalControl(page, [
    /view filed forms/i,
    /view filed returns/i,
  ], { label: "View Filed Forms" }).catch(() => false);

  if (!clickedViewFiled) {
    throw buildPortalFlowError("VIEW_FILED_FORMS_MENU_NOT_FOUND", "View Filed Forms/View Filed Returns menu option was not available.");
  }

  await page.waitForLoadState("domcontentloaded", { timeout: 120000 }).catch(() => {});
  await handlePortalPopup(page);
  await waitForViewFiledReturnsHeader(page);
  await waitForFiledReturnsTable(page);

  if (!await isOnFiledReturnsPage(page)) {
    await waitForManualFiledReturnsNavigation(page);
  }
}

export async function openFiledReturnsDirectly(page) {
  await gotoPortalPage(page, PORTAL_FILED_RETURNS_URL).catch(() => {});
  await page.waitForLoadState("domcontentloaded", { timeout: 120000 }).catch(() => {});
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);
  await waitForViewFiledReturnsHeader(page, 12000).catch(() => {});

  const tableReady = await waitForFiledReturnsTable(page, 12000);
  if (tableReady && await isOnFiledReturnsPage(page)) {
    return true;
  }
  return false;
}

export async function waitForViewFiledReturnsHeader(page, timeoutMs = 90000) {
  return waitForVisiblePortalLocator(page, [
    "text=View Filed Returns",
    "text=View Filed Forms",
    "div:has-text('View Filed Returns')",
    "div:has-text('View Filed Forms')",
    "span:has-text('View Filed Returns')",
    "span:has-text('View Filed Forms')",
    "h1:has-text('View Filed Returns')",
    "h2:has-text('View Filed Returns')",
    "h3:has-text('View Filed Returns')",
    "h1:has-text('View Filed Forms')",
    "h2:has-text('View Filed Forms')",
    "h3:has-text('View Filed Forms')",
  ], Math.max(1000, Number(timeoutMs || 90000)));
}

export async function waitForFiledReturnsTable(page, timeoutMs = 90000) {
  await handlePortalPopup(page);
  const resultSurface = await waitForVisiblePortalLocator(page, [
    "section.paddingStyle",
    "mat-card.contextBox",
    ".mat-mdc-card.contextBox",
    ".contextBox",
    "table tr",
    "mat-paginator",
    "#paginator",
  ], Math.max(1000, Number(timeoutMs || 90000)));
  return Boolean(resultSurface);
}

export async function prepareFiledReturnsSearch(page) {
  await waitForFiledReturnsTable(page);
  await optimizeFiledReturnsPageSize(page).catch(() => false);
  await loadAllVisibleFiledReturnRecords(page).catch(() => false);
  await goToFiledReturnsPage(page, 1).catch(() => false);
}

export async function applyAssessmentYearFilter(page, assessmentYear, options = {}) {
  const yearVariants = buildAssessmentYearVariants(assessmentYear);
  await emitPortalStep(options, "reading_filed_returns", { assessmentYear });
  const quickRow = await findFiledReturnRow(page, yearVariants).catch(() => null);
  if (quickRow) {
    return quickRow;
  }
  await prepareFiledReturnsSearch(page);
  const tableRow = await findFiledReturnRow(page, yearVariants);
  if (tableRow) {
    return tableRow;
  }

  const primaryYearLabel = yearVariants[0];
  const compactYearLabel = yearVariants[1];

  const selectLocator = page.locator("select").filter({ has: page.locator(`option:text-is("${compactYearLabel}")`) }).first();
  if (await selectLocator.isVisible().catch(() => false)) {
    await selectLocator.selectOption({ label: compactYearLabel }).catch(async () => {
      await selectLocator.selectOption({ label: primaryYearLabel }).catch(() => {});
    });
    await page.waitForTimeout(1500);
    const selectedRow = await findFiledReturnRow(page, yearVariants);
    if (selectedRow) {
      return selectedRow;
    }
  }

  const combobox = page.locator('[role="combobox"], mat-select, input[placeholder*="Assessment Year"], input[aria-label*="Assessment Year"]').first();
  if (await combobox.isVisible().catch(() => false)) {
    await combobox.click().catch(() => {});
    for (const variant of yearVariants) {
      const option = page.locator("mat-option, [role='option'], li, div").filter({ hasText: variant }).first();
      if (await option.isVisible().catch(() => false)) {
        await option.click().catch(() => {});
        await page.waitForTimeout(1500);
        const comboboxRow = await findFiledReturnRow(page, yearVariants);
        if (comboboxRow) {
          return comboboxRow;
        }
      }
    }
  }

  const yearRow = page.locator(`text=${compactYearLabel}`).first();
  if (await yearRow.isVisible().catch(() => false)) {
    await yearRow.click().catch(() => {});
    await page.waitForTimeout(1000);
  }

  const totalPages = Math.max(1, Math.min(FILED_RETURNS_MAX_PAGES, await getFiledReturnsTotalPages(page)));
  const fallbackRow = await searchFiledReturnRowAcrossPages(page, yearVariants, totalPages);
  if (!fallbackRow) {
    const details = await capturePortalDiagnostics(page, `view-filed-returns-${compactYearLabel.replace(/[^\d-]/g, "")}-not-found`);
    throw buildPortalFlowError(
      "ASSESSMENT_YEAR_NOT_FOUND",
      `No record found for assessment year ${compactYearLabel} after searching View Filed Returns across ${totalPages} page${totalPages === 1 ? "" : "s"}. Debug screenshot saved at ${details.screenshotPath}.`
    );
  }

  return fallbackRow;
}

export function buildAssessmentYearVariants(assessmentYear) {
  const compactYear = String(assessmentYear || "")
    .replace(/^A\.Y\.\s*/i, "")
    .trim();

  const parsedYear = parseAssessmentYearStart(compactYear);
  const endYearShort = parseAssessmentYearEndShort(compactYear);
  const escapedCompactYear = escapeForRegExp(compactYear);
  const exactPatterns = [];

  if (parsedYear !== null && endYearShort !== null) {
    exactPatterns.push(new RegExp(`\\ba\\.?\\s*y\\.?\\s*${parsedYear}\\s*-\\s*${endYearShort}\\b`, "i"));
    exactPatterns.push(new RegExp(`\\b${parsedYear}\\s*-\\s*${endYearShort}\\b`, "i"));
  } else if (escapedCompactYear) {
    exactPatterns.push(new RegExp(`\\b${escapedCompactYear}\\b`, "i"));
  }

  return [
    `A.Y. ${compactYear}`,
    compactYear,
    `AY ${compactYear}`,
    `A.Y.${compactYear}`,
    compactYear.replace(/\s+/g, ""),
    ...exactPatterns,
  ];
}

export async function findFiledReturnRow(page, yearVariants) {
  await waitForFiledReturnsTable(page);
  await handlePortalPopup(page);

  const compactYearToken = yearVariants
    .map((item) => (typeof item === "string" ? item : ""))
    .map((item) => item.match(/\b20\d{2}\s*-\s*\d{2}\b/)?.[0] || "")
    .find(Boolean);
  if (compactYearToken) {
    const escapedToken = escapeForRegExp(compactYearToken).replace("\\-", "\\s*-\\s*");
    const fastCard = page
      .locator("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox")
      .filter({ hasText: new RegExp(`\\b${escapedToken}\\b`, "i") })
      .first();
    if (await fastCard.isVisible().catch(() => false)) {
      await fastCard.scrollIntoViewIfNeeded().catch(() => {});
      return fastCard;
    }
  }

  const rowLocators = [
    page.locator("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox"),
    page.locator("table tr"),
    page.locator("section > div"),
  ];

  for (const locator of rowLocators) {
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const row = locator.nth(index);
      if (!await row.isVisible().catch(() => false)) continue;
      const text = ((await row.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
      if (matchesAssessmentYear(text, yearVariants)) {
        await row.scrollIntoViewIfNeeded().catch(() => {});
        return row;
      }
    }
  }
  return null;
}

export async function searchFiledReturnRowAcrossPages(page, yearVariants, totalPages = null) {
  await prepareFiledReturnsSearch(page);
  const resolvedTotalPages = Math.max(1, Math.min(FILED_RETURNS_MAX_PAGES, totalPages || await getFiledReturnsTotalPages(page)));
  let scannedPages = 0;
  while (scannedPages < resolvedTotalPages) {
    await loadAllVisibleFiledReturnRecords(page, { yearVariants }).catch(() => false);
    let row = await findFiledReturnRow(page, yearVariants);
    if (row) return row;

    let currentState = await getFiledReturnsStateSignature(page);
    while (await expandFiledReturnsResults(page, currentState)) {
      row = await findFiledReturnRow(page, yearVariants);
      if (row) return row;
      currentState = await getFiledReturnsStateSignature(page);
    }

    scannedPages += 1;
    if (scannedPages >= resolvedTotalPages) {
      break;
    }
    const currentPageNumber = await getFiledReturnsCurrentPageNumber(page);
    const nextControl = await findNextPageControl(page);
    if (!nextControl || await isEffectivelyDisabledPagerControl(nextControl)) {
      break;
    }
    const movedNext = await advanceFiledReturnsPagination(page, currentState, currentPageNumber, currentPageNumber + 1);
    if (!movedNext) {
      break;
    }
  }
  return null;
}

export function buildBidirectionalPageSearchOrder(totalPages) {
  const order = [];
  const resolvedTotal = Math.max(1, Number(totalPages || 1));
  for (let pageNumber = 1; pageNumber <= resolvedTotal; pageNumber += 1) {
    order.push(pageNumber);
  }
  return order;
}

export async function getFiledReturnsTotalPages(page) {
  const pageMatch = await readFiledReturnsPagination(page);
  if (!pageMatch) {
    return FILED_RETURNS_MAX_PAGES;
  }
  return Number(pageMatch.totalPages) || FILED_RETURNS_MAX_PAGES;
}

async function findWorkingFiledReturnsPagerControl(page, selectors) {
  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      if (await candidate.isVisible().catch(() => false)) {
        return candidate;
      }
    }
  }
  return null;
}

async function isEffectivelyDisabledPagerControl(locator) {
  if (!locator) return true;
  if (await isPortalControlDisabled(locator).catch(() => false)) {
    return true;
  }
  const ariaDisabled = String(await locator.getAttribute("aria-disabled").catch(() => "") || "").toLowerCase();
  if (ariaDisabled === "true") {
    return true;
  }
  const src = String(await locator.getAttribute("src").catch(() => "") || "").toLowerCase();
  if (src.includes("disable")) {
    return true;
  }
  const className = String(await locator.getAttribute("class").catch(() => "") || "").toLowerCase();
  if (className.includes("disabled")) {
    return true;
  }
  return false;
}

export async function goToFiledReturnsPage(page, targetPageNumber) {
  await handlePortalPopup(page);
  await dismissPortalInterruptions(page);

  const currentPageNumber = await getFiledReturnsCurrentPageNumber(page);
  if (currentPageNumber === targetPageNumber) {
    return true;
  }

  const currentState = await getFiledReturnsStateSignature(page);
  const pageControl = await findFiledReturnsPageControl(page, targetPageNumber);
  if (pageControl && !await isEffectivelyDisabledPagerControl(pageControl)) {
    await showClickMarker(page, pageControl, "Page").catch(() => {});
    await clickPortalElement(pageControl);
    if (
      await waitForFiledReturnsPageChange(page, currentState, currentPageNumber, targetPageNumber)
      && (await getFiledReturnsCurrentPageNumber(page)) === targetPageNumber
    ) {
      return true;
    }
  }

  const totalPages = Math.max(1, Math.min(FILED_RETURNS_MAX_PAGES, await getFiledReturnsTotalPages(page)));
  if (targetPageNumber <= 1) {
    return navigateFiledReturnsToFirstPage(page, currentState, currentPageNumber);
  }
  if (targetPageNumber >= totalPages) {
    return navigateFiledReturnsToLastPage(page, currentState, currentPageNumber, totalPages);
  }
  return advanceFiledReturnsPagination(page, currentState, currentPageNumber, targetPageNumber);
}

export async function optimizeFiledReturnsPageSize(page) {
  const selector = await findVisiblePortalLocator(page, [
    "select[aria-label*='items per page' i]",
    "select[aria-label*='records per page' i]",
    "mat-select[aria-label*='items per page' i]",
  ]);
  if (!selector) return false;

  if (await selector.evaluate((element) => element.tagName.toLowerCase() === "select").catch(() => false)) {
    const values = await selector.locator("option").evaluateAll((options) => options.map((opt) => Number(opt.value || opt.textContent || 0))).catch(() => []);
    const best = values.filter(Number.isFinite).sort((a, b) => b - a)[0];
    if (best) {
      await selector.selectOption(String(best)).catch(() => {});
      await page.waitForTimeout(1200);
      return true;
    }
  }

  await selector.click().catch(() => {});
  const options = page.locator("mat-option, [role='option']");
  const count = await options.count().catch(() => 0);
  let bestOption = null;
  let bestValue = 0;

  for (let index = 0; index < count; index += 1) {
    const candidate = options.nth(index);
    if (!await candidate.isVisible().catch(() => false)) continue;
    const text = ((await candidate.textContent().catch(() => "")) || "").replace(/[^\d]/g, "");
    const numericValue = Number(text);
    if (!Number.isFinite(numericValue) || numericValue <= bestValue) continue;
    bestValue = numericValue;
    bestOption = candidate;
  }

  if (!bestOption) {
    await page.keyboard.press("Escape").catch(() => {});
    return false;
  }

  const currentState = await getFiledReturnsStateSignature(page);
  await clickPortalElement(bestOption);
  await waitForFiledReturnsStateChange(page, currentState, 5000).catch(() => false);
  return true;
}

export async function loadAllVisibleFiledReturnRecords(page, options = {}) {
  const yearVariants = Array.isArray(options.yearVariants) ? options.yearVariants : [];
  await expandGlobalViewMoreUntilStable(page, { maxAttempts: 10 }).catch(() => false);
  let lastHeight = await page.evaluate(() => document.body.scrollHeight).catch(() => 0);

  for (let attempt = 0; attempt < 8; attempt += 1) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);

    if (yearVariants.length > 0) {
      const existingRow = await findFiledReturnRow(page, yearVariants);
      if (existingRow) {
        return true;
      }
    }

    const previousState = await getFiledReturnsStateSignature(page);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
    await page.waitForTimeout(450);
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);

    const expanded = await expandFiledReturnsResults(page, previousState).catch(() => false);
    const newHeight = await page.evaluate(() => document.body.scrollHeight).catch(() => lastHeight);
    const nextState = await getFiledReturnsStateSignature(page);
    if (!expanded && newHeight === lastHeight && nextState === previousState) {
      break;
    }
    lastHeight = newHeight;
  }
  return false;
}

export async function findFiledReturnsPageControl(page, targetPageNumber) {
  const pageText = String(targetPageNumber);
  const candidates = page.locator("button, a, [role='button'], [role='link'], li, span, div");
  const count = await candidates.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const candidate = candidates.nth(index);
    if (!await candidate.isVisible().catch(() => false)) continue;
    const text = ((await candidate.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (text !== pageText) continue;

    const isPaginationControl = await candidate.evaluate((element) => {
      const attrs = [
        element.getAttribute("class"),
        element.getAttribute("id"),
        element.getAttribute("aria-label"),
        element.getAttribute("title"),
      ].filter(Boolean).join(" ").toLowerCase();
      const paginationAncestor = element.closest("[class*='page' i], [class*='pagination' i], [aria-label*='page' i], nav, ul");
      return attrs.includes("page") || attrs.includes("pagination") || Boolean(paginationAncestor);
    }).catch(() => false);

    if (!isPaginationControl) continue;
    return candidate;
  }
  return null;
}

export async function navigateFiledReturnsToFirstPage(page, previousState, previousPageNumber) {
  const firstControl = await findWorkingFiledReturnsPagerControl(page, [
    "img[alt='first page']",
    "img[alt*='first page' i]",
    "button[aria-label='First page']",
    "button[aria-label*='first page' i]",
    ".mat-mdc-paginator-navigation-first",
  ]);

  if (!firstControl || await isEffectivelyDisabledPagerControl(firstControl)) {
    return (previousPageNumber || 1) === 1;
  }

  await showClickMarker(page, firstControl, "First Page").catch(() => {});
  await clickPortalElement(firstControl);
  return (
    await waitForFiledReturnsPageChange(page, previousState, previousPageNumber, 1)
    && (await getFiledReturnsCurrentPageNumber(page)) === 1
  );
}

export async function navigateFiledReturnsToLastPage(page, previousState, previousPageNumber, lastPageNumber) {
  const lastControl = await findWorkingFiledReturnsPagerControl(page, [
    "img[alt='last page']",
    "img[alt*='last page' i]",
    "button[aria-label='Last page']",
    "button[aria-label*='last page' i]",
    ".mat-mdc-paginator-navigation-last",
  ]);

  if (!lastControl || await isEffectivelyDisabledPagerControl(lastControl)) {
    return previousPageNumber === lastPageNumber;
  }

  await showClickMarker(page, lastControl, "Last Page").catch(() => {});
  await clickPortalElement(lastControl);
  return (
    await waitForFiledReturnsPageChange(page, previousState, previousPageNumber, lastPageNumber)
    && (await getFiledReturnsCurrentPageNumber(page)) === lastPageNumber
  );
}

export async function expandFiledReturnsResults(page, previousState) {
  const control = await findVisiblePortalLocator(page, [
    "button.largeButton.secondaryButton:has-text('View more')",
    "button.largeButton.secondaryButton:has-text('View More')",
    "button.largeButton.secondaryButton.largeButtonGap.background1:has-text('View more')",
    "section.paddingStyle > div button.largeButton.secondaryButton:has-text('View more')",
  ]);

  if (!control || await isEffectivelyDisabledPagerControl(control)) {
    return false;
  }

  await showClickMarker(page, control, "View More").catch(() => {});
  await clickPortalElement(control);
  return waitForFiledReturnsStateChange(page, previousState, 2500);
}

export async function countVisibleFiledReturnCards(page) {
  return page.locator("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox").count().catch(() => 0);
}

export async function expandGlobalViewMoreUntilStable(page, options = {}) {
  const maxAttempts = Math.max(1, Number(options.maxAttempts || 10));
  let attempt = 0;
  while (attempt < maxAttempts) {
    const beforeCount = await countVisibleFiledReturnCards(page);
    const previousState = await getFiledReturnsStateSignature(page);
    const expanded = await expandFiledReturnsResults(page, previousState);
    if (!expanded) {
      return false;
    }
    await page.waitForTimeout(500);
    const afterCount = await countVisibleFiledReturnCards(page);
    if (afterCount <= beforeCount) {
      return true;
    }
    attempt += 1;
  }
  return true;
}

async function findNextPageControl(page) {
  return findVisiblePortalLocator(page, [
    "img[alt='next page']",
    "img[alt*='next page' i]",
    "button:has-text('Next')",
    "a:has-text('Next')",
    "[role='button']:has-text('Next')",
    "[aria-label*='next' i]",
    "[title*='next' i]",
  ]);
}

export async function advanceFiledReturnsPagination(page, previousState, previousPageNumber = null, targetPageNumber = null) {
  const sequentialNextPage = (
    Number(previousPageNumber || 0) > 0
    && Number(targetPageNumber || 0) === (Number(previousPageNumber || 0) + 1)
  );
  if (targetPageNumber && !sequentialNextPage) {
    const directPageControl = await findVisiblePortalLocator(page, [
      `button:text-is('${targetPageNumber}')`,
      `a:text-is('${targetPageNumber}')`,
      `[role='button']:text-is('${targetPageNumber}')`,
      `[role='link']:text-is('${targetPageNumber}')`,
      `img[alt='page ${targetPageNumber}']`,
    ]);

    if (directPageControl && !await isEffectivelyDisabledPagerControl(directPageControl)) {
      await showClickMarker(page, directPageControl, "Page").catch(() => {});
      await clickPortalElement(directPageControl);
      if (await waitForFiledReturnsPageChange(page, previousState, previousPageNumber, targetPageNumber)) {
        return true;
      }
    }
  }

  const nextControl = await findNextPageControl(page);

  if (nextControl && !await isEffectivelyDisabledPagerControl(nextControl)) {
    await showClickMarker(page, nextControl, "Next Page").catch(() => {});
    await clickPortalElement(nextControl);
    if (await waitForFiledReturnsPageChange(page, previousState, previousPageNumber, targetPageNumber || ((previousPageNumber || 1) + 1))) {
      return true;
    }
  }

  return false;
}

export async function readFiledReturnsPagination(page) {
  const paginationFragments = await page.locator(
    ".margin6, .mat-mdc-paginator-range-actions, .marginpag, #paginator, mat-paginator"
  ).evaluateAll((nodes) => {
    return nodes
      .filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const style = window.getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
      })
      .map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }).catch(() => []);

  for (const text of [...paginationFragments].reverse()) {
    const match = text.match(/(\d+)\s+of\s+(\d+)\s+pages/i);
    if (match) {
      return {
        currentPage: Number(match[1]) || 1,
        totalPages: Number(match[2]) || FILED_RETURNS_MAX_PAGES,
      };
    }
  }

  const bodyText = ((await page.textContent("body").catch(() => "")) || "").replace(/\s+/g, " ");
  const bodyMatch = bodyText.match(/(\d+)\s+of\s+(\d+)\s+pages/i);
  if (!bodyMatch) {
    return null;
  }

  return {
    currentPage: Number(bodyMatch[1]) || 1,
    totalPages: Number(bodyMatch[2]) || FILED_RETURNS_MAX_PAGES,
  };
}

export async function getFiledReturnsCurrentPageNumber(page) {
  const pagination = await readFiledReturnsPagination(page);
  return pagination ? pagination.currentPage : 1;
}

export async function waitForFiledReturnsPageChange(page, previousState, previousPageNumber, expectedPageNumber, timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    await page.waitForLoadState("domcontentloaded", { timeout: 2000 }).catch(() => {});

    const currentPageNumber = await getFiledReturnsCurrentPageNumber(page);
    if (expectedPageNumber && currentPageNumber === expectedPageNumber) {
      await waitForFiledReturnsTable(page);
      return true;
    }
    if (previousPageNumber && currentPageNumber && currentPageNumber !== previousPageNumber) {
      await waitForFiledReturnsTable(page);
      return true;
    }

    const nextState = await getFiledReturnsStateSignature(page);
    if (!expectedPageNumber && !previousPageNumber && nextState !== previousState) {
      await waitForFiledReturnsTable(page);
      return true;
    }

    await page.waitForTimeout(600);
  }
  return false;
}

export async function getFiledReturnsStateSignature(page) {
  const focusedFragments = await page.locator(
    "mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox, .mat-mdc-paginator-range-label, #paginator, .margin6"
  ).evaluateAll((nodes) => {
    return nodes
      .filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const style = window.getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
      })
      .map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 20);
  }).catch(() => []);

  if (focusedFragments.length > 0) {
    return `${page.url()}::${focusedFragments.join("||").slice(0, 4000)}`;
  }

  const bodyText = ((await page.textContent("body").catch(() => "")) || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return `${page.url()}::${bodyText.length}::${bodyText.slice(0, 1800)}::${bodyText.slice(-1800)}`;
}

export async function waitForFiledReturnsStateChange(page, previousState, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    await page.waitForLoadState("domcontentloaded", { timeout: 2000 }).catch(() => {});

    const nextState = await getFiledReturnsStateSignature(page);
    if (nextState !== previousState) {
      await waitForFiledReturnsTable(page);
      return true;
    }
    await page.waitForTimeout(600);
  }
  return false;
}

export async function getVisibleFiledReturnStartYears(page) {
  const texts = await page.locator("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox, table tr").evaluateAll((nodes) => {
    return nodes
      .filter((node) => {
        if (!(node instanceof HTMLElement)) return false;
        const style = window.getComputedStyle(node);
        return style.display !== "none" && style.visibility !== "hidden" && node.getClientRects().length > 0;
      })
      .map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
  }).catch(() => []);

  const years = new Set();
  for (const text of texts) {
    const matches = text.match(/\b(20\d{2})-\d{2}\b/g) || [];
    for (const match of matches) {
      const startYear = extractAssessmentYearStart(match);
      if (startYear !== null) {
        years.add(startYear);
      }
    }
  }
  return Array.from(years.values()).sort((left, right) => right - left);
}

export async function collectFiledReturnsAssessmentYearsFromAllPages(page, options = {}) {
  await waitForFiledReturnsTable(page);
  await goToFiledReturnsPage(page, 1).catch(() => false);

  const maxPages = Math.max(1, Math.min(FILED_RETURNS_MAX_PAGES, Number(options.maxPages || FILED_RETURNS_MAX_PAGES)));
  const discoveredYears = new Set();
  let resolvedTotalPages = Math.max(1, Math.min(maxPages, await getFiledReturnsTotalPages(page)));
  let scannedPages = 0;

  while (scannedPages < resolvedTotalPages) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    await loadAllVisibleFiledReturnRecords(page).catch(() => false);

    const pageNumber = await getFiledReturnsCurrentPageNumber(page);
    const visibleYears = await page.evaluate(() => {
      const normalize = (value) => String(value || "")
        .replace(/\u00a0/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      const isVisible = (node) => {
        if (!(node instanceof HTMLElement)) return false;
        const style = window.getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
          return false;
        }
        return node.getClientRects().length > 0;
      };
      const addYearsFromText = (collector, text) => {
        const normalized = normalize(text);
        if (!normalized) return;
        const matches = normalized.match(/\b(20\d{2})\s*-\s*(\d{2})\b/g) || [];
        for (const match of matches) {
          const parts = String(match).match(/(20\d{2})\s*-\s*(\d{2})/);
          if (!parts) continue;
          collector.add(`A.Y. ${parts[1]}-${parts[2]}`);
        }
      };

      const sectionRoots = Array.from(document.querySelectorAll("section.paddingStyle"));
      const roots = sectionRoots.length > 0 ? sectionRoots : [document.body];
      const labels = new Set();

      for (const root of roots) {
        if (!(root instanceof HTMLElement) || !isVisible(root)) continue;
        const headingNodes = Array.from(root.querySelectorAll("mat-label.contentHeadingText, .contentHeadingText"));
        for (const node of headingNodes) {
          if (!isVisible(node)) continue;
          addYearsFromText(labels, node.textContent || "");
        }

        // Fallback scan within section for cases where heading label markup changes.
        const cardNodes = Array.from(root.querySelectorAll("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox"));
        for (const node of cardNodes) {
          if (!isVisible(node)) continue;
          addYearsFromText(labels, node.textContent || "");
        }
      }

      return Array.from(labels.values());
    }).catch(() => []);

    for (const year of visibleYears) {
      const match = String(year || "").match(/(20\d{2})\s*-\s*(\d{2})/);
      if (!match) continue;
      discoveredYears.add(`A.Y. ${match[1]}-${match[2]}`);
    }

    if (typeof options.onPageScan === "function") {
      await Promise.resolve(options.onPageScan({
        pageNumber: Number(pageNumber || 1),
        totalPages: Number(resolvedTotalPages || 1),
        years: [...visibleYears],
      })).catch(() => {});
    }

    scannedPages += 1;
    if (scannedPages >= resolvedTotalPages) {
      break;
    }

    const previousState = await getFiledReturnsStateSignature(page);
    const movedNext = await advanceFiledReturnsPagination(page, previousState, pageNumber, Number(pageNumber || 1) + 1);
    if (!movedNext) {
      break;
    }
    resolvedTotalPages = Math.max(1, Math.min(maxPages, await getFiledReturnsTotalPages(page)));
  }

  return [...discoveredYears].sort((left, right) => {
    const leftYear = extractAssessmentYearStart(left) ?? 0;
    const rightYear = extractAssessmentYearStart(right) ?? 0;
    return rightYear - leftYear;
  });
}

export function extractAssessmentYearStart(value) {
  const match = String(value || "").match(/\b(20\d{2})-\d{2}\b/);
  return match ? Number(match[1]) : null;
}

export function matchesAssessmentYear(text, yearVariants) {
  const normalizedText = String(text || "").replace(/\s+/g, " ").trim().toLowerCase();
  return yearVariants.some((variant) => {
    if (variant instanceof RegExp) {
      return variant.test(normalizedText);
    }
    return normalizedText.includes(String(variant).toLowerCase());
  });
}

export async function findPortalCardContainer(locator) {
  const candidates = [
    "xpath=ancestor-or-self::mat-card[contains(@class,'contextBox')][1]",
    "xpath=ancestor-or-self::*[contains(@class,'contextBox')][1]",
    "xpath=ancestor-or-self::div[contains(@class,'card') or contains(@class,'row') or contains(@class,'panel')][1]",
  ];
  for (const selector of candidates) {
    const card = locator.locator(selector).first();
    if (await card.isVisible().catch(() => false)) {
      return card;
    }
  }
  return locator;
}

export async function extractFieldFromCard(card, labelText = "") {
  if (!card) return "";
  const targetLabel = String(labelText || "").trim();
  if (!targetLabel) return "";
  return card.evaluate((element, labelTextArg) => {
    const normalize = (value) => String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const canonical = (value) => normalize(value).replace(/[:\s]/g, "").toLowerCase();
    const target = canonical(labelTextArg);
    if (!target) return "";

    const candidates = Array.from(element.querySelectorAll(".topValueBox, .valueBox, div"));
    for (const candidate of candidates) {
      const labelNode = candidate.querySelector(".rightsideLabel");
      if (!labelNode) continue;
      const labelToken = canonical(labelNode.textContent || "");
      if (!labelToken || !labelToken.includes(target)) continue;

      const valueNode = candidate.querySelector(".fieldVal");
      const valueText = normalize(valueNode?.textContent || "");
      if (valueText) return valueText;

      const siblingText = normalize(labelNode.nextElementSibling?.textContent || "");
      if (siblingText) return siblingText;
    }
    return "";
  }, targetLabel).catch(() => "");
}

export async function extractFiledReturnCardDetails(card, assessmentYear = "") {
  if (!card) {
    return {
      assessmentYearDisplay: "",
      assessmentYear: String(assessmentYear || "").trim(),
      assessmentYearNormalized: String(assessmentYear || "").trim(),
      filingType: null,
      latestStatus: null,
      latestStatusDate: null,
      acknowledgementNo: null,
      filingDate: null,
      itrType: null,
      filedBy: null,
      filingSection: null,
      statusHistory: [],
    };
  }
  const extracted = await card.evaluate((element) => {
    const normalize = (value) => String(value || "")
      .replace(/\u00a0/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const canonical = (value) => normalize(value).replace(/[:\s]/g, "").toLowerCase();
    const readText = (selector) => {
      const node = element.querySelector(selector);
      return normalize(node?.textContent || "");
    };

    const extractFieldByLabel = (labelText) => {
      const target = canonical(labelText);
      if (!target) return "";
      const containers = Array.from(element.querySelectorAll(".topValueBox, .valueBox, div"));
      for (const container of containers) {
        const labelNode = container.querySelector(".rightsideLabel");
        if (!labelNode) continue;
        const labelToken = canonical(labelNode.textContent || "");
        if (!labelToken || !labelToken.includes(target)) continue;
        const valueNode = container.querySelector(".fieldVal");
        const valueText = normalize(valueNode?.textContent || "");
        if (valueText) return valueText;
        const siblingText = normalize(labelNode.nextElementSibling?.textContent || "");
        if (siblingText) return siblingText;
      }
      return "";
    };

    const headingText = readText("mat-label.contentHeadingText");
    const headingMatch = headingText.match(/\b(20\d{2})\s*-\s*(\d{2})\b/);
    const extractedYear = headingMatch ? `${headingMatch[1]}-${headingMatch[2]}` : "";
    const displayYear = headingMatch ? `A.Y.  ${headingMatch[1]}-${headingMatch[2]}` : headingText;

    const leftLabels = Array.from(element.querySelectorAll("mat-label.contentLabel, mat-label.leftSideVal"));
    let filingType = "";
    for (let index = 0; index < leftLabels.length; index += 1) {
      const text = normalize(leftLabels[index]?.textContent || "");
      if (!text) continue;
      if (/filing type/i.test(text)) {
        const next = normalize(leftLabels[index + 1]?.textContent || "");
        filingType = next || filingType;
      } else if (!filingType && !/filing type/i.test(text) && /original|revised/i.test(text)) {
        filingType = text;
      }
    }

    const statusNodes = Array.from(element.querySelectorAll(".matStepStatus, .mat-step .matStepStatus"));
    const dateNodes = Array.from(element.querySelectorAll(".matStepDate, .mat-step .matStepDate"));
    const statusHistory = [];
    for (let index = 0; index < statusNodes.length; index += 1) {
      const statusText = normalize(statusNodes[index]?.textContent || "");
      const dateText = normalize(dateNodes[index]?.textContent || "");
      if (!statusText && !dateText) continue;
      statusHistory.push({
        status: statusText || "",
        date: dateText || "",
        order: index + 1,
      });
    }

    const latestStatus = String(statusHistory[0]?.status || "").trim() || extractFieldByLabel("Latest Status");
    const latestStatusDate = String(statusHistory[0]?.date || "").trim() || extractFieldByLabel("Status Date");

    return {
      assessmentYearDisplay: displayYear,
      assessmentYear: extractedYear,
      filingType,
      itrType: extractFieldByLabel("ITR"),
      acknowledgementNo: extractFieldByLabel("Acknowledgement No"),
      filedBy: extractFieldByLabel("Filed By"),
      filingDate: extractFieldByLabel("Filing Date"),
      filingSection: extractFieldByLabel("Filing Section"),
      latestStatus,
      latestStatusDate,
      statusHistory,
    };
  }).catch(() => ({}));
  const normalizeYear = (value) => String(value || "").replace(/\s+/g, "").trim();

  const fallbackAssessmentYear = normalizeYear(assessmentYear);
  const matchedYear = String(extracted.assessmentYear || "").match(/\b(20\d{2})\s*-\s*(\d{2})\b/);
  const normalizedYear = matchedYear
    ? `${matchedYear[1]}-${matchedYear[2]}`
    : fallbackAssessmentYear;
  const displayYear = String(extracted.assessmentYearDisplay || "").trim()
    || (normalizedYear ? `A.Y.  ${normalizedYear}` : "");

  return {
    assessmentYearDisplay: displayYear || null,
    assessmentYear: normalizedYear || null,
    assessmentYearNormalized: normalizedYear || null,
    filingType: String(extracted.filingType || "").trim() || null,
    itrType: String(extracted.itrType || "").trim() || null,
    acknowledgementNo: String(extracted.acknowledgementNo || "").trim() || null,
    filedBy: String(extracted.filedBy || "").trim() || null,
    filingDate: String(extracted.filingDate || "").trim() || null,
    filingSection: String(extracted.filingSection || "").trim() || null,
    latestStatus: String(extracted.latestStatus || "").trim() || null,
    latestStatusDate: String(extracted.latestStatusDate || "").trim() || null,
    statusHistory: Array.isArray(extracted.statusHistory)
      ? extracted.statusHistory.map((row, index) => ({
        status: String(row?.status || "").trim(),
        date: String(row?.date || "").trim(),
        order: Number(row?.order || index + 1),
      }))
      : [],
  };
}

export async function collectFiledReturnCardsFromAllPages(page, options = {}) {
  await waitForFiledReturnsTable(page);
  await goToFiledReturnsPage(page, 1).catch(() => false);
  await expandGlobalViewMoreUntilStable(page, { maxAttempts: 10 }).catch(() => false);

  const maxPages = Math.max(1, Math.min(FILED_RETURNS_MAX_PAGES, Number(options.maxPages || FILED_RETURNS_MAX_PAGES)));
  let resolvedTotalPages = Math.max(1, Math.min(maxPages, await getFiledReturnsTotalPages(page)));
  let scannedPages = 0;
  let globalCardIndex = 0;
  const output = [];

  while (scannedPages < resolvedTotalPages) {
    await handlePortalPopup(page);
    await dismissPortalInterruptions(page);
    await loadAllVisibleFiledReturnRecords(page).catch(() => false);

    const pageNumber = await getFiledReturnsCurrentPageNumber(page);
    const cards = page.locator("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox");
    const cardCount = await cards.count().catch(() => 0);

    let pageCardCounter = 0;
    for (let index = 0; index < cardCount; index += 1) {
      const card = cards.nth(index);
      if (!await card.isVisible().catch(() => false)) continue;
      pageCardCounter += 1;
      globalCardIndex += 1;
      const details = await extractFiledReturnCardDetails(card).catch(() => ({}));
      output.push({
        ...details,
        portalCardIndex: globalCardIndex,
        pageNumber: Number(pageNumber || 1),
        pageCardIndex: pageCardCounter,
      });
    }

    if (typeof options.onPageScan === "function") {
      await Promise.resolve(options.onPageScan({
        pageNumber: Number(pageNumber || 1),
        totalPages: Number(resolvedTotalPages || 1),
        cardCount: Number(pageCardCounter || 0),
      })).catch(() => {});
    }

    scannedPages += 1;
    if (scannedPages >= resolvedTotalPages) {
      break;
    }
    const previousState = await getFiledReturnsStateSignature(page);
    const movedNext = await advanceFiledReturnsPagination(page, previousState, Number(pageNumber || 1), Number(pageNumber || 1) + 1);
    if (!movedNext) {
      break;
    }
    resolvedTotalPages = Math.max(1, Math.min(maxPages, await getFiledReturnsTotalPages(page)));
  }

  return output;
}

export async function searchFiledReturnsByAssessmentYear(page = null, assessmentYear = "") {
  if (!page) {
    return { success: false, error: "Missing page instance", row: null };
  }
  try {
    await navigateToFiledReturns(page);
    const row = await applyAssessmentYearFilter(page, assessmentYear);
    return { success: true, row, error: null };
  } catch (error) {
    return { success: false, error: String(error?.message || error), row: null };
  }
}

export async function paginateFiledReturnsAndFindRow(page = null, yearVariants = []) {
  if (!page) {
    return { success: false, error: "Missing page instance", row: null };
  }
  try {
    const row = await searchFiledReturnRowAcrossPages(page, yearVariants);
    if (!row) {
      return { success: false, error: "Filed return row not found across pages", row: null };
    }
    return { success: true, error: null, row };
  } catch (error) {
    return { success: false, error: String(error?.message || error), row: null };
  }
}
