import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";
import { normalizeSafeFileName } from "../../utils/safePath.js";
import { waitForPortalDashboard } from "./portalNavigation.service.js";
import {
  clickPortalElement,
  dismissPortalInterruptions,
  findVisiblePortalLocator,
  handlePortalPopup,
  isPortalControlDisabled,
  showClickMarker,
  waitForVisiblePortalLocator,
} from "./portalLogin.service.js";
import { saveScopedFile } from "../storage/fileStore.service.js";
import { maskPortalUserId } from "./incomeTaxSessionStore.service.js";
import { extractPortalDownloadBuffer, startPortalDownload } from "./portalDownload.service.js";

const FILED_FORMS_MAX_PAGES = 100;
const FILED_FORMS_WAIT_TIMEOUT_MS = 120000;

const FILED_FORM_ACT_OPTIONS = {
  income_tax_act_2025: "Forms as per Income Tax Act 2025",
  income_tax_act_1961: "Forms as per Income Tax Act 1961",
  other_acts: "Forms as per Other Acts",
};

function buildPortalFlowError(code, message) {
  const error = new Error(String(message || "Portal flow error"));
  error.code = String(code || "PORTAL_FLOW_ERROR");
  return error;
}

function normalizeText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function normalizeFiledFormsActKey(value = "", fallbackLabel = "") {
  const token = normalizeText(value).toLowerCase().replace(/\s+/g, "_").replace(/-/g, "_");
  if (token === "income_tax_act_2025" || token === "it_act_2025" || token.includes("2025")) return "income_tax_act_2025";
  if (token === "income_tax_act_1961" || token === "it_act_1961" || token.includes("1961")) return "income_tax_act_1961";
  if (token === "other_acts" || token === "other_acts") return "other_acts";

  const labelToken = normalizeText(fallbackLabel).toLowerCase();
  if (labelToken.includes("2025")) return "income_tax_act_2025";
  if (labelToken.includes("1961")) return "income_tax_act_1961";
  if (labelToken.includes("other acts")) return "other_acts";
  return "income_tax_act_1961";
}

function normalizeFiledFormsActLabel(actKey = "", fallbackLabel = "") {
  const key = normalizeFiledFormsActKey(actKey, fallbackLabel);
  return FILED_FORM_ACT_OPTIONS[key] || normalizeText(fallbackLabel) || FILED_FORM_ACT_OPTIONS.income_tax_act_1961;
}

async function emitPortalStep(options = {}, step, details = {}) {
  if (typeof options?.onProgress !== "function") return;
  await Promise.resolve(options.onProgress({
    at: new Date().toISOString(),
    step,
    ...details,
  })).catch(() => {});
}

function sanitizeFormName(rawName = "") {
  return normalizeText(rawName).replace(/\s+/g, " ");
}

function deriveFormType(formName = "") {
  const cleaned = sanitizeFormName(formName);
  if (!cleaned) return "";
  const withoutPrefix = cleaned.replace(/^form\s*/i, "").trim();
  return withoutPrefix || cleaned;
}

function deriveFormName(formType = "", fallbackName = "") {
  const token = sanitizeFormName(fallbackName);
  if (/^form\s+/i.test(token)) return token;
  const type = sanitizeFormName(formType);
  if (!type) return token;
  return `Form ${type}`;
}

function normalizeAssessmentYear(value = "") {
  const token = normalizeText(value);
  const match = token.match(/(20\d{2})\s*-\s*(\d{2})/);
  if (!match) return token;
  return `A.Y. ${match[1]}-${match[2]}`;
}

function mapDocumentType(value = "") {
  const token = normalizeText(value).toLowerCase();
  if (!token) return "form";
  if (token.includes("receipt")) return "receipt";
  if (token.includes("attachment")) return "attachments";
  return "form";
}

function hashRowUid(parts = []) {
  return parts.map((part) => normalizeText(part || "").toLowerCase() || "na").join("|");
}

async function waitForFiledFormsSurface(page, timeoutMs = FILED_FORMS_WAIT_TIMEOUT_MS) {
  const surface = await waitForVisiblePortalLocator(page, [
    "[role='tab']:has-text('Forms as per Income Tax Act 2025')",
    "[role='tab']:has-text('Forms as per Income Tax Act 1961')",
    "[role='tab']:has-text('Forms as per Other Acts')",
    "mat-card.eachMatCardStyle",
    ".eachMatCardStyle",
  ], timeoutMs);
  return Boolean(surface);
}

async function ensureTopOfPage(page) {
  await page.evaluate(() => {
    try {
      window.scrollTo({ top: 0, behavior: "instant" });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    } catch {
      // best-effort
    }
  }).catch(() => {});
  await page.waitForTimeout(250).catch(() => {});
}

async function openFiledFormsPage(page, options = {}) {
  await waitForPortalDashboard(page, 120000);
  await ensureTopOfPage(page);
  await handlePortalPopup(page).catch(() => {});
  await dismissPortalInterruptions(page).catch(() => {});

  if (await waitForFiledFormsSurface(page, 4000).catch(() => false)) {
    return {
      opened: true,
      currentUrl: String(page.url() || ""),
    };
  }

  await emitPortalStep(options, "opening_efile_menu");
  const efileTrigger = await waitForVisiblePortalLocator(page, [
    "#e-File",
    "a#e-File",
    "a:has-text('e-File')",
    "[role='menuitem']:has-text('e-File')",
    "a:has-text('e File')",
  ], 20000);
  if (!efileTrigger) {
    throw buildPortalFlowError("EFILE_MENU_NOT_FOUND", "Unable to locate e-File menu in portal header.");
  }
  await showClickMarker(page, efileTrigger, "e-File").catch(() => {});
  await efileTrigger.hover({ timeout: 10000 }).catch(async () => {
    await clickPortalElement(efileTrigger).catch(() => {});
  });
  await page.waitForTimeout(500).catch(() => {});

  await emitPortalStep(options, "opening_income_tax_forms_menu");
  let incomeTaxFormsMenu = await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('Income Tax Forms')",
    "[role='menuitem']:has-text('Income Tax Forms')",
    "button:has-text('Income Tax Forms')",
  ], 15000);
  if (!incomeTaxFormsMenu) {
    await showClickMarker(page, efileTrigger, "e-File").catch(() => {});
    await clickPortalElement(efileTrigger).catch(() => {});
    await page.waitForTimeout(500).catch(() => {});
    incomeTaxFormsMenu = await waitForVisiblePortalLocator(page, [
      "button[mat-menu-item]:has-text('Income Tax Forms')",
      "[role='menuitem']:has-text('Income Tax Forms')",
      "button:has-text('Income Tax Forms')",
    ], 15000);
  }
  if (!incomeTaxFormsMenu) {
    throw buildPortalFlowError("INCOME_TAX_FORMS_MENU_NOT_FOUND", "Unable to locate Income Tax Forms menu option.");
  }
  await showClickMarker(page, incomeTaxFormsMenu, "Income Tax Forms").catch(() => {});
  await incomeTaxFormsMenu.hover({ timeout: 10000 }).catch(async () => {
    await clickPortalElement(incomeTaxFormsMenu).catch(() => {});
  });
  await page.waitForTimeout(400).catch(() => {});

  await emitPortalStep(options, "opening_view_filed_forms");
  const viewFiledFormsButton = await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('View Filed Forms')",
    "[role='menuitem']:has-text('View Filed Forms')",
    "button:has-text('View Filed Forms')",
  ], 20000);
  if (!viewFiledFormsButton) {
    throw buildPortalFlowError("VIEW_FILED_FORMS_MENU_NOT_FOUND", "Unable to locate View Filed Forms menu option.");
  }

  await showClickMarker(page, viewFiledFormsButton, "View Filed Forms").catch(() => {});
  await clickPortalElement(viewFiledFormsButton);
  await page.waitForLoadState("domcontentloaded", { timeout: 120000 }).catch(() => {});
  await handlePortalPopup(page).catch(() => {});
  await dismissPortalInterruptions(page).catch(() => {});

  if (!(await waitForFiledFormsSurface(page, FILED_FORMS_WAIT_TIMEOUT_MS))) {
    throw buildPortalFlowError("FILED_FORMS_CARDS_NOT_FOUND", "Filed Forms page did not load.");
  }

  return {
    opened: true,
    currentUrl: String(page.url() || ""),
  };
}

async function activateFiledFormsActTab(page, applicableFormActKey, options = {}) {
  const key = normalizeFiledFormsActKey(applicableFormActKey, options?.applicableFormActLabel || "");
  const label = normalizeFiledFormsActLabel(key, options?.applicableFormActLabel || "");
  await emitPortalStep(options, "selecting_filed_forms_tab", { applicableFormActKey: key, applicableFormActLabel: label });

  const tab = await waitForVisiblePortalLocator(page, [
    `[role='tab']:has-text('${label}')`,
    `div[role='tab']:has-text('${label}')`,
    `span.mdc-tab__text-label:has-text('${label}')`,
  ], 20000);
  if (!tab) {
    throw buildPortalFlowError("FILED_FORMS_TAB_NOT_FOUND", `Requested applicable Income Tax Act was not found.`);
  }
  await showClickMarker(page, tab, label).catch(() => {});
  await clickPortalElement(tab).catch(async () => {
    await tab.click({ timeout: 10000, force: true }).catch(() => {});
  });
  await page.waitForTimeout(700).catch(() => {});
  await handlePortalPopup(page).catch(() => {});
  await dismissPortalInterruptions(page).catch(() => {});
  await waitForVisiblePortalLocator(page, [
    "mat-card.eachMatCardStyle",
    ".eachMatCardStyle",
  ], 25000).catch(() => null);

  return {
    applicableFormActKey: key,
    applicableFormActLabel: label,
  };
}

async function readFiledFormsPaginationLabel(page) {
  const label = await page.locator(".mat-mdc-paginator-range-label").first().innerText().catch(() => "");
  return normalizeText(label);
}

async function readFiledFormsPaginationState(page) {
  const range = await readFiledFormsPaginationLabel(page);
  const pageSizeToken = normalizeText(
    await page.locator(".mat-mdc-paginator-page-size .mat-mdc-select-min-line, .mat-mdc-paginator-page-size .mat-mdc-paginator-page-size-select .mat-mdc-select-min-line").first().innerText().catch(() => ""),
  );
  const pageSize = Number((pageSizeToken.match(/\d+/) || [])[0] || 0);

  const rangedMatch = range.match(/(\d+)\s*(?:-|\u2013|\u2014)\s*(\d+)\s+of\s+(\d+)/i);
  if (rangedMatch) {
    const start = Number(rangedMatch[1] || 0);
    const end = Number(rangedMatch[2] || 0);
    const total = Number(rangedMatch[3] || 0);
    const safePageSize = pageSize > 0 ? pageSize : Math.max(1, (end - start) + 1);
    const currentPage = Math.max(1, Math.ceil(Math.max(1, end) / safePageSize));
    const totalPages = Math.max(1, Math.ceil(Math.max(0, total) / safePageSize));
    return {
      currentPage,
      totalPages,
      range,
      pageSize: safePageSize,
      totalRows: total,
    };
  }

  const compactMatch = range.match(/(\d+)\s+of\s+(\d+)/i);
  if (compactMatch) {
    return {
      currentPage: Number(compactMatch[1] || 1),
      totalPages: Number(compactMatch[2] || 1),
      range,
      pageSize: pageSize > 0 ? pageSize : null,
      totalRows: null,
    };
  }

  return {
    currentPage: 1,
    totalPages: 1,
    range,
    pageSize: pageSize > 0 ? pageSize : null,
    totalRows: null,
  };
}

async function isFiledFormsNextEnabled(page) {
  const nextButton = page.locator([
    "mat-paginator#paginator button.mat-mdc-paginator-navigation-next",
    ".viewFiledFormPaginator button.mat-mdc-paginator-navigation-next",
    "button[aria-label='Next page']",
  ].join(", ")).first();
  if (!await nextButton.isVisible().catch(() => false)) {
    return { enabled: false, button: null, touchTarget: null };
  }
  if (await isPortalControlDisabled(nextButton).catch(() => false)) {
    return { enabled: false, button: nextButton, touchTarget: null };
  }
  const ariaDisabled = String(await nextButton.getAttribute("aria-disabled").catch(() => "") || "").toLowerCase();
  if (ariaDisabled === "true") {
    return { enabled: false, button: nextButton, touchTarget: null };
  }
  const tabIndex = String(await nextButton.getAttribute("tabindex").catch(() => "") || "").trim();
  if (tabIndex === "-1") {
    return { enabled: false, button: nextButton, touchTarget: null };
  }
  const className = String(await nextButton.getAttribute("class").catch(() => "") || "").toLowerCase();
  if (/\bmat-mdc-button-disabled\b/.test(className) || /\bmdc-button--disabled\b/.test(className)) {
    return { enabled: false, button: nextButton, touchTarget: null };
  }
  const touchTarget = nextButton.locator(".mat-mdc-button-touch-target").first();
  return { enabled: true, button: nextButton, touchTarget };
}

async function extractFiledFormsCardsFromCurrentPage(page, scope = {}) {
  const cards = page.locator("mat-card.eachMatCardStyle, .eachMatCardStyle");
  const count = await cards.count().catch(() => 0);
  const rows = [];
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    if (!await card.isVisible().catch(() => false)) continue;
    const statementDescription = normalizeText(await card.locator(".wrapHeader.heading6").first().innerText().catch(() => ""));
    const formNameRaw = sanitizeFormName(await card.locator(".headFormNameStyle").first().innerText().catch(() => ""));
    const formType = deriveFormType(formNameRaw);
    const formName = deriveFormName(formType, formNameRaw);
    const filingsTillDate = normalizeText(await card.locator(".noOfFilingsEach").first().innerText().catch(() => ""));
    const years = await card.locator(".yearButton").evaluateAll((elements) => {
      const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
      return elements.map((node) => normalize(node.textContent || "")).filter(Boolean);
    }).catch(() => []);
    const hasViewAll = await card.locator(".hyperLink").filter({ hasText: /^View All$/i }).first().isVisible().catch(() => false);

    const portalCardIndex = Number(index + 1);
    const rowUid = hashRowUid([
      scope.companyId || "na",
      scope.workflowType || "deductor",
      scope.applicableFormActKey || "income_tax_act_1961",
      formType || formName || "na",
      statementDescription || "na",
    ]);

    rows.push({
      formType,
      formName,
      statementDescription,
      filingsTillDate: String(filingsTillDate || "").replace(/[^\d]/g, "") || filingsTillDate || "0",
      recentlyFiledAssessmentYears: Array.isArray(years) ? years.map((year) => normalizeAssessmentYear(year)) : [],
      hasViewAll: Boolean(hasViewAll),
      portalCardIndex,
      rowUid,
    });
  }
  return rows;
}

async function clickFiledFormsNextPage(page) {
  const stateBefore = await readFiledFormsPaginationState(page);
  const nextState = await isFiledFormsNextEnabled(page);
  if (!nextState.enabled || !nextState.button) return false;

  const clickNext = async (locator, label = "Next Page") => {
    await showClickMarker(page, locator, label).catch(() => {});
    await clickPortalElement(locator).catch(async () => {
      await locator.click({ timeout: 10000, force: true }).catch(() => {});
    });
  };

  await clickNext(nextState.button, "Next Page");

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(350).catch(() => {});
    const stateAfter = await readFiledFormsPaginationState(page);
    if (
      Number(stateAfter.currentPage || 1) > Number(stateBefore.currentPage || 1)
      || normalizeText(stateAfter.range) !== normalizeText(stateBefore.range)
    ) {
      return true;
    }
  }

  if (nextState.touchTarget && await nextState.touchTarget.isVisible().catch(() => false)) {
    await clickNext(nextState.touchTarget, "Next Page Touch");
    const touchDeadline = Date.now() + 15000;
    while (Date.now() < touchDeadline) {
      await page.waitForTimeout(350).catch(() => {});
      const stateAfter = await readFiledFormsPaginationState(page);
      if (
        Number(stateAfter.currentPage || 1) > Number(stateBefore.currentPage || 1)
        || normalizeText(stateAfter.range) !== normalizeText(stateBefore.range)
      ) {
        return true;
      }
    }
  }

  await page.evaluate(() => {
    const button = document.querySelector("mat-paginator#paginator button.mat-mdc-paginator-navigation-next, .viewFiledFormPaginator button.mat-mdc-paginator-navigation-next, button[aria-label='Next page']");
    if (!(button instanceof HTMLElement)) return;
    const touch = button.querySelector(".mat-mdc-button-touch-target");
    if (touch instanceof HTMLElement) {
      touch.click();
      return;
    }
    button.click();
  }).catch(() => {});

  const evalDeadline = Date.now() + 15000;
  while (Date.now() < evalDeadline) {
    await page.waitForTimeout(350).catch(() => {});
    const stateAfter = await readFiledFormsPaginationState(page);
    if (
      Number(stateAfter.currentPage || 1) > Number(stateBefore.currentPage || 1)
      || normalizeText(stateAfter.range) !== normalizeText(stateBefore.range)
    ) {
      return true;
    }
  }

  return false;
}

async function clickDashboardTabBeforeFiledFormsDownload(page, options = {}) {
  await emitPortalStep(options, "opening_dashboard_tab");
  const dashboardTab = await waitForVisiblePortalLocator(page, [
    "div.focusBox:has-text('Dashboard')",
    "div.activeRoute:has-text('Dashboard')",
    "div[role='link']:has-text('Dashboard')",
    "[role='link']:has-text('Dashboard')",
  ], 10000);
  if (!dashboardTab) return false;

  await showClickMarker(page, dashboardTab, "Dashboard").catch(() => {});
  await clickPortalElement(dashboardTab).catch(async () => {
    await dashboardTab.click({ timeout: 10000, force: true }).catch(() => {});
  });
  await page.waitForTimeout(700).catch(() => {});
  await dismissPortalInterruptions(page).catch(() => {});
  await handlePortalPopup(page).catch(() => {});
  return true;
}

function cardMatchesMatcher(cardData = {}, matcher = {}) {
  const normalize = (value) => normalizeText(value).toLowerCase();
  const targetStatement = normalize(matcher.statementDescription || "");
  const targetFormType = normalize(matcher.formType || "");
  const targetFormName = normalize(matcher.formName || "");

  const statement = normalize(cardData.statementDescription || "");
  const formType = normalize(cardData.formType || "");
  const formName = normalize(cardData.formName || "");

  if (targetStatement && statement && statement.includes(targetStatement)) {
    return true;
  }
  if (targetFormType && formType && formType === targetFormType) {
    return true;
  }
  if (targetFormName && formName && formName === targetFormName) {
    return true;
  }
  if (targetFormType && formName && formName.includes(targetFormType)) {
    return true;
  }
  return false;
}

async function openCardScopedViewAll(page, matcher = {}, options = {}) {
  const cards = page.locator("mat-card.eachMatCardStyle, .eachMatCardStyle");
  const count = await cards.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    if (!await card.isVisible().catch(() => false)) continue;

    const statementDescription = normalizeText(await card.locator(".wrapHeader.heading6").first().innerText().catch(() => ""));
    const formNameRaw = sanitizeFormName(await card.locator(".headFormNameStyle").first().innerText().catch(() => ""));
    const formType = deriveFormType(formNameRaw);
    const formName = deriveFormName(formType, formNameRaw);
    const hasViewAll = await card.locator(".hyperLink").filter({ hasText: /^View All$/i }).first().isVisible().catch(() => false);
    if (!hasViewAll) continue;

    if (!cardMatchesMatcher({ statementDescription, formType, formName }, matcher)) continue;

    const viewAll = card.locator(".hyperLink").filter({ hasText: /^View All$/i }).first();
    await showClickMarker(page, viewAll, "View All").catch(() => {});
    await clickPortalElement(viewAll).catch(async () => {
      await viewAll.click({ timeout: 10000, force: true }).catch(() => {});
    });
    await page.waitForTimeout(700).catch(() => {});
    await emitPortalStep(options, "opening_filed_form_view_all", {
      formType,
      formName,
    });
    return true;
  }
  return false;
}

async function ensureViewAllOpenForMatcher(page, matcher = {}, options = {}) {
  const detailSurface = await waitForVisiblePortalLocator(page, [
    "mat-card.subCard",
    ".subCard",
  ], 3000).catch(() => null);
  if (detailSurface) return true;

  for (let pageAttempt = 0; pageAttempt < FILED_FORMS_MAX_PAGES; pageAttempt += 1) {
    const opened = await openCardScopedViewAll(page, matcher, options);
    if (opened) {
      const visible = await waitForVisiblePortalLocator(page, [
        "mat-card.subCard",
        ".subCard",
      ], 30000).catch(() => null);
      if (visible) return true;
    }
    const moved = await clickFiledFormsNextPage(page);
    if (!moved) break;
  }
  return false;
}

async function extractDetailCards(page, scope = {}) {
  const cards = page.locator("mat-card.subCard, .subCard");
  const count = await cards.count().catch(() => 0);
  const rows = [];

  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    if (!await card.isVisible().catch(() => false)) continue;

    const assessmentYearDisplay = normalizeText(await card.locator(".subCardHeadTitle").first().innerText().catch(() => ""));
    const normalizedAssessmentYear = (assessmentYearDisplay.match(/(20\d{2})\s*-\s*(\d{2})/) || [])[0] || "";

    const latestStatus = normalizeText(await card.locator(".matStepStatus").first().innerText().catch(() => ""));
    const latestStatusDate = normalizeText(await card.locator(".matStepDate").first().innerText().catch(() => ""));

    const fieldEntries = await card.evaluate((node) => {
      const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
      const output = {};

      const keyNodes = Array.from(node.querySelectorAll(".thirdColKey"));
      const valueNodes = Array.from(node.querySelectorAll(".thirdColValue"));
      keyNodes.forEach((keyNode, idx) => {
        const key = normalize(keyNode.textContent || "").replace(/\s*:\s*$/, "").toLowerCase();
        const value = normalize(valueNodes[idx]?.textContent || "");
        if (key) output[key] = value;
      });

      const leftKeys = Array.from(node.querySelectorAll(".leftColKey"));
      const leftValues = Array.from(node.querySelectorAll(".leftColVal"));
      leftKeys.forEach((keyNode, idx) => {
        const key = normalize(keyNode.textContent || "").replace(/\s*:\s*$/, "").toLowerCase();
        const value = normalize(leftValues[idx]?.textContent || "");
        if (key) output[key] = value;
      });

      const buttons = Array.from(node.querySelectorAll("button.downloadButtons, button"))
        .map((btn) => normalize(btn.textContent || ""))
        .filter(Boolean);

      return {
        fields: output,
        buttons,
      };
    }).catch(() => ({ fields: {}, buttons: [] }));

    const fields = fieldEntries?.fields && typeof fieldEntries.fields === "object" ? fieldEntries.fields : {};
    const filingDate = normalizeText(fields["filing date"] || "");
    const filingType = normalizeText(fields["filing type"] || "");
    const latestStatusFallback = normalizeText(fields.status || "");
    const acknowledgementNo = normalizeText(fields["acknowledgement no"] || "");
    const filedBy = normalizeText(fields["filed by"] || "");

    const buttonTexts = Array.isArray(fieldEntries?.buttons) ? fieldEntries.buttons : [];
    const availableDocuments = [];
    if (buttonTexts.some((text) => /download form/i.test(text))) availableDocuments.push("form");
    if (buttonTexts.some((text) => /download receipt/i.test(text))) availableDocuments.push("receipt");
    if (buttonTexts.some((text) => /download attachments?/i.test(text))) availableDocuments.push("attachments");

    const detailRowUid = hashRowUid([
      scope.companyId || "na",
      scope.workflowType || "deductor",
      scope.applicableFormActKey || "income_tax_act_1961",
      scope.formType || "na",
      normalizedAssessmentYear || assessmentYearDisplay || "na",
      acknowledgementNo || "na",
      filingType || "na",
      filingDate || "na",
      String(index + 1),
    ]);

    rows.push({
      assessmentYearDisplay: assessmentYearDisplay || normalizeAssessmentYear(normalizedAssessmentYear),
      assessmentYear: normalizeAssessmentYear(normalizedAssessmentYear),
      filingType,
      latestStatus: latestStatus || latestStatusFallback,
      latestStatusDate,
      acknowledgementNo,
      filingDate,
      filedBy,
      documentType: availableDocuments[0] || "form",
      availableDocuments,
      statusHistory: [],
      portalCardIndex: index + 1,
      rowUid: detailRowUid,
    });
  }
  return rows;
}

function detailCardMatches(cardData = {}, matcher = {}) {
  const normalize = (value) => normalizeText(value).toLowerCase();
  const targetAck = normalize(matcher.acknowledgementNo || "");
  const targetAssessment = normalize(matcher.assessmentYear || matcher.assessmentYearDisplay || "");
  const targetFilingDate = normalize(matcher.filingDate || "");
  const targetFilingType = normalize(matcher.filingType || "");

  const ack = normalize(cardData.acknowledgementNo || "");
  const assessment = normalize(cardData.assessmentYearDisplay || cardData.assessmentYear || "");
  const filingDate = normalize(cardData.filingDate || "");
  const filingType = normalize(cardData.filingType || "");

  if (targetAck && ack && ack === targetAck) return true;
  if (targetAssessment && assessment && assessment.includes(targetAssessment) && targetFilingDate && filingDate && filingDate === targetFilingDate) return true;
  if (targetAssessment && assessment && assessment.includes(targetAssessment) && targetFilingType && filingType && filingType === targetFilingType) return true;
  return false;
}

async function findMatchingDetailCard(page, matcher = {}) {
  const cards = page.locator("mat-card.subCard, .subCard");
  const count = await cards.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const card = cards.nth(index);
    if (!await card.isVisible().catch(() => false)) continue;
    const assessmentYearDisplay = normalizeText(await card.locator(".subCardHeadTitle").first().innerText().catch(() => ""));
    const fields = await card.evaluate((node) => {
      const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
      const output = {};
      const keyNodes = Array.from(node.querySelectorAll(".thirdColKey"));
      const valueNodes = Array.from(node.querySelectorAll(".thirdColValue"));
      keyNodes.forEach((keyNode, idx) => {
        const key = normalize(keyNode.textContent || "").replace(/\s*:\s*$/, "").toLowerCase();
        const value = normalize(valueNodes[idx]?.textContent || "");
        if (key) output[key] = value;
      });
      const leftKeys = Array.from(node.querySelectorAll(".leftColKey"));
      const leftValues = Array.from(node.querySelectorAll(".leftColVal"));
      leftKeys.forEach((keyNode, idx) => {
        const key = normalize(keyNode.textContent || "").replace(/\s*:\s*$/, "").toLowerCase();
        const value = normalize(leftValues[idx]?.textContent || "");
        if (key) output[key] = value;
      });
      return output;
    }).catch(() => ({}));

    const details = {
      assessmentYearDisplay,
      filingType: normalizeText(fields["filing type"] || ""),
      filingDate: normalizeText(fields["filing date"] || ""),
      acknowledgementNo: normalizeText(fields["acknowledgement no"] || ""),
    };
    if (detailCardMatches(details, matcher)) {
      return card;
    }
  }
  return null;
}

export async function syncFiledFormsData(page, options = {}) {
  const companyId = String(options?.companyId || options?.company_id || options?.entityId || "").trim();
  const workflowType = String(options?.workflowType || "deductor").trim() || "deductor";
  const applicableFormActKey = normalizeFiledFormsActKey(options?.applicableFormActKey || "", options?.applicableFormActLabel || "");
  const applicableFormActLabel = normalizeFiledFormsActLabel(applicableFormActKey, options?.applicableFormActLabel || "");

  await openFiledFormsPage(page, options);
  await activateFiledFormsActTab(page, applicableFormActKey, {
    ...options,
    applicableFormActLabel,
  });
  await emitPortalStep(options, "reading_filed_forms_cards", {
    applicableFormActKey,
    applicableFormActLabel,
  });

  const rows = [];
  const seen = new Set();

  for (let pageAttempt = 0; pageAttempt < FILED_FORMS_MAX_PAGES; pageAttempt += 1) {
    const pagination = await readFiledFormsPaginationState(page);
    const currentPage = Number(pagination.currentPage || (pageAttempt + 1));
    const pageRows = await extractFiledFormsCardsFromCurrentPage(page, {
      companyId,
      workflowType,
      applicableFormActKey,
    });

    for (const row of pageRows) {
      const dedupeKey = String(row?.rowUid || "").trim();
      if (!dedupeKey || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      rows.push({
        ...row,
        portalPageNumber: currentPage,
      });
    }

    await emitPortalStep(options, "filed_forms_page_scanned", {
      pageNumber: currentPage,
      totalPages: Number(pagination.totalPages || 1),
      rowsSeen: rows.length,
    });

    const moved = await clickFiledFormsNextPage(page);
    if (!moved) break;
  }

  if (!rows.length) {
    throw buildPortalFlowError("FILED_FORMS_CARDS_NOT_FOUND", "No Filed Forms cards were found for selected act.");
  }

  return {
    success: true,
    status: "completed",
    syncStatus: "success",
    applicableFormActKey,
    applicableFormActLabel,
    rows,
    currentUrl: String(page.url() || ""),
  };
}

export async function fetchFiledFormsViewAllDetails(page, options = {}) {
  const companyId = String(options?.companyId || options?.company_id || options?.entityId || "").trim();
  const workflowType = String(options?.workflowType || "deductor").trim() || "deductor";
  const applicableFormActKey = normalizeFiledFormsActKey(options?.applicableFormActKey || "", options?.applicableFormActLabel || "");
  const applicableFormActLabel = normalizeFiledFormsActLabel(applicableFormActKey, options?.applicableFormActLabel || "");
  const matcher = {
    formType: options?.formType || "",
    formName: options?.formName || "",
    statementDescription: options?.statementDescription || "",
  };

  await openFiledFormsPage(page, options);
  await activateFiledFormsActTab(page, applicableFormActKey, {
    ...options,
    applicableFormActLabel,
  });

  const opened = await ensureViewAllOpenForMatcher(page, matcher, options);
  if (!opened) {
    throw buildPortalFlowError("FILED_FORM_VIEW_ALL_NOT_FOUND", "Could not locate View All for selected filed form row.");
  }

  await emitPortalStep(options, "reading_filed_form_details", {
    applicableFormActKey,
  });
  const details = await extractDetailCards(page, {
    companyId,
    workflowType,
    applicableFormActKey,
    formType: matcher.formType || deriveFormType(matcher.formName || ""),
  });
  if (!details.length) {
    throw buildPortalFlowError("FILED_FORM_DETAILS_NOT_FOUND", "No detail rows were found after opening View All.");
  }

  return {
    success: true,
    status: "completed",
    applicableFormActKey,
    applicableFormActLabel,
    details,
    currentUrl: String(page.url() || ""),
  };
}

export async function downloadFiledFormDetailDocument(page, options = {}) {
  const companyId = String(options?.companyId || options?.company_id || options?.entityId || "").trim();
  const workflowType = String(options?.workflowType || "deductor").trim() || "deductor";
  const scope = {
    userId: String(options?.edoxUserId || options?.userId || "").trim(),
    entityId: companyId,
    workflowType,
  };
  if (!scope.userId || !scope.entityId) {
    throw buildPortalFlowError("VALIDATION_ERROR", "Missing user/company scope for filed form detail download.");
  }

  const applicableFormActKey = normalizeFiledFormsActKey(options?.applicableFormActKey || "", options?.applicableFormActLabel || "");
  const applicableFormActLabel = normalizeFiledFormsActLabel(applicableFormActKey, options?.applicableFormActLabel || "");
  const documentType = mapDocumentType(options?.documentType || "form");
  const matcher = {
    formType: options?.formType || "",
    formName: options?.formName || "",
    statementDescription: options?.statementDescription || "",
    acknowledgementNo: options?.acknowledgementNo || "",
    assessmentYear: options?.assessmentYear || options?.assessmentYearDisplay || "",
    filingDate: options?.filingDate || "",
    filingType: options?.filingType || "",
  };

  await clickDashboardTabBeforeFiledFormsDownload(page, options).catch(() => {});
  await openFiledFormsPage(page, options);
  await activateFiledFormsActTab(page, applicableFormActKey, {
    ...options,
    applicableFormActLabel,
  });

  const opened = await ensureViewAllOpenForMatcher(page, matcher, options);
  if (!opened) {
    throw buildPortalFlowError("FILED_FORM_VIEW_ALL_NOT_FOUND", "Could not locate View All for selected filed form row.");
  }

  const detailCard = await findMatchingDetailCard(page, matcher);
  if (!detailCard) {
    throw buildPortalFlowError("FILED_FORM_DETAILS_NOT_FOUND", "Unable to locate matched filed form detail card.");
  }

  const labelMap = {
    form: "Download Form",
    receipt: "Download Receipt",
    attachments: "Download Attachments",
  };
  const targetLabel = labelMap[documentType] || "Download Form";
  const downloadButton = await (async () => {
    const primary = detailCard.locator(`button.downloadButtons:has-text('${targetLabel}')`).first();
    if (await primary.isVisible().catch(() => false)) return primary;
    const fallback = detailCard.locator(`button:has-text('${targetLabel}')`).first();
    if (await fallback.isVisible().catch(() => false)) return fallback;
    return null;
  })();

  if (!downloadButton) {
    throw buildPortalFlowError("FILED_FORM_DOWNLOAD_BUTTON_NOT_FOUND", `Could not find ${targetLabel} button in selected detail row.`);
  }

  await showClickMarker(page, downloadButton, targetLabel).catch(() => {});
  const downloadHandle = await startPortalDownload(page, downloadButton, `Filed Form ${targetLabel}`, [/download/i, /form/i, /receipt/i, /attachment/i]);
  const extracted = await extractPortalDownloadBuffer(downloadHandle, matcher.assessmentYear || "unknown", documentType === "attachments" ? "zip" : "pdf");
  const fallbackName = `income-tax-filed-forms-${applicableFormActKey}-${normalizeSafeFileName(matcher.formType || matcher.formName || "form", "form")}-${Date.now()}.${documentType === "attachments" ? "zip" : "pdf"}`;
  const safeFileName = normalizeSafeFileName(String(extracted?.fileName || fallbackName), fallbackName);
  const fileId = `itxff_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const downloadedAt = new Date().toISOString();

  const saved = await saveScopedFile({
    scope,
    category: "filed_forms",
    fileName: safeFileName,
    buffer: extracted?.buffer,
    mimeType: extracted?.contentType || getMimeTypeByFileName(safeFileName),
    metadata: {
      fileId,
      id: fileId,
      userId: scope.userId,
      entityId: scope.entityId,
      edoxUserId: scope.userId,
      companyId: scope.entityId,
      workflowType: scope.workflowType,
      source: "income_tax_portal",
      source_module: "filed_forms_view_all",
      documentKind: "filed_forms",
      documentType: documentType,
      assessmentYear: normalizeAssessmentYear(matcher.assessmentYear || matcher.assessmentYearDisplay || "") || null,
      assessmentYearDisplay: normalizeAssessmentYear(matcher.assessmentYear || matcher.assessmentYearDisplay || "") || null,
      originalFileName: String(extracted?.fileName || safeFileName),
      downloadedAt,
      portalUserIdMasked: maskPortalUserId(options?.portalUserId || ""),
      downloadStatus: "downloaded",
      metadata: {
        sourceModule: "filed_forms_view_all",
        applicableFormActKey,
        applicableFormActLabel,
        formType: matcher.formType || null,
        formName: matcher.formName || null,
        statementDescription: matcher.statementDescription || null,
        acknowledgementNo: matcher.acknowledgementNo || null,
        filingType: matcher.filingType || null,
        filingDate: matcher.filingDate || null,
      },
    },
  });
  if (!saved?.success) {
    throw buildPortalFlowError("FILED_FORM_DOWNLOAD_FAILED", String(saved?.error || "Failed to save filed form downloaded document."));
  }

  const record = saved.record || {};
  return {
    success: true,
    status: "completed",
    documentType,
    applicableFormActKey,
    applicableFormActLabel,
    file: {
      fileId: String(record.fileId || fileId),
      id: String(record.fileId || fileId),
      fileName: String(record.fileName || safeFileName),
      originalFileName: String(record.originalFileName || extracted?.fileName || safeFileName),
      storedFileName: String(record.storedFileName || ""),
      mimeType: String(record.mimeType || extracted?.contentType || getMimeTypeByFileName(safeFileName)),
      fileSize: Number(record.fileSize || extracted?.buffer?.length || 0),
      size: Number(record.fileSize || extracted?.buffer?.length || 0),
      downloadedAt: String(record.downloadedAt || downloadedAt),
      storagePath: String(record.storagePath || saved.storagePath || ""),
      storageKey: String(record.storagePath || saved.storagePath || ""),
      source: String(record.source || "income_tax_portal"),
      sourceModule: String(record.source_module || "filed_forms_view_all"),
      companyId: String(record.companyId || scope.entityId),
      workflowType: String(record.workflowType || scope.workflowType),
    },
  };
}
