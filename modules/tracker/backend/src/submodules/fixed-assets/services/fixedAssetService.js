import { randomUUID } from "node:crypto";
import { pool } from "../../../config/db.js";
import { computeAssetAccounting, enrichAssetAccounting } from "./assetAccountingService.js";
import { FIXED_ASSET_COLUMNS } from "../data/fixedAssetColumns.js";

let accountingColumnsAvailableCache = null;
let phase7ColumnsAvailableCache = null;
let assetDataEntryColumnsAvailableCache = null;
let farMasterTablesReady = false;
let assetDataEntrySchemaReady = false;

function toNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

function toInteger(value, fallback = 0) {
  const numeric = Number.parseInt(String(value ?? "").trim(), 10);
  return Number.isInteger(numeric) ? numeric : fallback;
}

function toDateInput(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const dmy = raw.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, "0");
    const mm = dmy[2].padStart(2, "0");
    const yy = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${yy}-${mm}-${dd}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const y = parsed.getFullYear();
    const m = String(parsed.getMonth() + 1).padStart(2, "0");
    const d = String(parsed.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return "";
}

function dateToYmd(value) {
  if (!value) return "";
  if (typeof value === "string") return value.slice(0, 10);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

function normalizeText(value) {
  return String(value || "").trim();
}

function normalizeAssetCode(value) {
  return normalizeText(value).toLowerCase();
}

function normalizeCode(value) {
  return normalizeText(value).replace(/\s+/g, "-").toUpperCase();
}

function normalizeUploadMode(value) {
  return String(value || "").trim().toUpperCase() === "UPLOAD" ? "UPLOAD" : "MANUAL";
}

function normalizeDepreciableBase(value) {
  return String(value || "").trim().toUpperCase() === "WITHOUT_GST" ? "WITHOUT_GST" : "WITH_GST";
}

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value === "boolean") return value;
  const normalized = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "y"].includes(normalized)) return true;
  if (["0", "false", "no", "n"].includes(normalized)) return false;
  return fallback;
}

function parseAttachmentUrls(value) {
  return String(value || "")
    .split(/[|,\n]/)
    .map((item) => normalizeText(item))
    .filter(Boolean)
    .map((fileUrl, index) => ({ id: randomUUID(), filename: `attachment-${index + 1}`, file_url: fileUrl }));
}

function normalizeAttachmentList(payload) {
  if (Array.isArray(payload?.attachments)) return payload.attachments;
  const fromUrls = parseAttachmentUrls(payload?.attachmentUrls || payload?.attachment_urls);
  if (fromUrls.length) return fromUrls;
  const attachmentValue = normalizeText(payload?.attachment || payload?.fileUrl || payload?.file_url);
  return attachmentValue
    ? [{ id: randomUUID(), filename: "attachment", file_url: attachmentValue }]
    : [];
}

function buildAssetCodePrefix(category) {
  const text = normalizeText(category).replace(/[^a-zA-Z0-9]+/g, "").toUpperCase();
  return (text || "AST").slice(0, 4);
}

async function nextAssetCode(entityId, category = "") {
  const prefix = buildAssetCodePrefix(category);
  const likePrefix = `${prefix}-%`;
  const { rows } = await pool.query(
    `SELECT asset_code
     FROM fixed_assets
     WHERE entity_id = $1
       AND asset_code ILIKE $2
     ORDER BY updated_at DESC, created_at DESC
     LIMIT 500`,
    [entityId, likePrefix]
  );
  let maxSerial = 0;
  for (const row of rows) {
    const raw = normalizeText(row.asset_code);
    const match = raw.match(new RegExp(`^${prefix}-(\\d+)$`, "i"));
    if (!match) continue;
    const serial = Number.parseInt(match[1], 10);
    if (Number.isInteger(serial) && serial > maxSerial) maxSerial = serial;
  }
  return `${prefix}-${String(maxSerial + 1).padStart(4, "0")}`;
}

function normalizeAssetPayload(data = {}, context = {}) {
  const payload = data && typeof data === "object" ? data : {};
  const pick = (...keys) => {
    for (const key of keys) {
      if (payload[key] !== undefined && payload[key] !== null && String(payload[key]).trim() !== "") return payload[key];
    }
    return "";
  };
  const taxableAmount = toNumber(
    pick("taxableAmount", "taxable_amount", "cost", "Cost of the Asset including GST if GST not claimed", "Cost")
  );
  const gstAmount = toNumber(pick("gstAmount", "gst_amount", "gst", "GST if claimed", "GST"));
  const invoiceValue = toNumber(
    pick("invoiceValue", "invoice_value", "totalValue", "total_invoice_value", "Total invoice value"),
    taxableAmount + gstAmount
  );
  const cost = taxableAmount;
  const gst = gstAmount;
  const totalValue = invoiceValue;
  const accumulatedDep = toNumber(payload.accumulatedDep);
  const netValue = toNumber(payload.netValue, Math.max(totalValue - accumulatedDep, 0));
  const depreciationRateRaw = payload.depreciationRate;
  const depreciationRate =
    typeof depreciationRateRaw === "string"
      ? toNumber(depreciationRateRaw.replace("%", ""))
      : toNumber(depreciationRateRaw);

  const gstClaimed = String(pick("gstClaimed", "gst_claimed", "GST Claimed")).trim().toLowerCase();
  const normalizedGstClaimed =
    gstClaimed === "yes" || gstClaimed === "true" || gstClaimed === "1" || payload.gstClaimed === true || payload.gst_claimed === true;
  const depreciationMethod = String(payload.depreciationMethod || payload.depreciation_method || "SLM").toUpperCase();
  const disposalDate = toDateInput(payload.disposalDate || payload.disposal_date);
  const saleValue = payload.saleValue === "" || payload.sale_value === "" ? 0 : toNumber(payload.saleValue ?? payload.sale_value);

  const usefulLifeMonths = toInteger(
    pick("usefulLifeMonths", "useful_life_months"),
    0
  );
  const usefulLifeYearsInput = toNumber(pick("usefulLife", "Useful Life as per Schedule II"), 0);
  const usefulLifeYears = usefulLifeYearsInput > 0
    ? usefulLifeYearsInput
    : (usefulLifeMonths > 0 ? Number((usefulLifeMonths / 12).toFixed(4)) : 0);
  const accountDate = toDateInput(pick("accountDate", "account_date", "Account Date", "Account_date"));
  const capitalisedDate = toDateInput(
    pick("capitalisedDate", "capitalised_date", "capitalisationDate", "Date of capitalisation", accountDate)
  );
  const uploadMode = normalizeUploadMode(pick("uploadMode", "upload_mode", context.uploadMode || "MANUAL"));
  const uploadedBy = normalizeText(pick("uploadedBy", "uploaded_by", context.uploadedBy || ""));
  const saleDate = toDateInput(pick("saleDate", "sale_date", disposalDate));
  const isAssetSold = toBoolean(pick("isAssetSold", "is_asset_sold"), Boolean(saleDate));
  const depreciationMethodValue = String(
    pick("depreciationMethod", "depreciation_method", "Depreciation method") || depreciationMethod
  ).toUpperCase() === "WDV" ? "WDV" : "SLM";
  const vendorCodeMode = String(pick("vendorCodeMode", "vendor_code_mode", "vendorCodeType") || "AUTO")
    .trim()
    .toUpperCase() === "MANUAL" ? "MANUAL" : "AUTO";
  const vendorName = normalizeText(pick("vendorName", "vendor_name", "supplier", "supplierName", "Supplier name"));
  const vendorCode = normalizeCode(pick("vendorCode", "vendor_code"));

  const normalized = {
    assetNo: normalizeText(payload.assetNo),
    assetCode: normalizeText(payload.assetCode),
    vendorCode,
    vendorCodeMode,
    vendorName,
    category: normalizeText(pick("category", "asset_category", "Asset Category per CA 2013")),
    assetCategoryId: normalizeText(pick("assetCategoryId", "asset_category_id", "categoryId", "classId")),
    subCategory: normalizeText(pick("subCategory", "asset_sub_category", "Asset Sub Category")),
    scheduleIIIName: normalizeText(pick("scheduleIIIName", "scheduleIII", "For Schedule III", "category")),
    description: normalizeText(pick("description", "Detailed description")),
    accountDate,
    capitalisedDate,
    uploadedBy,
    uploadMode,
    locationId: normalizeText(pick("locationId", "location_id")),
    location: normalizeText(pick("location", "Location")),
    costCentreId: normalizeText(pick("costCentreId", "cost_centre_id")),
    costCentreName: normalizeText(pick("costCentreName", "cost_centre_name")),
    person: normalizeText(pick("person", "personInCharge", "Person in charge")),
    supplier: normalizeText(pick("supplier", "supplierName", "Supplier name", "vendorName", "vendor_name")),
    invoiceNo: normalizeText(pick("invoiceNo", "invoiceNumber", "Invoice number")),
    invoiceDate: toDateInput(pick("invoiceDate", "Invoice date")),
    taxableAmount,
    gstAmount,
    invoiceValue,
    depreciableBase: normalizeDepreciableBase(pick("depreciableBase", "depreciable_base")),
    cost,
    gst,
    totalValue,
    capitalisationDate: toDateInput(pick("capitalisationDate", "Date of capitalisation", capitalisedDate)),
    purchaseDate: toDateInput(pick("purchaseDate", "invoiceDate", "Invoice date")),
    usefulLifeMonths,
    usefulLife: usefulLifeYears,
    residualValue: payload.residualValue === "" || payload.residualValue === undefined || payload.residualValue === null
      ? null
      : toNumber(payload.residualValue),
    depreciationRate: toNumber(pick("depreciationRate", "Rate of depreciation"), depreciationRate),
    residualRatePercent: payload.residualRatePercent === "" || payload.residual_rate_percent === ""
      ? 5
      : toNumber(pick("residualRatePercent", "residual_rate_percent", "Residual value %"), 5),
    accumulatedDep,
    netValue,
    status: normalizeText(pick("status", "Status")) || "Active",
    gstClaimed: normalizedGstClaimed,
    depreciationMethod: depreciationMethodValue,
    disposalDate: toDateInput(pick("disposalDate", "disposal_date", "Date of sale of asset", disposalDate)),
    saleDate,
    saleValue: toNumber(pick("saleValue", "sale_value", "Sale value", saleValue)),
    isAssetSold,
    assetCondition: normalizeText(payload.assetCondition || payload.condition) || "Good",
    assetLedgerName: normalizeText(pick("assetLedgerName", "asset_ledger_name", "assetLedger", "Asset ledger name")),
    remarks: normalizeText(pick("remarks")),
    assignedTo: normalizeText(payload.assignedTo || payload.person || payload.personInCharge),
    notes: normalizeText(payload.notes || pick("remarks")),
    attachments: normalizeAttachmentList(payload)
  };
  return { ...normalized, ...computeAssetAccounting(normalized) };
}

function mapAssetRow(row) {
  return enrichAssetAccounting({
    id: row.id,
    entityId: row.entity_id,
    assetNo: row.asset_no || "",
    assetCode: row.asset_code || "",
    vendorCode: row.vendor_code || "",
    vendorName: row.vendor_name || row.supplier_name || "",
    vendorCodeMode: row.vendor_code_mode || "",
    category: row.category || "",
    assetCategoryId: row.asset_category_id || "",
    subCategory: row.sub_category || "",
    scheduleIIIName: row.schedule_iii_name || "",
    description: row.description || "",
    accountDate: dateToYmd(row.account_date),
    capitalisedDate: dateToYmd(row.capitalised_date || row.capitalisation_date),
    uploadedBy: row.uploaded_by || "",
    uploadMode: row.upload_mode || "",
    locationId: row.location_id || "",
    location: row.location || "",
    costCentreId: row.cost_centre_id || "",
    costCentreName: row.cost_centre_name || "",
    person: row.person_in_charge || "",
    supplier: row.supplier_name || "",
    invoiceNo: row.invoice_number || "",
    invoiceDate: dateToYmd(row.invoice_date),
    taxableAmount: toNumber(row.taxable_amount, toNumber(row.cost)),
    gstAmount: toNumber(row.gst_amount, toNumber(row.gst)),
    invoiceValue: toNumber(row.invoice_value, toNumber(row.total_value)),
    depreciableBase: row.depreciable_base || "WITH_GST",
    cost: toNumber(row.cost),
    gst: toNumber(row.gst),
    totalValue: toNumber(row.total_value),
    capitalisationDate: dateToYmd(row.capitalisation_date),
    purchaseDate: dateToYmd(row.purchase_date || row.invoice_date),
    usefulLifeMonths: row.useful_life_months == null ? toInteger(toNumber(row.useful_life, 0) * 12, 0) : toInteger(row.useful_life_months, 0),
    usefulLife: toNumber(row.useful_life),
    residualValue: row.residual_value == null ? null : toNumber(row.residual_value),
    residualRatePercent: row.residual_rate_percent == null ? 5 : toNumber(row.residual_rate_percent),
    depreciationRate: toNumber(row.depreciation_rate),
    accumulatedDep: toNumber(row.accumulated_depreciation),
    netValue: toNumber(row.net_value),
    status: row.status || "Active",
    gstClaimed: row.gst_claimed == null ? true : Boolean(row.gst_claimed),
    depreciationMethod: row.depreciation_method || "SLM",
    disposalDate: dateToYmd(row.disposal_date),
    saleDate: dateToYmd(row.sale_date || row.disposal_date),
    saleValue: toNumber(row.sale_value),
    isAssetSold: row.is_asset_sold == null ? Boolean(row.sale_date || row.disposal_date) : Boolean(row.is_asset_sold),
    depreciationEndDate: dateToYmd(row.depreciation_end_date),
    assetCondition: row.asset_condition || "Good",
    assetLedgerName: row.asset_ledger_name || "",
    remarks: row.remarks || row.notes || "",
    assignedTo: row.assigned_to || "",
    notes: row.notes || "",
    attachments: Array.isArray(row.attachments) ? row.attachments : [],
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

function normalizeMethod(value) {
  return String(value || "SLM").trim().toUpperCase() === "WDV" ? "WDV" : "SLM";
}

async function ensureFarMasterTables() {
  if (farMasterTablesReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS fixed_asset_useful_life_master (
      id UUID PRIMARY KEY,
      entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      useful_life_years NUMERIC(12,4) NOT NULL CHECK (useful_life_years > 0),
      depreciation_rate NUMERIC(12,6) NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (entity_id, name)
    );
    CREATE TABLE IF NOT EXISTS fixed_asset_class_master (
      id UUID PRIMARY KEY,
      entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
      class_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (entity_id, class_name)
    );
    CREATE TABLE IF NOT EXISTS fixed_asset_group_master (
      id UUID PRIMARY KEY,
      entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
      class_id UUID NOT NULL REFERENCES fixed_asset_class_master(id) ON DELETE CASCADE,
      group_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (entity_id, class_id, group_name)
    );
    CREATE INDEX IF NOT EXISTS idx_fixed_asset_useful_life_master_entity ON fixed_asset_useful_life_master(entity_id);
    CREATE INDEX IF NOT EXISTS idx_fixed_asset_class_master_entity ON fixed_asset_class_master(entity_id);
    CREATE INDEX IF NOT EXISTS idx_fixed_asset_group_master_entity ON fixed_asset_group_master(entity_id);
  `);
  farMasterTablesReady = true;
}

async function ensureAssetDataEntrySchema() {
  if (assetDataEntrySchemaReady) return;
  await pool.query(`
    ALTER TABLE fixed_assets
      ADD COLUMN IF NOT EXISTS gst_claimed BOOLEAN NOT NULL DEFAULT TRUE,
      ADD COLUMN IF NOT EXISTS depreciation_method TEXT NOT NULL DEFAULT 'SLM',
      ADD COLUMN IF NOT EXISTS residual_rate_percent NUMERIC(10,4) NOT NULL DEFAULT 5,
      ADD COLUMN IF NOT EXISTS depreciation_end_date DATE,
      ADD COLUMN IF NOT EXISTS disposal_date DATE,
      ADD COLUMN IF NOT EXISTS sale_value NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS purchase_date DATE,
      ADD COLUMN IF NOT EXISTS asset_condition TEXT NOT NULL DEFAULT 'Good',
      ADD COLUMN IF NOT EXISTS assigned_to TEXT,
      ADD COLUMN IF NOT EXISTS notes TEXT,
      ADD COLUMN IF NOT EXISTS vendor_code TEXT,
      ADD COLUMN IF NOT EXISTS vendor_name TEXT,
      ADD COLUMN IF NOT EXISTS vendor_code_mode TEXT NOT NULL DEFAULT 'AUTO',
      ADD COLUMN IF NOT EXISTS account_date DATE,
      ADD COLUMN IF NOT EXISTS capitalised_date DATE,
      ADD COLUMN IF NOT EXISTS uploaded_by TEXT,
      ADD COLUMN IF NOT EXISTS upload_mode TEXT NOT NULL DEFAULT 'MANUAL',
      ADD COLUMN IF NOT EXISTS asset_category_id UUID,
      ADD COLUMN IF NOT EXISTS taxable_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS gst_amount NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS invoice_value NUMERIC(18,2) NOT NULL DEFAULT 0,
      ADD COLUMN IF NOT EXISTS depreciable_base TEXT NOT NULL DEFAULT 'WITH_GST',
      ADD COLUMN IF NOT EXISTS location_id UUID,
      ADD COLUMN IF NOT EXISTS cost_centre_id UUID,
      ADD COLUMN IF NOT EXISTS cost_centre_name TEXT,
      ADD COLUMN IF NOT EXISTS useful_life_months INTEGER,
      ADD COLUMN IF NOT EXISTS asset_ledger_name TEXT,
      ADD COLUMN IF NOT EXISTS is_asset_sold BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS sale_date DATE,
      ADD COLUMN IF NOT EXISTS remarks TEXT;

    CREATE TABLE IF NOT EXISTS fixed_asset_vendor_master (
      id UUID PRIMARY KEY,
      entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
      vendor_code TEXT NOT NULL,
      vendor_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS fixed_asset_location_master (
      id UUID PRIMARY KEY,
      entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
      location_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS fixed_asset_cost_centre_master (
      id UUID PRIMARY KEY,
      entity_id UUID NOT NULL REFERENCES tracker_entities(id) ON DELETE CASCADE,
      cost_centre_name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_vendor_master_entity_code
      ON fixed_asset_vendor_master (entity_id, lower(vendor_code));
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_vendor_master_entity_name
      ON fixed_asset_vendor_master (entity_id, lower(vendor_name));
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_location_master_entity_name
      ON fixed_asset_location_master (entity_id, lower(location_name));
    CREATE UNIQUE INDEX IF NOT EXISTS ux_fixed_asset_cost_centre_master_entity_name
      ON fixed_asset_cost_centre_master (entity_id, lower(cost_centre_name));
  `);
  assetDataEntryColumnsAvailableCache = true;
  assetDataEntrySchemaReady = true;
}

async function assetNoExists(entityId, assetNo, excludeId = "") {
  const value = normalizeText(assetNo);
  if (!value) return false;
  const params = [entityId, value];
  const whereExclude = excludeId ? " AND id <> $3" : "";
  if (excludeId) params.push(excludeId);
  const { rows } = await pool.query(
    `SELECT 1 FROM fixed_assets WHERE entity_id = $1 AND LOWER(asset_no) = LOWER($2)${whereExclude} LIMIT 1`,
    params
  );
  return Boolean(rows[0]);
}

async function nextAssetNo(entityId) {
  for (let i = 0; i < 5; i += 1) {
    const candidate = `FA-${Date.now()}-${Math.floor(Math.random() * 10000).toString().padStart(4, "0")}`;
    // eslint-disable-next-line no-await-in-loop
    if (!(await assetNoExists(entityId, candidate))) return candidate;
  }
  return `FA-${randomUUID().slice(0, 8).toUpperCase()}`;
}

async function hasAccountingColumns() {
  if (accountingColumnsAvailableCache !== null) return accountingColumnsAvailableCache;
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM information_schema.columns
       WHERE table_name = 'fixed_assets'
         AND column_name IN ('gst_claimed', 'depreciation_method', 'residual_rate_percent', 'depreciation_end_date', 'disposal_date', 'sale_value')`
    );
    accountingColumnsAvailableCache = Number(rows?.[0]?.count || 0) >= 6;
  } catch {
    accountingColumnsAvailableCache = false;
  }
  return accountingColumnsAvailableCache;
}

async function hasPhase7Columns() {
  if (phase7ColumnsAvailableCache !== null) return phase7ColumnsAvailableCache;
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM information_schema.columns
       WHERE table_name = 'fixed_assets'
         AND column_name IN ('purchase_date', 'asset_condition', 'assigned_to', 'notes')`
    );
    phase7ColumnsAvailableCache = Number(rows?.[0]?.count || 0) >= 4;
  } catch {
    phase7ColumnsAvailableCache = false;
  }
  return phase7ColumnsAvailableCache;
}

async function hasAssetDataEntryColumns() {
  if (assetDataEntryColumnsAvailableCache !== null) return assetDataEntryColumnsAvailableCache;
  try {
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS count
       FROM information_schema.columns
       WHERE table_name = 'fixed_assets'
         AND column_name IN (
           'vendor_code', 'vendor_name', 'vendor_code_mode', 'account_date', 'capitalised_date',
           'uploaded_by', 'upload_mode', 'asset_category_id', 'taxable_amount', 'gst_amount',
           'invoice_value', 'depreciable_base', 'location_id', 'cost_centre_id', 'cost_centre_name', 'useful_life_months',
           'asset_ledger_name', 'is_asset_sold', 'sale_date', 'remarks'
         )`
    );
    assetDataEntryColumnsAvailableCache = Number(rows?.[0]?.count || 0) >= 20;
  } catch {
    assetDataEntryColumnsAvailableCache = false;
  }
  return assetDataEntryColumnsAvailableCache;
}

async function nextVendorCode(entityId) {
  const { rows } = await pool.query(
    `SELECT vendor_code
     FROM fixed_asset_vendor_master
     WHERE entity_id = $1
     ORDER BY updated_at DESC, created_at DESC
     LIMIT 500`,
    [entityId]
  );
  let maxSerial = 0;
  for (const row of rows) {
    const match = normalizeText(row.vendor_code).match(/^VEND-(\d+)$/i);
    if (!match) continue;
    const serial = Number.parseInt(match[1], 10);
    if (Number.isInteger(serial) && serial > maxSerial) maxSerial = serial;
  }
  return `VEND-${String(maxSerial + 1).padStart(4, "0")}`;
}

async function resolveVendor(entityId, normalized) {
  const vendorName = normalizeText(normalized.vendorName || normalized.supplier);
  let vendorCode = normalizeCode(normalized.vendorCode);
  if (!vendorName && !vendorCode) return { vendorCode: "", vendorName: "" };
  await ensureAssetDataEntrySchema();

  if (vendorCode) {
    const byCode = await pool.query(
      `SELECT id, vendor_code, vendor_name
       FROM fixed_asset_vendor_master
       WHERE entity_id = $1 AND LOWER(vendor_code) = LOWER($2)
       LIMIT 1`,
      [entityId, vendorCode]
    );
    if (byCode.rows[0]) {
      const current = byCode.rows[0];
      if (vendorName && normalizeText(current.vendor_name).toLowerCase() !== vendorName.toLowerCase()) {
        const updated = await pool.query(
          `UPDATE fixed_asset_vendor_master
           SET vendor_name = $3, updated_at = NOW()
           WHERE entity_id = $1 AND id = $2
           RETURNING vendor_code, vendor_name`,
          [entityId, current.id, vendorName]
        );
        return {
          vendorCode: normalizeCode(updated.rows[0]?.vendor_code || vendorCode),
          vendorName: normalizeText(updated.rows[0]?.vendor_name || vendorName)
        };
      }
      return { vendorCode: normalizeCode(current.vendor_code), vendorName: normalizeText(current.vendor_name) };
    }
  }

  if (vendorName) {
    const byName = await pool.query(
      `SELECT id, vendor_code, vendor_name
       FROM fixed_asset_vendor_master
       WHERE entity_id = $1 AND LOWER(vendor_name) = LOWER($2)
       LIMIT 1`,
      [entityId, vendorName]
    );
    if (byName.rows[0]) {
      const current = byName.rows[0];
      if (vendorCode && normalizeText(current.vendor_code).toLowerCase() !== vendorCode.toLowerCase()) {
        const updated = await pool.query(
          `UPDATE fixed_asset_vendor_master
           SET vendor_code = $3, updated_at = NOW()
           WHERE entity_id = $1 AND id = $2
           RETURNING vendor_code, vendor_name`,
          [entityId, current.id, vendorCode]
        );
        return {
          vendorCode: normalizeCode(updated.rows[0]?.vendor_code || vendorCode),
          vendorName: normalizeText(updated.rows[0]?.vendor_name || vendorName)
        };
      }
      return { vendorCode: normalizeCode(current.vendor_code), vendorName: normalizeText(current.vendor_name) };
    }
  }

  if (!vendorCode || normalized.vendorCodeMode !== "MANUAL") {
    vendorCode = await nextVendorCode(entityId);
  }

  const inserted = await pool.query(
    `INSERT INTO fixed_asset_vendor_master (id, entity_id, vendor_code, vendor_name)
     VALUES ($1, $2, $3, $4)
     RETURNING vendor_code, vendor_name`,
    [randomUUID(), entityId, vendorCode, vendorName || vendorCode]
  );
  return {
    vendorCode: normalizeCode(inserted.rows[0]?.vendor_code || vendorCode),
    vendorName: normalizeText(inserted.rows[0]?.vendor_name || vendorName || vendorCode)
  };
}

async function resolveLocation(entityId, normalized) {
  const locationId = normalizeText(normalized.locationId);
  const locationName = normalizeText(normalized.location);
  if (!locationId && !locationName) return { locationId: "", locationName: "" };
  await ensureAssetDataEntrySchema();

  if (locationId) {
    const byId = await pool.query(
      `SELECT id, location_name
       FROM fixed_asset_location_master
       WHERE entity_id = $1 AND id = $2
       LIMIT 1`,
      [entityId, locationId]
    );
    if (byId.rows[0]) return { locationId: byId.rows[0].id, locationName: normalizeText(byId.rows[0].location_name) };
  }

  if (!locationName) return { locationId: "", locationName: "" };

  const byName = await pool.query(
    `SELECT id, location_name
     FROM fixed_asset_location_master
     WHERE entity_id = $1 AND LOWER(location_name) = LOWER($2)
     LIMIT 1`,
    [entityId, locationName]
  );
  if (byName.rows[0]) return { locationId: byName.rows[0].id, locationName: normalizeText(byName.rows[0].location_name) };

  try {
    const inserted = await pool.query(
      `INSERT INTO fixed_asset_location_master (id, entity_id, location_name)
       VALUES ($1, $2, $3)
       RETURNING id, location_name`,
      [randomUUID(), entityId, locationName]
    );
    return { locationId: inserted.rows[0].id, locationName: normalizeText(inserted.rows[0].location_name) };
  } catch (error) {
    // Handle race on unique index and return existing master row.
    if (error?.code === "23505") {
      const existing = await pool.query(
        `SELECT id, location_name
         FROM fixed_asset_location_master
         WHERE entity_id = $1 AND LOWER(location_name) = LOWER($2)
         LIMIT 1`,
        [entityId, locationName]
      );
      if (existing.rows[0]) {
        return { locationId: existing.rows[0].id, locationName: normalizeText(existing.rows[0].location_name) };
      }
    }
    throw error;
  }
}

async function resolveCostCentre(entityId, normalized) {
  const costCentreId = normalizeText(normalized.costCentreId);
  const costCentreName = normalizeText(normalized.costCentreName);
  if (!costCentreId && !costCentreName) return { costCentreId: "", costCentreName: "" };
  await ensureAssetDataEntrySchema();

  if (costCentreId) {
    const byId = await pool.query(
      `SELECT id, cost_centre_name
       FROM fixed_asset_cost_centre_master
       WHERE entity_id = $1 AND id = $2
       LIMIT 1`,
      [entityId, costCentreId]
    );
    if (byId.rows[0]) return { costCentreId: byId.rows[0].id, costCentreName: normalizeText(byId.rows[0].cost_centre_name) };
  }

  if (!costCentreName) return { costCentreId: "", costCentreName: "" };

  const byName = await pool.query(
    `SELECT id, cost_centre_name
     FROM fixed_asset_cost_centre_master
     WHERE entity_id = $1 AND LOWER(cost_centre_name) = LOWER($2)
     LIMIT 1`,
    [entityId, costCentreName]
  );
  if (byName.rows[0]) return { costCentreId: byName.rows[0].id, costCentreName: normalizeText(byName.rows[0].cost_centre_name) };

  try {
    const inserted = await pool.query(
      `INSERT INTO fixed_asset_cost_centre_master (id, entity_id, cost_centre_name)
       VALUES ($1, $2, $3)
       RETURNING id, cost_centre_name`,
      [randomUUID(), entityId, costCentreName]
    );
    return { costCentreId: inserted.rows[0].id, costCentreName: normalizeText(inserted.rows[0].cost_centre_name) };
  } catch (error) {
    // Handle race on unique index and return existing master row.
    if (error?.code === "23505") {
      const existing = await pool.query(
        `SELECT id, cost_centre_name
         FROM fixed_asset_cost_centre_master
         WHERE entity_id = $1 AND LOWER(cost_centre_name) = LOWER($2)
         LIMIT 1`,
        [entityId, costCentreName]
      );
      if (existing.rows[0]) {
        return { costCentreId: existing.rows[0].id, costCentreName: normalizeText(existing.rows[0].cost_centre_name) };
      }
    }
    throw error;
  }
}

export function getFixedAssetTestPayload() {
  return {
    message: "Fixed Assets module working"
  };
}

export async function addAsset(data, entityId, context = {}) {
  await ensureAssetDataEntrySchema();
  const normalized = normalizeAssetPayload(data, context);
  const id = normalizeText(data?.id) || randomUUID();
  normalized.assetCode = normalizeText(normalized.assetCode) || await nextAssetCode(entityId, normalized.category);
  normalized.assetNo = normalizeText(normalized.assetNo) || await nextAssetNo(entityId);
  normalized.accountDate = normalized.accountDate || normalized.capitalisedDate || normalized.capitalisationDate || normalized.invoiceDate;
  normalized.capitalisedDate = normalized.capitalisedDate || normalized.capitalisationDate || normalized.accountDate;
  normalized.capitalisationDate = normalized.capitalisationDate || normalized.capitalisedDate || normalized.accountDate;
  normalized.uploadedBy = normalizeText(normalized.uploadedBy || context.uploadedBy || "");
  normalized.uploadMode = normalizeUploadMode(normalized.uploadMode || context.uploadMode || "MANUAL");
  normalized.taxableAmount = toNumber(normalized.taxableAmount, normalized.cost);
  normalized.gstAmount = toNumber(normalized.gstAmount, normalized.gst);
  normalized.invoiceValue = toNumber(normalized.invoiceValue, normalized.taxableAmount + normalized.gstAmount);
  normalized.depreciableBase = normalizeDepreciableBase(normalized.depreciableBase);
  normalized.cost = normalized.depreciableBase === "WITH_GST" ? normalized.invoiceValue : normalized.taxableAmount;
  normalized.gst = normalized.gstAmount;
  normalized.totalValue = normalized.invoiceValue;
  normalized.saleDate = normalized.saleDate || normalized.disposalDate;
  normalized.disposalDate = normalized.disposalDate || normalized.saleDate;
  normalized.isAssetSold = Boolean(normalized.isAssetSold || normalized.saleDate);
  if (!normalized.usefulLifeMonths && normalized.usefulLife > 0) {
    normalized.usefulLifeMonths = toInteger(Math.round(normalized.usefulLife * 12), 0);
  }
  if ((!normalized.usefulLife || normalized.usefulLife <= 0) && normalized.usefulLifeMonths > 0) {
    normalized.usefulLife = Number((normalized.usefulLifeMonths / 12).toFixed(4));
  }

  const resolvedVendor = await resolveVendor(entityId, normalized);
  normalized.vendorCode = normalizeCode(resolvedVendor.vendorCode || normalized.vendorCode);
  normalized.vendorName = normalizeText(resolvedVendor.vendorName || normalized.vendorName || normalized.supplier);
  normalized.supplier = normalized.vendorName || normalized.supplier;

  const resolvedLocation = await resolveLocation(entityId, normalized);
  normalized.locationId = normalizeText(resolvedLocation.locationId || normalized.locationId);
  normalized.location = normalizeText(resolvedLocation.locationName || normalized.location);

  const resolvedCostCentre = await resolveCostCentre(entityId, normalized);
  normalized.costCentreId = normalizeText(resolvedCostCentre.costCentreId || normalized.costCentreId);
  normalized.costCentreName = normalizeText(resolvedCostCentre.costCentreName || normalized.costCentreName);

  if (await assetNoExists(entityId, normalized.assetNo)) {
    const error = new Error("Asset No already exists.");
    error.status = 400;
    throw error;
  }
  const withAccounting = await hasAccountingColumns();
  const withPhase7 = await hasPhase7Columns();
  const withDataEntry = await hasAssetDataEntryColumns();
  const { rows } = withAccounting && withDataEntry
    ? await pool.query(
      `INSERT INTO fixed_assets (
        id, entity_id, asset_no, asset_code, vendor_code, vendor_name, vendor_code_mode,
        category, asset_category_id, sub_category, schedule_iii_name, description,
        account_date, capitalised_date, uploaded_by, upload_mode, location_id, location,
        cost_centre_id, cost_centre_name, person_in_charge, supplier_name, invoice_number, invoice_date,
        taxable_amount, gst_amount, invoice_value, depreciable_base, cost, gst, total_value,
        purchase_date, capitalisation_date, useful_life, useful_life_months, residual_value,
        depreciation_rate, accumulated_depreciation, net_value, status, gst_claimed, depreciation_method,
        disposal_date, sale_date, is_asset_sold, sale_value, residual_rate_percent, depreciation_end_date,
        asset_condition, asset_ledger_name, remarks, assigned_to, notes, attachments
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, NULLIF($9, '')::uuid, $10, $11, $12,
        NULLIF($13, '')::date, NULLIF($14, '')::date, $15, $16, NULLIF($17, '')::uuid, $18,
        NULLIF($19, '')::uuid, $20, $21, $22, $23, NULLIF($24, '')::date,
        $25, $26, $27, $28, $29, $30, $31,
        NULLIF($32, '')::date, NULLIF($33, '')::date, NULLIF($34, 0), NULLIF($35, 0), $36,
        $37, $38, $39, $40, $41, $42,
        NULLIF($43, '')::date, NULLIF($44, '')::date, $45, $46, $47, NULLIF($48, '')::date,
        $49, $50, $51, $52, $53, $54::jsonb
      )
      RETURNING *`,
      [
        id, entityId, normalized.assetNo, normalized.assetCode, normalized.vendorCode, normalized.vendorName, normalized.vendorCodeMode,
        normalized.category, normalized.assetCategoryId, normalized.subCategory, normalized.scheduleIIIName, normalized.description,
        normalized.accountDate, normalized.capitalisedDate, normalized.uploadedBy, normalized.uploadMode, normalized.locationId, normalized.location,
        normalized.costCentreId, normalized.costCentreName, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.taxableAmount, normalized.gstAmount, normalized.invoiceValue, normalized.depreciableBase, normalized.cost, normalized.gst, normalized.totalValue,
        normalized.purchaseDate, normalized.capitalisationDate, normalized.usefulLife, normalized.usefulLifeMonths, normalized.residualValue,
        normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status, normalized.gstClaimed, normalized.depreciationMethod,
        normalized.disposalDate, normalized.saleDate, normalized.isAssetSold, normalized.saleValue, normalized.residualRatePercent, normalized.depreciationEndDate,
        normalized.assetCondition, normalized.assetLedgerName, normalized.remarks, normalized.assignedTo, normalized.notes, JSON.stringify(normalized.attachments || [])
      ]
    )
    : withAccounting
    ? await pool.query(
      `INSERT INTO fixed_assets (
        id, entity_id, asset_no, asset_code, category, sub_category, schedule_iii_name,
        description, location, person_in_charge, supplier_name, invoice_number, invoice_date,
        cost, gst, total_value, purchase_date, capitalisation_date, useful_life, residual_value,
        depreciation_rate, accumulated_depreciation, net_value, status, gst_claimed, depreciation_method,
        disposal_date, sale_value, residual_rate_percent, depreciation_end_date, asset_condition, assigned_to, notes, attachments
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, NULLIF($13, '')::date,
        $14, $15, $16, NULLIF($17, '')::date, NULLIF($18, '')::date, NULLIF($19, 0), $20,
        $21, $22, $23, $24, $25, $26, NULLIF($27, '')::date, $28, $29, NULLIF($30, '')::date, $31, $32, $33, $34::jsonb
      )
      RETURNING *`,
      [
        id, entityId, normalized.assetNo, normalized.assetCode, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.purchaseDate, normalized.capitalisationDate, normalized.usefulLife,
        normalized.residualValue, normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status,
        normalized.gstClaimed, normalized.depreciationMethod, normalized.disposalDate, normalized.saleValue, normalized.residualRatePercent,
        normalized.depreciationEndDate, normalized.assetCondition, normalized.assignedTo, normalized.notes, JSON.stringify(normalized.attachments || [])
      ]
    )
    : withPhase7 ? await pool.query(
      `INSERT INTO fixed_assets (
        id, entity_id, asset_no, asset_code, category, sub_category, schedule_iii_name,
        description, location, person_in_charge, supplier_name, invoice_number, invoice_date,
        cost, gst, total_value, purchase_date, capitalisation_date, useful_life, residual_value,
        depreciation_rate, accumulated_depreciation, net_value, status, asset_condition, assigned_to, notes, attachments
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, NULLIF($13, '')::date,
        $14, $15, $16, NULLIF($17, '')::date, NULLIF($18, '')::date, NULLIF($19, 0), $20,
        $21, $22, $23, $24, $25, $26, $27, $28::jsonb
      )
      RETURNING *`,
      [
        id, entityId, normalized.assetNo, normalized.assetCode, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.purchaseDate, normalized.capitalisationDate, normalized.usefulLife,
        normalized.residualValue, normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status,
        normalized.assetCondition, normalized.assignedTo, normalized.notes, JSON.stringify(normalized.attachments || [])
      ]
    ) : await pool.query(
      `INSERT INTO fixed_assets (
        id, entity_id, asset_no, asset_code, category, sub_category, schedule_iii_name,
        description, location, person_in_charge, supplier_name, invoice_number, invoice_date,
        cost, gst, total_value, capitalisation_date, useful_life, residual_value,
        depreciation_rate, accumulated_depreciation, net_value, status, attachments
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12, NULLIF($13, '')::date,
        $14, $15, $16, NULLIF($17, '')::date, NULLIF($18, 0), $19,
        $20, $21, $22, $23, $24::jsonb
      )
      RETURNING *`,
      [
        id, entityId, normalized.assetNo, normalized.assetCode, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.capitalisationDate, normalized.usefulLife, normalized.residualValue,
        normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status, JSON.stringify(normalized.attachments || [])
      ]
    );

  return mapAssetRow(rows[0]);
}

export async function updateAssetByCode(assetCode, data, entityId) {
  const normalized = normalizeAssetPayload(data);
  const withAccounting = await hasAccountingColumns();
  const withPhase7 = await hasPhase7Columns();
  const { rows } = withAccounting
    ? await pool.query(
      `UPDATE fixed_assets
     SET asset_no = $3,
         category = $4,
         sub_category = $5,
         schedule_iii_name = $6,
         description = $7,
         location = $8,
         person_in_charge = $9,
         supplier_name = $10,
         invoice_number = $11,
         invoice_date = NULLIF($12, '')::date,
         cost = $13,
         gst = $14,
         total_value = $15,
         purchase_date = NULLIF($16, '')::date,
         capitalisation_date = NULLIF($17, '')::date,
         useful_life = NULLIF($18, 0),
         residual_value = $19,
         depreciation_rate = $20,
         accumulated_depreciation = $21,
         net_value = $22,
         status = $23,
         gst_claimed = $24,
         depreciation_method = $25,
         disposal_date = NULLIF($26, '')::date,
         sale_value = $27,
         residual_rate_percent = $28,
         depreciation_end_date = NULLIF($29, '')::date,
         asset_condition = $30,
         assigned_to = $31,
         notes = $32,
         attachments = $33::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND LOWER(asset_code) = LOWER($2)
     RETURNING *`,
    [
      entityId,
      assetCode,
      normalized.assetNo,
      normalized.category,
      normalized.subCategory,
      normalized.scheduleIIIName,
      normalized.description,
      normalized.location,
      normalized.person,
      normalized.supplier,
      normalized.invoiceNo,
      normalized.invoiceDate,
      normalized.cost,
      normalized.gst,
      normalized.totalValue,
      normalized.purchaseDate,
      normalized.capitalisationDate,
      normalized.usefulLife,
      normalized.residualValue,
      normalized.depreciationRate,
      normalized.accumulatedDep,
      normalized.netValue,
      normalized.status,
      normalized.gstClaimed,
      normalized.depreciationMethod,
      normalized.disposalDate,
      normalized.saleValue,
      normalized.residualRatePercent,
      normalized.depreciationEndDate,
      normalized.assetCondition,
      normalized.assignedTo,
      normalized.notes,
      JSON.stringify(normalized.attachments || [])
    ]
  )
    : withPhase7 ? await pool.query(
      `UPDATE fixed_assets
     SET asset_no = $3,
         category = $4,
         sub_category = $5,
         schedule_iii_name = $6,
         description = $7,
         location = $8,
         person_in_charge = $9,
         supplier_name = $10,
         invoice_number = $11,
         invoice_date = NULLIF($12, '')::date,
         cost = $13,
         gst = $14,
         total_value = $15,
         purchase_date = NULLIF($16, '')::date,
         capitalisation_date = NULLIF($17, '')::date,
         useful_life = NULLIF($18, 0),
         residual_value = $19,
         depreciation_rate = $20,
         accumulated_depreciation = $21,
         net_value = $22,
         status = $23,
         asset_condition = $24,
         assigned_to = $25,
         notes = $26,
         attachments = $27::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND LOWER(asset_code) = LOWER($2)
     RETURNING *`,
      [
        entityId, assetCode, normalized.assetNo, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.purchaseDate, normalized.capitalisationDate, normalized.usefulLife,
        normalized.residualValue, normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status,
        normalized.assetCondition, normalized.assignedTo, normalized.notes, JSON.stringify(normalized.attachments || [])
      ]
    ) : await pool.query(
      `UPDATE fixed_assets
     SET asset_no = $3,
         category = $4,
         sub_category = $5,
         schedule_iii_name = $6,
         description = $7,
         location = $8,
         person_in_charge = $9,
         supplier_name = $10,
         invoice_number = $11,
         invoice_date = NULLIF($12, '')::date,
         cost = $13,
         gst = $14,
         total_value = $15,
         capitalisation_date = NULLIF($16, '')::date,
         useful_life = NULLIF($17, 0),
         residual_value = $18,
         depreciation_rate = $19,
         accumulated_depreciation = $20,
         net_value = $21,
         status = $22,
         attachments = $23::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND LOWER(asset_code) = LOWER($2)
     RETURNING *`,
      [
        entityId, assetCode, normalized.assetNo, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.capitalisationDate, normalized.usefulLife, normalized.residualValue,
        normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status, JSON.stringify(normalized.attachments || [])
      ]
    );
  return rows[0] ? mapAssetRow(rows[0]) : null;
}

export async function updateAssetById(id, data, entityId) {
  const normalized = normalizeAssetPayload(data);
  if (normalizeText(normalized.assetNo) && await assetNoExists(entityId, normalized.assetNo, id)) {
    const error = new Error("Asset No already exists.");
    error.status = 400;
    throw error;
  }
  const withAccounting = await hasAccountingColumns();
  const withPhase7 = await hasPhase7Columns();
  const { rows } = withAccounting
    ? await pool.query(
      `UPDATE fixed_assets
     SET asset_no = $3,
         asset_code = $4,
         category = $5,
         sub_category = $6,
         schedule_iii_name = $7,
         description = $8,
         location = $9,
         person_in_charge = $10,
         supplier_name = $11,
         invoice_number = $12,
         invoice_date = NULLIF($13, '')::date,
         cost = $14,
         gst = $15,
         total_value = $16,
         purchase_date = NULLIF($17, '')::date,
         capitalisation_date = NULLIF($18, '')::date,
         useful_life = NULLIF($19, 0),
         residual_value = $20,
         depreciation_rate = $21,
         accumulated_depreciation = $22,
         net_value = $23,
         status = $24,
         gst_claimed = $25,
         depreciation_method = $26,
         disposal_date = NULLIF($27, '')::date,
         sale_value = $28,
         residual_rate_percent = $29,
         depreciation_end_date = NULLIF($30, '')::date,
         asset_condition = $31,
         assigned_to = $32,
         notes = $33,
         attachments = $34::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND id = $2
     RETURNING *`,
    [
      entityId,
      id,
      normalized.assetNo,
      normalized.assetCode,
      normalized.category,
      normalized.subCategory,
      normalized.scheduleIIIName,
      normalized.description,
      normalized.location,
      normalized.person,
      normalized.supplier,
      normalized.invoiceNo,
      normalized.invoiceDate,
      normalized.cost,
      normalized.gst,
      normalized.totalValue,
      normalized.purchaseDate,
      normalized.capitalisationDate,
      normalized.usefulLife,
      normalized.residualValue,
      normalized.depreciationRate,
      normalized.accumulatedDep,
      normalized.netValue,
      normalized.status,
      normalized.gstClaimed,
      normalized.depreciationMethod,
      normalized.disposalDate,
      normalized.saleValue,
      normalized.residualRatePercent,
      normalized.depreciationEndDate,
      normalized.assetCondition,
      normalized.assignedTo,
      normalized.notes,
      JSON.stringify(normalized.attachments || [])
    ]
  )
    : withPhase7 ? await pool.query(
      `UPDATE fixed_assets
     SET asset_no = $3,
         asset_code = $4,
         category = $5,
         sub_category = $6,
         schedule_iii_name = $7,
         description = $8,
         location = $9,
         person_in_charge = $10,
         supplier_name = $11,
         invoice_number = $12,
         invoice_date = NULLIF($13, '')::date,
         cost = $14,
         gst = $15,
         total_value = $16,
         purchase_date = NULLIF($17, '')::date,
         capitalisation_date = NULLIF($18, '')::date,
         useful_life = NULLIF($19, 0),
         residual_value = $20,
         depreciation_rate = $21,
         accumulated_depreciation = $22,
         net_value = $23,
         status = $24,
         asset_condition = $25,
         assigned_to = $26,
         notes = $27,
         attachments = $28::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND id = $2
     RETURNING *`,
      [
        entityId, id, normalized.assetNo, normalized.assetCode, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.purchaseDate, normalized.capitalisationDate, normalized.usefulLife,
        normalized.residualValue, normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status,
        normalized.assetCondition, normalized.assignedTo, normalized.notes, JSON.stringify(normalized.attachments || [])
      ]
    ) : await pool.query(
      `UPDATE fixed_assets
     SET asset_no = $3,
         asset_code = $4,
         category = $5,
         sub_category = $6,
         schedule_iii_name = $7,
         description = $8,
         location = $9,
         person_in_charge = $10,
         supplier_name = $11,
         invoice_number = $12,
         invoice_date = NULLIF($13, '')::date,
         cost = $14,
         gst = $15,
         total_value = $16,
         capitalisation_date = NULLIF($17, '')::date,
         useful_life = NULLIF($18, 0),
         residual_value = $19,
         depreciation_rate = $20,
         accumulated_depreciation = $21,
         net_value = $22,
         status = $23,
         attachments = $24::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND id = $2
     RETURNING *`,
      [
        entityId, id, normalized.assetNo, normalized.assetCode, normalized.category, normalized.subCategory, normalized.scheduleIIIName,
        normalized.description, normalized.location, normalized.person, normalized.supplier, normalized.invoiceNo, normalized.invoiceDate,
        normalized.cost, normalized.gst, normalized.totalValue, normalized.capitalisationDate, normalized.usefulLife, normalized.residualValue,
        normalized.depreciationRate, normalized.accumulatedDep, normalized.netValue, normalized.status, JSON.stringify(normalized.attachments || [])
      ]
    );
  return rows[0] ? mapAssetRow(rows[0]) : null;
}

export async function deleteAssetById(id, entityId) {
  const { rowCount } = await pool.query(
    `DELETE FROM fixed_assets WHERE entity_id = $1 AND id = $2`,
    [entityId, id]
  );
  return rowCount > 0;
}

export async function addAssetAttachment(id, { filename, fileUrl }, entityId) {
  const { rows } = await pool.query(
    `SELECT * FROM fixed_assets WHERE entity_id = $1 AND id = $2 LIMIT 1`,
    [entityId, id]
  );
  const existing = rows[0];
  if (!existing) return null;
  const current = Array.isArray(existing.attachments) ? existing.attachments : [];
  const next = [...current, { id: randomUUID(), filename: normalizeText(filename) || "attachment", file_url: normalizeText(fileUrl) }];
  const update = await pool.query(
    `UPDATE fixed_assets
     SET attachments = $3::jsonb,
         updated_at = NOW()
     WHERE entity_id = $1
       AND id = $2
     RETURNING *`,
    [entityId, id, JSON.stringify(next)]
  );
  return update.rows[0] ? mapAssetRow(update.rows[0]) : null;
}

export async function getAllAssets(entityId, options = {}) {
  const methodOverride = normalizeMethod(options.method);
  const { rows } = await pool.query(
    `SELECT * FROM fixed_assets WHERE entity_id = $1 ORDER BY updated_at DESC, created_at DESC`,
    [entityId]
  );
  return rows.map((row) => enrichAssetAccounting(mapAssetRow(row), { methodOverride }));
}

export async function getAssetByCode(assetCode, entityId, options = {}) {
  const methodOverride = normalizeMethod(options.method);
  const code = normalizeAssetCode(assetCode);
  if (!code) return null;
  const { rows } = await pool.query(
    `SELECT * FROM fixed_assets WHERE entity_id = $1 AND LOWER(asset_code) = $2 LIMIT 1`,
    [entityId, code]
  );
  return rows[0] ? enrichAssetAccounting(mapAssetRow(rows[0]), { methodOverride }) : null;
}

export async function importAssets(rows, mode = "overwrite_insert", entityId, context = {}) {
  const validRows = Array.isArray(rows) ? rows.filter((row) => row && typeof row === "object") : [];
  const normalizedMode = ["overwrite_insert", "insert_only", "update_only"].includes(mode)
    ? mode
    : "overwrite_insert";

  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  for (const row of validRows) {
    await upsertMastersFromAssetRow(row, entityId);
    const code = normalizeAssetCode(row.assetCode);
    if (!code) {
      skipped += 1;
      continue;
    }
    const existing = await getAssetByCode(code, entityId);

    if (existing) {
      if (normalizedMode === "insert_only") {
        skipped += 1;
        continue;
      }
      await updateAssetByCode(code, { ...existing, ...row }, entityId);
      updated += 1;
      continue;
    }

    if (normalizedMode === "update_only") {
      skipped += 1;
      continue;
    }

    await addAsset({ ...row, assetCode: row.assetCode || code }, entityId, context);
    inserted += 1;
  }

  return {
    inserted,
    updated,
    skipped
  };
}

export function getFixedAssetTemplateColumns() {
  return FIXED_ASSET_COLUMNS;
}

export async function exportAssets(entityId, filters = {}, options = {}) {
  const all = await getAllAssets(entityId, options);
  const search = normalizeText(filters.search);
  const category = normalizeText(filters.category);
  const status = normalizeText(filters.status);
  return all.filter((asset) => {
    const searchOk = !search
      || normalizeText(asset.assetCode).includes(search)
      || normalizeText(asset.description).includes(search);
    const categoryOk = !category || normalizeText(asset.category) === category;
    const statusOk = !status || normalizeText(asset.status) === status;
    return searchOk && categoryOk && statusOk;
  });
}

export async function getAssetTrackerStatus(entityId, filters = {}, options = {}) {
  const all = await getAllAssets(entityId, options);
  const status = normalizeText(filters.status);
  const category = normalizeText(filters.category);
  const location = normalizeText(filters.location);
  const condition = normalizeText(filters.condition);
  const assignedTo = normalizeText(filters.assignedTo);
  return all.filter((asset) => {
    const statusOk = !status || normalizeText(asset.status) === status;
    const categoryOk = !category || normalizeText(asset.category) === category;
    const locationOk = !location || normalizeText(asset.location) === location;
    const conditionOk = !condition || normalizeText(asset.assetCondition) === condition;
    const assignedToOk = !assignedTo || normalizeText(asset.assignedTo) === assignedTo;
    return statusOk && categoryOk && locationOk && conditionOk && assignedToOk;
  });
}

export async function updateAssetTrackerStatus(assetId, payload, entityId, updatedBy = "") {
  const { rows } = await pool.query(
    `SELECT * FROM fixed_assets WHERE entity_id = $1 AND id = $2 LIMIT 1`,
    [entityId, assetId]
  );
  const existing = rows[0];
  if (!existing) return null;
  const next = normalizeAssetPayload({
    ...mapAssetRow(existing),
    ...payload
  });
  const updated = await updateAssetById(assetId, next, entityId);
  if (!updated) return null;

  await pool.query(
    `INSERT INTO fixed_asset_status_history (
      id, asset_id, entity_id, old_status, new_status, old_condition, new_condition, notes, updated_by, updated_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
    [
      randomUUID(),
      assetId,
      entityId,
      existing.status || "",
      updated.status || "",
      existing.asset_condition || "",
      updated.assetCondition || "",
      normalizeText(payload?.notes),
      normalizeText(updatedBy)
    ]
  );
  return updated;
}

export async function getAssetTrackerHistory(assetId, entityId) {
  const { rows } = await pool.query(
    `SELECT id, asset_id, entity_id, old_status, new_status, old_condition, new_condition, notes, updated_by, updated_at
     FROM fixed_asset_status_history
     WHERE entity_id = $1 AND asset_id = $2
     ORDER BY updated_at DESC`,
    [entityId, assetId]
  );
  return rows.map((row) => ({
    id: row.id,
    assetId: row.asset_id,
    entityId: row.entity_id,
    oldStatus: row.old_status || "",
    newStatus: row.new_status || "",
    oldCondition: row.old_condition || "",
    newCondition: row.new_condition || "",
    notes: row.notes || "",
    updatedBy: row.updated_by || "",
    updatedAt: row.updated_at
  }));
}

async function getClassByName(entityId, className) {
  if (!normalizeText(className)) return null;
  const { rows } = await pool.query(
    `SELECT id, class_name, created_at, updated_at
     FROM fixed_asset_class_master
     WHERE entity_id = $1 AND LOWER(class_name) = LOWER($2)
     LIMIT 1`,
    [entityId, normalizeText(className)]
  );
  return rows[0] || null;
}

async function upsertClass(entityId, className) {
  const clean = normalizeText(className);
  if (!clean) return null;
  await ensureFarMasterTables();
  const existing = await getClassByName(entityId, clean);
  if (existing) return existing;
  const { rows } = await pool.query(
    `INSERT INTO fixed_asset_class_master (id, entity_id, class_name)
     VALUES ($1, $2, $3)
     ON CONFLICT (entity_id, class_name)
     DO UPDATE SET updated_at = NOW()
     RETURNING id, class_name, created_at, updated_at`,
    [randomUUID(), entityId, clean]
  );
  return rows[0] || null;
}

async function upsertGroup(entityId, classId, groupName, status = "Active") {
  const clean = normalizeText(groupName);
  if (!classId || !clean) return null;
  await ensureFarMasterTables();
  const { rows } = await pool.query(
    `INSERT INTO fixed_asset_group_master (id, entity_id, class_id, group_name, status)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (entity_id, class_id, group_name)
     DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
     RETURNING id, class_id, group_name, status, created_at, updated_at`,
    [randomUUID(), entityId, classId, clean, normalizeText(status) || "Active"]
  );
  return rows[0] || null;
}

async function upsertUsefulLife(entityId, data) {
  const name = normalizeText(data?.name);
  const usefulLifeYears = toNumber(data?.usefulLife ?? data?.useful_life_years, 0);
  if (!name || usefulLifeYears <= 0) return null;
  const depreciationRate = toNumber(data?.depreciationRate ?? data?.depreciation_rate, 0);
  await ensureFarMasterTables();
  const { rows } = await pool.query(
    `INSERT INTO fixed_asset_useful_life_master (id, entity_id, name, useful_life_years, depreciation_rate)
     VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (entity_id, name)
     DO UPDATE SET useful_life_years = EXCLUDED.useful_life_years,
                   depreciation_rate = EXCLUDED.depreciation_rate,
                   updated_at = NOW()
     RETURNING id, name, useful_life_years, depreciation_rate, created_at, updated_at`,
    [randomUUID(), entityId, name, usefulLifeYears, depreciationRate]
  );
  return rows[0] || null;
}

async function upsertMastersFromAssetRow(row, entityId) {
  await ensureFarMasterTables();
  const category = normalizeText(row?.category || row?.asset_category || row?.["Asset Category per CA 2013"]);
  const subCategory = normalizeText(row?.subCategory || row?.asset_sub_category || row?.["Asset Sub Category"]);
  const usefulLife = toNumber(row?.usefulLife ?? row?.["Useful Life as per Schedule II"], 0);
  const depreciationRate = toNumber(
    String(row?.depreciationRate ?? row?.["Rate of depreciation"] ?? "").replace("%", ""),
    0
  );

  const classRow = await upsertClass(entityId, category);
  if (classRow?.id) {
    await upsertGroup(entityId, classRow.id, subCategory, row?.status || "Active");
  }
  if (usefulLife > 0) {
    await upsertUsefulLife(entityId, {
      name: `${category || "Uncategorized"}${subCategory ? ` - ${subCategory}` : ""}`,
      usefulLife,
      depreciationRate
    });
  }
}

export async function getVendors(entityId) {
  await ensureAssetDataEntrySchema();
  const { rows } = await pool.query(
    `SELECT id, vendor_code, vendor_name
     FROM fixed_asset_vendor_master
     WHERE entity_id = $1
     ORDER BY LOWER(vendor_name) ASC`,
    [entityId]
  );
  return rows.map((row) => ({
    id: row.id,
    vendorCode: normalizeCode(row.vendor_code),
    vendorName: normalizeText(row.vendor_name)
  }));
}

export async function addVendor(data, entityId) {
  const payload = data && typeof data === "object" ? data : {};
  const vendorName = normalizeText(payload.vendorName || payload.vendor_name);
  const vendorCode = normalizeCode(payload.vendorCode || payload.vendor_code);
  const vendorCodeMode = String(payload.vendorCodeMode || payload.vendor_code_mode || "AUTO")
    .trim()
    .toUpperCase() === "MANUAL" ? "MANUAL" : "AUTO";
  if (!vendorName && !vendorCode) {
    const error = new Error("Vendor name or vendor code is required.");
    error.status = 400;
    throw error;
  }
  const resolved = await resolveVendor(entityId, {
    vendorName,
    supplier: vendorName,
    vendorCode,
    vendorCodeMode
  });
  const { rows } = await pool.query(
    `SELECT id, vendor_code, vendor_name
     FROM fixed_asset_vendor_master
     WHERE entity_id = $1 AND LOWER(vendor_code) = LOWER($2)
     LIMIT 1`,
    [entityId, resolved.vendorCode]
  );
  return {
    id: rows[0]?.id || "",
    vendorCode: normalizeCode(resolved.vendorCode),
    vendorName: normalizeText(resolved.vendorName)
  };
}

export async function getLocations(entityId) {
  await ensureAssetDataEntrySchema();
  const { rows } = await pool.query(
    `SELECT id, location_name
     FROM fixed_asset_location_master
     WHERE entity_id = $1
     ORDER BY LOWER(location_name) ASC`,
    [entityId]
  );
  return rows.map((row) => ({
    id: row.id,
    locationName: normalizeText(row.location_name)
  }));
}

export async function addLocation(data, entityId) {
  const payload = data && typeof data === "object" ? data : {};
  const locationName = normalizeText(payload.locationName || payload.location_name || payload.location);
  if (!locationName) {
    const error = new Error("Location name is required.");
    error.status = 400;
    throw error;
  }
  const resolved = await resolveLocation(entityId, { location: locationName, locationId: "" });
  return {
    id: resolved.locationId,
    locationName: resolved.locationName
  };
}

export async function getCostCentres(entityId) {
  await ensureAssetDataEntrySchema();
  const { rows } = await pool.query(
    `SELECT id, cost_centre_name
     FROM fixed_asset_cost_centre_master
     WHERE entity_id = $1
     ORDER BY LOWER(cost_centre_name) ASC`,
    [entityId]
  );
  return rows.map((row) => ({
    id: row.id,
    costCentreName: normalizeText(row.cost_centre_name)
  }));
}

export async function addCostCentre(data, entityId) {
  const payload = data && typeof data === "object" ? data : {};
  const costCentreName = normalizeText(payload.costCentreName || payload.cost_centre_name);
  if (!costCentreName) {
    const error = new Error("Cost centre name is required.");
    error.status = 400;
    throw error;
  }
  const resolved = await resolveCostCentre(entityId, { costCentreName, costCentreId: "" });
  return {
    id: resolved.costCentreId,
    costCentreName: resolved.costCentreName
  };
}

export async function addUsefulLife(data, entityId) {
  await ensureFarMasterTables();
  const payload = data && typeof data === "object" ? data : {};
  const saved = await upsertUsefulLife(entityId, payload);
  if (!saved) {
    const error = new Error("Useful life name and useful life years are required.");
    error.status = 400;
    throw error;
  }
  return {
    id: saved.id,
    name: saved.name,
    usefulLife: Number(saved.useful_life_years),
    depreciationRate: Number(saved.depreciation_rate)
  };
}

export async function getUsefulLives(entityId) {
  await ensureFarMasterTables();
  const { rows } = await pool.query(
    `SELECT id, name, useful_life_years, depreciation_rate
     FROM fixed_asset_useful_life_master
     WHERE entity_id = $1
     ORDER BY updated_at DESC, created_at DESC`,
    [entityId]
  );
  return rows
    .filter((row) => normalizeText(row.name))
    .map((row) => ({
      id: row.id,
      name: row.name,
      usefulLife: Number(row.useful_life_years),
      depreciationRate: Number(row.depreciation_rate)
    }));
}

export async function addGroup(data, entityId) {
  await ensureFarMasterTables();
  const payload = data && typeof data === "object" ? data : {};
  const classRow = await upsertClass(entityId, payload.groupName || payload.className);
  if (!classRow) {
    const error = new Error("Class name is required.");
    error.status = 400;
    throw error;
  }
  return {
    id: classRow.id,
    groupName: classRow.class_name
  };
}

export async function getGroups(entityId) {
  await ensureFarMasterTables();
  const { rows } = await pool.query(
    `SELECT id, class_name
     FROM fixed_asset_class_master
     WHERE entity_id = $1
     ORDER BY updated_at DESC, created_at DESC`,
    [entityId]
  );
  return rows.map((row) => ({ id: row.id, groupName: row.class_name }));
}

export async function addItem(data, entityId) {
  await ensureFarMasterTables();
  const payload = data && typeof data === "object" ? data : {};
  const classId = normalizeText(payload.groupId);
  const groupName = normalizeText(payload.itemName);
  if (!classId || !groupName) {
    const error = new Error("Class and group name are required.");
    error.status = 400;
    throw error;
  }
  const saved = await upsertGroup(entityId, classId, groupName, payload.status || "Active");
  const classRow = await pool.query(
    `SELECT class_name FROM fixed_asset_class_master WHERE entity_id = $1 AND id = $2 LIMIT 1`,
    [entityId, classId]
  );
  return {
    id: saved.id,
    itemName: saved.group_name,
    groupId: saved.class_id,
    groupName: classRow.rows[0]?.class_name || normalizeText(payload.groupName),
    status: saved.status
  };
}

export async function getItems(entityId) {
  await ensureFarMasterTables();
  const { rows } = await pool.query(
    `SELECT g.id, g.class_id, g.group_name, g.status, c.class_name
     FROM fixed_asset_group_master g
     INNER JOIN fixed_asset_class_master c
       ON c.id = g.class_id AND c.entity_id = g.entity_id
     WHERE g.entity_id = $1
     ORDER BY g.updated_at DESC, g.created_at DESC`,
    [entityId]
  );
  return rows.map((row) => ({
    id: row.id,
    itemName: row.group_name,
    groupId: row.class_id,
    groupName: row.class_name,
    status: row.status || "Active"
  }));
}

export async function updateUsefulLife(id, data, entityId) {
  await ensureFarMasterTables();
  const payload = data && typeof data === "object" ? data : {};
  const name = normalizeText(payload.name);
  const usefulLife = toNumber(payload.usefulLife, 0);
  const depreciationRate = toNumber(payload.depreciationRate, 0);
  if (!name || usefulLife <= 0) {
    const error = new Error("Useful life name and useful life years are required.");
    error.status = 400;
    throw error;
  }
  const { rows } = await pool.query(
    `UPDATE fixed_asset_useful_life_master
     SET name = $3,
         useful_life_years = $4,
         depreciation_rate = $5,
         updated_at = NOW()
     WHERE entity_id = $1 AND id = $2
     RETURNING id, name, useful_life_years, depreciation_rate`,
    [entityId, id, name, usefulLife, depreciationRate]
  );
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    name: rows[0].name,
    usefulLife: Number(rows[0].useful_life_years),
    depreciationRate: Number(rows[0].depreciation_rate)
  };
}

export async function deleteUsefulLife(id, entityId) {
  await ensureFarMasterTables();
  const { rowCount } = await pool.query(
    `DELETE FROM fixed_asset_useful_life_master WHERE entity_id = $1 AND id = $2`,
    [entityId, id]
  );
  return rowCount > 0;
}

export async function updateGroup(id, data, entityId) {
  await ensureFarMasterTables();
  const className = normalizeText(data?.groupName || data?.className);
  if (!className) {
    const error = new Error("Class name is required.");
    error.status = 400;
    throw error;
  }
  const { rows } = await pool.query(
    `UPDATE fixed_asset_class_master
     SET class_name = $3,
         updated_at = NOW()
     WHERE entity_id = $1 AND id = $2
     RETURNING id, class_name`,
    [entityId, id, className]
  );
  return rows[0] ? { id: rows[0].id, groupName: rows[0].class_name } : null;
}

export async function deleteGroup(id, entityId) {
  await ensureFarMasterTables();
  const { rowCount } = await pool.query(
    `DELETE FROM fixed_asset_class_master WHERE entity_id = $1 AND id = $2`,
    [entityId, id]
  );
  return rowCount > 0;
}

export async function updateItem(id, data, entityId) {
  await ensureFarMasterTables();
  const status = normalizeText(data?.status) || "Active";
  const { rows } = await pool.query(
    `UPDATE fixed_asset_group_master
     SET status = $3,
         updated_at = NOW()
     WHERE entity_id = $1 AND id = $2
     RETURNING id, class_id, group_name, status`,
    [entityId, id, status]
  );
  if (!rows[0]) return null;
  return {
    id: rows[0].id,
    groupId: rows[0].class_id,
    itemName: rows[0].group_name,
    status: rows[0].status
  };
}

export async function deleteItem(id, entityId) {
  await ensureFarMasterTables();
  const { rowCount } = await pool.query(
    `DELETE FROM fixed_asset_group_master WHERE entity_id = $1 AND id = $2`,
    [entityId, id]
  );
  return rowCount > 0;
}
