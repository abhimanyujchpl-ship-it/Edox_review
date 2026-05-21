import { PORTAL_EPAY_TAX_DASHBOARD_URL } from "../../utils/constants.js";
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

async function readActiveEpayTaxRows(page) {
  return page.evaluate(() => {
    const normalize = (value) => String(value || "").replace(/\s+/g, " ").trim();
    const lower = (value) => normalize(value).toLowerCase();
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

    const headerNodes = Array.from(gridRoot.querySelectorAll(".ag-header-cell .ag-header-cell-text"));
    const headers = headerNodes.map((node) => normalize(node.textContent || "")).filter(Boolean);
    const rowNodes = Array.from(gridRoot.querySelectorAll(".ag-center-cols-container .ag-row"));
    const noRowsText = normalize(gridRoot.querySelector("app-no-rows-overlay")?.textContent || "");

    const findFromHeaders = (cellsByHeader, pattern) => {
      const matcher = pattern instanceof RegExp ? pattern : new RegExp(String(pattern), "i");
      for (const [header, value] of Object.entries(cellsByHeader)) {
        if (matcher.test(lower(header))) {
          return normalize(value);
        }
      }
      return "";
    };

    const rows = rowNodes.map((rowNode, rowIndex) => {
      const cellNodes = Array.from(rowNode.querySelectorAll(".ag-cell"));
      const cells = cellNodes.map((cellNode) => normalize(cellNode.textContent || ""));
      const cellsByHeader = {};
      headers.forEach((header, index) => {
        cellsByHeader[header] = cells[index] || "";
      });

      const crn = findFromHeaders(cellsByHeader, /^crn$/i) || normalize(cells[0] || "");
      const paymentType = findFromHeaders(cellsByHeader, /type of payment/i) || normalize(cells[1] || "");
      const taxYear = findFromHeaders(cellsByHeader, /tax year/i) || normalize(cells[2] || "");
      const amount = findFromHeaders(cellsByHeader, /amount/i) || normalize(cells[3] || "");
      const mode = findFromHeaders(cellsByHeader, /^mode$/i) || normalize(cells[4] || "");
      const status = findFromHeaders(cellsByHeader, /^status$/i) || normalize(cells[5] || "");
      const createdOn = findFromHeaders(cellsByHeader, /created on/i) || normalize(cells[6] || "");
      const validTill = findFromHeaders(cellsByHeader, /valid till/i) || normalize(cells[7] || "");
      const keyBase = [crn, paymentType, taxYear, amount, createdOn, validTill].filter(Boolean).join("|");

      return {
        rowIndex,
        rowKey: keyBase || `row-${rowIndex + 1}`,
        crn,
        paymentType,
        taxYear,
        amount,
        mode,
        status,
        createdOn,
        validTill,
        savedOn: createdOn,
        cellsByHeader,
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

    const table = await readActiveEpayTaxRows(page);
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
