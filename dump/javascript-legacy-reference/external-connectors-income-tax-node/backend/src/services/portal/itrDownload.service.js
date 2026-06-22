import path from "path";
import { randomUUID } from "crypto";
import { openBrowserContext, closeBrowserContext } from "./browserContext.service.js";
import {
  loginToPortal,
  isPortalControlDisabled,
  clickPortalElement,
  showClickMarker,
} from "./portalLogin.service.js";
import { capturePortalDiagnostics } from "./portalDiagnostics.service.js";
import {
  navigateToFiledReturns,
  applyAssessmentYearFilter,
  collectFiledReturnCardsFromAllPages,
  expandGlobalViewMoreUntilStable,
  extractFiledReturnCardDetails,
  findPortalCardContainer,
  goToFiledReturnsPage,
} from "./filedReturns.service.js";
import {
  startPortalDownload,
  extractPortalDownloadBuffer,
  resolveDownloadFallback,
} from "./portalDownload.service.js";
import { buildItrFileName } from "../../utils/fileNames.js";
import { saveScopedFile } from "../storage/fileStore.service.js";
import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";

const DOCUMENT_KIND_ALIASES = Object.freeze({
  form: "form",
  "receipt-form": "form",
  "itr-form": "form",
  receipt: "receipt",
  acknowledgement: "receipt",
  json: "json",
  xml: "json",
  intimation: "intimation",
  "intimation-order": "intimation",
});

const ITR_DOWNLOAD_KIND_CONFIG = {
  form: {
    label: "Form download",
    responsePatterns: [/form/i, /download/i, /itr-v/i, /acknowledgement/i],
    rowPatterns: [/download form/i, /entire form/i, /complete form/i, /form/i, /download/i],
    buttonSelectors: [
      "button.downloadButton.wid100.dformback",
      "button:has-text('Download Form')",
    ],
    defaultExtension: "pdf",
  },
  receipt: {
    label: "Receipt download",
    responsePatterns: [/receipt/i, /acknowledgement/i, /itr-v/i, /download/i],
    rowPatterns: [/download receipt/i, /receipt/i, /acknowledgement/i, /itr-v/i, /download/i],
    buttonSelectors: [
      "button.downloadButton.wid100.drecback",
      "button:has-text('Download Receipt')",
    ],
    defaultExtension: "pdf",
  },
  json: {
    label: "JSON download",
    responsePatterns: [/json/i, /download/i],
    rowPatterns: [/download json/i, /json/i, /uploaded json/i, /download/i],
    buttonSelectors: [
      "button.downloadButton.wid100.dxmlback",
      "button:has-text('Download JSON')",
    ],
    defaultExtension: "json",
  },
  intimation: {
    label: "Intimation order download",
    responsePatterns: [/intimation/i, /order/i, /download/i],
    rowPatterns: [/intimation order/i, /download intimation/i, /order/i, /download/i],
    buttonSelectors: [
      "span.hyperLink:has-text('Download Intimation Order')",
      "[role='link']:has-text('Download Intimation Order')",
      "text=/Download Intimation Order/i",
    ],
    defaultExtension: "pdf",
  },
};

function buildPortalFlowError(code, message) {
  const error = new Error(String(message || "Portal flow failed"));
  error.code = String(code || "PORTAL_FLOW_FAILED");
  return error;
}

function normalizeAssessmentYearLabel(value = "") {
  const compact = String(value || "").replace(/^A\.Y\.\s*/i, "").trim();
  const match = compact.match(/\b(20\d{2})\s*-\s*(\d{2})\b/);
  if (!match) {
    return compact || String(value || "").trim();
  }
  return `A.Y. ${match[1]}-${match[2]}`;
}

function compactAssessmentYear(value = "") {
  return String(normalizeAssessmentYearLabel(value) || "")
    .replace(/^A\.Y\.\s*/i, "")
    .replace(/\s+/g, "")
    .trim();
}

function formatAssessmentYearDisplay(value = "") {
  const compact = compactAssessmentYear(value);
  return compact ? `A.Y.  ${compact}` : "";
}

function parsePortalDate(value = "") {
  const text = String(value || "").trim();
  if (!text) return Number.NaN;
  const direct = Date.parse(text);
  if (Number.isFinite(direct)) return direct;
  const normalized = text.replace(/\s+/g, " ").trim();
  const fallback = Date.parse(normalized);
  return Number.isFinite(fallback) ? fallback : Number.NaN;
}

function compareFiledReturnRows(left = {}, right = {}) {
  const leftFilingTs = parsePortalDate(left?.filingDate || "");
  const rightFilingTs = parsePortalDate(right?.filingDate || "");
  if (Number.isFinite(leftFilingTs) || Number.isFinite(rightFilingTs)) {
    if (!Number.isFinite(leftFilingTs)) return 1;
    if (!Number.isFinite(rightFilingTs)) return -1;
    if (leftFilingTs !== rightFilingTs) return rightFilingTs - leftFilingTs;
  }

  const leftStatusTs = parsePortalDate(left?.latestStatusDate || "");
  const rightStatusTs = parsePortalDate(right?.latestStatusDate || "");
  if (Number.isFinite(leftStatusTs) || Number.isFinite(rightStatusTs)) {
    if (!Number.isFinite(leftStatusTs)) return 1;
    if (!Number.isFinite(rightStatusTs)) return -1;
    if (leftStatusTs !== rightStatusTs) return rightStatusTs - leftStatusTs;
  }

  const leftDownloadTs = parsePortalDate(left?.downloadedAt || "");
  const rightDownloadTs = parsePortalDate(right?.downloadedAt || "");
  if (Number.isFinite(leftDownloadTs) || Number.isFinite(rightDownloadTs)) {
    if (!Number.isFinite(leftDownloadTs)) return 1;
    if (!Number.isFinite(rightDownloadTs)) return -1;
    if (leftDownloadTs !== rightDownloadTs) return rightDownloadTs - leftDownloadTs;
  }

  const leftCardIndex = Number(left?.portalCardIndex || Number.MAX_SAFE_INTEGER);
  const rightCardIndex = Number(right?.portalCardIndex || Number.MAX_SAFE_INTEGER);
  return leftCardIndex - rightCardIndex;
}

function pickLatestFiledReturnCard(cards = []) {
  const rows = Array.isArray(cards) ? [...cards] : [];
  rows.sort(compareFiledReturnRows);
  return rows[0] || null;
}

function normalizeFiledReturnCard(card = {}, fallbackDocumentKind = "receipt") {
  const normalizedYear = compactAssessmentYear(
    card?.assessmentYearNormalized
    || card?.assessmentYear
    || card?.assessmentYearDisplay
    || ""
  );
  const displayYear = String(card?.assessmentYearDisplay || "").trim() || formatAssessmentYearDisplay(normalizedYear);
  const statusHistory = Array.isArray(card?.statusHistory)
    ? card.statusHistory.map((entry, index) => ({
      status: String(entry?.status || "").trim(),
      date: String(entry?.date || "").trim(),
      order: Number(entry?.order || index + 1),
    }))
    : [];
  return {
    assessmentYear: normalizedYear,
    assessmentYearDisplay: displayYear || null,
    filingType: String(card?.filingType || "").trim() || null,
    latestStatus: String(card?.latestStatus || "").trim() || null,
    latestStatusDate: String(card?.latestStatusDate || "").trim() || null,
    acknowledgementNo: String(card?.acknowledgementNo || "").trim() || null,
    filingDate: String(card?.filingDate || "").trim() || null,
    itrType: String(card?.itrType || "").trim() || null,
    filedBy: String(card?.filedBy || "").trim() || null,
    filingSection: String(card?.filingSection || "").trim() || null,
    statusHistory,
    portalCardIndex: Number(card?.portalCardIndex || 0) || null,
    pageNumber: Number(card?.pageNumber || 0) || null,
    pageCardIndex: Number(card?.pageCardIndex || 0) || null,
    documentType: normalizeItrDownloadKind(card?.documentType || fallbackDocumentKind),
    downloadStatus: String(card?.downloadStatus || "metadata_only").trim().toLowerCase(),
  };
}

function buildReturnRecordUid(scope = {}, row = {}, documentKind = "receipt") {
  const entityId = String(scope?.entityId || "").trim() || "0";
  const workflowType = String(scope?.workflowType || "deductor").trim().toLowerCase() || "deductor";
  const normalizedYear = compactAssessmentYear(row?.assessmentYear || "");
  const acknowledgementNo = String(row?.acknowledgementNo || "").trim() || "na";
  const filingType = String(row?.filingType || "").trim().toLowerCase() || "na";
  const filingDate = String(row?.filingDate || "").trim().toLowerCase() || "na";
  void documentKind;
  return [
    entityId,
    workflowType,
    normalizedYear || "na",
    acknowledgementNo,
    filingType,
    filingDate,
  ].join("|");
}

async function resolveCardLocatorFromMetadata(page, cardMeta = {}, documentKind = "receipt") {
  const pageNumber = Number(cardMeta?.pageNumber || 0) || 1;
  const pageCardIndex = Number(cardMeta?.pageCardIndex || 0) || 1;
  await goToFiledReturnsPage(page, pageNumber).catch(() => false);
  await expandGlobalViewMoreUntilStable(page, { maxAttempts: 8 }).catch(() => false);

  const cards = page.locator("mat-card.contextBox, .mat-mdc-card.contextBox, .contextBox");
  const candidate = cards.nth(Math.max(0, pageCardIndex - 1));
  if (await candidate.isVisible().catch(() => false)) {
    return candidate;
  }

  const targetYear = compactAssessmentYear(cardMeta?.assessmentYear || cardMeta?.assessmentYearDisplay || "");
  const targetAck = String(cardMeta?.acknowledgementNo || "").trim();
  const targetFilingDate = String(cardMeta?.filingDate || "").trim();
  const count = await cards.count().catch(() => 0);
  for (let index = 0; index < count; index += 1) {
    const row = cards.nth(index);
    if (!await row.isVisible().catch(() => false)) continue;
    const rowDetails = await extractFiledReturnCardDetails(row).catch(() => ({}));
    const rowYear = compactAssessmentYear(
      rowDetails?.assessmentYearNormalized
      || rowDetails?.assessmentYear
      || rowDetails?.assessmentYearDisplay
      || ""
    );
    if (targetYear && rowYear && targetYear !== rowYear) continue;
    const rowAck = String(rowDetails?.acknowledgementNo || "").trim();
    const rowFilingDate = String(rowDetails?.filingDate || "").trim();
    if (targetAck && rowAck && rowAck !== targetAck) continue;
    if (targetFilingDate && rowFilingDate && rowFilingDate !== targetFilingDate) continue;
    return row;
  }

  const fallbackYear = formatAssessmentYearDisplay(targetYear || cardMeta?.assessmentYear || "");
  return applyAssessmentYearFilter(page, fallbackYear || cardMeta?.assessmentYear || targetYear || "");
}

function normalizeItrDownloadKind(value) {
  const raw = String(value || "").trim().toLowerCase();
  return DOCUMENT_KIND_ALIASES[raw] || "receipt";
}

function getItrDownloadConfig(kind) {
  return ITR_DOWNLOAD_KIND_CONFIG[normalizeItrDownloadKind(kind)] || ITR_DOWNLOAD_KIND_CONFIG.receipt;
}

function buildFileExtension(originalFileName = "", fallback = "pdf") {
  const ext = String(path.extname(String(originalFileName || "") || "").replace(/^\./, "") || "").trim().toLowerCase();
  return ext || String(fallback || "pdf").replace(/^\./, "").trim().toLowerCase();
}

function maskPortalUserId(value = "") {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (raw.length <= 3) return "***";
  return `${raw.slice(0, 2)}${"*".repeat(Math.max(1, raw.length - 4))}${raw.slice(-2)}`;
}

function ensureAssessmentYear(value = "") {
  const normalized = normalizeAssessmentYearLabel(value);
  if (!normalized) {
    throw new Error("assessmentYear is required");
  }
  return normalized;
}

function ensureAssessmentYears(values = []) {
  const years = Array.isArray(values) ? values : [];
  const normalized = years
    .map((item) => normalizeAssessmentYearLabel(item))
    .filter(Boolean);
  if (!normalized.length) {
    throw new Error("assessmentYears must include at least one value");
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

async function reportProgress(onProgress, step, extra = {}) {
  if (typeof onProgress !== "function") return;
  await Promise.resolve(onProgress({ step, at: new Date().toISOString(), ...extra })).catch(() => {});
}

function buildScope(payload = {}) {
  const workflowType = String(payload.workflowType || "").trim().toLowerCase() === "tax_payer" ? "tax_payer" : "deductor";
  return {
    userId: String(payload.userId || "0"),
    entityId: String(payload.entityId || payload.companyId || payload.company_id || "0"),
    workflowType,
  };
}

async function saveItrDownloadedFile({
  payload = {},
  assessmentYear = "",
  documentKind = "receipt",
  file = {},
  cardDetails = {},
}) {
  const scope = buildScope(payload);
  const companyId = String(payload.companyId || payload.company_id || scope.entityId || "").trim() || scope.entityId;
  const extension = buildFileExtension(file.fileName, getItrDownloadConfig(documentKind).defaultExtension);
  const safeFileName = buildItrFileName({
    companyId,
    assessmentYear,
    documentKind,
    extension,
  });

  const fileId = `itxfile_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const downloadedAt = new Date().toISOString();
  const saveResult = await saveScopedFile({
    scope,
    category: "itr",
    fileName: safeFileName,
    buffer: file.buffer,
    mimeType: file.contentType || getMimeTypeByFileName(safeFileName),
    metadata: {
      fileId,
      id: fileId,
      userId: scope.userId,
      entityId: scope.entityId,
      edoxUserId: scope.userId,
      companyId,
      workflowType: scope.workflowType,
      portalUserIdMasked: maskPortalUserId(payload.portalUserId),
      assessmentYear: compactAssessmentYear(assessmentYear),
      assessmentYearDisplay: String(cardDetails?.assessmentYearDisplay || formatAssessmentYearDisplay(assessmentYear)).trim() || null,
      documentKind: normalizeItrDownloadKind(documentKind),
      documentType: normalizeItrDownloadKind(documentKind),
      originalFileName: String(file.fileName || safeFileName),
      downloadedAt,
      source: "income_tax_portal",
      source_module: "view_filed_returns",
      returnRecordUid: String(cardDetails?.returnRecordUid || "").trim() || null,
      filingType: String(cardDetails?.filingType || "").trim() || null,
      itrType: String(cardDetails?.itrType || "").trim() || null,
      acknowledgementNo: String(cardDetails?.acknowledgementNo || "").trim() || null,
      filedBy: String(cardDetails?.filedBy || "").trim() || null,
      filingDate: String(cardDetails?.filingDate || "").trim() || null,
      filingSection: String(cardDetails?.filingSection || "").trim() || null,
      latestStatus: String(cardDetails?.latestStatus || "").trim() || null,
      latestStatusDate: String(cardDetails?.latestStatusDate || "").trim() || null,
      portalCardIndex: Number(cardDetails?.portalCardIndex || 0) || null,
      statusHistory: Array.isArray(cardDetails?.statusHistory) ? cardDetails.statusHistory : [],
      downloadStatus: "downloaded",
      metadata: {
        sourceModule: "view_filed_returns",
        assessmentYearDisplay: String(cardDetails?.assessmentYearDisplay || formatAssessmentYearDisplay(assessmentYear)).trim() || null,
        returnRecordUid: String(cardDetails?.returnRecordUid || "").trim() || null,
        filingType: String(cardDetails?.filingType || "").trim() || null,
        itrType: String(cardDetails?.itrType || "").trim() || null,
        acknowledgementNo: String(cardDetails?.acknowledgementNo || "").trim() || null,
        filedBy: String(cardDetails?.filedBy || "").trim() || null,
        filingDate: String(cardDetails?.filingDate || "").trim() || null,
        filingSection: String(cardDetails?.filingSection || "").trim() || null,
        latestStatus: String(cardDetails?.latestStatus || "").trim() || null,
        latestStatusDate: String(cardDetails?.latestStatusDate || "").trim() || null,
        statusHistory: Array.isArray(cardDetails?.statusHistory) ? cardDetails.statusHistory : [],
        portalCardIndex: Number(cardDetails?.portalCardIndex || 0) || null,
      },
    },
  });

  if (!saveResult?.success) {
    throw new Error(String(saveResult?.error || "Unable to save downloaded ITR file"));
  }

  const record = saveResult.record || {};
  return {
    fileId: String(record.fileId || fileId),
    id: String(record.fileId || fileId),
    fileName: String(record.fileName || safeFileName),
    storedFileName: String(record.storedFileName || ""),
    mimeType: String(record.mimeType || file.contentType || getMimeTypeByFileName(safeFileName)),
    size: Number(record.fileSize || file.buffer?.length || 0),
    downloadedAt: String(record.downloadedAt || downloadedAt),
    assessmentYear: String(record.assessmentYear || compactAssessmentYear(assessmentYear)),
    assessmentYearDisplay: String(record.assessmentYearDisplay || cardDetails?.assessmentYearDisplay || formatAssessmentYearDisplay(assessmentYear)),
    documentKind: String(record.documentKind || normalizeItrDownloadKind(documentKind)),
    source: String(record.source || "income_tax_portal"),
    sourceModule: String(record.source_module || "view_filed_returns"),
    companyId: String(record.companyId || companyId),
    workflowType: String(record.workflowType || scope.workflowType || "deductor"),
    portalUserIdMasked: String(record.portalUserIdMasked || maskPortalUserId(payload.portalUserId)),
    originalFileName: String(record.originalFileName || file.fileName || safeFileName),
    storagePath: String(record.storagePath || saveResult.storagePath || ""),
    filingType: String(record.filingType || cardDetails?.filingType || "").trim() || null,
    itrType: String(record.itrType || cardDetails?.itrType || "").trim() || null,
    acknowledgementNo: String(record.acknowledgementNo || cardDetails?.acknowledgementNo || "").trim() || null,
    filedBy: String(record.filedBy || cardDetails?.filedBy || "").trim() || null,
    filingDate: String(record.filingDate || cardDetails?.filingDate || "").trim() || null,
    filingSection: String(record.filingSection || cardDetails?.filingSection || "").trim() || null,
    latestStatus: String(record.latestStatus || cardDetails?.latestStatus || "").trim() || null,
    latestStatusDate: String(record.latestStatusDate || cardDetails?.latestStatusDate || "").trim() || null,
    statusHistory: Array.isArray(record?.statusHistory)
      ? record.statusHistory
      : (Array.isArray(cardDetails?.statusHistory) ? cardDetails.statusHistory : []),
    returnRecordUid: String(record.returnRecordUid || cardDetails?.returnRecordUid || "").trim() || null,
    portalCardIndex: Number(record.portalCardIndex || cardDetails?.portalCardIndex || 0) || null,
  };
}

export async function isLikelyPortalDownloadControl(control, patterns = []) {
  if (!control || !await control.isVisible().catch(() => false)) {
    return false;
  }

  if (await isPortalControlDisabled(control).catch(() => false)) {
    return false;
  }

  const text = ((await control.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
  const ariaLabel = String(await control.getAttribute("aria-label").catch(() => "") || "");
  const title = String(await control.getAttribute("title").catch(() => "") || "");
  const className = String(await control.getAttribute("class").catch(() => "") || "");
  const href = String(await control.getAttribute("href").catch(() => "") || "");
  const combined = `${text} ${ariaLabel} ${title} ${className} ${href}`.toLowerCase();

  if (patterns.some((pattern) => pattern.test(text) || pattern.test(ariaLabel) || pattern.test(title) || pattern.test(className) || pattern.test(href))) {
    return true;
  }

  const actionWords = [
    /download/i,
    /receipt/i,
    /acknowledgement/i,
    /itr-v/i,
    /json/i,
    /xml/i,
    /intimation/i,
    /form/i,
  ];
  return actionWords.some((pattern) => pattern.test(combined));
}

async function findDocumentControlInCard(card, documentKind = "receipt") {
  const normalizedKind = normalizeItrDownloadKind(documentKind);
  const config = getItrDownloadConfig(normalizedKind);

  for (const selector of config.buttonSelectors || []) {
    const candidate = card.locator(selector).first();
    if (!await candidate.isVisible().catch(() => false)) continue;
    if (await isPortalControlDisabled(candidate).catch(() => false)) continue;
    return candidate;
  }

  const rowButtons = card.locator("button, a, [role='button'], [role='link'], span.hyperLink");
  const rowButtonCount = await rowButtons.count().catch(() => 0);
  for (let index = 0; index < rowButtonCount; index += 1) {
    const candidate = rowButtons.nth(index);
    if (await isLikelyPortalDownloadControl(candidate, config.rowPatterns)) {
      return candidate;
    }
  }
  return null;
}

async function handleIntimationModalOutcome(page) {
  const modal = page.locator("#downldIntimation, #confirmSubIntimation, #downldIntimationFortyEight, .modal-content").first();
  const visible = await modal.isVisible({ timeout: 1200 }).catch(() => false);
  if (!visible) {
    return null;
  }
  const modalText = String((await modal.textContent().catch(() => "")) || "").replace(/\s+/g, " ").trim();
  let status = "request_pending";
  let code = "DOCUMENT_NOT_AVAILABLE";
  if (/not available/i.test(modalText)) {
    status = "not_available";
  } else if (/already raised|submitted|request/i.test(modalText)) {
    status = "request_pending";
    code = "INTIMATION_REQUEST_PENDING";
  }

  const closeButton = await (async () => {
    const selectors = [
      "#yesButton",
      "#yesButton1",
      "#noButton",
      "#confirmSubIntimation button.normal-button-primary",
      "#downldIntimation button.normal-button-primary",
      "#downldIntimationFortyEight button.normal-button-primary",
      "button:has-text('Close')",
      "button:has-text('Yes')",
      "button:has-text('Ok')",
    ];
    for (const selector of selectors) {
      const candidate = page.locator(selector).first();
      if (await candidate.isVisible({ timeout: 150 }).catch(() => false)) {
        return candidate;
      }
    }
    return null;
  })();

  if (closeButton) {
    await showClickMarker(page, closeButton, "Close").catch(() => {});
    await clickPortalElement(closeButton).catch(() => {});
    await page.waitForTimeout(250);
  }

  return {
    handled: true,
    status,
    code,
    message: modalText || "Intimation download is currently not available on portal.",
  };
}

export async function triggerItrDownloadOnce(page, matchingRow = null, documentKind = "receipt") {
  const normalizedKind = normalizeItrDownloadKind(documentKind);
  const config = getItrDownloadConfig(normalizedKind);
  if (!matchingRow) {
    throw buildPortalFlowError("ASSESSMENT_YEAR_NOT_FOUND", "Unable to locate the matched assessment year card.");
  }
  const cardContainer = await findPortalCardContainer(matchingRow).catch(() => matchingRow);
  const control = await findDocumentControlInCard(cardContainer || matchingRow, normalizedKind);
  if (!control) {
    throw buildPortalFlowError(
      "DOCUMENT_NOT_AVAILABLE",
      `Download ${normalizedKind} control was not available in the matched assessment year card.`
    );
  }

  await control.scrollIntoViewIfNeeded().catch(() => {});
  await showClickMarker(page, control, "Download").catch(() => {});

  try {
    const download = await startPortalDownload(page, control, config.label, config.responsePatterns);
    return { download, card: cardContainer || matchingRow, control, modalResult: null };
  } catch (error) {
    if (normalizedKind !== "intimation") {
      throw error;
    }
    const modalResult = await handleIntimationModalOutcome(page);
    if (modalResult?.handled) {
      return { download: null, card: cardContainer || matchingRow, control, modalResult };
    }
    throw error;
  }
}

export async function triggerItrDownload(page, matchingRow = null, documentKind = "receipt") {
  let lastError = null;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      return await triggerItrDownloadOnce(page, matchingRow, documentKind);
    } catch (error) {
      lastError = error;
      if (String(error?.code || "") === "DOCUMENT_NOT_AVAILABLE") {
        break;
      }
      if (attempt < 2) {
        await page.waitForTimeout(500);
      }
    }
  }
  throw lastError || buildPortalFlowError("DOWNLOAD_FAILED", "ITR download failed.");
}

export async function openItrPortalYearSelection(payload = {}) {
  const runId = String(payload.runId || randomUUID());
  const scope = buildScope(payload);
  const assessmentYear = ensureAssessmentYear(payload.assessmentYear);
  const reuseActiveSession = Boolean(payload.reuseActiveSession || payload.skipPortalLogin);
  const credentials = reuseActiveSession
    ? { portalUserId: String(payload.portalUserId || "").trim(), portalPassword: "" }
    : ensureCredentials(payload.portalUserId, payload.portalPassword);
  const portalUserId = credentials.portalUserId;
  const portalPassword = credentials.portalPassword;
  const onProgress = payload.onProgress;

  let context = payload.context || null;
  let page = payload.page || null;
  let profilePath = String(payload.profilePath || "");
  let ownsContext = false;

  try {
    if (!context || !page) {
      if (reuseActiveSession) {
        throw new Error("Active Income Tax session is required before starting this action.");
      }
      await reportProgress(onProgress, "opening_browser", { runId });
      const opened = await openBrowserContext({
        scope: { userId: scope.userId, entityId: scope.entityId, runId },
        optimizeResources: false,
      });
      context = opened.context;
      page = opened.page;
      profilePath = opened.profilePath;
      ownsContext = true;
    }

    if (!reuseActiveSession) {
      await reportProgress(onProgress, "logging_in", { runId });
      await loginToPortal(page, { portalUserId, portalPassword }, { supervisedMode: true });
    } else {
      await reportProgress(onProgress, "using_active_deductor_session", { runId });
    }

    await reportProgress(onProgress, "opening_filed_returns", { runId, assessmentYear });
    await navigateToFiledReturns(page, {
      onProgress: (event) => reportProgress(onProgress, event?.step || "opening_filed_returns", {
        runId,
        assessmentYear,
      }),
    });
    await reportProgress(onProgress, "expanding_view_more", { runId, assessmentYear });
    await expandGlobalViewMoreUntilStable(page, { maxAttempts: 10 }).catch(() => false);

    await reportProgress(onProgress, "searching_assessment_year", { runId, assessmentYear });
    const normalizedTargetYear = compactAssessmentYear(assessmentYear);
    const allPortalCards = await collectFiledReturnCardsFromAllPages(page, {
      maxPages: 100,
      onPageScan: (event) => reportProgress(onProgress, "reading_filed_returns", {
        runId,
        assessmentYear,
        pageNumber: Number(event?.pageNumber || 1),
        totalPages: Number(event?.totalPages || 1),
      }),
    }).catch(() => []);

    const matchingCards = allPortalCards
      .map((item) => normalizeFiledReturnCard(item, payload.documentKind || "receipt"))
      .filter((item) => compactAssessmentYear(item.assessmentYear || "") === normalizedTargetYear);

    const latestCard = pickLatestFiledReturnCard(matchingCards);
    let matchingRow = null;
    if (latestCard) {
      matchingRow = await resolveCardLocatorFromMetadata(page, latestCard, payload.documentKind || "receipt").catch(() => null);
    }
    if (!matchingRow) {
      matchingRow = await applyAssessmentYearFilter(page, assessmentYear, {
        onProgress: (event) => reportProgress(onProgress, event?.step || "reading_filed_returns", {
          runId,
          assessmentYear,
        }),
      });
    }

    const latestCardDetails = latestCard || normalizeFiledReturnCard(
      await extractFiledReturnCardDetails(matchingRow, assessmentYear).catch(() => ({})),
      payload.documentKind || "receipt",
    );
    latestCardDetails.returnRecordUid = buildReturnRecordUid(scope, latestCardDetails, payload.documentKind || "receipt");
    const portalCardsForYear = matchingCards.map((item) => ({
      ...item,
      returnRecordUid: buildReturnRecordUid(scope, item, payload.documentKind || "receipt"),
      downloadStatus: "metadata_only",
      documentType: normalizeItrDownloadKind(payload.documentKind || item.documentType || "receipt"),
    }));
    await reportProgress(onProgress, "matched_assessment_year", { runId, assessmentYear });

    return {
      success: true,
      context,
      page,
      profilePath,
      ownsContext,
      scope,
      runId,
      assessmentYear,
      matchingRow,
      latestCardDetails,
      portalCardsForYear,
      portalCardsAll: allPortalCards.map((item) => normalizeFiledReturnCard(item, payload.documentKind || "receipt")),
    };
  } catch (error) {
    const diagnostics = await capturePortalDiagnostics(page, `itr-open-year-selection-${compactAssessmentYear(assessmentYear) || "unknown"}-failed`, {
      redactions: [portalUserId, portalPassword],
      extraMeta: { runId, userId: scope.userId, entityId: scope.entityId },
    }).catch(() => null);

    if (ownsContext) {
      await closeBrowserContext(context, { profilePath }).catch(() => {});
    }

    return {
      success: false,
      context: null,
      page: null,
      profilePath: "",
      ownsContext: false,
      scope,
      runId,
      assessmentYear,
      matchingRow: null,
      diagnostics,
      error: String(error?.message || error || "Unable to open filed returns for assessment year"),
      code: String(error?.code || "ITR_PORTAL_NAVIGATION_FAILED"),
    };
  }
}

export async function downloadItrDocument(payload = {}) {
  const runId = String(payload.runId || randomUUID());
  const assessmentYear = ensureAssessmentYear(payload.assessmentYear);
  const documentKind = normalizeItrDownloadKind(payload.documentKind);
  const onProgress = payload.onProgress;

  const opened = await openItrPortalYearSelection({ ...payload, runId, assessmentYear, onProgress });
  if (!opened.success) {
    return {
      success: false,
      status: "failed",
      runId,
      assessmentYear,
      documentKind,
      dashboardReached: false,
      diagnostics: opened.diagnostics || null,
      error: opened.error || "Unable to navigate to filed returns",
      code: opened.code || "ITR_PORTAL_NAVIGATION_FAILED",
    };
  }

  const { context, page, profilePath, ownsContext } = opened;
  try {
    await reportProgress(onProgress, "clicking_download_button", { runId, assessmentYear, documentKind });
    const triggerResult = await triggerItrDownload(page, opened.matchingRow, documentKind);
    if (triggerResult?.modalResult?.handled) {
      const modalStatus = String(triggerResult.modalResult.status || "not_available");
      const modalCode = String(triggerResult.modalResult.code || "DOCUMENT_NOT_AVAILABLE");
      const modalMessage = String(triggerResult.modalResult.message || "Document is currently unavailable.");
      return {
        success: false,
        status: modalStatus,
        runId,
        assessmentYear: compactAssessmentYear(assessmentYear),
        documentKind,
        dashboardReached: true,
        diagnostics: null,
        error: modalMessage,
        code: modalCode,
      };
    }

    await reportProgress(onProgress, "capturing_download", { runId, assessmentYear, documentKind });
    let download = triggerResult.download;
    let file = null;
    try {
      file = await extractPortalDownloadBuffer(download, assessmentYear, getItrDownloadConfig(documentKind).defaultExtension);
    } catch {
      const fallback = await resolveDownloadFallback(context, {
        timeoutMs: 20000,
        fallbackName: `portal-${documentKind}-${compactAssessmentYear(assessmentYear)}.${getItrDownloadConfig(documentKind).defaultExtension}`,
      });
      if (!fallback?.success || !fallback?.download) {
        throw new Error("Portal download started but file extraction failed.");
      }
      download = fallback.download;
      file = await extractPortalDownloadBuffer(download, assessmentYear, getItrDownloadConfig(documentKind).defaultExtension);
    }

    const extractedCard = await extractFiledReturnCardDetails(triggerResult.card, assessmentYear).catch(() => ({}));
    const cardDetails = {
      ...normalizeFiledReturnCard(opened.latestCardDetails || {}, documentKind),
      ...normalizeFiledReturnCard(extractedCard, documentKind),
    };
    cardDetails.returnRecordUid = buildReturnRecordUid(opened.scope || {}, cardDetails, documentKind);
    cardDetails.downloadStatus = "downloaded";
    cardDetails.documentType = normalizeItrDownloadKind(documentKind);

    const portalCards = Array.isArray(opened.portalCardsForYear)
      ? opened.portalCardsForYear.map((item) => {
        if (String(item?.returnRecordUid || "") === String(cardDetails.returnRecordUid || "")) {
          return { ...item, ...cardDetails, downloadStatus: "downloaded" };
        }
        return { ...item, downloadStatus: String(item?.downloadStatus || "metadata_only") };
      })
      : [{ ...cardDetails }];

    await reportProgress(onProgress, "saving_file", { runId, assessmentYear, documentKind });
    const saved = await saveItrDownloadedFile({
      payload,
      assessmentYear,
      documentKind,
      file,
      cardDetails,
    });

    await reportProgress(onProgress, "completed", { runId, assessmentYear, documentKind, fileId: saved.fileId });
    return {
      success: true,
      status: "downloaded",
      runId,
      assessmentYear: saved.assessmentYear,
      documentKind: saved.documentKind,
      dashboardReached: true,
      file: saved,
      fileId: saved.fileId,
      fileName: saved.originalFileName || saved.fileName,
      result: {
        ...cardDetails,
        fileId: saved.fileId,
      },
      filedReturnCards: portalCards.map((item) => ({
        ...item,
        fileId: String(item?.returnRecordUid || "") === String(cardDetails.returnRecordUid || "") ? saved.fileId : null,
        fileName: String(item?.returnRecordUid || "") === String(cardDetails.returnRecordUid || "") ? (saved.originalFileName || saved.fileName) : null,
      })),
      diagnostics: null,
      error: null,
      code: null,
    };
  } catch (error) {
    const diagnostics = await capturePortalDiagnostics(page, `itr-download-${documentKind}-${compactAssessmentYear(assessmentYear) || "unknown"}-failed`, {
      redactions: [String(payload.portalUserId || ""), String(payload.portalPassword || "")],
      extraMeta: { runId, documentKind, assessmentYear },
    }).catch(() => null);

    await reportProgress(onProgress, "failed", { runId, assessmentYear, documentKind });
    return {
      success: false,
      status: "failed",
      runId,
      assessmentYear: compactAssessmentYear(assessmentYear),
      documentKind,
      dashboardReached: true,
      diagnostics: diagnostics
        ? { screenshotPath: diagnostics.screenshotPath, htmlPath: diagnostics.htmlPath }
        : null,
      error: String(error?.message || error || "ITR download failed"),
      code: String(error?.code || "DOWNLOAD_FAILED"),
    };
  } finally {
    if (ownsContext) {
      await closeBrowserContext(context, { profilePath }).catch(() => {});
    }
  }
}

export async function bulkDownloadItrDocuments(payload = {}) {
  const runId = String(payload.runId || randomUUID());
  const documentKind = normalizeItrDownloadKind(payload.documentKind);
  const assessmentYears = ensureAssessmentYears(payload.assessmentYears);
  const onProgress = payload.onProgress;
  const reuseActiveSession = Boolean(payload.reuseActiveSession || payload.skipPortalLogin);
  if (!reuseActiveSession) {
    ensureCredentials(payload.portalUserId, payload.portalPassword);
  }

  const scope = buildScope(payload);
  let context = payload.context || null;
  let page = payload.page || null;
  let profilePath = String(payload.profilePath || "");
  let ownsContext = false;
  const perYear = [];
  const portalCardsByUid = new Map();
  let fatalDiagnostics = null;

  try {
    if (!context || !page) {
      if (reuseActiveSession) {
        throw new Error("Active Income Tax session is required before starting this action.");
      }
      await reportProgress(onProgress, "opening_browser", { runId });
      const opened = await openBrowserContext({
        scope: { userId: scope.userId, entityId: scope.entityId, runId },
        optimizeResources: false,
      });
      context = opened.context;
      page = opened.page;
      profilePath = opened.profilePath;
      ownsContext = true;
    }

    if (!reuseActiveSession) {
      await reportProgress(onProgress, "logging_in", { runId });
      await loginToPortal(page, {
        portalUserId: String(payload.portalUserId || "").trim(),
        portalPassword: String(payload.portalPassword || ""),
      }, { supervisedMode: true });
    } else {
      await reportProgress(onProgress, "using_active_deductor_session", { runId });
    }

    await reportProgress(onProgress, "opening_filed_returns", { runId });
    await navigateToFiledReturns(page, {
      onProgress: (event) => reportProgress(onProgress, event?.step || "opening_filed_returns", { runId }),
    });
    await reportProgress(onProgress, "expanding_view_more", { runId });
    await expandGlobalViewMoreUntilStable(page, { maxAttempts: 10 }).catch(() => false);

    const allPortalCardsRaw = await collectFiledReturnCardsFromAllPages(page, {
      maxPages: 100,
      onPageScan: (event) => reportProgress(onProgress, "reading_filed_returns", {
        runId,
        pageNumber: Number(event?.pageNumber || 1),
        totalPages: Number(event?.totalPages || 1),
      }),
    }).catch(() => []);

    const allPortalCards = allPortalCardsRaw.map((item) => {
      const normalized = normalizeFiledReturnCard(item, documentKind);
      return {
        ...normalized,
        returnRecordUid: buildReturnRecordUid(scope, normalized, documentKind),
        downloadStatus: "metadata_only",
        documentType: normalizeItrDownloadKind(documentKind),
      };
    });
    const cardsByYear = new Map();
    for (const row of allPortalCards) {
      const yearToken = compactAssessmentYear(row.assessmentYear || "");
      if (!yearToken) continue;
      const existing = cardsByYear.get(yearToken) || [];
      existing.push(row);
      cardsByYear.set(yearToken, existing);
    }
    for (const row of allPortalCards) {
      const key = `${row.returnRecordUid || ""}|${row.documentType || documentKind}`;
      if (!portalCardsByUid.has(key)) {
        portalCardsByUid.set(key, row);
      }
    }

    for (let index = 0; index < assessmentYears.length; index += 1) {
      const assessmentYear = assessmentYears[index];
      const compactYear = compactAssessmentYear(assessmentYear);
      const yearCards = [...(cardsByYear.get(compactYear) || [])];
      try {
        await reportProgress(onProgress, "searching_assessment_year", {
          runId,
          index: index + 1,
          total: assessmentYears.length,
          assessmentYear,
        });
        if (!yearCards.length) {
          perYear.push({
            assessmentYear: compactYear || assessmentYear,
            status: "not_found",
            documentKind,
            file: null,
            code: "ASSESSMENT_YEAR_NOT_FOUND",
            message: `No record found for assessment year ${compactYear || assessmentYear}`,
          });
          continue;
        }

        const orderedYearCards = [...yearCards].sort(compareFiledReturnRows);
        for (let cardIndex = 0; cardIndex < orderedYearCards.length; cardIndex += 1) {
          const cardMeta = orderedYearCards[cardIndex];
          const baseCardDetails = normalizeFiledReturnCard(cardMeta || {}, documentKind);
          baseCardDetails.returnRecordUid = String(
            cardMeta?.returnRecordUid
            || buildReturnRecordUid(scope, baseCardDetails, documentKind)
          ).trim();
          baseCardDetails.documentType = normalizeItrDownloadKind(documentKind);
          baseCardDetails.downloadStatus = String(baseCardDetails?.downloadStatus || "metadata_only") || "metadata_only";

          try {
            let matchingRow = await resolveCardLocatorFromMetadata(page, cardMeta, documentKind).catch(() => null);
            if (!matchingRow && cardIndex === 0) {
              matchingRow = await applyAssessmentYearFilter(page, assessmentYear, {
                onProgress: (event) => reportProgress(onProgress, event?.step || "reading_filed_returns", {
                  runId,
                  assessmentYear,
                  index: index + 1,
                  total: assessmentYears.length,
                  cardIndex: cardIndex + 1,
                  cardTotal: orderedYearCards.length,
                }),
              });
            }
            if (!matchingRow) {
              throw buildPortalFlowError("ASSESSMENT_YEAR_NOT_FOUND", "Unable to locate filed-return card for the selected assessment year.");
            }

            await reportProgress(onProgress, "matched_assessment_year", {
              runId,
              index: index + 1,
              total: assessmentYears.length,
              assessmentYear,
              cardIndex: cardIndex + 1,
              cardTotal: orderedYearCards.length,
            });

            await reportProgress(onProgress, "clicking_download_button", {
              runId,
              index: index + 1,
              total: assessmentYears.length,
              assessmentYear,
              documentKind,
              cardIndex: cardIndex + 1,
              cardTotal: orderedYearCards.length,
            });
            const triggerResult = await triggerItrDownload(page, matchingRow, documentKind);

            if (triggerResult?.modalResult?.handled) {
              const modalCard = {
                ...baseCardDetails,
                downloadStatus: String(triggerResult.modalResult.status || "not_available"),
              };
              modalCard.returnRecordUid = String(modalCard.returnRecordUid || buildReturnRecordUid(scope, modalCard, documentKind)).trim();
              const modalKey = `${modalCard.returnRecordUid || ""}|${modalCard.documentType || documentKind}`;
              portalCardsByUid.set(modalKey, modalCard);

              perYear.push({
                ...modalCard,
                assessmentYear: String(modalCard.assessmentYearDisplay || formatAssessmentYearDisplay(compactYear || assessmentYear) || compactYear || assessmentYear).trim(),
                assessmentYearNormalized: modalCard.assessmentYear || compactYear || null,
                documentKind,
                status: triggerResult.modalResult.status || "not_available",
                code: triggerResult.modalResult.code || "DOCUMENT_NOT_AVAILABLE",
                message: triggerResult.modalResult.message || "Document is not available in portal.",
                fileId: null,
                fileName: null,
              });
              continue;
            }

            await reportProgress(onProgress, "capturing_download", {
              runId,
              index: index + 1,
              total: assessmentYears.length,
              assessmentYear,
              documentKind,
              cardIndex: cardIndex + 1,
              cardTotal: orderedYearCards.length,
            });
            let download = triggerResult.download;
            let file = null;
            try {
              file = await extractPortalDownloadBuffer(download, assessmentYear, getItrDownloadConfig(documentKind).defaultExtension);
            } catch {
              const fallback = await resolveDownloadFallback(context, {
                timeoutMs: 20000,
                fallbackName: `portal-${documentKind}-${compactYear || "year"}.${getItrDownloadConfig(documentKind).defaultExtension}`,
              });
              if (!fallback?.success || !fallback?.download) {
                throw new Error("Portal download started but fallback capture failed.");
              }
              download = fallback.download;
              file = await extractPortalDownloadBuffer(download, assessmentYear, getItrDownloadConfig(documentKind).defaultExtension);
            }

            const extractedCard = await extractFiledReturnCardDetails(triggerResult.card, assessmentYear).catch(() => ({}));
            const cardDetails = {
              ...baseCardDetails,
              ...normalizeFiledReturnCard(extractedCard, documentKind),
            };
            cardDetails.returnRecordUid = String(cardDetails.returnRecordUid || baseCardDetails.returnRecordUid || buildReturnRecordUid(scope, cardDetails, documentKind)).trim();
            cardDetails.downloadStatus = "downloaded";
            cardDetails.documentType = normalizeItrDownloadKind(documentKind);

            await reportProgress(onProgress, "saving_file", {
              runId,
              index: index + 1,
              total: assessmentYears.length,
              assessmentYear,
              documentKind,
              cardIndex: cardIndex + 1,
              cardTotal: orderedYearCards.length,
            });
            const saved = await saveItrDownloadedFile({
              payload,
              assessmentYear,
              documentKind,
              file,
              cardDetails,
            });

            const yearPortalCards = orderedYearCards.map((item) => {
              const rowKey = `${item?.returnRecordUid || ""}|${item?.documentType || documentKind}`;
              const existingRow = portalCardsByUid.get(rowKey) || {};
              if (String(item?.returnRecordUid || "") === String(cardDetails.returnRecordUid || "")) {
                return {
                  ...item,
                  ...existingRow,
                  ...cardDetails,
                  downloadStatus: "downloaded",
                  fileId: saved.fileId,
                  fileName: saved.originalFileName || saved.fileName,
                };
              }
              return {
                ...item,
                ...existingRow,
                downloadStatus: String(existingRow?.downloadStatus || item?.downloadStatus || "metadata_only"),
              };
            });
            for (const row of yearPortalCards) {
              const rowKey = `${row.returnRecordUid || ""}|${row.documentType || documentKind}`;
              portalCardsByUid.set(rowKey, row);
            }

            perYear.push({
              ...cardDetails,
              assessmentYear: String(saved.assessmentYearDisplay || cardDetails.assessmentYearDisplay || formatAssessmentYearDisplay(compactYear || assessmentYear) || saved.assessmentYear || compactYear || assessmentYear).trim(),
              assessmentYearNormalized: saved.assessmentYear || cardDetails.assessmentYear || compactYear || null,
              status: "downloaded",
              documentKind: saved.documentKind,
              file: saved,
              fileId: saved.fileId,
              fileName: saved.originalFileName || saved.fileName,
              code: null,
              message: "Downloaded",
              filedReturnCards: yearPortalCards.map((row) => ({
                ...row,
                fileId: String(row?.returnRecordUid || "") === String(cardDetails.returnRecordUid || "") ? saved.fileId : (row?.fileId || null),
                fileName: String(row?.returnRecordUid || "") === String(cardDetails.returnRecordUid || "") ? (saved.originalFileName || saved.fileName) : (row?.fileName || null),
              })),
            });
          } catch (cardError) {
            const code = String(cardError?.code || "");
            const normalizedCode = code || "DOWNLOAD_FAILED";
            let status = "failed";
            if (normalizedCode === "ASSESSMENT_YEAR_NOT_FOUND") {
              status = "not_found";
            } else if (normalizedCode === "DOCUMENT_NOT_AVAILABLE") {
              status = "not_available";
            }

            const diagnostics = await capturePortalDiagnostics(page, `itr-bulk-${documentKind}-${compactYear || "unknown"}-card-${cardIndex + 1}-failed`, {
              redactions: [String(payload.portalUserId || ""), String(payload.portalPassword || "")],
              extraMeta: {
                runId,
                assessmentYear,
                compactYear,
                documentKind,
                index: index + 1,
                total: assessmentYears.length,
                cardIndex: cardIndex + 1,
                cardTotal: orderedYearCards.length,
                returnRecordUid: baseCardDetails.returnRecordUid || null,
                acknowledgementNo: baseCardDetails.acknowledgementNo || null,
              },
            }).catch(() => null);

            const failedCard = {
              ...baseCardDetails,
              documentType: normalizeItrDownloadKind(documentKind),
              downloadStatus: status,
            };
            const failedKey = `${failedCard.returnRecordUid || ""}|${failedCard.documentType || documentKind}`;
            portalCardsByUid.set(failedKey, failedCard);

            perYear.push({
              ...failedCard,
              assessmentYear: String(failedCard.assessmentYearDisplay || formatAssessmentYearDisplay(compactYear || assessmentYear) || compactYear || assessmentYear).trim(),
              assessmentYearNormalized: failedCard.assessmentYear || compactYear || null,
              status,
              documentKind,
              file: null,
              code: normalizedCode,
              message: String(cardError?.message || cardError || "Card download failed"),
              diagnostics: diagnostics
                ? { screenshotPath: diagnostics.screenshotPath, htmlPath: diagnostics.htmlPath }
                : null,
            });
          }
        }
      } catch (error) {
        const code = String(error?.code || "");
        const normalizedCode = code || "DOWNLOAD_FAILED";
        let status = "failed";
        if (normalizedCode === "ASSESSMENT_YEAR_NOT_FOUND") {
          status = "not_found";
        } else if (normalizedCode === "DOCUMENT_NOT_AVAILABLE") {
          status = "not_available";
        }

        const diagnostics = await capturePortalDiagnostics(page, `itr-bulk-${documentKind}-${compactYear || "unknown"}-failed`, {
          redactions: [String(payload.portalUserId || ""), String(payload.portalPassword || "")],
          extraMeta: { runId, assessmentYear, documentKind, index: index + 1 },
        }).catch(() => null);

        perYear.push({
          assessmentYear: compactYear || assessmentYear,
          status,
          documentKind,
          file: null,
          code: normalizedCode,
          message: String(error?.message || error || "Year download failed"),
          diagnostics: diagnostics
            ? { screenshotPath: diagnostics.screenshotPath, htmlPath: diagnostics.htmlPath }
            : null,
          filedReturnCards: yearCards,
        });
      }
    }

    const downloadedYears = perYear.filter((item) => item.status === "downloaded");
    const failedYears = perYear.filter((item) => item.status === "failed");
    const notFoundYears = perYear.filter((item) => item.status === "not_found");
    const notAvailableYears = perYear.filter((item) => item.status === "not_available" || item.status === "request_pending");
    const hasFailures = failedYears.length > 0;
    await reportProgress(onProgress, "completed", {
      runId,
      total: assessmentYears.length,
      completed: downloadedYears.length,
      failed: failedYears.length,
      notFound: notFoundYears.length,
      notAvailable: notAvailableYears.length,
      documentKind,
    });

    return {
      success: true,
      status: "completed",
      runId,
      documentKind,
      years: perYear,
      results: perYear,
      summary: {
        total: assessmentYears.length,
        downloaded: downloadedYears.length,
        failed: failedYears.length,
        notFound: notFoundYears.length,
        notAvailable: notAvailableYears.length,
      },
      filedReturnCards: Array.from(portalCardsByUid.values()),
      diagnostics: null,
      error: hasFailures ? "One or more assessment years failed." : null,
      code: hasFailures ? "ITR_BULK_PARTIAL_FAILURE" : null,
    };
  } catch (error) {
    fatalDiagnostics = await capturePortalDiagnostics(page, `itr-bulk-${documentKind}-fatal-failed`, {
      redactions: [String(payload.portalUserId || ""), String(payload.portalPassword || "")],
      extraMeta: { runId, documentKind },
    }).catch(() => null);

    await reportProgress(onProgress, "failed", { runId, documentKind });
    return {
      success: false,
      status: "failed",
      runId,
      documentKind,
      years: perYear,
      results: perYear,
      summary: {
        total: assessmentYears.length,
        downloaded: perYear.filter((item) => item.status === "downloaded").length,
        failed: perYear.filter((item) => item.status === "failed").length,
        notFound: perYear.filter((item) => item.status === "not_found").length,
        notAvailable: perYear.filter((item) => item.status === "not_available" || item.status === "request_pending").length,
      },
      filedReturnCards: Array.from(portalCardsByUid.values()),
      diagnostics: fatalDiagnostics
        ? { screenshotPath: fatalDiagnostics.screenshotPath, htmlPath: fatalDiagnostics.htmlPath }
        : null,
      error: String(error?.message || error || "Bulk ITR download failed"),
      code: String(error?.code || "ITR_BULK_DOWNLOAD_FAILED"),
    };
  } finally {
    if (ownsContext) {
      await closeBrowserContext(context, { profilePath }).catch(() => {});
    }
  }
}

export { normalizeItrDownloadKind, getItrDownloadConfig };
