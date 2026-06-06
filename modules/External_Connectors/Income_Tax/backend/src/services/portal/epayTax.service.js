import path from "path";
import { randomUUID } from "crypto";
import { PORTAL_EPAY_TAX_DASHBOARD_URL } from "../../utils/constants.js";
import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";
import { saveScopedFile } from "../storage/fileStore.service.js";
import { gotoPortalPage, waitForPortalDashboard } from "./portalNavigation.service.js";
import {
  extractPortalDownloadBuffer,
  resolveDownloadFallback,
  startPortalDownload,
} from "./portalDownload.service.js";
import {
  clickPortalElement,
  dismissPortalInterruptions,
  findVisiblePortalLocator,
  handlePortalExternalNavigationConfirm,
  handlePortalPopup,
  showClickMarker,
  waitForVisiblePortalLocator,
} from "./portalLogin.service.js";

const EPAY_TAX_WAIT_TIMEOUT_MS = 120000;
const EPAY_TAB_DEFINITIONS = [
  { key: "saved_drafts", label: "Saved Drafts" },
  { key: "generated_challans", label: "Generated Challans" },
  { key: "payment_history", label: "Payment History" },
  { key: "challan_status_inquiry_file", label: "Challan Status Inquiry (CSI) File" },
];

function normalizeText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function escapeAttributeValue(value = "") {
  return String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function deriveActCodeFromTitle(title = "", fallback = "act_option") {
  const token = String(title || "").toLowerCase();
  if (token.includes("2025")) return "it_act_2025";
  if (token.includes("1961")) return "it_act_1961";
  return String(fallback || "act_option");
}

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

function normalizeWorkflowType(value = "") {
  return String(value || "").trim().toLowerCase() === "tax_payer" ? "tax_payer" : "deductor";
}

function buildDownloadScope(payload = {}) {
  return {
    userId: String(payload.userId || payload.edoxUserId || "0"),
    entityId: String(payload.entityId || payload.companyId || payload.company_id || "0"),
    workflowType: normalizeWorkflowType(payload.workflowType),
  };
}

function compactFileToken(value = "", fallback = "challan") {
  const token = normalizeText(value).replace(/[^a-z0-9._-]+/gi, "_").replace(/^_+|_+$/g, "");
  return token || fallback;
}

function buildEpayChallanFileName(row = {}, suggestedName = "") {
  const suggestedExtension = String(path.extname(String(suggestedName || "")).replace(/^\./, "") || "").trim().toLowerCase();
  const extension = suggestedExtension || "pdf";
  const cin = compactFileToken(row?.crn || row?.cin || row?.cellsByHeader?.CIN || "", "challan");
  const bankRef = compactFileToken(row?.bankReferenceNumber || row?.cellsByHeader?.["Bank Reference Number"] || "", "bank");
  const taxYear = compactFileToken(row?.taxYear || "", "tax-year");
  return `epay-tax-challan_${cin}_${bankRef}_${taxYear}.${extension}`;
}

async function saveEpayChallanFile({ payload = {}, row = {}, file = {} }) {
  const scope = buildDownloadScope(payload);
  const companyId = String(payload.companyId || payload.company_id || scope.entityId || "").trim() || scope.entityId;
  const fileId = `itxfile_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const downloadedAt = new Date().toISOString();
  const fileName = buildEpayChallanFileName(row, file.fileName);
  const mimeType = file.contentType || getMimeTypeByFileName(fileName);

  const saveResult = await saveScopedFile({
    scope,
    category: "epay_tax_challan",
    fileName,
    buffer: file.buffer,
    mimeType,
    metadata: {
      fileId,
      id: fileId,
      userId: scope.userId,
      entityId: scope.entityId,
      edoxUserId: scope.userId,
      companyId,
      workflowType: scope.workflowType,
      category: "epay_tax_challan",
      source: "epay_tax_challan",
      sourceModule: "epay_tax",
      documentKind: "challan",
      documentType: "challan",
      crn: String(row?.crn || row?.cin || "").trim(),
      cin: String(row?.cin || row?.crn || "").trim(),
      bankReferenceNumber: String(row?.bankReferenceNumber || "").trim(),
      taxYear: String(row?.taxYear || "").trim(),
      paymentType: String(row?.paymentType || "").trim(),
      amount: String(row?.amount || "").trim(),
      paymentDateTime: String(row?.paymentDateTime || row?.createdOn || "").trim(),
      originalFileName: String(file.fileName || fileName),
      downloadedAt,
      downloadStatus: "downloaded",
      mimeType,
      portalRow: row,
    },
  });

  if (!saveResult?.success) {
    throw new Error(String(saveResult?.error || "Unable to save e-Pay Tax challan file"));
  }

  const record = saveResult.record || {};
  return {
    fileId: String(record.fileId || fileId),
    id: String(record.fileId || fileId),
    fileName: String(record.fileName || fileName),
    originalFileName: String(record.originalFileName || file.fileName || fileName),
    storedFileName: String(record.storedFileName || ""),
    mimeType: String(record.mimeType || mimeType),
    size: Number(record.fileSize || file.buffer?.length || 0),
    downloadedAt: String(record.downloadedAt || downloadedAt),
    category: String(record.category || "epay_tax_challan"),
    source: String(record.source || "epay_tax_challan"),
    documentKind: String(record.documentKind || "challan"),
    documentType: String(record.documentType || "challan"),
    companyId: String(record.companyId || companyId),
    workflowType: String(record.workflowType || scope.workflowType),
    storagePath: String(record.storagePath || saveResult.storagePath || ""),
  };
}

function isEpayTaxDashboardUrl(url = "") {
  const token = String(url || "").toLowerCase();
  return token.includes("/dashboard/e-pay-tax/e-pay-tax-dashboard");
}

async function waitForEpayTaxDashboard(page, timeoutMs = EPAY_TAX_WAIT_TIMEOUT_MS) {
  const deadline = Date.now() + Math.max(15000, Number(timeoutMs || EPAY_TAX_WAIT_TIMEOUT_MS));
  while (Date.now() < deadline) {
    await handlePortalPopup(page).catch(() => false);
    await handlePortalExternalNavigationConfirm(page).catch(() => false);
    await dismissPortalInterruptions(page).catch(() => {});

    const currentUrl = String(page.url() || "");
    if (isEpayTaxDashboardUrl(currentUrl)) {
      return true;
    }

    const contentReady = await findVisiblePortalLocator(page, [
      "mat-label.body-2-text",
      "mat-radio-group",
      "mat-radio-button .act-label",
      "label:has-text('Select Applicable Income Tax Act')",
      "div:has-text('Income-tax Act, 2025')",
      "div:has-text('Income-tax Act, 1961')",
    ]).catch(() => null);

    if (contentReady) {
      return true;
    }

    await page.waitForTimeout(500);
  }
  return false;
}

async function readEpayTaxContent(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const mainContainer = document.querySelector(".col-md-9") || document.body;
    const headingNode = mainContainer.querySelector("mat-label.body-2-text, mat-label, .body-2-text");
    const heading = normalize(headingNode?.textContent || "Select Applicable Income Tax Act");

    const radioButtons = Array.from(mainContainer.querySelectorAll("mat-radio-button"));
    const options = radioButtons.map((radioButton) => {
      const input = radioButton.querySelector("input[type='radio']");
      const labelContainer = radioButton.querySelector(".act-label");
      const parts = labelContainer
        ? Array.from(labelContainer.children).map((child) => normalize(child.textContent || "")).filter(Boolean)
        : [normalize(radioButton.textContent || "")].filter(Boolean);

      const title = parts[0] || "";
      const descriptionLines = parts.slice(1).filter(Boolean);
      const selected = (
        radioButton.classList.contains("mat-mdc-radio-checked")
        || Boolean(input?.checked)
      );

      return {
        title,
        descriptionLines,
        selected,
        inputId: String(input?.id || ""),
        value: String(input?.value || ""),
        actCode: (
          title.toLowerCase().includes("2025")
            ? "it_act_2025"
            : (title.toLowerCase().includes("1961") ? "it_act_1961" : "")
        ),
      };
    }).filter((item) => item.title || item.descriptionLines.length > 0).map((item, index) => ({
      ...item,
      actCode: item.actCode || `act_option_${index + 1}`,
    }));

    return {
      heading,
      options,
      currentUrl: window.location.href,
    };
  }).catch(() => ({
    heading: "Select Applicable Income Tax Act",
    options: [],
    currentUrl: String(page.url() || ""),
  }));
}

async function ensureEpayTaxSelection(page, selection = {}, options = {}) {
  const selectedInputId = String(selection.selectedInputId || "").trim();
  const selectedActCode = String(selection.selectedActCode || "").trim().toLowerCase();
  const selectedTitle = String(selection.selectedTitle || "").trim();
  await emitPortalStep(options, "selecting_income_tax_act", {
    selectedActCode: selectedActCode || null,
    selectedInputId: selectedInputId || null,
  });

  let targetControl = null;
  if (selectedInputId) {
    const escapedId = escapeAttributeValue(selectedInputId);
    targetControl = await waitForVisiblePortalLocator(page, [
      `.col-md-9 label[for="${escapedId}"]`,
      `.matCard-ctr label[for="${escapedId}"]`,
      `label[for="${escapedId}"]`,
      `input[type='radio'][id="${escapedId}"]`,
    ], 15000);
  }

  if (!targetControl && selectedActCode === "it_act_2025") {
    targetControl = await waitForVisiblePortalLocator(page, [
      "mat-radio-button:has-text('Income-tax Act, 2025') label",
      "label:has-text('Income-tax Act, 2025')",
      "mat-radio-button:has-text('Income-tax Act, 2025')",
    ], 15000);
  }

  if (!targetControl && selectedActCode === "it_act_1961") {
    targetControl = await waitForVisiblePortalLocator(page, [
      "mat-radio-button:has-text('Income-tax Act, 1961') label",
      "label:has-text('Income-tax Act, 1961')",
      "mat-radio-button:has-text('Income-tax Act, 1961')",
    ], 15000);
  }

  if (!targetControl && selectedTitle) {
    targetControl = await waitForVisiblePortalLocator(page, [
      `mat-radio-button:has-text("${selectedTitle}") label`,
      `label:has-text("${selectedTitle}")`,
      `mat-radio-button:has-text("${selectedTitle}")`,
    ], 12000);
  }

  if (!targetControl) {
    throw buildPortalFlowError(
      "EPAY_TAX_OPTION_NOT_FOUND",
      "Selected Income Tax Act option is not available on e-Pay Tax page.",
    );
  }

  await showClickMarker(page, targetControl, "Select Act").catch(() => {});
  await clickPortalElement(targetControl).catch(async () => {
    await targetControl.click({ force: true }).catch(() => {});
  });
  await targetControl.press(" ").catch(() => {});
  await page.waitForTimeout(350);

  const selectionVerified = await page.evaluate(({ inputId, actCode, title }) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (inputId) {
      const input = document.querySelector(`input[type="radio"][id="${inputId.replace(/"/g, '\\"')}"]`);
      if (input instanceof HTMLInputElement) {
        return Boolean(input.checked);
      }
    }

    const matchToken = actCode === "it_act_2025"
      ? "income-tax act, 2025"
      : (actCode === "it_act_1961" ? "income-tax act, 1961" : normalize(title));
    if (!matchToken) return false;

    const radios = Array.from(document.querySelectorAll("mat-radio-button"));
    for (const radio of radios) {
      const text = normalize(radio.textContent || "");
      if (!text.includes(matchToken)) continue;
      if (radio.classList.contains("mat-mdc-radio-checked")) return true;
      const input = radio.querySelector("input[type='radio']");
      if (input instanceof HTMLInputElement && input.checked) return true;
    }
    return false;
  }, {
    inputId: selectedInputId,
    actCode: selectedActCode,
    title: selectedTitle,
  }).catch(() => false);

  if (!selectionVerified) {
    throw buildPortalFlowError(
      "EPAY_TAX_OPTION_NOT_SELECTED",
      "Unable to confirm selected Income Tax Act on e-Pay Tax page.",
    );
  }
}

async function clickEpayTaxContinue(page, options = {}) {
  await emitPortalStep(options, "clicking_epay_tax_continue");
  const continueButton = await waitForVisiblePortalLocator(page, [
    ".col-md-9 button.large-button-primary.iconsAfter.nextIcon",
    ".matCard-ctr button.large-button-primary.iconsAfter.nextIcon",
    "button.large-button-primary.iconsAfter.nextIcon",
    "button:has-text('Continue')",
  ], 15000);

  if (!continueButton) {
    throw buildPortalFlowError(
      "EPAY_TAX_CONTINUE_NOT_FOUND",
      "Continue button was not found on e-Pay Tax Act selection page.",
    );
  }

  await showClickMarker(page, continueButton, "Continue").catch(() => {});
  await clickPortalElement(continueButton).catch(async () => {
    await continueButton.click({ force: true }).catch(() => {});
  });
  await page.waitForTimeout(900);
}

async function waitForEpayTaxPostContinueTable(page, timeoutMs = 30000) {
  const deadline = Date.now() + Math.max(10000, Number(timeoutMs || 30000));
  while (Date.now() < deadline) {
    await handlePortalPopup(page).catch(() => false);
    await handlePortalExternalNavigationConfirm(page).catch(() => false);
    await dismissPortalInterruptions(page).catch(() => {});

    const tableReady = await findVisiblePortalLocator(page, [
      ".col-md-12 mat-tab-group",
      ".col-md-12 .mat-mdc-tab-group",
      ".col-md-12 .paymentTable",
      ".col-md-12 ag-grid-angular",
      ".col-md-12 .ag-root-wrapper",
      ".col-md-12",
    ]).catch(() => null);

    if (tableReady) {
      return true;
    }
    await page.waitForTimeout(450);
  }
  return false;
}

async function activateEpayTab(page, label = "") {
  const escapedLabel = String(label || "").replace(/'/g, "\\'");
  if (!escapedLabel) return false;
  const tabLocator = await waitForVisiblePortalLocator(page, [
    `[role='tab']:has-text('${escapedLabel}')`,
    `.mdc-tab:has-text('${escapedLabel}')`,
    `div[role='tab']:has-text('${escapedLabel}')`,
    `span.mdc-tab__text-label:has-text('${escapedLabel}')`,
  ], 12000);
  if (!tabLocator) {
    return false;
  }
  await showClickMarker(page, tabLocator, label).catch(() => {});
  await clickPortalElement(tabLocator).catch(async () => {
    await tabLocator.click({ force: true }).catch(() => {});
  });
  await page.waitForTimeout(700);
  return true;
}

async function readActiveEpayTaxRows(page, options = {}) {
  const pageNumber = Math.max(1, Number(options?.pageNumber || 1) || 1);
  return page.evaluate(({ pageNumber: currentPageNumber }) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const lower = (value) => normalize(value).toLowerCase();
    const isVisible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(element);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    };
    const bodyRoot = (
      document.querySelector(".mat-mdc-tab-body.mat-mdc-tab-body-active")
      || document.querySelector(".mat-tab-body.mat-mdc-tab-body-active")
      || document.querySelector(".mat-tab-body-active")
      || Array.from(document.querySelectorAll("[role='tabpanel']")).find((node) => (
        node instanceof HTMLElement
        && node.getAttribute("aria-hidden") !== "true"
        && isVisible(node)
      ))
      || document.body
    );

    const findFromHeaders = (cellsByHeader, patterns) => {
      const matchers = patterns.map((pattern) => pattern instanceof RegExp ? pattern : new RegExp(String(pattern), "i"));
      for (const [header, value] of Object.entries(cellsByHeader)) {
        const normalizedHeader = lower(header).replace(/[^a-z0-9]+/g, " ").trim();
        if (matchers.some((matcher) => matcher.test(normalizedHeader))) {
          return normalize(value);
        }
      }
      return "";
    };

    const readRowsFromRoot = (root, mode = "table") => {
      if (!root) return null;
      const headerSelector = mode === "ag-grid"
        ? ".ag-header-cell .ag-header-cell-text, .ag-header-cell-text"
        : [
          "thead th",
          "thead [role='columnheader']",
          ".mat-mdc-header-row .mat-mdc-header-cell",
          ".mat-header-row .mat-header-cell",
          ".mat-mdc-header-cell",
          ".mat-header-cell",
          "[role='columnheader']",
        ].join(",");
      const rowSelector = mode === "ag-grid"
        ? ".ag-center-cols-container .ag-row"
        : [
          "tbody tr",
          ".mat-mdc-row",
          ".mat-row",
          "[role='row']",
        ].join(",");
      const cellSelector = mode === "ag-grid"
        ? ".ag-cell"
        : [
          "td",
          ".mat-mdc-cell",
          ".mat-cell",
          "[role='gridcell']",
          "[role='cell']",
        ].join(",");

      const headers = Array.from(root.querySelectorAll(headerSelector))
        .filter((node) => mode === "ag-grid" || isVisible(node))
        .map((node) => normalize(node.textContent || ""))
        .filter(Boolean);
      const rowNodes = Array.from(root.querySelectorAll(rowSelector)).filter((rowNode) => {
        if (!(rowNode instanceof HTMLElement) || !isVisible(rowNode)) return false;
        const rowText = lower(rowNode.textContent || "");
        if (!rowText || rowText.includes("no rows to show")) return false;
        if (rowNode.classList.contains("mat-mdc-header-row") || rowNode.classList.contains("mat-header-row")) return false;
        if (rowNode.querySelector(".mat-mdc-header-cell, .mat-header-cell, th") && !rowNode.querySelector("td, .mat-mdc-cell, .mat-cell")) {
          return false;
        }
        return rowNode.querySelectorAll(cellSelector).length > 0;
      });

      const rows = rowNodes.map((rowNode, rowIndex) => {
        const cellNodes = Array.from(rowNode.querySelectorAll(cellSelector))
          .filter((cellNode) => mode === "ag-grid" || isVisible(cellNode));
        const cells = cellNodes.map((cellNode) => normalize(cellNode.textContent || ""));
        const cellsByHeader = {};
        cells.forEach((cell, index) => {
          const header = headers[index] || `Column ${index + 1}`;
          cellsByHeader[header] = cell;
        });

        const crn = findFromHeaders(cellsByHeader, [/^crn$/, /^cin$/]) || normalize(cells[0] || "");
        const bankReferenceNumber = findFromHeaders(cellsByHeader, [/bank reference number/, /bank reference/]);
        const paymentType = findFromHeaders(cellsByHeader, [/type.*payment/, /payment type/, /tax payment/])
          || (mode === "ag-grid" ? normalize(cells[1] || "") : "");
        const taxYear = findFromHeaders(cellsByHeader, [/tax year/, /assessment year/, /assess.*year/])
          || (mode === "ag-grid" ? normalize(cells[2] || "") : "");
        const amount = findFromHeaders(cellsByHeader, [/amount/, /total.*tax/])
          || (mode === "ag-grid" ? normalize(cells[3] || "") : "");
        const modeText = findFromHeaders(cellsByHeader, [/^mode$/, /payment mode/])
          || (mode === "ag-grid" ? normalize(cells[4] || "") : "");
        const status = findFromHeaders(cellsByHeader, [/^status$/, /payment status/])
          || (mode === "ag-grid" ? normalize(cells[5] || "") : "");
        const createdOn = findFromHeaders(cellsByHeader, [/created on/, /created date/, /generated on/, /saved on/])
          || (mode === "ag-grid" ? normalize(cells[6] || "") : "");
        const validTill = findFromHeaders(cellsByHeader, [/valid till/, /valid up to/])
          || (mode === "ag-grid" ? normalize(cells[7] || "") : "");
        const savedOn = findFromHeaders(cellsByHeader, [/saved on/, /created on/, /payment date/, /date.*time/]) || createdOn;
        const paymentDateTime = findFromHeaders(cellsByHeader, [/payment date.*time/, /payment date/, /date.*time/]);
        const actionCell = cellNodes.find((cellNode, index) => {
          const header = lower(headers[index] || "");
          return header.includes("action") || Boolean(cellNode.querySelector("button, [role='button'], .mat-mdc-menu-trigger, mat-icon"));
        });
        const actionText = normalize(actionCell?.textContent || findFromHeaders(cellsByHeader, [/action/]));
        const hasActionMenu = Boolean(actionCell?.querySelector("button, [role='button'], .mat-mdc-menu-trigger, mat-icon"));
        const keyBase = [
          crn,
          bankReferenceNumber,
          paymentType,
          taxYear,
          amount,
          createdOn,
          paymentDateTime,
          validTill,
          currentPageNumber,
          rowIndex + 1,
        ].filter(Boolean).join("|");

        return {
          rowIndex,
          pageNumber: currentPageNumber,
          rowKey: keyBase || `page-${currentPageNumber}-row-${rowIndex + 1}`,
          crn,
          cin: crn,
          bankReferenceNumber,
          paymentType,
          taxYear,
          amount,
          mode: modeText,
          status,
          createdOn,
          validTill,
          savedOn,
          paymentDateTime,
          headers,
          cells,
          cellsByHeader,
          hasActionMenu,
          actionText,
          downloadAvailable: hasActionMenu || lower(actionText).includes("download"),
          rawText: normalize(rowNode.textContent || ""),
        };
      });

      return { headers, rows };
    };

    const roots = [
      { root: bodyRoot.querySelector(".ag-root-wrapper") || bodyRoot.querySelector("ag-grid-angular"), mode: "ag-grid" },
      ...Array.from(bodyRoot.querySelectorAll("table, .mat-mdc-table, .mat-table, .paymentTable, .table-responsive")).map((root) => ({ root, mode: "table" })),
      { root: bodyRoot, mode: "table" },
    ].filter((item) => item.root);

    let bestTable = { headers: [], rows: [] };
    for (const item of roots) {
      const table = readRowsFromRoot(item.root, item.mode);
      if (!table) continue;
      if ((table.rows?.length || 0) > (bestTable.rows?.length || 0)) {
        bestTable = table;
      } else if ((table.headers?.length || 0) > (bestTable.headers?.length || 0) && (bestTable.rows?.length || 0) === 0) {
        bestTable = table;
      }
    }

    const noDataRow = Array.from(bodyRoot.querySelectorAll(".mat-mdc-row, .mat-row, tr"))
      .find((row) => lower(row.textContent || "").includes("no rows"));
    const noRowsText = normalize(
      bodyRoot.querySelector("app-no-rows-overlay")?.textContent
      || bodyRoot.querySelector(".ag-overlay-no-rows-center")?.textContent
      || noDataRow?.textContent
      || "",
    );

    return {
      headers: bestTable.headers || [],
      rows: bestTable.rows || [],
      noRowsText,
      rowCount: (bestTable.rows || []).length,
    };
  }, { pageNumber }).catch(() => ({
    headers: [],
    rows: [],
    noRowsText: "",
    rowCount: 0,
  }));
}

async function readActiveEpayTableFingerprint(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const activeBody = (
      document.querySelector(".mat-mdc-tab-body.mat-mdc-tab-body-active")
      || document.querySelector(".mat-tab-body.mat-mdc-tab-body-active")
      || document.querySelector(".mat-tab-body-active")
      || document.body
    );
    const rowTexts = Array.from(activeBody.querySelectorAll(
      ".ag-center-cols-container .ag-row, tbody tr, .mat-mdc-row, .mat-row, [role='row']",
    ))
      .map((row) => normalize(row.textContent || ""))
      .filter(Boolean)
      .filter((text) => !text.toLowerCase().includes("no rows to show"));
    const pageText = normalize(
      activeBody.querySelector(".mat-mdc-paginator-range-label")?.textContent
      || activeBody.querySelector(".mat-paginator-range-label")?.textContent
      || "",
    );
    return `${pageText}::${rowTexts.join("||")}`;
  }).catch(() => "");
}

async function findEpayPaginatorButton(page, kind = "next") {
  const selectorsByKind = {
    first: [
      ".mat-mdc-paginator-navigation-first",
      ".mat-paginator-navigation-first",
      "button[aria-label='First page']",
      "button[aria-label*='first' i]",
      "button[title*='First' i]",
    ],
    previous: [
      ".mat-mdc-paginator-navigation-previous",
      ".mat-paginator-navigation-previous",
      "button[aria-label='Previous page']",
      "button[aria-label*='previous' i]",
      "button[title*='Previous' i]",
      "button:has-text('Prev')",
    ],
    next: [
      ".mat-mdc-paginator-navigation-next",
      ".mat-paginator-navigation-next",
      "button[aria-label='Next page']",
      "button[aria-label*='next' i]",
      "button[title*='Next' i]",
      "button:has-text('Next')",
    ],
  };

  for (const selector of selectorsByKind[kind] || selectorsByKind.next) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      const visible = await candidate.isVisible().catch(() => false);
      if (!visible) continue;
      const disabled = await candidate.evaluate((element) => {
        const disabledAttr = element.getAttribute("disabled");
        const ariaDisabled = String(element.getAttribute("aria-disabled") || "").toLowerCase() === "true";
        return Boolean(
          element.disabled
          || disabledAttr !== null
          || ariaDisabled
          || element.classList.contains("mat-mdc-button-disabled")
          || element.classList.contains("mat-button-disabled")
          || element.classList.contains("disabled")
        );
      }).catch(() => true);
      if (!disabled) return candidate;
    }
  }
  return null;
}

async function clickEpayPaginatorButton(page, kind = "next") {
  const button = await findEpayPaginatorButton(page, kind);
  if (!button) return false;
  const before = await readActiveEpayTableFingerprint(page);
  await showClickMarker(page, button, kind === "next" ? "Next page" : kind).catch(() => {});
  await clickPortalElement(button).catch(async () => {
    await button.click({ force: true }).catch(() => {});
  });
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    await page.waitForTimeout(250);
    const after = await readActiveEpayTableFingerprint(page);
    if (after && after !== before) return true;
  }
  return true;
}

async function resetEpayTableToFirstPage(page) {
  if (await clickEpayPaginatorButton(page, "first").catch(() => false)) {
    await page.waitForTimeout(400);
    return true;
  }
  for (let index = 0; index < 50; index += 1) {
    const moved = await clickEpayPaginatorButton(page, "previous").catch(() => false);
    if (!moved) return index > 0;
    await page.waitForTimeout(250);
  }
  return false;
}

async function readActiveEpayTaxRowsAcrossPages(page, options = {}) {
  const maxPages = Math.max(1, Math.min(300, Number(options?.maxPages || 300) || 300));
  const collectedRows = [];
  const seenRows = new Set();
  const seenPageFingerprints = new Set();
  let headers = [];
  let noRowsText = "";

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    const table = await readActiveEpayTaxRows(page, { pageNumber });
    if (!headers.length && Array.isArray(table?.headers) && table.headers.length) {
      headers = table.headers;
    }
    if (!noRowsText && table?.noRowsText) {
      noRowsText = table.noRowsText;
    }

    const pageFingerprint = normalizeText((table?.rows || []).map((row) => row.rowKey || row.rawText || "").join("||"));
    if (pageNumber > 1 && pageFingerprint && seenPageFingerprints.has(pageFingerprint)) {
      break;
    }
    if (pageFingerprint) {
      seenPageFingerprints.add(pageFingerprint);
    }

    for (const row of (Array.isArray(table?.rows) ? table.rows : [])) {
      const rowKey = normalizeText(row?.rowKey || row?.rawText || `page-${pageNumber}-row-${collectedRows.length + 1}`);
      if (rowKey && seenRows.has(rowKey)) continue;
      if (rowKey) seenRows.add(rowKey);
      collectedRows.push(row);
    }

    const moved = await clickEpayPaginatorButton(page, "next").catch(() => false);
    if (!moved) break;
    await page.waitForTimeout(450);
  }

  return {
    headers,
    rows: collectedRows,
    noRowsText,
    rowCount: collectedRows.length,
  };
}

function compactMatchToken(value = "") {
  return normalizeText(value).toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function amountMatchToken(value = "") {
  return String(value || "").replace(/[^0-9.-]+/g, "");
}

function epayRowsMatchSelector(row = {}, selector = {}) {
  const portalRowKey = normalizeText(selector.portalRowKey || selector.rowKey || "");
  if (portalRowKey && normalizeText(row.rowKey || "") === portalRowKey) {
    return true;
  }

  let score = 0;
  const selectorCin = compactMatchToken(selector.cin || selector.crn || "");
  const rowCin = compactMatchToken(row.cin || row.crn || "");
  if (selectorCin && rowCin && selectorCin === rowCin) score += 2;

  const selectorBank = compactMatchToken(selector.bankReferenceNumber || selector.bankReference || "");
  const rowBank = compactMatchToken(row.bankReferenceNumber || "");
  if (selectorBank && rowBank && selectorBank === rowBank) score += 2;

  const selectorTaxYear = compactMatchToken(selector.taxYear || "");
  const rowTaxYear = compactMatchToken(row.taxYear || "");
  if (selectorTaxYear && rowTaxYear && selectorTaxYear === rowTaxYear) score += 1;

  const selectorAmount = amountMatchToken(selector.amount || "");
  const rowAmount = amountMatchToken(row.amount || "");
  if (selectorAmount && rowAmount && selectorAmount === rowAmount) score += 1;

  const selectorDate = compactMatchToken(selector.paymentDateTime || selector.createdOn || "");
  const rowDate = compactMatchToken(row.paymentDateTime || row.createdOn || "");
  if (selectorDate && rowDate && (selectorDate === rowDate || selectorDate.includes(rowDate) || rowDate.includes(selectorDate))) {
    score += 1;
  }

  return score >= 3;
}

async function getVisibleActiveEpayRowLocator(page, targetRowIndex = 0) {
  const selectors = [
    ".mat-mdc-tab-body-active tbody tr",
    ".mat-tab-body-active tbody tr",
    ".mat-mdc-tab-body-active .mat-mdc-row",
    ".mat-tab-body-active .mat-row",
    ".mat-mdc-tab-body-active .ag-center-cols-container .ag-row",
    ".mat-tab-body-active .ag-center-cols-container .ag-row",
    "tbody tr",
    ".mat-mdc-row",
    ".mat-row",
    ".ag-center-cols-container .ag-row",
  ];

  for (const selector of selectors) {
    const locator = page.locator(selector);
    const count = await locator.count().catch(() => 0);
    let visibleRowIndex = 0;
    for (let index = 0; index < count; index += 1) {
      const candidate = locator.nth(index);
      const usable = await candidate.evaluate((element) => {
        if (!(element instanceof HTMLElement)) return false;
        const text = String(element.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
        if (!text || text.includes("no rows")) return false;
        if (element.classList.contains("mat-mdc-header-row") || element.classList.contains("mat-header-row")) return false;
        if (element.querySelector(".mat-mdc-header-cell, .mat-header-cell, th") && !element.querySelector("td, .mat-mdc-cell, .mat-cell, .ag-cell")) {
          return false;
        }
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && style.opacity !== "0" && rect.width > 0 && rect.height > 0;
      }).catch(() => false);
      if (!usable) continue;
      if (visibleRowIndex === targetRowIndex) return candidate;
      visibleRowIndex += 1;
    }
    if (visibleRowIndex > 0) break;
  }
  return null;
}

async function findEpayPaymentHistoryRowForDownload(page, selector = {}, options = {}) {
  await activateEpayTab(page, "Payment History");
  await resetEpayTableToFirstPage(page).catch(() => false);
  const maxPages = Math.max(1, Math.min(300, Number(options?.maxPages || 300) || 300));

  for (let pageNumber = 1; pageNumber <= maxPages; pageNumber += 1) {
    const table = await readActiveEpayTaxRows(page, { pageNumber });
    const rows = Array.isArray(table?.rows) ? table.rows : [];
    const row = rows.find((candidate) => epayRowsMatchSelector(candidate, selector));
    if (row) {
      const rowLocator = await getVisibleActiveEpayRowLocator(page, Number(row.rowIndex || 0));
      if (rowLocator) {
        return { row, rowLocator, pageNumber };
      }
    }
    const moved = await clickEpayPaginatorButton(page, "next").catch(() => false);
    if (!moved) break;
    await page.waitForTimeout(450);
  }
  return null;
}

async function findEpayRowActionButton(rowLocator) {
  if (!rowLocator) return null;
  const selectors = [
    ".mat-mdc-menu-trigger",
    "button[mat-icon-button]",
    "button.mat-mdc-icon-button",
    "button:has(.mat-mdc-button-touch-target)",
    "button",
    "[role='button']",
  ];
  for (const selector of selectors) {
    const buttons = rowLocator.locator(selector);
    const count = await buttons.count().catch(() => 0);
    for (let index = count - 1; index >= 0; index -= 1) {
      const candidate = buttons.nth(index);
      const visible = await candidate.isVisible().catch(() => false);
      if (visible) return candidate;
    }
  }
  return null;
}

export async function downloadEpayTaxChallanFile(page, rowSelector = {}, payload = {}, options = {}) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    throw buildPortalFlowError("SESSION_REQUIRED", "Income Tax session page is not available.");
  }
  await handlePortalPopup(page).catch(() => false);
  await dismissPortalInterruptions(page).catch(() => {});
  await emitPortalStep(options, "finding_epay_tax_payment_history_row");

  const matched = await findEpayPaymentHistoryRowForDownload(page, rowSelector, options);
  if (!matched?.rowLocator) {
    throw buildPortalFlowError("EPAY_TAX_CHALLAN_ROW_NOT_FOUND", "Matching Payment History row was not found on e-Pay Tax page.");
  }

  const actionButton = await findEpayRowActionButton(matched.rowLocator);
  if (!actionButton) {
    throw buildPortalFlowError("EPAY_TAX_CHALLAN_ACTION_NOT_FOUND", "Payment History row action menu was not found.");
  }

  await emitPortalStep(options, "opening_epay_tax_challan_action_menu", { pageNumber: matched.pageNumber });
  await showClickMarker(page, actionButton, "Actions").catch(() => {});
  await clickPortalElement(actionButton).catch(async () => {
    await actionButton.click({ force: true }).catch(() => {});
  });
  await page.waitForTimeout(350);

  const downloadButton = await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('Download')",
    "[role='menuitem']:has-text('Download')",
    ".mat-mdc-menu-panel button:has-text('Download')",
    ".cdk-overlay-pane button:has-text('Download')",
    "button:has-text('Download')",
    "a:has-text('Download')",
  ], 12000);

  if (!downloadButton) {
    throw buildPortalFlowError("EPAY_TAX_CHALLAN_DOWNLOAD_NOT_FOUND", "Download option was not found in the Payment History action menu.");
  }

  await emitPortalStep(options, "clicking_epay_tax_challan_download");
  let download = await startPortalDownload(
    page,
    downloadButton,
    "e-Pay Tax challan download",
    [/challan/i, /receipt/i, /download/i, /payment/i, /epay/i],
  ).catch(() => null);

  if (!download) {
    const fallback = await resolveDownloadFallback(page, {
      fallbackName: buildEpayChallanFileName(matched.row, "epay-tax-challan.pdf"),
      responsePatterns: [/challan/i, /receipt/i, /download/i, /payment/i, /epay/i],
    }).catch(() => null);
    download = fallback?.download || null;
  }

  if (!download) {
    throw buildPortalFlowError("EPAY_TAX_CHALLAN_DOWNLOAD_FAILED", "Download click did not return a challan file.");
  }

  const file = await extractPortalDownloadBuffer(download, "epay_tax_challan", "pdf");
  const savedFile = await saveEpayChallanFile({ payload, row: matched.row, file });
  await emitPortalStep(options, "saved_epay_tax_challan_file", { fileId: savedFile.fileId });

  return {
    success: true,
    status: "completed",
    currentUrl: String(page.url() || ""),
    row: matched.row,
    file: savedFile,
  };
}

function sortAssessmentYears(values = []) {
  const normalized = [];
  const seen = new Set();
  for (const value of values) {
    const text = normalizeText(value);
    const match = text.match(/(20\d{2})\s*-\s*(\d{2})/);
    const label = match ? `${match[1]}-${match[2]}` : text;
    if (!label || seen.has(label)) continue;
    seen.add(label);
    normalized.push(label);
  }
  normalized.sort((left, right) => {
    const leftYear = Number((left.match(/(20\d{2})/) || [])[1] || 0);
    const rightYear = Number((right.match(/(20\d{2})/) || [])[1] || 0);
    return rightYear - leftYear;
  });
  return normalized;
}

async function collectEpayTaxTableData(page, options = {}) {
  const rowsByTab = {};
  const tabSummaries = [];

  for (const tab of EPAY_TAB_DEFINITIONS) {
    await emitPortalStep(options, "reading_epay_tax_tab", { tabKey: tab.key, tabLabel: tab.label });
    const activated = await activateEpayTab(page, tab.label);
    if (!activated) {
      rowsByTab[tab.key] = [];
      tabSummaries.push({
        key: tab.key,
        label: tab.label,
        available: false,
        rowCount: 0,
      });
      continue;
    }

    await resetEpayTableToFirstPage(page).catch(() => false);
    const table = await readActiveEpayTaxRowsAcrossPages(page, options);
    const rows = Array.isArray(table?.rows) ? table.rows : [];
    rowsByTab[tab.key] = rows;
    tabSummaries.push({
      key: tab.key,
      label: tab.label,
      available: true,
      rowCount: rows.length,
      noRowsText: normalizeText(table?.noRowsText || ""),
    });
  }

  const taxYears = sortAssessmentYears(Object.values(rowsByTab)
    .flat()
    .map((row) => normalizeText(row?.taxYear || ""))
    .filter(Boolean));
  const paymentTypes = Array.from(new Set(Object.values(rowsByTab)
    .flat()
    .map((row) => normalizeText(row?.paymentType || ""))
    .filter(Boolean)));

  await activateEpayTab(page, "Generated Challans").catch(() => false);

  return {
    capturedAt: new Date().toISOString(),
    currentUrl: String(page.url() || ""),
    tabs: tabSummaries,
    rowsByTab,
    filterOptions: {
      taxYears,
      paymentTypes: paymentTypes.sort((left, right) => left.localeCompare(right)),
    },
  };
}

async function openEpayTaxViaMenu(page, options = {}) {
  await emitPortalStep(options, "opening_efile_menu");
  const efileTrigger = await waitForVisiblePortalLocator(page, [
    "#e-File .mat-mdc-button-touch-target",
    "a#e-File .mat-mdc-button-touch-target",
    "#e-File",
    "a#e-File",
    "[role='menuitem']:has-text('e-File')",
    "a:has-text('e-File')",
  ], 25000);

  if (!efileTrigger) {
    throw buildPortalFlowError("EFILE_MENU_NOT_FOUND", "Unable to locate e-File menu in portal header.");
  }
  await showClickMarker(page, efileTrigger, "e-File").catch(() => {});
  await efileTrigger.hover({ timeout: 10000 }).catch(async () => {
    await clickPortalElement(efileTrigger).catch(() => {});
  });

  let epayTaxMenu = await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('e-Pay Tax')",
    "[role='menuitem']:has-text('e-Pay Tax')",
    "button:has-text('e-Pay Tax')",
    "span:has-text('e-Pay Tax')",
  ], 1600);

  if (!epayTaxMenu) {
    await clickPortalElement(efileTrigger).catch(() => {});
    epayTaxMenu = await waitForVisiblePortalLocator(page, [
      "button[mat-menu-item]:has-text('e-Pay Tax')",
      "[role='menuitem']:has-text('e-Pay Tax')",
      "button:has-text('e-Pay Tax')",
      "span:has-text('e-Pay Tax')",
    ], 12000);
  }

  await emitPortalStep(options, "opening_epay_tax_menu");

  if (!epayTaxMenu) {
    throw buildPortalFlowError("EPAY_TAX_MENU_NOT_FOUND", "Unable to locate e-Pay Tax option under e-File menu.");
  }

  await showClickMarker(page, epayTaxMenu, "e-Pay Tax").catch(() => {});
  await clickPortalElement(epayTaxMenu);
}

export async function openEpayTaxDashboard(page, options = {}) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    throw buildPortalFlowError("SESSION_REQUIRED", "Income Tax session page is not available.");
  }

  await waitForPortalDashboard(page, 120000);
  await handlePortalPopup(page).catch(() => false);
  await dismissPortalInterruptions(page).catch(() => {});

  await openEpayTaxViaMenu(page, options).catch(async () => {
    await emitPortalStep(options, "opening_epay_tax_direct_url");
    await gotoPortalPage(page, PORTAL_EPAY_TAX_DASHBOARD_URL, { timeout: 120000 });
  });

  await emitPortalStep(options, "waiting_epay_tax_dashboard");
  const reachedDashboard = await waitForEpayTaxDashboard(page, EPAY_TAX_WAIT_TIMEOUT_MS);
  if (!reachedDashboard) {
    throw buildPortalFlowError(
      "EPAY_TAX_DASHBOARD_NOT_FOUND",
      "e-Pay Tax dashboard did not load after menu navigation.",
    );
  }

  const rawContent = await readEpayTaxContent(page);
  const optionsPayload = Array.isArray(rawContent?.options)
    ? rawContent.options.map((item, index) => ({
      ...item,
      actCode: String(item?.actCode || deriveActCodeFromTitle(item?.title, `act_option_${index + 1}`)),
    }))
    : [];

  await emitPortalStep(options, "epay_tax_ready_for_selection");
  return {
    success: true,
    status: "completed",
    dashboardUrl: String(page.url() || PORTAL_EPAY_TAX_DASHBOARD_URL),
    content: {
      heading: normalizeText(rawContent?.heading || "Select Applicable Income Tax Act"),
      options: optionsPayload,
      currentUrl: String(rawContent?.currentUrl || page.url() || ""),
    },
  };
}

export async function continueEpayTaxSelection(page, selection = {}, options = {}) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) {
    throw buildPortalFlowError("SESSION_REQUIRED", "Income Tax session page is not available.");
  }
  await waitForEpayTaxDashboard(page, EPAY_TAX_WAIT_TIMEOUT_MS);
  await handlePortalPopup(page).catch(() => false);
  await dismissPortalInterruptions(page).catch(() => {});
  await ensureEpayTaxSelection(page, selection, options);
  await clickEpayTaxContinue(page, options);
  await emitPortalStep(options, "waiting_epay_tax_table_after_continue");
  await waitForEpayTaxPostContinueTable(page, 45000);
  await emitPortalStep(options, "reading_epay_tax_tables");
  const tableData = await collectEpayTaxTableData(page, options).catch(() => ({
    capturedAt: new Date().toISOString(),
    currentUrl: String(page.url() || ""),
    tabs: [],
    rowsByTab: {},
    filterOptions: { taxYears: [], paymentTypes: [] },
  }));

  return {
    success: true,
    status: "completed",
    currentUrl: String(page.url() || ""),
    message: "Income Tax Act selection submitted. Continue clicked on portal.",
    tableData,
  };
}
