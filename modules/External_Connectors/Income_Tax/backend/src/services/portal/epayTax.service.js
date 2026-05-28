import { PORTAL_EPAY_TAX_DASHBOARD_URL } from "../../utils/constants.js";
import { getMimeTypeByFileName } from "../../utils/mimeTypes.js";
import { normalizeSafeFileName } from "../../utils/safePath.js";
import { gotoPortalPage, waitForPortalDashboard } from "./portalNavigation.service.js";
import {
  clickPortalElement,
  dismissPortalInterruptions,
  findVisiblePortalLocator,
  handlePortalExternalNavigationConfirm,
  handlePortalPopup,
  showClickMarker,
  waitForVisiblePortalLocator,
} from "./portalLogin.service.js";
import { saveScopedFile } from "../storage/fileStore.service.js";
import { maskPortalUserId } from "./incomeTaxSessionStore.service.js";
import { extractPortalDownloadBuffer, startPortalDownload } from "./portalDownload.service.js";

const EPAY_TAX_WAIT_TIMEOUT_MS = 120000;
const EPAY_TAB_DEFINITIONS = [
  { key: "saved_drafts", label: "Saved Drafts" },
  { key: "generated_challans", label: "Generated Challans" },
  { key: "payment_history", label: "Payment History" },
];

function normalizeText(value = "") {
  return String(value || "").replace(/\s+/g, " ").trim();
}

function escapeAttributeValue(value = "") {
  return String(value || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function deriveActCodeFromTitle(title = "", fallback = "act_option") {
  const token = String(title || "").toLowerCase();
  if (token.includes("2025")) return "income_tax_act_2025";
  if (token.includes("1961")) return "income_tax_act_1961";
  return String(fallback || "act_option");
}

function normalizeApplicableActKey(value = "", fallbackLabel = "") {
  const token = normalizeText(value).toLowerCase().replace(/\s+/g, "_").replace(/-/g, "_");
  if (token === "income_tax_act_2025" || token === "it_act_2025") return "income_tax_act_2025";
  if (token === "income_tax_act_1961" || token === "it_act_1961") return "income_tax_act_1961";
  return deriveActCodeFromTitle(fallbackLabel || value || "", token || "income_tax_act_unknown");
}

function normalizeEpayTabKey(value = "") {
  const token = normalizeText(value).toLowerCase().replace(/\s+/g, "_").replace(/-/g, "_");
  if (token === "saved_drafts" || token === "saved_draft") return "saved_drafts";
  if (token === "generated_challans" || token === "generated_challan") return "generated_challans";
  if (token === "payment_history" || token === "payment_histories") return "payment_history";
  return "generated_challans";
}

function buildApplicableActOption(option = {}, index = 0) {
  const title = normalizeText(option?.title || option?.label || "");
  const applicableActLabel = title || `Income-tax Act Option ${index + 1}`;
  const applicableActKey = normalizeApplicableActKey(option?.actCode || option?.value || option?.applicableActKey || "", applicableActLabel);
  return {
    applicableActKey,
    applicableActLabel,
    title: applicableActLabel,
    descriptionLines: Array.isArray(option?.descriptionLines) ? option.descriptionLines.map((line) => normalizeText(line)).filter(Boolean) : [],
    selected: Boolean(option?.selected),
    inputId: String(option?.inputId || "").trim() || null,
    value: String(option?.value || "").trim() || null,
    portalOrder: index + 1,
    actCode: applicableActKey,
  };
}

function dedupeApplicableActOptions(options = []) {
  const rows = Array.isArray(options) ? options : [];
  const byKey = new Map();
  for (const item of rows) {
    const applicableActKey = normalizeApplicableActKey(item?.applicableActKey || item?.actCode || "", item?.applicableActLabel || item?.title || "");
    const applicableActLabel = normalizeText(item?.applicableActLabel || item?.title || "");
    if (!applicableActKey || !applicableActLabel) continue;
    const dedupeKey = `${applicableActKey}::${applicableActLabel.toLowerCase()}`;
    if (!byKey.has(dedupeKey)) {
      byKey.set(dedupeKey, {
        ...item,
        applicableActKey,
        applicableActLabel,
        title: applicableActLabel,
        selected: Boolean(item?.selected),
      });
      continue;
    }
    const existing = byKey.get(dedupeKey) || {};
    if (!existing.selected && item?.selected) {
      byKey.set(dedupeKey, {
        ...existing,
        selected: true,
        inputId: item?.inputId || existing.inputId || null,
        value: item?.value || existing.value || null,
      });
    }
  }

  return Array.from(byKey.values()).map((item, index) => ({
    ...item,
    portalOrder: index + 1,
  }));
}

function normalizeEpayAmountToken(value = "") {
  return normalizeText(value).replace(/[^0-9.]/g, "");
}

function buildPaymentHistoryRowUid(row = {}, scope = {}) {
  const companyId = String(scope.companyId || "").trim() || "na";
  const workflowType = String(scope.workflowType || "deductor").trim() || "deductor";
  const applicableActKey = String(scope.applicableActKey || "income_tax_act_unknown").trim() || "income_tax_act_unknown";
  return [
    companyId,
    workflowType,
    applicableActKey,
    "payment_history",
    normalizeText(row.cin || "").toLowerCase() || "na",
    normalizeText(row.bankReferenceNumber || "").toLowerCase() || "na",
    normalizeText(row.paymentDateTime || "").toLowerCase() || "na",
    normalizeEpayAmountToken(row.amount || "") || "na",
  ].join("|");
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

function isEpayTaxDashboardUrl(url = "") {
  const token = String(url || "").toLowerCase();
  return (
    token.includes("/dashboard/e-pay-tax/e-pay-tax-dashboard")
    || token.includes("/dashboard/e-pay-tax")
  );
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
      "mat-label.body-2-text:has-text('Select Applicable Income Tax Act')",
      "mat-label:has-text('Select Applicable Income Tax Act')",
      "div:has-text('Select Applicable Income Tax Act')",
      "label:has-text('Select Applicable Income Tax Act')",
      "div:has-text('Income-tax Act, 2025')",
      "div:has-text('Income-tax Act, 1961')",
      "[role='tab']:has-text('Saved Drafts')",
      "[role='tab']:has-text('Generated Challans')",
      "[role='tab']:has-text('Payment History')",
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
            ? "income_tax_act_2025"
            : (title.toLowerCase().includes("1961") ? "income_tax_act_1961" : "")
        ),
      };
    }).filter((item) => item.title || item.descriptionLines.length > 0).map((item, index) => ({
      ...item,
      actCode: item.actCode || `act_option_${index + 1}`,
    }));

    // Fallback for newer portal layouts where `.act-label` may render outside strict mat-radio-button parsing.
    if (options.length === 0) {
      const actLabelBlocks = Array.from(mainContainer.querySelectorAll(".act-label"));
      for (const block of actLabelBlocks) {
        const children = Array.from(block.querySelectorAll(":scope > div"));
        const parts = (children.length > 0
          ? children.map((child) => normalize(child.textContent || ""))
          : [normalize(block.textContent || "")]
        ).filter(Boolean);
        if (parts.length === 0) continue;

        const matchedTitle = parts.find((line) => /income-tax act,\s*(2025|1961)/i.test(line)) || parts[0];
        if (!matchedTitle) continue;
        const descriptionLines = parts.filter((line) => line && line !== matchedTitle);
        const hostRadio = block.closest("mat-radio-button");
        const hostInput = hostRadio ? hostRadio.querySelector("input[type='radio']") : null;
        const selected = Boolean(
          hostRadio?.classList?.contains("mat-mdc-radio-checked")
          || (hostInput instanceof HTMLInputElement && hostInput.checked)
        );
        options.push({
          title: matchedTitle,
          descriptionLines,
          selected,
          inputId: String(hostInput?.id || ""),
          value: String(hostInput?.value || ""),
          actCode: (
            matchedTitle.toLowerCase().includes("2025")
              ? "income_tax_act_2025"
              : (matchedTitle.toLowerCase().includes("1961") ? "income_tax_act_1961" : "")
          ),
        });
      }
    }

    const isActOption = (item) => {
      const title = normalize(item?.title || "").toLowerCase();
      const description = Array.isArray(item?.descriptionLines)
        ? item.descriptionLines.map((line) => normalize(line).toLowerCase()).join(" ")
        : "";
      if (/income-tax act,\s*(2025|1961)/i.test(title)) return true;
      if (/income-tax act,\s*(2025|1961)/i.test(description)) return true;
      return false;
    };

    const actOptions = options.filter((item) => isActOption(item));

    return {
      heading,
      options: actOptions,
      currentUrl: window.location.href,
    };
  }).catch(() => ({
    heading: "Select Applicable Income Tax Act",
    options: [],
    currentUrl: String(page.url() || ""),
  }));
}

export async function fetchApplicableIncomeTaxActs(page, options = {}) {
  await emitPortalStep(options, "fetching_epay_applicable_acts");
  const content = await readEpayTaxContent(page);
  const optionsPayloadRaw = Array.isArray(content?.options)
    ? content.options.map((item, index) => buildApplicableActOption(item, index))
    : [];
  const optionsPayload = dedupeApplicableActOptions(optionsPayloadRaw);
  if (optionsPayload.length > 0) {
    return optionsPayload;
  }

  const fallbackLabels = await page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const rows = Array.from(document.querySelectorAll(".act-label > div, mat-option, [role='option'], div, span"));
    const values = [];
    for (const row of rows) {
      const text = normalize(row?.textContent || "");
      if (!/^income-tax act,\s*(2025|1961)$/i.test(text) && !/income-tax act,\s*(2025|1961)/i.test(text)) continue;
      values.push(text);
    }
    return Array.from(new Set(values));
  }).catch(() => []);

  const fallbackOptions = (Array.isArray(fallbackLabels) ? fallbackLabels : [])
    .map((label, index) => buildApplicableActOption({ title: label }, index));
  return dedupeApplicableActOptions(fallbackOptions);
}

async function ensureEpayTaxSelection(page, selection = {}, options = {}) {
  const selectedInputId = String(selection.selectedInputId || "").trim();
  const selectedActCode = normalizeApplicableActKey(selection.selectedActCode || "", selection.selectedTitle || "");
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

  if (!targetControl && selectedActCode === "income_tax_act_2025") {
    targetControl = await waitForVisiblePortalLocator(page, [
      "mat-radio-button:has-text('Income-tax Act, 2025') label",
      "label:has-text('Income-tax Act, 2025')",
      "mat-radio-button:has-text('Income-tax Act, 2025')",
    ], 15000);
  }

  if (!targetControl && selectedActCode === "income_tax_act_1961") {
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

    const matchToken = actCode === "income_tax_act_2025"
      ? "income-tax act, 2025"
      : (actCode === "income_tax_act_1961" ? "income-tax act, 1961" : normalize(title));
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

  const acts = await fetchApplicableIncomeTaxActs(page, options).catch(() => []);
  return acts.find((item) => item?.selected)
    || acts.find((item) => String(item?.applicableActKey || "") === String(selectedActCode || ""))
    || acts.find((item) => normalizeText(item?.applicableActLabel || "").toLowerCase() === normalizeText(selectedTitle || "").toLowerCase())
    || null;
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

async function readActiveEpayTaxRows(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const bodyRoot = (
      document.querySelector(".mat-mdc-tab-body.mat-mdc-tab-body-active")
      || document.querySelector(".mat-tab-body.mat-mdc-tab-body-active")
      || document.querySelector(".mat-tab-body-active")
      || document.body
    );
    const gridRoot = (
      bodyRoot.querySelector(".ag-root-wrapper")
      || bodyRoot.querySelector("ag-grid-angular")
      || bodyRoot
    );

    const headers = [];
    const headerByColId = {};
    const headerCells = Array.from(gridRoot.querySelectorAll(".ag-header-cell"));
    for (const headerCell of headerCells) {
      const headerText = normalize(headerCell.querySelector(".ag-header-cell-text")?.textContent || headerCell.textContent || "");
      const colId = normalize(
        headerCell.getAttribute("col-id")
        || headerCell.querySelector("[col-id]")?.getAttribute("col-id")
        || "",
      );
      if (!headerText && !colId) continue;
      headers.push({ colId, text: headerText });
      if (colId) headerByColId[colId] = headerText || colId;
    }

    const rowNodes = Array.from(gridRoot.querySelectorAll(".ag-center-cols-container [role='row'].ag-row"));
    const noRowsText = normalize(gridRoot.querySelector("app-no-rows-overlay")?.textContent || "");

    const rows = rowNodes.map((rowNode, rowIndex) => {
      const cellNodes = Array.from(rowNode.querySelectorAll("[role='gridcell']"));
      const cellsByHeader = {};
      const cellsByColId = {};
      let hasMenuAction = false;
      for (const cellNode of cellNodes) {
        const colId = normalize(cellNode.getAttribute("col-id") || "");
        const cellValue = normalize(cellNode.textContent || "");
        if (colId) {
          cellsByColId[colId] = cellValue;
          const headerText = headerByColId[colId] || colId;
          cellsByHeader[headerText] = cellValue;
        }
        const iconValue = normalize(cellNode.querySelector("mat-icon")?.textContent || "").toLowerCase();
        if (iconValue.includes("more_vert")) {
          hasMenuAction = true;
        }
      }
      if (!hasMenuAction) {
        hasMenuAction = Boolean(rowNode.querySelector("button[aria-haspopup='menu']"));
      }

      const keyBase = [
        normalize(cellsByColId.crn || ""),
        normalize(cellsByColId.cin || ""),
        normalize(cellsByColId.brnNum || ""),
        normalize(cellsByColId.paymentType || ""),
        normalize(cellsByColId.assessmentYear || cellsByColId.taxYear || ""),
        normalize(cellsByColId.amount || ""),
        normalize(cellsByColId.paymentTime || ""),
      ].filter(Boolean).join("|");

      return {
        rowIndex: Number(rowNode.getAttribute("row-index") || rowIndex),
        rowOrder: rowIndex,
        rowKey: keyBase || `row-${rowIndex + 1}`,
        cellsByColId,
        cellsByHeader,
        hasMenuAction,
        rawText: normalize(rowNode.textContent || ""),
      };
    });

    return {
      headers,
      rows,
      noRowsText,
      rowCount: rows.length,
    };
  }).catch(() => ({
    headers: [],
    rows: [],
    noRowsText: "",
    rowCount: 0,
  }));
}

async function readEpayPaginationState(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const rows = Array.from(document.querySelectorAll("span, div, p"));
    let label = "";
    for (const node of rows) {
      const text = normalize(node.textContent || "");
      if (/^\d+\s+of\s+\d+\s+pages$/i.test(text)) {
        label = text;
        break;
      }
    }
    const parsed = label.match(/(\d+)\s+of\s+(\d+)\s+pages/i);
    const currentPage = parsed ? Number(parsed[1]) : 1;
    const totalPages = parsed ? Number(parsed[2]) : 1;
    return { label, currentPage, totalPages };
  }).catch(() => ({ label: "", currentPage: 1, totalPages: 1 }));
}

async function clickEpayPaginationNext(page) {
  const nextButton = await findVisiblePortalLocator(page, [
    "button.buttonPag:has(img[alt='right arrow'])",
    "button:has(img[src*='nextPageEnable'])",
    "button:has(img[alt*='right arrow'])",
  ]).catch(() => null);
  if (!nextButton) return false;
  const disabled = await nextButton.evaluate((node) => {
    if (!(node instanceof HTMLElement)) return true;
    const disabledAttr = node.hasAttribute("disabled") || String(node.getAttribute("aria-disabled") || "").toLowerCase() === "true";
    const className = String(node.className || "").toLowerCase();
    const disabledByClass = className.includes("disabled") || className.includes("mat-mdc-button-disabled");
    const img = node.querySelector("img");
    const src = String(img?.getAttribute("src") || "").toLowerCase();
    const alt = String(img?.getAttribute("alt") || "").toLowerCase();
    return Boolean(disabledAttr || disabledByClass || src.includes("disable") || alt.includes("disabled"));
  }).catch(() => true);
  if (disabled) return false;
  await showClickMarker(page, nextButton, "Next Page").catch(() => {});
  await clickPortalElement(nextButton).catch(async () => {
    await nextButton.click({ force: true }).catch(() => {});
  });
  return true;
}

function mapEpayRowForTab(tabKey, row, context = {}) {
  const normalizedTabKey = normalizeEpayTabKey(tabKey);
  const lowerHeaderMap = {};
  for (const [header, value] of Object.entries(row?.cellsByHeader || {})) {
    lowerHeaderMap[normalizeText(header).toLowerCase()] = normalizeText(value || "");
  }
  const byCol = row?.cellsByColId || {};
  const findByHeader = (patterns = []) => {
    for (const pattern of patterns) {
      const matcher = pattern instanceof RegExp ? pattern : new RegExp(String(pattern || ""), "i");
      for (const [header, value] of Object.entries(lowerHeaderMap)) {
        if (matcher.test(header) && value) return value;
      }
    }
    return "";
  };
  const pageNumber = Number(context.pageNumber || 1);
  if (normalizedTabKey === "saved_drafts") {
    const typeOfPayment = findByHeader([/type of payment/i, /^payment type$/i]) || normalizeText(byCol.paymentType || "");
    const assessmentYear = findByHeader([/assessment year/i, /tax year/i]) || normalizeText(byCol.assessmentYear || byCol.taxYear || "");
    const savedOn = findByHeader([/saved on/i, /created on/i]) || normalizeText(byCol.createdOn || "");
    return {
      rowKey: String(row?.rowKey || `saved-${pageNumber}-${row?.rowOrder || 0}`),
      rowUid: [
        String(context.companyId || "").trim() || "na",
        String(context.workflowType || "deductor").trim() || "deductor",
        String(context.applicableActKey || "income_tax_act_unknown").trim() || "income_tax_act_unknown",
        normalizedTabKey,
        typeOfPayment.toLowerCase() || "na",
        assessmentYear.toLowerCase() || "na",
        savedOn.toLowerCase() || "na",
      ].join("|"),
      tabKey: normalizedTabKey,
      slNo: Number(row?.rowOrder || 0) + 1,
      typeOfPayment,
      assessmentYear,
      savedOn,
      portalRowIndex: Number(row?.rowIndex || 0),
      portalPageNumber: pageNumber,
      applicableActKey: String(context.applicableActKey || ""),
      applicableActLabel: String(context.applicableActLabel || ""),
      portalRow: row,
    };
  }
  if (normalizedTabKey === "payment_history") {
    const cin = normalizeText(byCol.cin || findByHeader([/^cin$/i]));
    const bankReferenceNumber = normalizeText(byCol.brnNum || findByHeader([/bank reference/i, /brn/i]));
    const assessmentYear = normalizeText(byCol.assessmentYear || byCol.taxYear || findByHeader([/assessment year/i, /tax year/i]));
    const typeOfPayment = normalizeText(byCol.paymentType || findByHeader([/type of payment/i, /^payment type$/i]));
    const amount = normalizeText(byCol.amount || findByHeader([/^amount/i]));
    const paymentDateTime = normalizeText(byCol.paymentTime || findByHeader([/payment date/i, /payment time/i, /date & time/i]));
    return {
      rowKey: String(row?.rowKey || `ph-${pageNumber}-${row?.rowOrder || 0}`),
      rowUid: buildPaymentHistoryRowUid({
        cin,
        bankReferenceNumber,
        paymentDateTime,
        amount,
      }, context),
      tabKey: normalizedTabKey,
      slNo: Number(row?.rowOrder || 0) + 1,
      cin,
      bankReferenceNumber,
      assessmentYear,
      typeOfPayment,
      amount,
      paymentDateTime,
      portalRowIndex: Number(row?.rowIndex || 0),
      portalPageNumber: pageNumber,
      applicableActKey: String(context.applicableActKey || ""),
      applicableActLabel: String(context.applicableActLabel || ""),
      hasMenuAction: Boolean(row?.hasMenuAction),
      portalRow: row,
    };
  }
  const crn = normalizeText(byCol.crn || findByHeader([/^crn$/i]));
  const typeOfPayment = normalizeText(byCol.paymentType || findByHeader([/type of payment/i, /^payment type$/i]));
  const assessmentYear = normalizeText(byCol.assessmentYear || byCol.taxYear || findByHeader([/assessment year/i, /tax year/i]));
  const amount = normalizeText(byCol.amount || findByHeader([/^amount/i]));
  const mode = normalizeText(byCol.mode || findByHeader([/^mode$/i, /payment mode/i]));
  const status = normalizeText(byCol.status || findByHeader([/^status$/i]));
  const createdOn = normalizeText(byCol.createdOn || findByHeader([/created on/i]));
  const validTill = normalizeText(byCol.validTill || findByHeader([/valid till/i]));
  return {
    rowKey: String(row?.rowKey || `gc-${pageNumber}-${row?.rowOrder || 0}`),
    rowUid: [
      String(context.companyId || "").trim() || "na",
      String(context.workflowType || "deductor").trim() || "deductor",
      String(context.applicableActKey || "income_tax_act_unknown").trim() || "income_tax_act_unknown",
      normalizedTabKey,
      crn.toLowerCase() || "na",
    ].join("|"),
    tabKey: normalizedTabKey,
    slNo: Number(row?.rowOrder || 0) + 1,
    crn,
    typeOfPayment,
    assessmentYear,
    amount,
    mode,
    status,
    createdOn,
    validTill,
    savedOn: createdOn,
    portalRowIndex: Number(row?.rowIndex || 0),
    portalPageNumber: pageNumber,
    applicableActKey: String(context.applicableActKey || ""),
    applicableActLabel: String(context.applicableActLabel || ""),
    hasMenuAction: Boolean(row?.hasMenuAction),
    portalRow: row,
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
  const requestedTabs = Array.isArray(options?.tabs) && options.tabs.length > 0
    ? options.tabs.map((item) => normalizeEpayTabKey(item)).filter(Boolean)
    : EPAY_TAB_DEFINITIONS.map((tab) => tab.key);
  const rowsByTab = {};
  const tabSummaries = [];

  for (const tab of EPAY_TAB_DEFINITIONS) {
    if (!requestedTabs.includes(tab.key)) continue;
    await emitPortalStep(options, "reading_epay_tax_tab", { tabKey: tab.key, tabLabel: tab.label });
    const activated = await activateEpayTab(page, tab.label);
    if (!activated) {
      rowsByTab[tab.key] = [];
      tabSummaries.push({
        key: tab.key,
        label: tab.label,
        available: false,
        status: "failed",
        error: "EPAY_TAB_NOT_FOUND",
        rowCount: 0,
      });
      continue;
    }

    const mappedRows = [];
    const dedupe = new Set();
    let pagesFetched = 0;
    for (let pageAttempt = 0; pageAttempt < 100; pageAttempt += 1) {
      const table = await readActiveEpayTaxRows(page);
      const pagination = await readEpayPaginationState(page);
      const currentPage = Math.max(1, Number(pagination?.currentPage || 1));
      const totalPages = Math.max(currentPage, Number(pagination?.totalPages || 1));
      pagesFetched = Math.max(pagesFetched, currentPage);
      const rows = Array.isArray(table?.rows) ? table.rows : [];
      for (const row of rows) {
        const mapped = mapEpayRowForTab(tab.key, row, {
          companyId: options?.companyId || options?.company_id || "",
          workflowType: options?.workflowType || "deductor",
          applicableActKey: options?.applicableActKey || "income_tax_act_unknown",
          applicableActLabel: options?.applicableActLabel || "",
          pageNumber: currentPage,
        });
        const rowUid = String(mapped?.rowUid || "").trim();
        if (!rowUid || dedupe.has(rowUid)) continue;
        dedupe.add(rowUid);
        mappedRows.push(mapped);
      }
      const canGoNext = currentPage < totalPages;
      if (!canGoNext) break;
      const moved = await clickEpayPaginationNext(page);
      if (!moved) break;
      const waitDeadline = Date.now() + 10000;
      let advanced = false;
      while (Date.now() < waitDeadline) {
        await page.waitForTimeout(450);
        const state = await readEpayPaginationState(page);
        if (Number(state?.currentPage || currentPage) > currentPage) {
          advanced = true;
          break;
        }
      }
      if (!advanced) break;
    }

    rowsByTab[tab.key] = mappedRows;
    tabSummaries.push({
      key: tab.key,
      label: tab.label,
      available: true,
      status: "success",
      rowsPersisted: mappedRows.length,
      rowsFetched: mappedRows.length,
      pagesFetched,
      rowCount: mappedRows.length,
    });
  }

  const taxYears = sortAssessmentYears(Object.values(rowsByTab)
    .flat()
    .map((row) => normalizeText(row?.assessmentYear || row?.taxYear || ""))
    .filter(Boolean));
  const paymentTypes = Array.from(new Set(Object.values(rowsByTab)
    .flat()
    .map((row) => normalizeText(row?.typeOfPayment || row?.paymentType || ""))
    .filter(Boolean)));

  await activateEpayTab(page, "Generated Challans").catch(() => false);

  return {
    capturedAt: new Date().toISOString(),
    currentUrl: String(page.url() || ""),
    applicableActKey: String(options?.applicableActKey || "income_tax_act_unknown"),
    applicableActLabel: String(options?.applicableActLabel || "").trim() || null,
    tabs: tabSummaries,
    rowsByTab,
    filterOptions: {
      taxYears,
      paymentTypes: paymentTypes.sort((left, right) => left.localeCompare(right)),
    },
  };
}

async function openEpayTaxViaMenu(page, options = {}) {
  // Ensure header/menu is in viewport before attempting e-File hover/click.
  await emitPortalStep(options, "scrolling_to_top_for_epay_menu");
  await page.evaluate(() => {
    const html = document.documentElement;
    const body = document.body;
    if (html) html.scrollTop = 0;
    if (body) body.scrollTop = 0;
    window.scrollTo(0, 0);
  }).catch(() => {});
  await page.keyboard?.press("Home").catch(() => {});
  await page.waitForTimeout(250).catch(() => {});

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
    "button.mat-mdc-menu-item:has-text('e-Pay Tax')",
  ], 2000);

  if (!epayTaxMenu) {
    await clickPortalElement(efileTrigger).catch(() => {});
    epayTaxMenu = await waitForVisiblePortalLocator(page, [
      "button[mat-menu-item]:has-text('e-Pay Tax')",
      "[role='menuitem']:has-text('e-Pay Tax')",
      "button.mat-mdc-menu-item:has-text('e-Pay Tax')",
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
  let reachedDashboard = await waitForEpayTaxDashboard(page, 20000);
  if (!reachedDashboard) {
    await emitPortalStep(options, "retry_opening_epay_tax_direct_url");
    await gotoPortalPage(page, PORTAL_EPAY_TAX_DASHBOARD_URL, { timeout: 120000 });
    reachedDashboard = await waitForEpayTaxDashboard(page, EPAY_TAX_WAIT_TIMEOUT_MS);
  }
  if (!reachedDashboard) {
    throw buildPortalFlowError(
      "EPAY_TAX_DASHBOARD_NOT_FOUND",
      "e-Pay Tax dashboard did not load after menu navigation.",
    );
  }

  const rawContent = await readEpayTaxContent(page);
  const optionsPayloadRaw = Array.isArray(rawContent?.options)
    ? rawContent.options.map((item, index) => buildApplicableActOption(item, index))
    : [];
  let optionsPayload = dedupeApplicableActOptions(optionsPayloadRaw);
  if (optionsPayload.length === 0) {
    await emitPortalStep(options, "retry_fetching_epay_acts_on_open");
    await gotoPortalPage(page, PORTAL_EPAY_TAX_DASHBOARD_URL, { timeout: 120000 }).catch(() => {});
    await waitForEpayTaxDashboard(page, 45000).catch(() => false);
    optionsPayload = await fetchApplicableIncomeTaxActs(page, options).catch(() => []);
  }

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
  const selectedAct = await ensureEpayTaxSelection(page, selection, options);
  await clickEpayTaxContinue(page, options);
  await emitPortalStep(options, "waiting_epay_tax_table_after_continue");
  await waitForEpayTaxPostContinueTable(page, 45000);
  await emitPortalStep(options, "reading_epay_tax_tables");
  const selectedActKey = normalizeApplicableActKey(
    selectedAct?.applicableActKey || selection?.selectedActCode || "",
    selectedAct?.applicableActLabel || selection?.selectedTitle || "",
  );
  const selectedActLabel = normalizeText(selectedAct?.applicableActLabel || selection?.selectedTitle || "");
  const tableData = await collectEpayTaxTableData(page, {
    ...options,
    applicableActKey: selectedActKey,
    applicableActLabel: selectedActLabel,
  }).catch(() => ({
    capturedAt: new Date().toISOString(),
    currentUrl: String(page.url() || ""),
    applicableActKey: selectedActKey,
    applicableActLabel: selectedActLabel || null,
    tabs: [],
    rowsByTab: {},
    filterOptions: { taxYears: [], paymentTypes: [] },
  }));

  return {
    success: true,
    status: "completed",
    currentUrl: String(page.url() || ""),
    message: "Income Tax Act selection submitted. Continue clicked on portal.",
    selectedAct: {
      applicableActKey: selectedActKey,
      applicableActLabel: selectedActLabel || null,
    },
    tableData,
  };
}

export async function syncEpayTaxData(page, options = {}) {
  const openResult = await openEpayTaxDashboard(page, options);
  let acts = await fetchApplicableIncomeTaxActs(page, options);
  if (!Array.isArray(acts) || acts.length === 0) {
    await emitPortalStep(options, "retry_fetching_epay_applicable_acts");
    await gotoPortalPage(page, PORTAL_EPAY_TAX_DASHBOARD_URL, { timeout: 120000 }).catch(() => {});
    await waitForEpayTaxDashboard(page, 45000).catch(() => false);
    acts = await fetchApplicableIncomeTaxActs(page, options);
  }
  if (!Array.isArray(acts) || acts.length === 0) {
    throw buildPortalFlowError("EPAY_ACT_OPTIONS_NOT_FOUND", "Applicable Income Tax Act options were not found in portal.");
  }

  const requestedActKeyRaw = normalizeText(options?.applicableActKey || "");
  const requestedActLabelRaw = normalizeText(options?.applicableActLabel || "");
  const requestedActKey = requestedActKeyRaw
    ? normalizeApplicableActKey(requestedActKeyRaw, requestedActLabelRaw)
    : "";
  const requestedActLabel = requestedActLabelRaw.toLowerCase();
  const targetActs = requestedActKey || requestedActLabel
    ? acts.filter((item) => (
      String(item?.applicableActKey || "") === requestedActKey
      || normalizeText(item?.applicableActLabel || "").toLowerCase() === requestedActLabel
    ))
    : acts;

  if (!Array.isArray(targetActs) || targetActs.length === 0) {
    throw buildPortalFlowError("EPAY_ACT_DROPDOWN_NOT_FOUND", "Requested applicable Income Tax Act was not found.");
  }

  const perActResults = [];
  let hasFailure = false;
  for (let index = 0; index < targetActs.length; index += 1) {
    const act = targetActs[index];
    if (index > 0) {
      await openEpayTaxDashboard(page, options).catch(async () => {
        await gotoPortalPage(page, PORTAL_EPAY_TAX_DASHBOARD_URL, { timeout: 120000 });
        await waitForEpayTaxDashboard(page, EPAY_TAX_WAIT_TIMEOUT_MS);
      });
    }
    try {
      const continued = await continueEpayTaxSelection(page, {
        selectedActCode: act.applicableActKey,
        selectedInputId: act.inputId || undefined,
        selectedTitle: act.applicableActLabel,
      }, options);
      perActResults.push({
        status: "success",
        applicableActKey: act.applicableActKey,
        applicableActLabel: act.applicableActLabel,
        tableData: continued?.tableData || {
          capturedAt: new Date().toISOString(),
          currentUrl: String(page.url() || ""),
          tabs: [],
          rowsByTab: {},
          filterOptions: { taxYears: [], paymentTypes: [] },
        },
      });
    } catch (error) {
      hasFailure = true;
      perActResults.push({
        status: "failed",
        applicableActKey: act.applicableActKey,
        applicableActLabel: act.applicableActLabel,
        code: String(error?.code || "EPAY_DB_SYNC_FAILED"),
        error: String(error?.message || error || "Failed to sync act"),
      });
    }
  }

  return {
    success: true,
    status: "completed",
    syncStatus: hasFailure
      ? (perActResults.some((item) => item.status === "success") ? "partial" : "failed")
      : "success",
    currentUrl: String(page.url() || openResult?.dashboardUrl || ""),
    acts,
    results: perActResults,
  };
}

function normalizePaymentHistoryRowMatcher(value = {}) {
  return {
    cin: normalizeText(value?.cin || "").toLowerCase(),
    bankReferenceNumber: normalizeText(value?.bankReferenceNumber || "").toLowerCase(),
    assessmentYear: normalizeText(value?.assessmentYear || "").toLowerCase(),
    typeOfPayment: normalizeText(value?.typeOfPayment || "").toLowerCase(),
    amount: normalizeEpayAmountToken(value?.amount || ""),
    paymentDateTime: normalizeText(value?.paymentDateTime || "").toLowerCase(),
  };
}

async function findPaymentHistoryRowOnCurrentPage(page, matcher = {}) {
  return page.evaluate((payload) => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    const amountToken = (value) => normalize(value).replace(/[^0-9.]/g, "");
    const rows = Array.from(document.querySelectorAll(".ag-center-cols-container [role='row'].ag-row"));
    const readByCol = (row, colId) => normalize(row.querySelector(`[role='gridcell'][col-id='${colId}']`)?.textContent || "");

    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const candidate = {
        cin: readByCol(row, "cin"),
        bankReferenceNumber: readByCol(row, "brnNum"),
        assessmentYear: readByCol(row, "assessmentYear"),
        typeOfPayment: readByCol(row, "paymentType"),
        amount: amountToken(readByCol(row, "amount")),
        paymentDateTime: readByCol(row, "paymentTime"),
      };
      const matches = [
        !payload.cin || candidate.cin === payload.cin,
        !payload.bankReferenceNumber || candidate.bankReferenceNumber === payload.bankReferenceNumber,
        !payload.assessmentYear || candidate.assessmentYear === payload.assessmentYear,
        !payload.typeOfPayment || candidate.typeOfPayment.includes(payload.typeOfPayment),
        !payload.amount || candidate.amount === payload.amount,
        !payload.paymentDateTime || candidate.paymentDateTime === payload.paymentDateTime,
      ];
      if (matches.every(Boolean)) {
        return {
          found: true,
          visibleRowIndex: index,
          rowIndex: Number(row.getAttribute("row-index") || index),
        };
      }
    }
    return { found: false };
  }, matcher).catch(() => ({ found: false }));
}

async function openPaymentHistoryRowMenu(page, visibleRowIndex) {
  const row = page.locator(".ag-center-cols-container [role='row'].ag-row").nth(Math.max(0, Number(visibleRowIndex || 0)));
  if (!(await row.isVisible().catch(() => false))) {
    throw buildPortalFlowError("EPAY_ROW_NOT_FOUND", "Unable to locate selected payment history row in portal.");
  }

  const trigger = await (async () => {
    const primary = row.locator("button[aria-haspopup='menu']").filter({ has: row.locator("mat-icon", { hasText: "more_vert" }) }).first();
    if (await primary.isVisible().catch(() => false)) return primary;
    const fallback = row.locator("button[aria-haspopup='menu']").first();
    if (await fallback.isVisible().catch(() => false)) return fallback;
    const iconBased = row.locator("mat-icon").filter({ hasText: "more_vert" }).locator("xpath=ancestor::button[1]").first();
    if (await iconBased.isVisible().catch(() => false)) return iconBased;
    return null;
  })();
  if (!trigger) {
    throw buildPortalFlowError("EPAY_DOWNLOAD_MENU_NOT_FOUND", "Could not locate payment history action menu.");
  }
  await showClickMarker(page, trigger, "more_vert").catch(() => {});
  await clickPortalElement(trigger).catch(async () => {
    await trigger.click({ force: true }).catch(() => {});
  });
}

async function clickPaymentHistoryDownloadMenu(page) {
  const downloadItem = await waitForVisiblePortalLocator(page, [
    "button[mat-menu-item]:has-text('Download')",
    "[role='menuitem']:has-text('Download')",
    "button:has-text('Download')",
  ], 12000);
  if (!downloadItem) {
    throw buildPortalFlowError("EPAY_DOWNLOAD_MENU_NOT_FOUND", "Download action was not found in payment history row menu.");
  }
  await showClickMarker(page, downloadItem, "Download").catch(() => {});
  return startPortalDownload(page, downloadItem, "E-Pay Payment History download", [/download/i, /challan/i, /receipt/i, /history/i]);
}

export async function downloadEpayPaymentHistoryDocument(page, options = {}) {
  const companyId = String(options?.companyId || options?.company_id || options?.entityId || "").trim();
  const workflowType = String(options?.workflowType || "deductor").trim() || "deductor";
  const scope = {
    userId: String(options?.edoxUserId || options?.userId || "").trim(),
    entityId: companyId,
    workflowType,
  };
  if (!scope.userId || !scope.entityId) {
    throw buildPortalFlowError("VALIDATION_ERROR", "Missing user/company scope for payment history download.");
  }

  const applicableActKey = normalizeApplicableActKey(options?.applicableActKey || "", options?.applicableActLabel || "");
  const applicableActLabel = normalizeText(options?.applicableActLabel || "");
  const matcherRaw = {
    cin: String(options?.cin || "").trim(),
    bankReferenceNumber: String(options?.bankReferenceNumber || "").trim(),
    assessmentYear: String(options?.assessmentYear || "").trim(),
    typeOfPayment: String(options?.typeOfPayment || "").trim(),
    amount: String(options?.amount || "").trim(),
    paymentDateTime: String(options?.paymentDateTime || "").trim(),
  };
  if (!matcherRaw.cin && !matcherRaw.bankReferenceNumber) {
    throw buildPortalFlowError("VALIDATION_ERROR", "CIN or Bank Reference Number is required for payment history download.");
  }

  await openEpayTaxDashboard(page, options);
  await continueEpayTaxSelection(page, {
    selectedActCode: applicableActKey,
    selectedTitle: applicableActLabel,
  }, {
    ...options,
    tabs: ["payment_history"],
    applicableActKey,
    applicableActLabel,
    companyId,
    workflowType,
  });

  const activated = await activateEpayTab(page, "Payment History");
  if (!activated) {
    throw buildPortalFlowError("EPAY_TAB_NOT_FOUND", "Payment History tab was not found.");
  }

  const matcher = normalizePaymentHistoryRowMatcher(matcherRaw);
  let located = null;
  for (let pageAttempt = 0; pageAttempt < 100; pageAttempt += 1) {
    const found = await findPaymentHistoryRowOnCurrentPage(page, matcher);
    if (found?.found) {
      located = found;
      break;
    }
    const state = await readEpayPaginationState(page);
    const currentPage = Number(state?.currentPage || 1);
    const totalPages = Number(state?.totalPages || 1);
    if (currentPage >= totalPages) break;
    const moved = await clickEpayPaginationNext(page);
    if (!moved) break;
    const deadline = Date.now() + 10000;
    let advanced = false;
    while (Date.now() < deadline) {
      await page.waitForTimeout(350);
      const nextState = await readEpayPaginationState(page);
      if (Number(nextState?.currentPage || currentPage) > currentPage) {
        advanced = true;
        break;
      }
    }
    if (!advanced) break;
  }

  if (!located?.found) {
    throw buildPortalFlowError("EPAY_ROW_NOT_FOUND", "Unable to locate selected payment history row on portal.");
  }

  await openPaymentHistoryRowMenu(page, located.visibleRowIndex);
  const downloadHandle = await clickPaymentHistoryDownloadMenu(page);
  const extracted = await extractPortalDownloadBuffer(downloadHandle, matcherRaw.assessmentYear || "unknown", "pdf");

  const fallbackFileName = `income-tax-epay-payment-history-${applicableActKey || "act"}-${normalizeSafeFileName(matcherRaw.cin || "cin", "cin")}-${Date.now()}.pdf`;
  const safeFileName = normalizeSafeFileName(String(extracted?.fileName || fallbackFileName), fallbackFileName);
  const fileId = `itxepay_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const downloadedAt = new Date().toISOString();

  const saved = await saveScopedFile({
    scope,
    category: "epay",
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
      source_module: "epay_payment_history",
      documentKind: "payment_history",
      documentType: "payment_history",
      assessmentYear: matcherRaw.assessmentYear || null,
      assessmentYearDisplay: matcherRaw.assessmentYear || null,
      originalFileName: String(extracted?.fileName || safeFileName),
      downloadedAt,
      portalUserIdMasked: maskPortalUserId(options?.portalUserId || ""),
      downloadStatus: "downloaded",
      metadata: {
        sourceModule: "epay_payment_history",
        applicableActKey,
        applicableActLabel: applicableActLabel || null,
        cin: matcherRaw.cin || null,
        bankReferenceNumber: matcherRaw.bankReferenceNumber || null,
        paymentDateTime: matcherRaw.paymentDateTime || null,
      },
    },
  });
  if (!saved?.success) {
    throw buildPortalFlowError("EPAY_DOWNLOAD_FAILED", String(saved?.error || "Failed to save payment history download."));
  }

  const record = saved.record || {};
  return {
    success: true,
    status: "completed",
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
      sourceModule: String(record.source_module || "epay_payment_history"),
      companyId: String(record.companyId || scope.entityId),
      workflowType: String(record.workflowType || scope.workflowType),
    },
    applicableActKey,
    applicableActLabel: applicableActLabel || null,
  };
}
