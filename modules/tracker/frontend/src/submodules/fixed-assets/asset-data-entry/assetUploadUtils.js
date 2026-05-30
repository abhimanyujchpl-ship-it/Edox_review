import * as XLSX from "xlsx";

export const UPLOAD_TEMPLATE_COLUMNS = [
  "vendor_code_mode",
  "vendor_code",
  "vendor_name",
  "account_date",
  "capitalised_date",
  "asset_category",
  "asset_sub_category",
  "invoice_number",
  "invoice_date",
  "taxable_amount",
  "gst_amount",
  "invoice_value",
  "depreciable_base",
  "location_name",
  "cost_centre_name",
  "useful_life_months",
  "depreciation_method",
  "asset_code",
  "asset_ledger_name",
  "is_asset_sold",
  "sale_date",
  "remarks",
  "attachment_urls"
];

function readRowValue(row, keys) {
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") return String(value).trim();
  }
  return "";
}

function toNumber(value, fallback = 0) {
  const cleaned = String(value || "").replace(/,/g, "").trim();
  if (!cleaned) return fallback;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeMethod(value) {
  return String(value || "").trim().toUpperCase() === "WDV" ? "WDV" : "SLM";
}

function normalizeDate(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const ymd = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) return raw;
  const dmy = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const month = dmy[2].padStart(2, "0");
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }
  return raw;
}

function normalizeBool(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["1", "true", "yes", "y"].includes(normalized)) return true;
  if (["0", "false", "no", "n"].includes(normalized)) return false;
  return false;
}

export async function parseUploadSpreadsheet(file) {
  const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", cellDates: false });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(sheet, { raw: false, defval: "" });
  return Array.isArray(rows) ? rows : [];
}

export function normalizeUploadRow(rawRow, rowNumber) {
  const vendorCodeModeRaw = readRowValue(rawRow, ["vendor_code_mode", "Vendor Code Mode"]);
  const vendorCodeMode = vendorCodeModeRaw.toUpperCase() === "MANUAL" ? "MANUAL" : "AUTO";
  const taxableAmount = toNumber(readRowValue(rawRow, ["taxable_amount", "Taxable Amount"]), 0);
  const gstAmount = toNumber(readRowValue(rawRow, ["gst_amount", "GST Amount"]), 0);
  const invoiceValueRaw = readRowValue(rawRow, ["invoice_value", "Invoice Value"]);
  const invoiceValue = invoiceValueRaw ? toNumber(invoiceValueRaw, taxableAmount + gstAmount) : taxableAmount + gstAmount;

  return {
    rowNumber,
    vendorCodeMode,
    vendorCode: readRowValue(rawRow, ["vendor_code", "Vendor Code"]).toUpperCase(),
    vendorName: readRowValue(rawRow, ["vendor_name", "Vendor Name", "supplier_name", "Supplier name"]),
    accountDate: normalizeDate(readRowValue(rawRow, ["account_date", "Account Date"])),
    capitalisedDate: normalizeDate(readRowValue(rawRow, ["capitalised_date", "Capitalised Date", "capitalisation_date"])),
    category: readRowValue(rawRow, ["asset_category", "Asset Category per CA 2013", "Category"]),
    subCategory: readRowValue(rawRow, ["asset_sub_category", "Asset Sub Category", "Sub Category"]),
    invoiceNo: readRowValue(rawRow, ["invoice_number", "Invoice number"]),
    invoiceDate: normalizeDate(readRowValue(rawRow, ["invoice_date", "Invoice date"])),
    taxableAmount,
    gstAmount,
    invoiceValue,
    depreciableBase: String(readRowValue(rawRow, ["depreciable_base", "Depreciable Base"]) || "WITH_GST")
      .trim()
      .toUpperCase() === "WITHOUT_GST" ? "WITHOUT_GST" : "WITH_GST",
    locationName: readRowValue(rawRow, ["location_name", "Location"]),
    costCentreName: readRowValue(rawRow, ["cost_centre_name", "Cost Centre"]),
    usefulLifeMonths: toNumber(readRowValue(rawRow, ["useful_life_months", "Useful Life Months"]), 0),
    depreciationMethod: normalizeMethod(readRowValue(rawRow, ["depreciation_method", "Depreciation Method"])),
    assetCode: readRowValue(rawRow, ["asset_code", "Asset Code"]),
    assetLedgerName: readRowValue(rawRow, ["asset_ledger_name", "Asset Ledger Name"]),
    isAssetSold: normalizeBool(readRowValue(rawRow, ["is_asset_sold", "Is Asset Sold"])),
    saleDate: normalizeDate(readRowValue(rawRow, ["sale_date", "Sale Date", "Date of sale of asset"])),
    remarks: readRowValue(rawRow, ["remarks", "Remarks"]),
    attachmentUrls: readRowValue(rawRow, ["attachment_urls", "Attachment URLs"])
  };
}

export function validateUploadRow(row) {
  const issues = [];
  if (!row.vendorName) issues.push("Vendor name is required.");
  if (row.vendorCodeMode === "MANUAL" && !row.vendorCode) issues.push("Vendor code is required for MANUAL mode.");
  if (!row.category) issues.push("Asset category is required.");
  if (!row.accountDate) issues.push("Account date is required.");
  if (!row.capitalisedDate) issues.push("Capitalised date is required.");
  if (!row.invoiceNo) issues.push("Invoice number is required.");
  if (!row.invoiceDate) issues.push("Invoice date is required.");
  if (!Number.isFinite(Number(row.taxableAmount))) issues.push("Taxable amount must be numeric.");
  if (!Number.isFinite(Number(row.gstAmount))) issues.push("GST amount must be numeric.");
  if (!Number.isFinite(Number(row.invoiceValue))) issues.push("Invoice value must be numeric.");
  if (!["WITH_GST", "WITHOUT_GST"].includes(String(row.depreciableBase || "WITH_GST").toUpperCase())) {
    issues.push("Depreciable base must be WITH_GST or WITHOUT_GST.");
  }
  if (row.usefulLifeMonths && Number(row.usefulLifeMonths) < 0) issues.push("Useful life months cannot be negative.");
  if (!["SLM", "WDV"].includes(String(row.depreciationMethod || "SLM").toUpperCase())) {
    issues.push("Depreciation method must be SLM or WDV.");
  }
  if (row.isAssetSold && !row.saleDate) issues.push("Sale date is required when asset is sold.");
  return issues;
}

export function buildCsvTemplate() {
  return `${UPLOAD_TEMPLATE_COLUMNS.join(",")}\n`;
}
