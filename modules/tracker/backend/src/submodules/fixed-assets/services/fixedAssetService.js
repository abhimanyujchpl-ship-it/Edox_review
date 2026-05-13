import { randomUUID } from "node:crypto";
import { pool } from "../../../config/db.js";
import { computeAssetAccounting, enrichAssetAccounting } from "./assetAccountingService.js";
import { FIXED_ASSET_COLUMNS } from "../data/fixedAssetColumns.js";

let accountingColumnsAvailableCache = null;
let phase7ColumnsAvailableCache = null;
let farMasterTablesReady = false;

function toNumber(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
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

function normalizeAssetPayload(data = {}) {
  const payload = data && typeof data === "object" ? data : {};
  const pick = (...keys) => {
    for (const key of keys) {
      if (payload[key] !== undefined && payload[key] !== null && String(payload[key]).trim() !== "") return payload[key];
    }
    return "";
  };
  const cost = toNumber(pick("cost", "Cost of the Asset including GST if GST not claimed", "Cost"));
  const gst = toNumber(pick("gst", "GST if claimed", "GST"));
  const totalValue = toNumber(pick("totalValue", "total_invoice_value", "Total invoice value"), cost + gst);
  const accumulatedDep = toNumber(payload.accumulatedDep);
  const netValue = toNumber(payload.netValue, Math.max(totalValue - accumulatedDep, 0));
  const depreciationRateRaw = payload.depreciationRate;
  const depreciationRate =
    typeof depreciationRateRaw === "string"
      ? toNumber(depreciationRateRaw.replace("%", ""))
      : toNumber(depreciationRateRaw);

  const gstClaimed = String(pick("gstClaimed", "gst_claimed", "GST Claimed")).trim().toLowerCase();
  const normalizedGstClaimed = gstClaimed === "yes" || gstClaimed === "true" || gstClaimed === "1" || payload.gstClaimed === true || payload.gst_claimed === true;
  const depreciationMethod = String(payload.depreciationMethod || payload.depreciation_method || "SLM").toUpperCase();
  const disposalDate = toDateInput(payload.disposalDate || payload.disposal_date);
  const saleValue = payload.saleValue === "" || payload.sale_value === "" ? 0 : toNumber(payload.saleValue ?? payload.sale_value);

  const attachmentValue = normalizeText(payload.attachment || payload.fileUrl || payload.file_url);
  const derivedAttachments = attachmentValue
    ? [{ id: randomUUID(), filename: "attachment", file_url: attachmentValue }]
    : [];
  const normalized = {
    assetNo: normalizeText(payload.assetNo),
    assetCode: normalizeText(payload.assetCode),
    category: normalizeText(pick("category", "asset_category", "Asset Category per CA 2013")),
    subCategory: normalizeText(pick("subCategory", "asset_sub_category", "Asset Sub Category")),
    scheduleIIIName: normalizeText(pick("scheduleIIIName", "scheduleIII", "For Schedule III", "category")),
    description: normalizeText(pick("description", "Detailed description")),
    location: normalizeText(pick("location", "Location")),
    person: normalizeText(pick("person", "personInCharge", "Person in charge")),
    supplier: normalizeText(pick("supplier", "supplierName", "Supplier name")),
    invoiceNo: normalizeText(pick("invoiceNo", "invoiceNumber", "Invoice number")),
    invoiceDate: toDateInput(pick("invoiceDate", "Invoice date")),
    cost,
    gst,
    totalValue,
    capitalisationDate: toDateInput(pick("capitalisationDate", "Date of capitalisation")),
    purchaseDate: toDateInput(pick("purchaseDate", "invoiceDate", "Invoice date")),
    usefulLife: toNumber(pick("usefulLife", "Useful Life as per Schedule II")),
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
    depreciationMethod: String(pick("depreciationMethod", "depreciation_method", "Depreciation method") || depreciationMethod).toUpperCase() === "WDV" ? "WDV" : "SLM",
    disposalDate: toDateInput(pick("disposalDate", "disposal_date", "Date of sale of asset", disposalDate)),
    saleValue: toNumber(pick("saleValue", "sale_value", "Sale value", saleValue)),
    assetCondition: normalizeText(payload.assetCondition || payload.condition) || "Good",
    assignedTo: normalizeText(payload.assignedTo || payload.person || payload.personInCharge),
    notes: normalizeText(payload.notes),
    attachments: Array.isArray(payload.attachments) ? payload.attachments : derivedAttachments
  };
  return { ...normalized, ...computeAssetAccounting(normalized) };
}

function mapAssetRow(row) {
  return enrichAssetAccounting({
    id: row.id,
    entityId: row.entity_id,
    assetNo: row.asset_no || "",
    assetCode: row.asset_code || "",
    category: row.category || "",
    subCategory: row.sub_category || "",
    scheduleIIIName: row.schedule_iii_name || "",
    description: row.description || "",
    location: row.location || "",
    person: row.person_in_charge || "",
    supplier: row.supplier_name || "",
    invoiceNo: row.invoice_number || "",
    invoiceDate: dateToYmd(row.invoice_date),
    cost: toNumber(row.cost),
    gst: toNumber(row.gst),
    totalValue: toNumber(row.total_value),
    capitalisationDate: dateToYmd(row.capitalisation_date),
    purchaseDate: dateToYmd(row.purchase_date || row.invoice_date),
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
    saleValue: toNumber(row.sale_value),
    depreciationEndDate: dateToYmd(row.depreciation_end_date),
    assetCondition: row.asset_condition || "Good",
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

export function getFixedAssetTestPayload() {
  return {
    message: "Fixed Assets module working"
  };
}

export async function addAsset(data, entityId) {
  const normalized = normalizeAssetPayload(data);
  const id = normalizeText(data?.id) || randomUUID();
  normalized.assetNo = normalizeText(normalized.assetNo) || await nextAssetNo(entityId);
  if (await assetNoExists(entityId, normalized.assetNo)) {
    const error = new Error("Asset No already exists.");
    error.status = 400;
    throw error;
  }
  const withAccounting = await hasAccountingColumns();
  const withPhase7 = await hasPhase7Columns();
  const { rows } = withAccounting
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

export async function importAssets(rows, mode = "overwrite_insert", entityId) {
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

    await addAsset({ ...row, assetCode: row.assetCode || code }, entityId);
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
