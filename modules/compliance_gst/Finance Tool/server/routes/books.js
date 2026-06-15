const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess, userHasClientAccess, gatewayHasClientAccess } = require('../middleware/clientAccess');
const { createFingerprint, safeUnlink, withDbTransaction } = require('../utils/importUtils');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');
const {
  normalizeReturnPeriod,
  buildFinancialYearReturnPeriods,
  loadFinancialYearById,
  isReturnPeriodInFinancialYear,
} = require('../utils/financialYearPeriod');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

// Column guarantees are now handled by centralized schema migrations during server startup.

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i;
const GSTR1_JSON_VERSION = 'GST3.2.2';
const B2CL_INVOICE_THRESHOLD = 250000;
const STATE_CODE_TO_NAME = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '11': 'Sikkim', '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur',
  '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra and Nagar Haveli and Daman and Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};
const STATE_NAME_TO_CODE = Object.fromEntries(
  Object.entries(STATE_CODE_TO_NAME).map(([code, name]) => [name.toLowerCase().replace(/[^a-z0-9]/g, ''), code])
);
const UPLOADS_ROOT = path.resolve(path.join(__dirname, '../uploads'));
const GENERATED_GSTR1_DOWNLOAD_ROOT = path.resolve(path.join(UPLOADS_ROOT, 'generated/gstr1'));
const SALES_SORT_COLUMNS = new Map([
  ['invoice_number', 'invoice_number'],
  ['invoice_date', 'invoice_date'],
  ['book_date', 'book_date'],
  ['customer_name', 'customer_name'],
  ['customer_gstin', 'customer_gstin'],
  ['voucher_reference', 'voucher_reference'],
  ['vch_type', 'vch_type'],
  ['taxable_value', 'taxable_value'],
  ['igst', 'igst'],
  ['cgst', 'cgst'],
  ['sgst', 'sgst'],
  ['cess', 'cess'],
  ['invoice_value', 'invoice_value'],
  ['return_period', 'return_period'],
  ['created_at', 'created_at'],
]);
const PURCHASE_SORT_COLUMNS = new Map([
  ['invoice_number', 'invoice_number'],
  ['invoice_date', 'invoice_date'],
  ['book_voucher_date', 'book_voucher_date'],
  ['supplier_name', 'supplier_name'],
  ['supplier_gstin', 'supplier_gstin'],
  ['book_voucher_number', 'book_voucher_number'],
  ['voucher_type', 'voucher_type'],
  ['taxable_value', 'taxable_value'],
  ['igst', 'igst'],
  ['cgst', 'cgst'],
  ['sgst', 'sgst'],
  ['cess', 'cess'],
  ['invoice_value', 'invoice_value'],
  ['return_period', 'return_period'],
  ['created_at', 'created_at'],
]);

const SALES_EXPORT_COLUMN_ORDER = [
  'id',
  'client_id',
  'financial_year_id',
  'return_period',
  'gstin_id',
  'invoice_number',
  'invoice_date',
  'book_date',
  'customer_name',
  'customer_gstin',
  'place_of_supply',
  'reverse_charge',
  'applicable_tax_rate_pct',
  'invoice_type',
  'note_type',
  'ecommerce_gstin',
  'other_amount',
  'sales_ledger_name',
  'voucher_reference',
  'vch_type',
  'invoice_value',
  'taxable_value',
  'igst',
  'cgst',
  'sgst',
  'cess',
  'rate',
  'hsn_code',
  'description',
  'fingerprint',
  'created_at',
  'updated_at',
  'invalid_gstin',
  'out_of_period',
  'amount_mismatch',
  'duplicate_count',
];
const PURCHASE_EXPORT_COLUMN_ORDER = [
  'id',
  'client_id',
  'financial_year_id',
  'return_period',
  'gstin_id',
  'invoice_number',
  'invoice_date',
  'supplier_name',
  'supplier_gstin',
  'book_voucher_number',
  'voucher_type',
  'book_voucher_date',
  'ledger_name',
  'expense_category',
  'place_of_supply',
  'reverse_charge',
  'applicable_tax_rate_pct',
  'note_type',
  'other_amount',
  'boe_date',
  'boe_number',
  'invoice_value',
  'taxable_value',
  'igst',
  'cgst',
  'sgst',
  'cess',
  'rate',
  'hsn_code',
  'description',
  'itc_eligible',
  'itc_eligible_normalized',
  'fingerprint',
  'created_at',
  'updated_at',
  'invalid_gstin',
  'out_of_period',
  'amount_mismatch',
  'duplicate_count',
];

function toPositiveInt(value) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function normalizeDate(value) {
  const raw = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
}

function parseIsoDate(value) {
  const normalized = normalizeDate(value);
  if (!normalized) return null;
  const parsed = new Date(`${normalized}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseBooleanFilter(value) {
  if (value === undefined || value === null || value === '') return null;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'y'].includes(normalized)) return true;
  if (['false', '0', 'no', 'n'].includes(normalized)) return false;
  return null;
}

function parseNumericFilter(value) {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function sanitizeSortDirection(value) {
  return String(value || '').trim().toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
}

function sanitizeSortColumn(value, allowedMap, fallback) {
  const key = String(value || '').trim().toLowerCase();
  return allowedMap.get(key) || fallback;
}

function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function rowsToCsv(rows) {
  if (!Array.isArray(rows) || rows.length === 0) return '';
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set())
  );
  const header = columns.join(',');
  const body = rows
    .map((row) => columns.map((column) => csvCell(row?.[column])).join(','))
    .join('\n');
  return `${header}\n${body}`;
}

function rowsToXlsxBuffer(rows, sheetName = 'books') {
  const workbook = xlsx.utils.book_new();
  const sheet = xlsx.utils.json_to_sheet(Array.isArray(rows) ? rows : []);
  xlsx.utils.book_append_sheet(workbook, sheet, sheetName);
  return xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });
}

function orderRowsForExport(rows, preferredColumns) {
  if (!Array.isArray(rows)) return [];
  const preferred = new Set(preferredColumns);
  return rows.map((row) => {
    const ordered = {};
    preferredColumns.forEach((column) => {
      if (Object.prototype.hasOwnProperty.call(row || {}, column)) {
        ordered[column] = row[column];
      }
    });
    Object.keys(row || {}).forEach((column) => {
      if (!preferred.has(column)) {
        ordered[column] = row[column];
      }
    });
    return ordered;
  });
}

function roundMoney(value) {
  const parsed = Number(String(value ?? 0).replace(/,/g, '').trim());
  const numeric = Number.isFinite(parsed) ? parsed : 0;
  return Math.round((numeric + Number.EPSILON) * 100) / 100;
}

function normalizeToken(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizeGstin(value) {
  const normalized = String(value || '').trim().toUpperCase();
  return GSTIN_REGEX.test(normalized) ? normalized : '';
}

function formatGstrDate(value) {
  if (!value) return '';
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${String(value.getDate()).padStart(2, '0')}-${String(value.getMonth() + 1).padStart(2, '0')}-${value.getFullYear()}`;
  }
  const text = String(value).trim();
  const ymd = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (ymd) return `${ymd[3]}-${ymd[2]}-${ymd[1]}`;
  const dmy = text.match(/^(\d{2})-(\d{2})-(\d{4})/);
  return dmy ? `${dmy[1]}-${dmy[2]}-${dmy[3]}` : text;
}

function resolveStateCode(value, fallbackCode = '') {
  const raw = String(value || '').trim();
  if (!raw) return fallbackCode;
  const codeMatch = raw.match(/^([0-9]{2})/);
  if (codeMatch && STATE_CODE_TO_NAME[codeMatch[1]]) return codeMatch[1];
  const normalized = normalizeToken(raw);
  return STATE_NAME_TO_CODE[normalized] || fallbackCode;
}

function resolveBooksSalePosCode(row, supplierStateCode) {
  const customerGstin = normalizeGstin(row.customer_gstin);
  return resolveStateCode(row.place_of_supply, customerGstin ? customerGstin.slice(0, 2) : supplierStateCode);
}

function invoiceValueForGstr1(row, absolute = false) {
  const calculated =
    roundMoney(row.taxable_value) +
    roundMoney(row.igst) +
    roundMoney(row.cgst) +
    roundMoney(row.sgst) +
    roundMoney(row.cess) +
    roundMoney(row.other_amount);
  const value = roundMoney(row.invoice_value) || calculated;
  return absolute ? Math.abs(value) : value;
}

function inferGstr1NoteKind(row) {
  const raw = [
    row.note_type,
    row.invoice_type,
    row.vch_type,
    row.voucher_reference,
    row.invoice_number,
  ].map((value) => String(value || '').toLowerCase()).join(' ');
  if (/\b(credit|cr[ ._-]?note|cn)\b/.test(raw)) return 'C';
  if (/\b(debit|dr[ ._-]?note|dn)\b/.test(raw)) return 'D';
  if (roundMoney(row.taxable_value) < 0 || roundMoney(row.invoice_value) < 0) return 'C';
  return null;
}

function signedB2csAmount(row, field, noteKind) {
  const value = roundMoney(row[field]);
  if (noteKind === 'C' && value > 0) return -value;
  if (noteKind === 'D' && value < 0) return Math.abs(value);
  return value;
}

function buildGstr1Item(row, index, options = {}) {
  const multiplier = options.absolute ? 1 : (options.signMultiplier || 1);
  const amountValue = (field) => {
    const value = roundMoney(row[field]);
    return options.absolute ? Math.abs(value) : roundMoney(value * multiplier);
  };
  const detail = {
    txval: amountValue('taxable_value'),
    rt: roundMoney(row.rate || row.tax_rate || row.applicable_tax_rate_pct),
  };
  const igst = amountValue('igst');
  const cgst = amountValue('cgst');
  const sgst = amountValue('sgst');
  const cess = amountValue('cess');
  if (igst !== 0) detail.iamt = igst;
  if (cgst !== 0) detail.camt = cgst;
  if (sgst !== 0) detail.samt = sgst;
  if (cess !== 0) detail.csamt = cess;
  return { num: index, itm_det: detail };
}

function appendGstr1HsnRow(map, row, supplyGroup, noteKind) {
  const hsn = String(row.hsn_code || '').trim();
  if (!hsn) return;
  const rate = roundMoney(row.rate || row.tax_rate || row.applicable_tax_rate_pct);
  const key = `${supplyGroup}|${hsn}|${rate}`;
  const current = map.get(key) || {
    hsn_sc: hsn,
    uqc: 'NA',
    qty: 0,
    txval: 0,
    rt: rate,
    iamt: 0,
    samt: 0,
    camt: 0,
    csamt: 0,
  };
  const sign = noteKind === 'C' ? -1 : 1;
  current.txval = roundMoney(current.txval + (Math.abs(roundMoney(row.taxable_value)) * sign));
  current.iamt = roundMoney(current.iamt + (Math.abs(roundMoney(row.igst)) * sign));
  current.camt = roundMoney(current.camt + (Math.abs(roundMoney(row.cgst)) * sign));
  current.samt = roundMoney(current.samt + (Math.abs(roundMoney(row.sgst)) * sign));
  current.csamt = roundMoney(current.csamt + (Math.abs(roundMoney(row.cess)) * sign));
  map.set(key, current);
}

function appendGstr1DocIssue(map, row, noteKind) {
  const invoiceNumber = String(row.invoice_number || '').trim();
  if (!invoiceNumber) return;
  const docNum = noteKind === 'D' ? 4 : (noteKind === 'C' ? 5 : 1);
  const docs = map.get(docNum) || [];
  if (docs.some((doc) => doc.from === invoiceNumber && doc.to === invoiceNumber)) {
    map.set(docNum, docs);
    return;
  }
  docs.push({
    num: docs.length + 1,
    from: invoiceNumber,
    to: invoiceNumber,
    totnum: 1,
    cancel: 0,
    net_issue: 1,
  });
  map.set(docNum, docs);
}

function normalizeManualGstr1DocumentSummary(value) {
  if (!Array.isArray(value)) return null;
  const groups = new Map();
  value.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const docNum = toPositiveInt(item.docNum ?? item.doc_num ?? item.docType ?? item.doc_type);
    if (!docNum || docNum < 1 || docNum > 12) return;
    const from = String(item.from ?? item.srFrom ?? item.sr_from ?? '').trim();
    const to = String(item.to ?? item.srTo ?? item.sr_to ?? '').trim();
    const total = Math.max(0, Math.trunc(roundMoney(item.total ?? item.totalNumber ?? item.total_number)));
    const cancelled = Math.max(0, Math.trunc(roundMoney(item.cancelled ?? item.cancel ?? item.cancelledNumber ?? 0)));
    if (!from || !to || total <= 0) return;
    const safeCancelled = Math.min(cancelled, total);
    const docs = groups.get(docNum) || [];
    docs.push({
      from,
      to,
      totnum: total,
      cancel: safeCancelled,
      net_issue: Math.max(0, total - safeCancelled),
    });
    groups.set(docNum, docs);
  });

  return Array.from(groups.entries())
    .sort(([a], [b]) => a - b)
    .map(([docNum, docs]) => ({
      doc_num: docNum,
      docs: docs.map((doc, index) => ({ num: index + 1, ...doc })),
    }))
    .filter((entry) => entry.docs.length > 0);
}

function normalizeManualGstr1HsnSummary(value) {
  if (!Array.isArray(value)) return null;
  const hsn = { hsn_b2b: [], hsn_b2c: [] };
  value.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const supplyType = String(item.supplyType ?? item.supply_type ?? '').trim().toUpperCase();
    const bucket = supplyType === 'B2B' ? 'hsn_b2b' : 'hsn_b2c';
    const hsnCode = String(item.hsnCode ?? item.hsn_code ?? item.hsn_sc ?? '').trim();
    if (!hsnCode) return;
    const taxableValue = roundMoney(item.taxableValue ?? item.taxable_value ?? item.txval);
    if (taxableValue <= 0) return;
    hsn[bucket].push({
      hsn_sc: hsnCode,
      desc: String(item.description ?? item.desc ?? item.productName ?? item.product_name ?? '').trim() || undefined,
      uqc: String(item.uqc ?? 'NA').trim() || 'NA',
      qty: roundMoney(item.quantity ?? item.qty),
      txval: taxableValue,
      rt: roundMoney(item.rate ?? item.rt),
      iamt: roundMoney(item.igst ?? item.iamt),
      camt: roundMoney(item.cgst ?? item.camt),
      samt: roundMoney(item.sgst ?? item.samt),
      csamt: roundMoney(item.cess ?? item.csamt),
    });
  });
  hsn.hsn_b2b = hsn.hsn_b2b.map((row, index) => ({ num: index + 1, ...row }));
  hsn.hsn_b2c = hsn.hsn_b2c.map((row, index) => ({ num: index + 1, ...row }));
  return hsn.hsn_b2b.length || hsn.hsn_b2c.length ? hsn : null;
}

function getOrCreate(map, key, factory) {
  if (!map.has(key)) map.set(key, factory());
  return map.get(key);
}

function finalizeObjectArray(map, sortFn) {
  return Array.from(map.values()).sort(sortFn);
}

function createHttpError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function sanitizeDownloadFilename(value, fallback = 'gstr1_books_selected.json') {
  const raw = String(value || fallback).replace(/\\/g, '/').split(/[?#]/)[0];
  const base = path.basename(raw) || fallback;
  const cleaned = base
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 180);
  return cleaned || fallback;
}

function timestampForFilename() {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function generatedGstr1SectionSummary(payload) {
  const countInvoices = (parties) =>
    Array.isArray(parties) ? parties.reduce((sum, party) => sum + (Array.isArray(party?.inv) ? party.inv.length : 0), 0) : 0;
  const countNotes = (parties) =>
    Array.isArray(parties) ? parties.reduce((sum, party) => sum + (Array.isArray(party?.nt) ? party.nt.length : 0), 0) : 0;
  return {
    b2b_parties: Array.isArray(payload?.b2b) ? payload.b2b.length : 0,
    b2b_invoices: countInvoices(payload?.b2b),
    b2cl_states: Array.isArray(payload?.b2cl) ? payload.b2cl.length : 0,
    b2cl_invoices: countInvoices(payload?.b2cl),
    b2cs_rows: Array.isArray(payload?.b2cs) ? payload.b2cs.length : 0,
    cdnr_parties: Array.isArray(payload?.cdnr) ? payload.cdnr.length : 0,
    cdnr_notes: countNotes(payload?.cdnr),
    cdnur_notes: Array.isArray(payload?.cdnur) ? payload.cdnur.length : 0,
    hsn_b2b_rows: Array.isArray(payload?.hsn?.hsn_b2b) ? payload.hsn.hsn_b2b.length : 0,
    hsn_b2c_rows: Array.isArray(payload?.hsn?.hsn_b2c) ? payload.hsn.hsn_b2c.length : 0,
    doc_issue_types: Array.isArray(payload?.doc_issue?.doc_det) ? payload.doc_issue.doc_det.length : 0,
    doc_issue_rows: Array.isArray(payload?.doc_issue?.doc_det)
      ? payload.doc_issue.doc_det.reduce((sum, doc) => sum + (Array.isArray(doc?.docs) ? doc.docs.length : 0), 0)
      : 0,
  };
}

function booksSalesTotalsForDownload(rows) {
  return (rows || []).reduce(
    (totals, row) => {
      const noteKind = inferGstr1NoteKind(row);
      const invoiceValue = invoiceValueForGstr1(row, false);
      totals.taxable = roundMoney(totals.taxable + signedB2csAmount(row, 'taxable_value', noteKind));
      totals.igst = roundMoney(totals.igst + signedB2csAmount(row, 'igst', noteKind));
      totals.cgst = roundMoney(totals.cgst + signedB2csAmount(row, 'cgst', noteKind));
      totals.sgst = roundMoney(totals.sgst + signedB2csAmount(row, 'sgst', noteKind));
      totals.cess = roundMoney(totals.cess + signedB2csAmount(row, 'cess', noteKind));
      totals.invoice_value = roundMoney(totals.invoice_value + (
        noteKind === 'C' && invoiceValue > 0
          ? -invoiceValue
          : noteKind === 'D' && invoiceValue < 0
            ? Math.abs(invoiceValue)
            : invoiceValue
      ));
      return totals;
    },
    { taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, invoice_value: 0 }
  );
}

async function logGstActivity({
  clientId,
  financialYearId = null,
  moduleKey,
  actionType,
  severity = 'info',
  entityType = null,
  entityIds = null,
  details = null,
  createdBy = null,
}) {
  try {
    const result = await pool.query(
      `INSERT INTO gst_activity_log (
         client_id,
         financial_year_id,
         module_key,
         action_type,
         severity,
         entity_type,
         entity_ids,
         details,
         created_by
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9)
       RETURNING id`,
      [
        clientId,
        financialYearId,
        moduleKey,
        actionType,
        severity,
        entityType,
        entityIds ? JSON.stringify(entityIds) : null,
        details ? JSON.stringify(details) : null,
        createdBy,
      ]
    );
    return result.rows[0]?.id || null;
  } catch (error) {
    console.error('GST activity log error:', error);
    return null;
  }
}

async function saveGeneratedGstr1DownloadFile({ clientId, financialYearId, filename, payload }) {
  const safeFilename = sanitizeDownloadFilename(filename);
  const buffer = Buffer.from(JSON.stringify(payload, null, 2), 'utf8');
  const clientDir = `client-${toPositiveInt(clientId) || 'unknown'}`;
  const fyDir = financialYearId ? `fy-${toPositiveInt(financialYearId) || financialYearId}` : 'fy-unknown';
  const targetDir = path.resolve(path.join(GENERATED_GSTR1_DOWNLOAD_ROOT, clientDir, fyDir));
  if (!targetDir.startsWith(GENERATED_GSTR1_DOWNLOAD_ROOT + path.sep) && targetDir !== GENERATED_GSTR1_DOWNLOAD_ROOT) {
    throw new Error('Invalid generated GSTR-1 download directory.');
  }

  await fs.promises.mkdir(targetDir, { recursive: true });
  const storedFilename = `${timestampForFilename()}_${safeFilename}`;
  const targetPath = path.resolve(path.join(targetDir, storedFilename));
  if (!targetPath.startsWith(GENERATED_GSTR1_DOWNLOAD_ROOT + path.sep)) {
    throw new Error('Invalid generated GSTR-1 download path.');
  }
  await fs.promises.writeFile(targetPath, buffer);
  return {
    path: path.relative(UPLOADS_ROOT, targetPath).replace(/\\/g, '/'),
    filename: safeFilename,
    contentType: 'application/json; charset=utf-8',
    bytes: buffer.length,
  };
}

function resolveGeneratedGstr1DownloadFilePath(storedPath) {
  const normalized = String(storedPath || '').replace(/\\/g, '/').trim();
  if (!normalized || normalized.includes('\0') || normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) {
    return null;
  }
  if (!normalized.startsWith('generated/gstr1/')) return null;
  const targetPath = path.resolve(path.join(UPLOADS_ROOT, normalized));
  if (!targetPath.startsWith(GENERATED_GSTR1_DOWNLOAD_ROOT + path.sep)) return null;
  return targetPath;
}

async function resolveGstr1ExportGstin(clientId, requestedGstinId, rows) {
  const rowGstinIds = Array.from(
    new Set((rows || []).map((row) => toPositiveInt(row.gstin_id)).filter(Boolean))
  );
  let targetGstinId = requestedGstinId || null;
  if (!targetGstinId && rowGstinIds.length === 1) {
    targetGstinId = rowGstinIds[0];
  }
  if (!targetGstinId && rowGstinIds.length > 1) {
    throw createHttpError('Selected rows contain multiple supplier GSTINs. Select one GSTIN scope before generating GSTR-1 JSON.');
  }
  if (targetGstinId && rowGstinIds.some((id) => id !== targetGstinId)) {
    throw createHttpError('Selected rows do not match the selected supplier GSTIN scope.');
  }

  let profileResult;
  if (targetGstinId) {
    profileResult = await pool.query(
      `SELECT id, gstin, state_code, trade_name, NULL::text AS legal_name
       FROM client_gstins
       WHERE client_id = $1 AND id = $2
       LIMIT 1`,
      [clientId, targetGstinId]
    );
  } else {
    profileResult = await pool.query(
      `SELECT id, gstin, state_code, trade_name, NULL::text AS legal_name
       FROM client_gstins
       WHERE client_id = $1
       ORDER BY is_primary DESC, created_at
       LIMIT 1`,
      [clientId]
    );
  }

  let profile = profileResult.rows[0] || null;
  if (!profile) {
    const fallback = await pool.query(
      `SELECT NULL::int AS id, gstin, state_code, trade_name, NULL::text AS legal_name
       FROM clients
       WHERE id = $1
       LIMIT 1`,
      [clientId]
    );
    profile = fallback.rows[0] || null;
  }

  const gstin = normalizeGstin(profile?.gstin);
  if (!gstin) {
    throw createHttpError('A valid supplier GSTIN is required before generating GSTR-1 JSON.');
  }
  return {
    ...profile,
    gstin,
    state_code: resolveStateCode(profile?.state_code, gstin.slice(0, 2)),
  };
}

function buildGstr1JsonFromBooksSales(rows, supplierProfile, options = {}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw createHttpError('Select at least one Books Sales transaction.');
  }

  const returnPeriods = Array.from(
    new Set(rows.map((row) => String(row.return_period || '').trim()).filter(Boolean))
  );
  if (returnPeriods.length !== 1) {
    throw createHttpError('Selected rows must belong to one return period before generating GSTR-1 JSON.');
  }

  const unsupportedExports = rows.filter((row) => /export|exp/i.test(String(row.invoice_type || '')));
  if (unsupportedExports.length > 0) {
    throw createHttpError('Export invoice JSON is not enabled yet. Remove export rows from the selection for this first GSTR-1 JSON flow.');
  }
  const invalidCustomerGstinRows = rows.filter((row) => {
    const raw = String(row.customer_gstin || '').trim();
    return raw && !normalizeGstin(raw);
  });
  if (invalidCustomerGstinRows.length > 0) {
    throw createHttpError(`Selected rows include ${invalidCustomerGstinRows.length} invalid customer GSTIN value(s). Fix or exclude them before generating GSTR-1 JSON.`);
  }
  const missingInvoiceFields = rows.filter((row) => {
    const invoiceNumber = String(row.invoice_number || '').trim();
    const invoiceDate = formatGstrDate(row.invoice_date || row.book_date);
    return !invoiceNumber || !invoiceDate;
  });
  if (missingInvoiceFields.length > 0) {
    throw createHttpError(`Selected rows include ${missingInvoiceFields.length} row(s) without invoice number or invoice/book date.`);
  }

  const manualDocumentSummary = normalizeManualGstr1DocumentSummary(options.documentSummary);
  const hasManualDocumentSummary = Array.isArray(manualDocumentSummary);
  const manualHsnSummary = normalizeManualGstr1HsnSummary(options.hsnSummary);
  const supplierStateCode = resolveStateCode(supplierProfile.state_code, supplierProfile.gstin.slice(0, 2));
  const b2bByGstin = new Map();
  const b2clByPos = new Map();
  const cdnrByGstin = new Map();
  const cdnur = [];
  const b2csByKey = new Map();
  const hsnB2b = new Map();
  const hsnB2c = new Map();
  const docIssueByType = new Map();

  rows.forEach((row, rowIndex) => {
    const invoiceNumber = String(row.invoice_number || '').trim();
    const invoiceDate = formatGstrDate(row.invoice_date || row.book_date);
    const pos = resolveBooksSalePosCode(row, supplierStateCode);
    const supplyType = pos === supplierStateCode ? 'INTRA' : 'INTER';
    const customerGstin = normalizeGstin(row.customer_gstin);
    const noteKind = inferGstr1NoteKind(row);
    const itemNumber = rowIndex + 1;
    const invoiceValue = invoiceValueForGstr1(row, noteKind ? true : false);
    const isB2cLarge = !customerGstin && supplyType === 'INTER' && Math.abs(invoiceValueForGstr1(row, true)) > B2CL_INVOICE_THRESHOLD;

    appendGstr1HsnRow(customerGstin ? hsnB2b : hsnB2c, row, customerGstin ? 'b2b' : 'b2c', noteKind);
    if (!hasManualDocumentSummary) {
      appendGstr1DocIssue(docIssueByType, row, noteKind);
    }

    if (customerGstin) {
      if (noteKind) {
        const party = getOrCreate(cdnrByGstin, customerGstin, () => ({ ctin: customerGstin, nt: [] }));
        party.nt.push({
          ntty: noteKind,
          nt_num: invoiceNumber,
          nt_dt: invoiceDate,
          p_gst: 'N',
          val: invoiceValue,
          pos,
          rchrg: normalizeYesNo(row.reverse_charge) === 'Yes' ? 'Y' : 'N',
          itms: [buildGstr1Item(row, 1, { absolute: true })],
        });
      } else {
        const party = getOrCreate(b2bByGstin, customerGstin, () => ({ ctin: customerGstin, inv: [] }));
        party.inv.push({
          inum: invoiceNumber,
          idt: invoiceDate,
          val: invoiceValue,
          pos,
          rchrg: normalizeYesNo(row.reverse_charge) === 'Yes' ? 'Y' : 'N',
          inv_typ: 'R',
          itms: [buildGstr1Item(row, 1)],
        });
      }
      return;
    }

    if (noteKind && isB2cLarge) {
      cdnur.push({
        typ: 'B2CL',
        ntty: noteKind,
        nt_num: invoiceNumber,
        nt_dt: invoiceDate,
        p_gst: 'N',
        val: invoiceValue,
        pos,
        itms: [buildGstr1Item(row, 1, { absolute: true })],
      });
      return;
    }

    if (!noteKind && isB2cLarge) {
      const state = getOrCreate(b2clByPos, pos, () => ({ pos, inv: [] }));
      state.inv.push({
        inum: invoiceNumber,
        idt: invoiceDate,
        val: invoiceValue,
        itms: [buildGstr1Item(row, 1)],
      });
      return;
    }

    const rate = roundMoney(row.rate || row.tax_rate || row.applicable_tax_rate_pct);
    const b2csKey = `${supplyType}|${pos}|${rate}|OE`;
    const summary = getOrCreate(b2csByKey, b2csKey, () => ({
      sply_ty: supplyType,
      rt: rate,
      typ: 'OE',
      pos,
      txval: 0,
      iamt: 0,
      camt: 0,
      samt: 0,
      csamt: 0,
    }));
    summary.txval = roundMoney(summary.txval + signedB2csAmount(row, 'taxable_value', noteKind));
    summary.iamt = roundMoney(summary.iamt + signedB2csAmount(row, 'igst', noteKind));
    summary.camt = roundMoney(summary.camt + signedB2csAmount(row, 'cgst', noteKind));
    summary.samt = roundMoney(summary.samt + signedB2csAmount(row, 'sgst', noteKind));
    summary.csamt = roundMoney(summary.csamt + signedB2csAmount(row, 'cess', noteKind));
  });

  const payload = {
    gstin: supplierProfile.gstin,
    fp: returnPeriods[0],
    version: GSTR1_JSON_VERSION,
    hash: 'hash',
  };

  const b2b = finalizeObjectArray(b2bByGstin, (a, b) => a.ctin.localeCompare(b.ctin));
  const b2cl = finalizeObjectArray(b2clByPos, (a, b) => a.pos.localeCompare(b.pos));
  const cdnr = finalizeObjectArray(cdnrByGstin, (a, b) => a.ctin.localeCompare(b.ctin));
  const b2cs = finalizeObjectArray(b2csByKey, (a, b) => `${a.pos}-${a.rt}`.localeCompare(`${b.pos}-${b.rt}`))
    .map((row) => {
      const next = { ...row };
      if (next.iamt === 0) delete next.iamt;
      if (next.camt === 0) delete next.camt;
      if (next.samt === 0) delete next.samt;
      if (next.csamt === 0) delete next.csamt;
      return next;
    })
    .filter((row) => row.txval !== 0 || row.iamt || row.camt || row.samt || row.csamt);

  if (b2b.length) payload.b2b = b2b;
  if (b2cl.length) payload.b2cl = b2cl;
  if (b2cs.length) payload.b2cs = b2cs;
  if (cdnr.length) payload.cdnr = cdnr;
  if (cdnur.length) payload.cdnur = cdnur;

  const hsn = {
    hsn_b2b: finalizeObjectArray(hsnB2b, (a, b) => `${a.hsn_sc}-${a.rt}`.localeCompare(`${b.hsn_sc}-${b.rt}`))
      .map((row, index) => ({ num: index + 1, ...row })),
    hsn_b2c: finalizeObjectArray(hsnB2c, (a, b) => `${a.hsn_sc}-${a.rt}`.localeCompare(`${b.hsn_sc}-${b.rt}`))
      .map((row, index) => ({ num: index + 1, ...row })),
  };
  if (manualHsnSummary) {
    payload.hsn = manualHsnSummary;
  } else if (hsn.hsn_b2b.length || hsn.hsn_b2c.length) {
    payload.hsn = hsn;
  }

  const docDet = hasManualDocumentSummary
    ? manualDocumentSummary
    : Array.from(docIssueByType.entries())
      .sort(([a], [b]) => a - b)
      .map(([docNum, docs]) => ({ doc_num: docNum, docs: docs.map((doc, index) => ({ ...doc, num: index + 1 })) }));
  if (docDet.length) {
    payload.doc_issue = { doc_det: docDet };
  }

  return payload;
}

function validateRangeFilters({ startDate, endDate }) {
  if ((startDate && !normalizeDate(startDate)) || (endDate && !normalizeDate(endDate))) {
    return 'Invalid date format. Use YYYY-MM-DD.';
  }
  if (startDate && endDate) {
    const start = parseIsoDate(startDate);
    const end = parseIsoDate(endDate);
    if (start && end && start.getTime() > end.getTime()) {
      return 'Start date cannot be after end date.';
    }
  }
  return null;
}

async function ensureScopedRecordAccess({ req, tableName, recordId }) {
  const result = await pool.query(`SELECT id, client_id FROM ${tableName} WHERE id = $1 LIMIT 1`, [recordId]);
  if (!result.rows.length) {
    const error = new Error('Record not found.');
    error.status = 404;
    throw error;
  }
  const row = result.rows[0];
  const clientId = row.client_id;

  let allowed = false;
  if (req.trustedGateway) {
    allowed = await gatewayHasClientAccess(clientId, req.platformContext || null);
  } else {
    const userId = toPositiveInt(req.user?.id);
    if (!userId) {
      const error = new Error('User context is missing.');
      error.status = 401;
      throw error;
    }
    allowed = await userHasClientAccess(clientId, userId);
  }

  if (!allowed) {
    const error = new Error('Access denied for client scope.');
    error.status = 403;
    throw error;
  }

  return { id: row.id, clientId };
}

const resolvePrimaryGstinId = async (clientId, requestedGstinId) => {
  const parsedClientId = toPositiveInt(clientId);
  if (!parsedClientId) return null;
  const parsedGstinId = toPositiveInt(requestedGstinId);
  if (parsedGstinId) {
    const direct = await pool.query(
      `SELECT id FROM client_gstins WHERE id = $1 AND client_id = $2 LIMIT 1`,
      [parsedGstinId, parsedClientId]
    );
    if (direct.rows[0]?.id) return direct.rows[0].id;
    const error = new Error('Selected GSTIN is not valid for this client.');
    error.status = 400;
    throw error;
  }
  const primary = await pool.query(
    `SELECT id
       FROM client_gstins
      WHERE client_id = $1
        AND COALESCE(is_active, true) = true
      ORDER BY is_primary DESC, created_at
      LIMIT 1`,
    [parsedClientId]
  );
  return primary.rows[0]?.id || null;
};

const buildBooksSalesFingerprint = (record) =>
  createFingerprint([
    record.invoice_type,
    record.customer_gstin,
    record.invoice_number,
    record.invoice_date || '',
    record.taxable_value || 0,
    record.igst || 0,
    record.cgst || 0,
    record.sgst || 0,
    record.cess || 0,
    record.invoice_value || 0,
    record.voucher_reference || '',
  ]);

const buildBooksPurchasesFingerprint = (record) =>
  createFingerprint([
    record.invoice_type,
    record.supplier_gstin,
    record.invoice_number,
    record.invoice_date || '',
    record.taxable_value || 0,
    record.igst || 0,
    record.cgst || 0,
    record.sgst || 0,
    record.cess || 0,
    record.invoice_value || 0,
    record.book_voucher_number || '',
  ]);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `${Date.now()}-${file.originalname}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const allowedTypes = ['.xlsx', '.xls', '.csv'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowedTypes.includes(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Only Excel and CSV files are allowed'));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 },
});

// Helper function to parse Excel/CSV
// Do NOT use cellDates: true - it creates incorrect Date objects
// Instead, we get raw serial numbers and convert them correctly via xlsx.SSF.parse_date_code()
const parseExcelFile = (filePath) => {
  const workbook = xlsx.readFile(filePath);
  const sheetName = workbook.SheetNames[0];
  return xlsx.utils.sheet_to_json(workbook.Sheets[sheetName], { raw: true, defval: '' });
};

const parseNumber = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') return fallback;
  if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
  let text = String(value).trim();
  if (!text) return fallback;
  let negative = false;
  if (/^\(.*\)$/.test(text)) {
    negative = true;
    text = text.slice(1, -1);
  }
  if (/-\s*$/.test(text)) {
    negative = true;
    text = text.replace(/-\s*$/, '');
  }
  if (/\b(CR|CREDIT)\b/i.test(text)) negative = true;
  text = text.replace(/\b(CR|CREDIT|DR|DEBIT)\b/gi, '');
  text = text.replace(/[,₹$€£\s]/g, '');
  const n = parseFloat(text);
  if (!Number.isFinite(n)) return fallback;
  return negative ? -Math.abs(n) : n;
};

const parseDateValue = (value) => {
  if (value === null || value === undefined || value === '') return null;
  
  // Handle JavaScript Date objects from xlsx/csv: use local components to keep calendar date
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  
  // Handle Excel serial date numbers using xlsx library's correct conversion
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = xlsx.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }
  
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ymd = s.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (ymd) {
    const [, y, m, d] = ymd;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (dmy) {
    const [, d, m, yRaw] = dmy;
    const yNum = yRaw.length === 2 ? (Number(yRaw) >= 50 ? `19${yRaw}` : `20${yRaw}`) : yRaw;
    return `${yNum}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  return null;
};

const getReturnPeriodFromDate = (value) => {
  if (!value) return null;
  const parts = String(value).split('-');
  if (parts.length < 2) return null;
  const [year, month] = parts;
  if (!year || !month) return null;
  return `${String(month).padStart(2, '0')}${year}`;
};

const normalizeYesNo = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const s = String(value).trim().toLowerCase();
  if (['y', 'yes', 'true', '1'].includes(s)) return 'Yes';
  if (['n', 'no', 'false', '0'].includes(s)) return 'No';
  return String(value).trim();
};

// Helper to normalize sales data
const normalizeSalesData = (data) => {
  return data.map((row) => ({
    invoice_number: row['Invoice Number'] || row['Invoice No'] || row['Inv No'] || row['Bill No'] || '',
    invoice_date: parseDateValue(row['Invoice Date'] || row['Date'] || row['Bill Date'] || ''),
    book_date: parseDateValue(
      row['Book Date'] ||
      row['Book Voucher Date'] ||
      row['Voucher Date'] ||
      row['Posting Date'] ||
      row['Book Entry Date'] ||
      ''
    ),
    customer_name: row['Customer Name'] || row['Party Name'] || row['Buyer Name'] || row['Name'] || '',
    customer_gstin: row['Customer GSTIN'] || row['GSTIN'] || row['Buyer GSTIN'] || '',
    place_of_supply: row['Place of Supply'] || row['POS'] || row['State'] || '',
    reverse_charge: normalizeYesNo(
      row['Reverse Charge - Yes/No'] ||
      row['Reverse Charge (Yes/No)'] ||
      row['Reverse Charge'] ||
      row['Reverse Charge Applicable']
    ),
    applicable_tax_rate_pct: (() => {
      const v =
        row['Applicable % of Tax Rate'] ||
        row['Applicable % of Tax Rate (only for leasing business)'] ||
        row['Applicable Tax Rate %'] ||
        row['Applicable % Tax Rate'];
      return parseNumber(v, null);
    })(),
    invoice_type: row['Invoice Type'] || row['Invoice Type (GSTR-1)'] || row['Invoice Type (Books)'] || '',
    note_type: row['Note Type'] || '',
    ecommerce_gstin: row['E-Commerce GSTIN'] || row['E Commerce GSTIN'] || row['Ecom GSTIN'] || '',
    other_amount: parseNumber(row['Other Amount'] || row['Other Amounts'] || 0, 0),
    sales_ledger_name: row['Sales Ledger Name'] || row['Sales Ledger'] || row['Ledger Name'] || '',
    vch_type: row['Vch Type'] || row['Voucher Type'] || row['voucher_type'] || '',
    voucher_reference: row['Voucher Reference'] || row['Voucher Ref'] || row['voucher_reference'] || '',
    invoice_value: parseNumber(row['Invoice Value'] || row['Total'] || row['Amount'] || row['Bill Amount'] || 0, 0),
    taxable_value: parseNumber(row['Taxable Value'] || row['Taxable Amount'] || row['Base Amount'] || 0, 0),
    igst: parseNumber(row['IGST'] || row['Integrated Tax'] || 0, 0),
    cgst: parseNumber(row['CGST'] || row['Central Tax'] || 0, 0),
    sgst: parseNumber(row['SGST'] || row['State Tax'] || row['UTGST'] || 0, 0),
    cess: parseNumber(row['Cess'] || 0, 0),
    rate: parseNumber(row['Rate'] || row['Tax Rate'] || row['GST Rate'] || 0, 0),
    hsn_code: row['HSN Code'] || row['HSN'] || row['SAC'] || '',
    description: row['Description'] || row['Particulars'] || row['Item'] || '',
  }));
};

// Helper to normalize purchase data
const normalizePurchaseData = (data) => {
  return data.map((row) => ({
    invoice_number: row['Invoice Number'] || row['Invoice No'] || row['Inv No'] || row['Bill No'] || '',
    invoice_date: parseDateValue(row['Invoice Date'] || row['Date'] || row['Bill Date'] || ''),
    supplier_name: row['Supplier Name'] || row['Party Name'] || row['Vendor Name'] || row['Name'] || '',
    supplier_gstin: row['Supplier GSTIN'] || row['GSTIN'] || row['Vendor GSTIN'] || '',
    book_voucher_number: row['Book Voucher Number'] || row['Book Voucher No'] || row['Voucher Number'] || row['Voucher No'] || row['Voucher Reference'] || row['Voucher Ref'] || row['voucher_reference'] || '',
    book_voucher_date: parseDateValue(
      row['Book Voucher Date'] ||
      row['Voucher Date'] ||
      row['Book Date'] ||
      row['Posting Date'] ||
      ''
    ),
    voucher_type: row['Voucher Type'] || row['Vch Type'] || row['Vch'] || row['voucher_type'] || '',
    ledger_name: row['Ledger Name'] || row['Ledger'] || row['Account Name'] || '',
    expense_category: row['Expense Category'] || row['Expense'] || row['Category'] || '',
    place_of_supply: row['Place of Supply'] || row['POS'] || row['State'] || '',
    reverse_charge: normalizeYesNo(
      row['Reverse Charge - Yes/No'] ||
      row['Reverse Charge (Yes/No)'] ||
      row['Reverse Charge'] ||
      row['Reverse Charge Applicable']
    ),
    applicable_tax_rate_pct: (() => {
      const v =
        row['Applicable % of Tax Rate (only for leasing business)'] ||
        row['Applicable % of Tax Rate'] ||
        row['Applicable Tax Rate %'] ||
        row['Applicable % Tax Rate'];
      return parseNumber(v, null);
    })(),
    note_type: row['Note Type'] || row['Note type'] || '',
    other_amount: parseNumber(row['Other Amount'] || row['Other Amounts'] || 0, 0),
    boe_date: parseDateValue(row['BOE Date'] || row['Bill of Entry Date'] || ''),
    boe_number: row['BOE Number'] || row['BOE No'] || row['Bill of Entry Number'] || row['Bill of Entry No'] || '',
    invoice_value: parseNumber(row['Total Invoice Value'] || row['Invoice Value'] || row['Total'] || row['Amount'] || row['Bill Amount'] || 0, 0),
    taxable_value: parseNumber(row['Taxable Value'] || row['Taxable Amount'] || row['Base Amount'] || 0, 0),
    igst: parseNumber(row['IGST'] || row['Integrated Tax'] || 0, 0),
    cgst: parseNumber(row['CGST'] || row['Central Tax'] || 0, 0),
    sgst: parseNumber(row['SGST'] || row['State Tax'] || row['UTGST'] || 0, 0),
    cess: parseNumber(row['Cess'] || 0, 0),
    rate: parseNumber(row['Rate'] || row['Tax Rate'] || row['GST Rate'] || 0, 0),
    hsn_code: row['HSN Code'] || row['HSN'] || row['SAC'] || '',
    description: row['Description'] || row['Particulars'] || row['Item'] || '',
    itc_eligible: row['ITC Eligible'] !== 'No' && row['ITC Eligible'] !== 'N' && row['ITC Eligible'] !== false,
  }));
};

function parseBooksFilters(req, moduleKey) {
  const financialYearId = toPositiveInt(req.query.financialYearId);
  const returnPeriod = String(req.query.returnPeriod || '').trim() || null;
  const startDate = String(req.query.start_date || '').trim() || null;
  const endDate = String(req.query.end_date || '').trim() || null;
  const search = String(req.query.search || '').trim() || null;
  const invoiceNumber = String(req.query.invoice_number || '').trim() || null;
  const partyName = String(req.query.party_name || '').trim() || null;
  const gstin = String(req.query.gstin || '').trim().toUpperCase() || null;
  const voucherType = String(req.query.voucher_type || '').trim() || null;
  const minTaxable = parseNumericFilter(req.query.min_taxable);
  const maxTaxable = parseNumericFilter(req.query.max_taxable);
  const gstinId = toPositiveInt(req.query.gstin_id);
  const itcEligible = moduleKey === 'purchases' ? parseBooleanFilter(req.query.itc_eligible) : null;

  const sortBy = sanitizeSortColumn(
    req.query.sort_by,
    moduleKey === 'sales' ? SALES_SORT_COLUMNS : PURCHASE_SORT_COLUMNS,
    moduleKey === 'sales' ? 'book_date' : 'book_voucher_date'
  );
  const sortDir = sanitizeSortDirection(req.query.sort_dir);

  return {
    financialYearId,
    returnPeriod,
    startDate,
    endDate,
    search,
    invoiceNumber,
    partyName,
    gstin,
    voucherType,
    minTaxable,
    maxTaxable,
    gstinId,
    itcEligible,
    sortBy,
    sortDir,
  };
}

function appendBooksWhereClauses({ whereClauses, params, filters, moduleKey, dateExpr, partyField, gstinField }) {
  whereClauses.push(`financial_year_id = $${params.push(filters.financialYearId)}`);

  if (filters.returnPeriod) {
    whereClauses.push(`return_period = $${params.push(filters.returnPeriod)}`);
  }
  if (filters.startDate) {
    whereClauses.push(`${dateExpr} >= $${params.push(filters.startDate)}::date`);
  }
  if (filters.endDate) {
    whereClauses.push(`${dateExpr} <= $${params.push(filters.endDate)}::date`);
  }
  if (filters.search) {
    const like = `%${filters.search}%`;
    const voucherReferenceField = moduleKey === 'sales' ? 'voucher_reference' : 'book_voucher_number';
    const voucherTypeField = moduleKey === 'sales' ? 'vch_type' : 'voucher_type';
    whereClauses.push(
      `(invoice_number ILIKE $${params.push(like)} OR ${partyField} ILIKE $${params.length} OR ${gstinField} ILIKE $${params.length} OR ${voucherReferenceField} ILIKE $${params.length} OR ${voucherTypeField} ILIKE $${params.length})`
    );
  }
  if (filters.invoiceNumber) {
    whereClauses.push(`invoice_number ILIKE $${params.push(`%${filters.invoiceNumber}%`)}`);
  }
  if (filters.partyName) {
    whereClauses.push(`${partyField} ILIKE $${params.push(`%${filters.partyName}%`)}`);
  }
  if (filters.gstin) {
    whereClauses.push(`UPPER(COALESCE(${gstinField}, '')) = UPPER($${params.push(filters.gstin)})`);
  }
  if (filters.voucherType) {
    const voucherField = moduleKey === 'sales' ? 'vch_type' : 'voucher_type';
    whereClauses.push(`${voucherField} ILIKE $${params.push(`%${filters.voucherType}%`)}`);
  }
  if (filters.minTaxable !== null) {
    whereClauses.push(`COALESCE(taxable_value, 0) >= $${params.push(filters.minTaxable)}`);
  }
  if (filters.maxTaxable !== null) {
    whereClauses.push(`COALESCE(taxable_value, 0) <= $${params.push(filters.maxTaxable)}`);
  }
  if (filters.gstinId) {
    whereClauses.push(`gstin_id = $${params.push(filters.gstinId)}`);
  }
  if (moduleKey === 'purchases' && filters.itcEligible !== null) {
    whereClauses.push(`COALESCE(itc_eligible, TRUE) = $${params.push(filters.itcEligible)}`);
  }
}

function salesNoteSignalSql(alias = '') {
  const prefix = alias ? `${alias}.` : '';
  return `LOWER(CONCAT_WS(' ', ${prefix}note_type, ${prefix}invoice_type, ${prefix}vch_type, ${prefix}voucher_reference, ${prefix}invoice_number))`;
}

function salesCreditNoteSql(alias = '') {
  const prefix = alias ? `${alias}.` : '';
  const signal = salesNoteSignalSql(alias);
  return `(${signal} ~ '\\m(credit|cr[ ._-]?note|cn)\\M' OR COALESCE(${prefix}taxable_value, 0) < 0 OR COALESCE(${prefix}invoice_value, 0) < 0)`;
}

function salesDebitNoteSql(alias = '') {
  return `(${salesNoteSignalSql(alias)} ~ '\\m(debit|dr[ ._-]?note|dn)\\M')`;
}

function salesSignedAmountSql(column, alias = '') {
  const prefix = alias ? `${alias}.` : '';
  const value = `COALESCE(${prefix}${column}, 0)`;
  return `CASE
      WHEN ${salesDebitNoteSql(alias)} THEN ABS(${value})
      WHEN ${salesCreditNoteSql(alias)} THEN -ABS(${value})
      ELSE ${value}
    END`;
}

function booksSelectFields(moduleKey, gstinField, dateExpr) {
  const salesNoteFields = moduleKey === 'sales'
    ? `,
    CASE WHEN ${salesCreditNoteSql()} AND NOT ${salesDebitNoteSql()} THEN TRUE ELSE FALSE END AS is_credit_note,
    CASE WHEN ${salesDebitNoteSql()} THEN TRUE ELSE FALSE END AS is_debit_note,
    ${salesSignedAmountSql('invoice_value')} AS signed_invoice_value,
    ${salesSignedAmountSql('taxable_value')} AS signed_taxable_value,
    ${salesSignedAmountSql('igst')} AS signed_igst,
    ${salesSignedAmountSql('cgst')} AS signed_cgst,
    ${salesSignedAmountSql('sgst')} AS signed_sgst,
    ${salesSignedAmountSql('cess')} AS signed_cess`
    : '';
  return `
    *,
    CASE
      WHEN COALESCE(${gstinField}, '') = '' THEN FALSE
      ELSE NOT (UPPER(${gstinField}) ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$')
    END AS invalid_gstin,
    CASE
      WHEN COALESCE(return_period, '') = '' THEN FALSE
      ELSE return_period <> to_char(${dateExpr}, 'MMYYYY')
    END AS out_of_period,
    CASE
      WHEN COALESCE(invoice_value, 0) + 1 < (
        COALESCE(taxable_value, 0) +
        COALESCE(igst, 0) +
        COALESCE(cgst, 0) +
        COALESCE(sgst, 0) +
        COALESCE(cess, 0) +
        COALESCE(other_amount, 0)
      ) THEN TRUE ELSE FALSE
    END AS amount_mismatch,
    COUNT(*) OVER (
      PARTITION BY client_id, financial_year_id, return_period,
      LOWER(REGEXP_REPLACE(COALESCE(invoice_number, ''), '[^a-z0-9]', '', 'g')),
      UPPER(REGEXP_REPLACE(COALESCE(${gstinField}, ''), '[^A-Z0-9]', '', 'g'))
    )::int AS duplicate_count
    ${salesNoteFields}
    ${moduleKey === 'purchases' ? ", COALESCE(itc_eligible, TRUE) AS itc_eligible_normalized" : ''}
  `;
}

async function loadBooksDataset({
  moduleKey,
  clientId,
  filters,
  page,
  limit,
  ids,
}) {
  const tableName = moduleKey === 'sales' ? 'books_sales' : 'books_purchases';
  const partyField = moduleKey === 'sales' ? 'customer_name' : 'supplier_name';
  const gstinField = moduleKey === 'sales' ? 'customer_gstin' : 'supplier_gstin';
  const dateExpr = moduleKey === 'sales'
    ? `COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))`
    : `COALESCE(book_voucher_date, invoice_date, to_date(return_period, 'MMYYYY'))`;

  const whereClauses = [`client_id = $1`];
  const params = [clientId];
  appendBooksWhereClauses({ whereClauses, params, filters, moduleKey, dateExpr, partyField, gstinField });

  if (Array.isArray(ids) && ids.length > 0) {
    whereClauses.push(`id = ANY($${params.push(ids)}::int[])`);
  }

  const whereSql = whereClauses.length ? `WHERE ${whereClauses.join(' AND ')}` : '';
  const sortColumn = sanitizeSortColumn(filters.sortBy, moduleKey === 'sales' ? SALES_SORT_COLUMNS : PURCHASE_SORT_COLUMNS, moduleKey === 'sales' ? 'book_date' : 'book_voucher_date');
  const sortDirection = sanitizeSortDirection(filters.sortDir);

  const limitApplied = Number.isInteger(limit) && limit > 0;
  const offset = limitApplied ? (Math.max(1, page) - 1) * limit : 0;

  const dataParams = [...params];
  let limitSql = '';
  if (limitApplied) {
    dataParams.push(limit);
    const limitPosition = dataParams.length;
    dataParams.push(offset);
    const offsetPosition = dataParams.length;
    limitSql = ` LIMIT $${limitPosition} OFFSET $${offsetPosition}`;
  }

  const recordsSql = `
    SELECT ${booksSelectFields(moduleKey, gstinField, dateExpr)}
    FROM ${tableName}
    ${whereSql}
    ORDER BY ${sortColumn} ${sortDirection} NULLS LAST, id DESC
    ${limitSql}`;

  const summaryFields = moduleKey === 'sales'
    ? `
      COALESCE(SUM(${salesSignedAmountSql('taxable_value')}), 0) AS total_taxable,
      COALESCE(SUM(${salesSignedAmountSql('igst')}), 0) AS total_igst,
      COALESCE(SUM(${salesSignedAmountSql('cgst')}), 0) AS total_cgst,
      COALESCE(SUM(${salesSignedAmountSql('sgst')}), 0) AS total_sgst,
      COALESCE(SUM(${salesSignedAmountSql('cess')}), 0) AS total_cess,
      COALESCE(SUM(${salesSignedAmountSql('invoice_value')}), 0) AS total_value`
    : `
      COALESCE(SUM(taxable_value), 0) AS total_taxable,
      COALESCE(SUM(igst), 0) AS total_igst,
      COALESCE(SUM(cgst), 0) AS total_cgst,
      COALESCE(SUM(sgst), 0) AS total_sgst,
      COALESCE(SUM(cess), 0) AS total_cess,
      COALESCE(SUM(invoice_value), 0) AS total_value`;

  const summarySql = `
    SELECT
      COUNT(*)::int AS total_invoices,
      ${summaryFields}
      ${moduleKey === 'purchases' ? ', COALESCE(SUM(CASE WHEN COALESCE(itc_eligible, TRUE) THEN COALESCE(igst,0)+COALESCE(cgst,0)+COALESCE(sgst,0)+COALESCE(cess,0) ELSE 0 END), 0) AS eligible_itc' : ''}
    FROM ${tableName}
    ${whereSql}`;

  const totalSql = `SELECT COUNT(*)::int AS total FROM ${tableName} ${whereSql}`;

  const [recordsResult, summaryResult, totalResult] = await Promise.all([
    pool.query(recordsSql, dataParams),
    pool.query(summarySql, params),
    pool.query(totalSql, params),
  ]);

  const totalRecords = totalResult.rows[0]?.total || 0;
  return {
    records: recordsResult.rows || [],
    summary: summaryResult.rows[0] || null,
    totalRecords,
    pagination: {
      page: Math.max(1, page),
      limit: limitApplied ? limit : totalRecords || recordsResult.rows.length || 25,
      totalRecords,
      totalPages: limitApplied ? Math.max(1, Math.ceil(totalRecords / limit)) : 1,
    },
  };
}

const MONTH_SHORT_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_FULL_LABELS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function periodSortValue(period) {
  const normalized = normalizeReturnPeriod(period);
  if (!normalized) return Number.MAX_SAFE_INTEGER;
  const month = Number(normalized.slice(0, 2));
  const year = Number(normalized.slice(2));
  return year * 12 + month;
}

function formatReturnPeriodLabel(period) {
  const normalized = normalizeReturnPeriod(period);
  if (!normalized) return String(period || '');
  const month = Number(normalized.slice(0, 2));
  const year = normalized.slice(2);
  return `${MONTH_SHORT_LABELS[month - 1]} ${year}`;
}

function normalizeFilingStatusValue(value) {
  const normalized = String(value || '')
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^A-Z_]/g, '');
  if (!normalized) return 'NOT_FILED';
  if (['FILED', 'SUBMITTED', 'DONE', 'YES'].includes(normalized)) return 'FILED';
  if (['NIL', 'NILRETURN', 'NIL_FILED'].includes(normalized)) return 'NIL_FILED';
  if (['NOTAPPLICABLE', 'NOT_APPLICABLE', 'NA'].includes(normalized)) return 'NOT_APPLICABLE';
  if (['PENDING', 'IN_PROGRESS', 'DUE', 'OVERDUE'].includes(normalized)) return 'PENDING';
  return 'NOT_FILED';
}

function filingStatusIsFiled(value) {
  const normalized = normalizeFilingStatusValue(value);
  return normalized === 'FILED' || normalized === 'NIL_FILED';
}

function periodToMonthName(period) {
  const normalized = normalizeReturnPeriod(period);
  if (!normalized) return '';
  const month = Number(normalized.slice(0, 2));
  return MONTH_FULL_LABELS[month - 1] || '';
}

function returnPeriodToMonthDate(returnPeriod) {
  const normalized = normalizeReturnPeriod(returnPeriod);
  if (!normalized) return null;
  const month = Number(normalized.slice(0, 2));
  const year = Number(normalized.slice(2));
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return null;
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

async function findClientFinancialYearByDate(clientId, dateValue) {
  const normalizedDate = normalizeDate(dateValue);
  if (!normalizedDate) return null;
  const result = await pool.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE client_id = $1
       AND $2::date BETWEEN year_start::date AND year_end::date
     ORDER BY is_active DESC, year_start DESC, id DESC
     LIMIT 1`,
    [clientId, normalizedDate]
  );
  return result.rows[0] || null;
}

async function findClientFinancialYearByRange(clientId, yearStart, yearEnd) {
  if (!yearStart || !yearEnd) return null;
  const result = await pool.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE client_id = $1
       AND year_start::date = $2::date
       AND year_end::date = $3::date
     LIMIT 1`,
    [clientId, yearStart, yearEnd]
  );
  return result.rows[0] || null;
}

async function findActiveClientFinancialYear(clientId) {
  const result = await pool.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE client_id = $1
     ORDER BY is_active DESC, year_start DESC, id DESC
     LIMIT 1`,
    [clientId]
  );
  return result.rows[0] || null;
}

async function resolveFileGstr1FinancialYear(clientId, requestedFinancialYearId, returnPeriod = null) {
  const requestedId = toPositiveInt(requestedFinancialYearId);
  if (!clientId || !requestedId) return null;

  const directResult = await pool.query(
    `SELECT id, client_id, year_start, year_end, name, is_active
     FROM financial_years
     WHERE id = $1 AND client_id = $2
     LIMIT 1`,
    [requestedId, clientId]
  );
  if (directResult.rows[0]) {
    return { financialYear: directResult.rows[0], requestedFinancialYearId: requestedId, wasRemapped: false, reason: 'direct' };
  }

  const byPeriodDate = await findClientFinancialYearByDate(clientId, returnPeriodToMonthDate(returnPeriod));
  if (byPeriodDate) {
    return { financialYear: byPeriodDate, requestedFinancialYearId: requestedId, wasRemapped: true, reason: 'return_period' };
  }

  const requestedYear = await loadFinancialYearById(pool, requestedId);
  if (requestedYear) {
    const byRange = await findClientFinancialYearByRange(clientId, requestedYear.year_start, requestedYear.year_end);
    if (byRange) {
      return { financialYear: byRange, requestedFinancialYearId: requestedId, wasRemapped: true, reason: 'matching_year_range' };
    }
  }

  const activeYear = await findActiveClientFinancialYear(clientId);
  if (activeYear) {
    return { financialYear: activeYear, requestedFinancialYearId: requestedId, wasRemapped: true, reason: 'client_active_fallback' };
  }
  return null;
}

async function resolveEffectiveGstinId(req, clientId, requestedGstinId) {
  const selectedGstin = normalizeGstin(
    req.body?.selectedGstin ||
    req.body?.selected_gstin ||
    req.query?.selectedGstin ||
    req.query?.selected_gstin ||
    req.platformContext?.selectedGstin ||
    req.headers['x-selected-gstin'] ||
    req.headers['x-company-gstin']
  );
  const direct = toPositiveInt(requestedGstinId);
  if (direct) {
    const result = await pool.query(
      `SELECT id, gstin, trade_name, NULL::text AS legal_name, state_code
       FROM client_gstins
       WHERE client_id = $1 AND id = $2
       LIMIT 1`,
      [clientId, direct]
    );
    if (result.rows[0]) return result.rows[0];
    if (!selectedGstin) throw createHttpError('Selected GSTIN does not belong to selected client.');
  }

  if (selectedGstin) {
    const result = await pool.query(
      `SELECT id, gstin, trade_name, NULL::text AS legal_name, state_code
       FROM client_gstins
       WHERE client_id = $1 AND UPPER(gstin) = $2
       LIMIT 1`,
      [clientId, selectedGstin]
    );
    if (result.rows[0]) return result.rows[0];
  }

  const fallback = await pool.query(
    `SELECT id, gstin, trade_name, NULL::text AS legal_name, state_code
     FROM client_gstins
     WHERE client_id = $1 AND is_active = true
     ORDER BY is_primary DESC, created_at, id
     LIMIT 1`,
    [clientId]
  );
  return fallback.rows[0] || null;
}

async function loadGstr1FilingStatusMap(clientId, financialYearId, periods) {
  if (!Array.isArray(periods) || periods.length === 0) return new Map();
  const [summaryResult, importedResult] = await Promise.all([
    pool.query(
      `SELECT return_period, filing_status, filed_date, arn, source, synced_at, updated_at
       FROM gst_filing_summary
       WHERE client_id = $1
         AND financial_year_id = $2
         AND return_period = ANY($3)
         AND UPPER(REPLACE(COALESCE(return_type, ''), '-', '')) = 'GSTR1'`,
      [clientId, financialYearId, periods]
    ),
    pool.query(
      `SELECT
         return_period,
         MAX(filing_date) AS filing_date,
         MAX(arn) AS arn,
         BOOL_OR(
           filing_date IS NOT NULL
           OR NULLIF(TRIM(COALESCE(arn, '')), '') IS NOT NULL
         ) AS is_filed
       FROM gstr1_data
       WHERE client_id = $1
         AND financial_year_id = $2
         AND return_period = ANY($3)
       GROUP BY return_period`,
      [clientId, financialYearId, periods]
    ),
  ]);

  const importedMap = new Map((importedResult.rows || []).map((row) => [row.return_period, row]));
  const map = new Map();
  for (const period of periods) {
    const summary = (summaryResult.rows || []).find((row) => row.return_period === period) || null;
    const imported = importedMap.get(period) || null;
    const summaryHasFiledEvidence = Boolean(
      summary?.filed_date || String(summary?.arn || '').trim()
    );
    const status = summary
      ? summaryHasFiledEvidence
        ? 'FILED'
        : normalizeFilingStatusValue(summary.filing_status)
      : imported?.is_filed
        ? 'FILED'
        : 'NOT_FILED';
    map.set(period, {
      returnPeriod: period,
      label: formatReturnPeriodLabel(period),
      filingStatus: status,
      filed: filingStatusIsFiled(status),
      filedDate: summary?.filed_date || imported?.filing_date || null,
      arn: summary?.arn || imported?.arn || null,
      source: summary?.source || (imported?.is_filed ? 'DERIVED_DATA' : 'NONE'),
      syncedAt: summary?.synced_at || null,
      updatedAt: summary?.updated_at || null,
    });
  }
  return map;
}

function buildEligibleGstr1Periods(financialYear, filingMap) {
  const periods = Array.from(buildFinancialYearReturnPeriods(financialYear)).sort((a, b) => periodSortValue(a) - periodSortValue(b));
  const firstOpen = periods.find((period) => !filingMap.get(period)?.filed);
  if (!firstOpen) return [];
  const row = filingMap.get(firstOpen) || { returnPeriod: firstOpen, filingStatus: 'NOT_FILED', filed: false };
  return [{
    returnPeriod: firstOpen,
    label: formatReturnPeriodLabel(firstOpen),
    filingStatus: row.filingStatus || 'NOT_FILED',
    filed: false,
  }];
}

function buildGstr1FileFilters(financialYearId, returnPeriod, gstinId) {
  return {
    financialYearId,
    returnPeriod,
    startDate: null,
    endDate: null,
    search: null,
    invoiceNumber: null,
    partyName: null,
    gstin: null,
    voucherType: null,
    minTaxable: null,
    maxTaxable: null,
    gstinId: toPositiveInt(gstinId),
    itcEligible: null,
    sortBy: 'book_date',
    sortDir: 'asc',
  };
}

function rowIssue(row, code, message, severity = 'error') {
  return {
    code,
    severity,
    message,
    rowId: row?.id || null,
    invoiceNumber: row?.invoice_number || null,
    party: row?.customer_name || null,
  };
}

function buildGstr1FileIssues(rows) {
  const issues = [];
  for (const row of rows || []) {
    const invoiceNumber = String(row.invoice_number || '').trim();
    const invoiceDate = formatGstrDate(row.invoice_date || row.book_date);
    if (!invoiceNumber || !invoiceDate) {
      issues.push(rowIssue(row, 'MISSING_INVOICE_FIELDS', 'Invoice number and invoice/book date are required.'));
    }
    if (row.invalid_gstin) {
      issues.push(rowIssue(row, 'INVALID_CUSTOMER_GSTIN', 'Customer GSTIN is invalid.'));
    }
    if (row.out_of_period) {
      issues.push(rowIssue(row, 'OUT_OF_PERIOD', 'Invoice/book date does not match the return period.', 'warning'));
    }
    if (row.amount_mismatch) {
      issues.push(rowIssue(row, 'AMOUNT_MISMATCH', 'Invoice value is lower than taxable value plus tax.', 'warning'));
    }
    if (Number(row.duplicate_count || 0) > 1) {
      issues.push(rowIssue(row, 'DUPLICATE_INVOICE', 'Possible duplicate invoice for the same customer GSTIN.', 'warning'));
    }
    if (/export|exp/i.test(String(row.invoice_type || ''))) {
      issues.push(rowIssue(row, 'EXPORT_NOT_SUPPORTED', 'Export invoice JSON is not enabled yet.'));
    }
  }
  return issues;
}

function summarizeIssueCounts(issues) {
  return {
    errors: issues.filter((issue) => issue.severity === 'error').length,
    warnings: issues.filter((issue) => issue.severity !== 'error').length,
  };
}

function normalizeSelectedIds(value) {
  if (Array.isArray(value)) {
    return Array.from(new Set(value.map((id) => toPositiveInt(id)).filter(Boolean)));
  }
  const text = String(value || '').trim();
  if (!text) return [];
  return Array.from(new Set(text.split(',').map((id) => toPositiveInt(id)).filter(Boolean)));
}

async function generateGstr1FileFromBooks({
  req,
  clientId,
  financialYearId,
  returnPeriod,
  gstinId,
  selectedIds,
  documentSummary,
  hsnSummary,
}) {
  const filters = buildGstr1FileFilters(financialYearId, returnPeriod, gstinId);
  const ids = normalizeSelectedIds(selectedIds);
  const dataset = await loadBooksDataset({
    moduleKey: 'sales',
    clientId,
    filters,
    page: 1,
    limit: 0,
    ids,
  });

  if (!dataset.records.length) {
    throw createHttpError('No Books Sales transactions found for selected GSTR-1 period.');
  }
  if (ids.length > 0 && dataset.records.length !== ids.length) {
    throw createHttpError('Some selected Books Sales rows are outside the selected client, FY, period, or GSTIN scope.');
  }

  const supplierProfile = await resolveGstr1ExportGstin(clientId, filters.gstinId, dataset.records);
  const issues = buildGstr1FileIssues(dataset.records);
  const issueCounts = summarizeIssueCounts(issues);
  if (issueCounts.errors > 0) {
    throw createHttpError(`Resolve ${issueCounts.errors} blocking issue(s) before generating GSTR-1 JSON.`);
  }

  const payload = buildGstr1JsonFromBooksSales(dataset.records, supplierProfile, {
    documentSummary,
    hsnSummary,
  });
  const filename = `gstr1_books_${payload.gstin}_${payload.fp}_${ids.length ? 'selected' : 'period'}.json`;
  const generatedFile = await saveGeneratedGstr1DownloadFile({
    clientId,
    financialYearId,
    filename,
    payload,
  });
  const activityId = await logGstActivity({
    clientId,
    financialYearId,
    moduleKey: 'gstr1',
    actionType: 'gstr1_json_generated',
    severity: 'info',
    entityType: 'books_sales',
    entityIds: { booksSalesIds: dataset.records.map((row) => row.id) },
    details: {
      source: ids.length ? 'file_gstr1_selected' : 'file_gstr1_period',
      format: 'json',
      version: payload.version,
      gstin: payload.gstin,
      returnPeriod: payload.fp,
      selectedCount: dataset.records.length,
      filename,
      generatedFile,
      sections: generatedGstr1SectionSummary(payload),
      totals: booksSalesTotalsForDownload(dataset.records),
      issueCounts,
    },
    createdBy: req.user?.id || null,
  });

  return {
    payload,
    filename,
    generatedFile,
    downloadId: activityId,
    recordCount: dataset.records.length,
    sectionSummary: generatedGstr1SectionSummary(payload),
    totals: booksSalesTotalsForDownload(dataset.records),
    issueCounts,
  };
}

// ============= SALES ROUTES =============

router.get('/sales/client/:clientId/file-gstr1/options', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const requestedFinancialYearId = toPositiveInt(req.query.financialYearId);
    if (!clientId) return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    if (!requestedFinancialYearId) return res.status(400).json({ success: false, message: 'financialYearId is required.' });

    const financialYearResolution = await resolveFileGstr1FinancialYear(clientId, requestedFinancialYearId);
    if (!financialYearResolution) return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    const financialYear = financialYearResolution.financialYear;
    const financialYearId = financialYear.id;

    const periods = Array.from(buildFinancialYearReturnPeriods(financialYear)).sort((a, b) => periodSortValue(a) - periodSortValue(b));
    const filingMap = await loadGstr1FilingStatusMap(clientId, financialYearId, periods);
    const eligiblePeriods = buildEligibleGstr1Periods(financialYear, filingMap);
    const gstin = await resolveEffectiveGstinId(req, clientId, req.query.gstin_id || req.query.gstinId);

    res.json({
      success: true,
      data: {
        financialYear,
        financialYearId,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        financialYearResolutionReason: financialYearResolution.reason,
        gstin,
        eligiblePeriods,
        periods: periods.map((period) => filingMap.get(period) || {
          returnPeriod: period,
          label: formatReturnPeriodLabel(period),
          filingStatus: 'NOT_FILED',
          filed: false,
        }),
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('File GSTR-1 options error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load File GSTR-1 options.' });
  }
});

router.get('/sales/client/:clientId/file-gstr1/preview', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const requestedFinancialYearId = toPositiveInt(req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.query.returnPeriod);
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const limit = Math.min(500, Math.max(1, Number.parseInt(String(req.query.limit || '50'), 10) || 50));

    if (!clientId) return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    if (!requestedFinancialYearId) return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    if (!returnPeriod) return res.status(400).json({ success: false, message: 'Valid returnPeriod is required.' });
    const gstin = await resolveEffectiveGstinId(req, clientId, req.query.gstin_id || req.query.gstinId);

    const financialYearResolution = await resolveFileGstr1FinancialYear(clientId, requestedFinancialYearId, returnPeriod);
    if (!financialYearResolution) {
      return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    }
    const financialYear = financialYearResolution.financialYear;
    const financialYearId = financialYear.id;
    if (!isReturnPeriodInFinancialYear(returnPeriod, financialYear)) {
      return res.status(400).json({ success: false, message: 'Return period is outside the selected financial year.' });
    }

    const filters = buildGstr1FileFilters(financialYearId, returnPeriod, gstin?.id || null);
    const [dataset, allDataset] = await Promise.all([
      loadBooksDataset({ moduleKey: 'sales', clientId, filters, page, limit }),
      loadBooksDataset({ moduleKey: 'sales', clientId, filters, page: 1, limit: 0 }),
    ]);
    const issues = buildGstr1FileIssues(allDataset.records);
    const issueCounts = summarizeIssueCounts(issues);
    let jsonPreview = null;
    let canGenerate = allDataset.records.length > 0 && issueCounts.errors === 0;
    if (canGenerate) {
      try {
        const supplierProfile = await resolveGstr1ExportGstin(clientId, filters.gstinId, allDataset.records);
        const payload = buildGstr1JsonFromBooksSales(allDataset.records, supplierProfile);
        jsonPreview = {
          gstin: payload.gstin,
          returnPeriod: payload.fp,
          sections: generatedGstr1SectionSummary(payload),
          totals: booksSalesTotalsForDownload(allDataset.records),
        };
      } catch (error) {
        canGenerate = false;
        issues.unshift({
          code: 'JSON_BUILD_ERROR',
          severity: 'error',
          message: error.message || 'Unable to build GSTR-1 JSON for selected rows.',
          rowId: null,
          invoiceNumber: null,
          party: null,
        });
      }
    }

    res.json({
      success: true,
      data: {
        gstin,
        financialYearId,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        returnPeriod,
        label: formatReturnPeriodLabel(returnPeriod),
        month: periodToMonthName(returnPeriod),
        records: dataset.records,
        summary: dataset.summary,
        total: allDataset.totalRecords,
        pagination: dataset.pagination,
        issues,
        issueCounts: summarizeIssueCounts(issues),
        canGenerate,
        noTransactions: allDataset.totalRecords === 0,
        jsonPreview,
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('File GSTR-1 preview error:', error);
    return res.status(500).json({ success: false, message: 'Failed to preview File GSTR-1 period.' });
  }
});

router.post('/sales/client/:clientId/file-gstr1/generate', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const requestedFinancialYearId = toPositiveInt(req.body?.financialYearId || req.query.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.body?.returnPeriod || req.query.returnPeriod);
    if (!clientId) return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    if (!requestedFinancialYearId) return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    if (!returnPeriod) return res.status(400).json({ success: false, message: 'Valid returnPeriod is required.' });
    const gstin = await resolveEffectiveGstinId(req, clientId, req.body?.gstinId || req.body?.gstin_id || req.query.gstin_id || req.query.gstinId);

    const financialYearResolution = await resolveFileGstr1FinancialYear(clientId, requestedFinancialYearId, returnPeriod);
    if (!financialYearResolution) {
      return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    }
    const financialYear = financialYearResolution.financialYear;
    const financialYearId = financialYear.id;
    if (!isReturnPeriodInFinancialYear(returnPeriod, financialYear)) {
      return res.status(400).json({ success: false, message: 'Return period is outside the selected financial year.' });
    }

    const generated = await generateGstr1FileFromBooks({
      req,
      clientId,
      financialYearId,
      returnPeriod,
      gstinId: gstin?.id || null,
      selectedIds: req.body?.selectedIds || req.body?.ids || req.query.ids,
      documentSummary: req.body?.documentSummary,
      hsnSummary: req.body?.hsnSummary,
    });

    return res.json({
      success: true,
      message: 'GSTR-1 JSON generated.',
      data: {
        downloadId: generated.downloadId,
        financialYearId,
        requestedFinancialYearId,
        financialYearRemapped: financialYearResolution.wasRemapped,
        filename: generated.filename,
        generatedFile: generated.generatedFile,
        recordCount: generated.recordCount,
        sectionSummary: generated.sectionSummary,
        totals: generated.totals,
        issueCounts: generated.issueCounts,
        payload: generated.payload,
      },
    });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ success: false, message: error.message });
    console.error('File GSTR-1 generate error:', error);
    return res.status(500).json({ success: false, message: 'Failed to generate File GSTR-1 JSON.' });
  }
});

router.post('/sales/client/:clientId/file-gstr1/mark-filed', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const requestedFinancialYearId = toPositiveInt(req.body?.financialYearId);
    const returnPeriod = normalizeReturnPeriod(req.body?.returnPeriod);
    const filedDate = normalizeDate(req.body?.filedDate || req.body?.filed_date || new Date().toISOString().slice(0, 10));
    const arn = String(req.body?.arn || '').trim().slice(0, 64) || null;
    if (!clientId) return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    if (!requestedFinancialYearId) return res.status(400).json({ success: false, message: 'financialYearId is required.' });
    if (!returnPeriod) return res.status(400).json({ success: false, message: 'Valid returnPeriod is required.' });
    if (!filedDate) return res.status(400).json({ success: false, message: 'Valid filedDate is required.' });

    const financialYearResolution = await resolveFileGstr1FinancialYear(clientId, requestedFinancialYearId, returnPeriod);
    if (!financialYearResolution) {
      return res.status(404).json({ success: false, message: 'Financial year not found for selected client.' });
    }
    const financialYearId = financialYearResolution.financialYear.id;

    await pool.query(
      `INSERT INTO gst_filing_summary (
         client_id,
         financial_year_id,
         return_period,
         return_type,
         filing_status,
         filed_date,
         arn,
         source,
         raw_data,
         synced_at,
         created_by,
         updated_at
       )
       VALUES ($1, $2, $3, 'GSTR1', 'FILED', $4::date, $5, 'MANUAL_FILE_GSTR1', $6::jsonb, CURRENT_TIMESTAMP, $7, CURRENT_TIMESTAMP)
       ON CONFLICT (client_id, financial_year_id, return_period, return_type)
       DO UPDATE SET
         filing_status = 'FILED',
         filed_date = EXCLUDED.filed_date,
         arn = EXCLUDED.arn,
         source = EXCLUDED.source,
         raw_data = EXCLUDED.raw_data,
         synced_at = CURRENT_TIMESTAMP,
         created_by = EXCLUDED.created_by,
         updated_at = CURRENT_TIMESTAMP`,
      [
        clientId,
        financialYearId,
        returnPeriod,
        filedDate,
        arn,
        JSON.stringify({ updatedFrom: 'file_gstr1', filedDate, arn }),
        req.user?.id || null,
      ]
    );

    await pool.query(
      `UPDATE gstr1_data
       SET filing_date = COALESCE($4::date, filing_date),
           arn = COALESCE($5, arn)
       WHERE client_id = $1
         AND financial_year_id = $2
         AND return_period = $3`,
      [clientId, financialYearId, returnPeriod, filedDate, arn]
    );

    await logGstActivity({
      clientId,
      financialYearId,
      moduleKey: 'gstr1',
      actionType: 'gstr1_return_marked_filed',
      severity: 'info',
      entityType: 'gst_filing_summary',
      entityIds: { returnPeriod },
      details: { returnPeriod, filedDate, arn },
      createdBy: req.user?.id || null,
    });

    return res.json({
      success: true,
      message: `GSTR-1 marked filed for ${formatReturnPeriodLabel(returnPeriod)}.`,
      data: { returnPeriod, filedDate, arn, filingStatus: 'FILED' },
    });
  } catch (error) {
    console.error('File GSTR-1 mark filed error:', error);
    return res.status(500).json({ success: false, message: 'Failed to update GSTR-1 filed status.' });
  }
});

// Get sales data
router.get('/sales/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const parsedClientId = toPositiveInt(clientId);
    const filters = parseBooksFilters(req, 'sales');
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '25'), 10) || 25;
    const limit = Math.min(1000, Math.max(1, requestedLimit));

    if (!parsedClientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    if (!filters.financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    const dateError = validateRangeFilters(filters);
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError });
    }

    const dataset = await loadBooksDataset({
      moduleKey: 'sales',
      clientId: parsedClientId,
      filters,
      page,
      limit,
    });

    res.json({
      success: true,
      data: {
        records: dataset.records,
        summary: dataset.summary,
        total: dataset.totalRecords,
        pagination: dataset.pagination,
      },
    });
  } catch (error) {
    console.error('Get sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

router.get('/sales/client/:clientId/export', async (req, res) => {
  try {
    const { clientId } = req.params;
    const parsedClientId = toPositiveInt(clientId);
    const filters = parseBooksFilters(req, 'sales');

    if (!parsedClientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    if (!filters.financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }
    const dateError = validateRangeFilters(filters);
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError });
    }

    const format = String(req.query.format || 'csv').trim().toLowerCase();
    if (!['csv', 'xlsx'].includes(format)) {
      return res.status(400).json({ success: false, message: 'Unsupported export format. Use csv or xlsx.' });
    }

    const idsRaw = String(req.query.ids || '').trim();
    const ids = idsRaw
      ? Array.from(new Set(idsRaw.split(',').map((id) => toPositiveInt(id)).filter(Boolean)))
      : [];

    const dataset = await loadBooksDataset({
      moduleKey: 'sales',
      clientId: parsedClientId,
      filters,
      page: 1,
      limit: 0,
      ids,
    });

    const safePeriod = filters.returnPeriod || 'all';
    const safeScope = ids.length > 0 ? 'selected' : 'filtered';
    const filename = `books_sales_${filters.financialYearId}_${safePeriod}_${safeScope}.${format}`;
    const exportRows = orderRowsForExport(dataset.records || [], SALES_EXPORT_COLUMN_ORDER);

    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(exportRows, 'books_sales');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = rowsToCsv(exportRows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('Export sales error:', error);
    return res.status(500).json({ success: false, message: 'Server error during export.' });
  }
});

router.get('/sales/client/:clientId/gstr1-json', async (req, res) => {
  try {
    const { clientId } = req.params;
    const parsedClientId = toPositiveInt(clientId);
    const filters = parseBooksFilters(req, 'sales');

    if (!parsedClientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    if (!filters.financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }
    const dateError = validateRangeFilters(filters);
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError });
    }

    const idsRaw = String(req.query.ids || '').trim();
    const ids = idsRaw
      ? Array.from(new Set(idsRaw.split(',').map((id) => toPositiveInt(id)).filter(Boolean)))
      : [];
    if (ids.length === 0) {
      return res.status(400).json({ success: false, message: 'Select Books Sales transactions before generating GSTR-1 JSON.' });
    }

    const dataset = await loadBooksDataset({
      moduleKey: 'sales',
      clientId: parsedClientId,
      filters,
      page: 1,
      limit: 0,
      ids,
    });

    if (!dataset.records.length) {
      return res.status(404).json({ success: false, message: 'No selected Books Sales rows were found for the current scope.' });
    }
    if (dataset.records.length !== ids.length) {
      return res.status(400).json({ success: false, message: 'Some selected rows are outside the current client, financial year, period, or GSTIN scope.' });
    }

    const supplierProfile = await resolveGstr1ExportGstin(parsedClientId, filters.gstinId, dataset.records);
    const payload = buildGstr1JsonFromBooksSales(dataset.records, supplierProfile);
    const safePeriod = payload.fp || filters.returnPeriod || 'period';
    const safeGstin = payload.gstin || 'gstin';
    const filename = `gstr1_books_${safeGstin}_${safePeriod}_selected.json`;
    const generatedFile = await saveGeneratedGstr1DownloadFile({
      clientId: parsedClientId,
      financialYearId: filters.financialYearId,
      filename,
      payload,
    });
    await logGstActivity({
      clientId: parsedClientId,
      financialYearId: filters.financialYearId,
      moduleKey: 'gstr1',
      actionType: 'gstr1_json_generated',
      severity: 'info',
      entityType: 'books_sales',
      entityIds: { booksSalesIds: ids },
      details: {
        source: 'books_sales_selected',
        format: 'json',
        version: payload.version,
        gstin: payload.gstin,
        returnPeriod: payload.fp,
        selectedCount: dataset.records.length,
        filename,
        generatedFile,
        sections: generatedGstr1SectionSummary(payload),
        totals: booksSalesTotalsForDownload(dataset.records),
      },
      createdBy: req.user?.id || null,
    });

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(JSON.stringify(payload, null, 2));
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Generate GSTR-1 JSON from books sales error:', error);
    return res.status(500).json({ success: false, message: 'Server error during GSTR-1 JSON generation.' });
  }
});

router.get('/downloads/client/:clientId', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    if (!clientId) {
      return res.status(400).json({ success: false, message: 'clientId is required.' });
    }

    const financialYearId = toPositiveInt(req.query.financialYearId);
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const pageSize = Math.min(200, Math.max(1, Number.parseInt(String(req.query.pageSize || '50'), 10) || 50));
    const offset = (page - 1) * pageSize;

    const params = [clientId];
    const filters = [
      'a.client_id = $1',
      "a.module_key = 'gstr1'",
      "a.action_type = 'gstr1_json_generated'",
    ];
    if (financialYearId) {
      params.push(financialYearId);
      filters.push(`a.financial_year_id = $${params.length}`);
    }
    const whereSql = `WHERE ${filters.join(' AND ')}`;

    const summaryResult = await pool.query(
      `SELECT
         COUNT(*)::int AS total,
         COALESCE(SUM(CASE WHEN a.severity = 'info' THEN 1 ELSE 0 END), 0)::int AS completed,
         COALESCE(SUM(CASE WHEN (a.details->>'source') = 'books_sales_selected' THEN 1 ELSE 0 END), 0)::int AS books_sales,
         COALESCE(SUM(CASE WHEN (a.details->'generatedFile'->>'path') IS NOT NULL THEN 1 ELSE 0 END), 0)::int AS available_files
       FROM gst_activity_log a
       ${whereSql}`,
      params
    );

    const dataParams = [...params, pageSize, offset];
    const rowsResult = await pool.query(
      `SELECT
         a.id,
         a.client_id,
         a.financial_year_id,
         fy.name AS financial_year_name,
         a.action_type,
         a.severity,
         a.entity_type,
         a.entity_ids,
         a.details,
         a.created_by,
         COALESCE(u.name, u.email, CONCAT('User #', a.created_by::text)) AS actor_name,
         a.created_at
       FROM gst_activity_log a
       LEFT JOIN users u ON u.id = a.created_by
       LEFT JOIN financial_years fy ON fy.id = a.financial_year_id
       ${whereSql}
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $${dataParams.length - 1} OFFSET $${dataParams.length}`,
      dataParams
    );

    const summary = summaryResult.rows[0] || { total: 0, completed: 0, books_sales: 0, available_files: 0 };
    return res.json({
      success: true,
      data: {
        rows: rowsResult.rows || [],
        summary,
        pagination: {
          page,
          pageSize,
          total: summary.total || 0,
          totalPages: pageSize > 0 ? Math.max(1, Math.ceil((summary.total || 0) / pageSize)) : 1,
        },
      },
    });
  } catch (error) {
    console.error('Generated GST download list error:', error);
    return res.status(500).json({ success: false, message: 'Failed to load generated GST downloads.' });
  }
});

router.get('/downloads/client/:clientId/:downloadId/download', async (req, res) => {
  try {
    const clientId = toPositiveInt(req.params.clientId);
    const downloadId = toPositiveInt(req.params.downloadId);
    if (!clientId || !downloadId) {
      return res.status(400).json({ success: false, message: 'clientId and downloadId are required.' });
    }

    const result = await pool.query(
      `SELECT id, client_id, financial_year_id, action_type, details, created_at
       FROM gst_activity_log
       WHERE id = $1
         AND client_id = $2
         AND module_key = 'gstr1'
         AND action_type = 'gstr1_json_generated'
       LIMIT 1`,
      [downloadId, clientId]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'Generated GSTR-1 JSON download not found.' });
    }

    const details = result.rows[0]?.details || {};
    const fileInfo = details?.generatedFile || null;
    const filePath = resolveGeneratedGstr1DownloadFilePath(fileInfo?.path);
    if (!fileInfo?.path || !filePath) {
      return res.status(404).json({ success: false, message: 'Generated GSTR-1 JSON file is not available.' });
    }
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Generated GSTR-1 JSON file was not found on server.' });
    }

    const downloadName = sanitizeDownloadFilename(fileInfo?.filename || details?.filename || path.basename(filePath));
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.download(filePath, downloadName);
  } catch (error) {
    console.error('Generated GST download file error:', error);
    return res.status(500).json({ success: false, message: 'Failed to download generated GSTR-1 JSON file.' });
  }
});

// Import sales data
  router.post('/sales/import', upload.single('file'), async (req, res) => {
    let uploadRecord;
    try {
      const { clientId, financialYearId, returnPeriod, gstinId } = req.body;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client ID is required.' });
    }

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    const financialYear = await loadFinancialYearById(pool, financialYearId);
    if (!financialYear) {
      return res.status(400).json({ success: false, message: 'Invalid financial year.' });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType: 'books_sales',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const rawData = parseExcelFile(filePath);
    const salesData = normalizeSalesData(rawData);
    
    const resolvedGstinId = await resolvePrimaryGstinId(clientId, gstinId);
    let importedCount = 0;
    const errors = [];

    await withDbTransaction(pool, async (db) => {
      for (let i = 0; i < salesData.length; i++) {
        const record = salesData[i];
        if (!record.book_date) {
          errors.push({
            row_number: i + 2,
            field_name: 'Book Date',
            field_value: record.book_date || '',
            error: 'Book Date is required',
          });
          continue;
        }
        const recordReturnPeriod = getReturnPeriodFromDate(record.book_date);
        if (!isReturnPeriodInFinancialYear(recordReturnPeriod, financialYear)) {
          errors.push({
            row_number: i + 2,
            field_name: 'Return Period',
            field_value: recordReturnPeriod || '',
            error: `Book date maps to period ${recordReturnPeriod || '-'} outside financial year ${financialYear.name}`,
          });
          continue;
        }
        try {
          const fingerprint = buildBooksSalesFingerprint(record);
          const insertResult = await db.query(
            `INSERT INTO books_sales (
              client_id, financial_year_id, return_period, invoice_number, invoice_date, book_date,
              customer_name, customer_gstin, place_of_supply, reverse_charge, applicable_tax_rate_pct,
              invoice_type, note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type, voucher_reference,
              invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, gstin_id, fingerprint
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29)
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING`,
            [
              clientId, financialYearId, recordReturnPeriod, record.invoice_number, record.invoice_date || null, record.book_date || null,
              record.customer_name, record.customer_gstin, record.place_of_supply, record.reverse_charge, record.applicable_tax_rate_pct,
              record.invoice_type, record.note_type, record.ecommerce_gstin, record.other_amount,
              record.sales_ledger_name, record.vch_type, record.voucher_reference,
              record.invoice_value, record.taxable_value, record.igst, record.cgst, record.sgst, record.cess, record.rate,
              record.hsn_code, record.description, resolvedGstinId, fingerprint,
            ]
          );
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({
            row_number: i + 2,
            field_name: 'Invoice Number',
            field_value: record.invoice_number,
            error: err.message,
          });
        }
      }
    });

    if (uploadRecord?.id) {
      await recordValidationErrors(uploadRecord.id, errors);
      await finalizeUpload(uploadRecord.id, {
        processed: importedCount + errors.length,
        success: importedCount,
        failed: errors.length,
        errorMessage: errors[0]?.error || null,
        returnPeriod,
      });
    }

    res.json({
      success: true,
      message: `Imported ${importedCount} sales records.`,
      data: { imported: importedCount, errors: errors.length, errorDetails: errors.slice(0, 10) },
    });
  } catch (error) {
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: error.message,
        });
      } catch (finalizeErr) {
        console.error('Finalize upload error:', finalizeErr);
      }
    }
    console.error('Import sales error:', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Server error during import.',
    });
  } finally {
    safeUnlink(req.file?.path);
  }
});

// Add single sale record
router.post('/sales', async (req, res) => {
  try {
    const data = req.body;

    if (!data.client_id || !data.invoice_number) {
      return res.status(400).json({ success: false, message: 'Client ID and Invoice Number are required.' });
    }

    if (!data.book_date) {
      return res.status(400).json({ success: false, message: 'Book Date is required.' });
    }

    const recordReturnPeriod = getReturnPeriodFromDate(data.book_date);
    const resolvedGstinId = await resolvePrimaryGstinId(data.client_id, data.gstin_id || data.gstinId);
    const result = await pool.query(
      `INSERT INTO books_sales (
          client_id, financial_year_id, return_period, invoice_number, invoice_date, book_date,
          customer_name, customer_gstin, place_of_supply, reverse_charge, applicable_tax_rate_pct,
          invoice_type, note_type, ecommerce_gstin, other_amount, sales_ledger_name, vch_type, voucher_reference,
          invoice_value, taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, gstin_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28)
        RETURNING *`,
        [
          data.client_id, data.financial_year_id, recordReturnPeriod, data.invoice_number, data.invoice_date || null, data.book_date || null,
          data.customer_name, data.customer_gstin, data.place_of_supply, data.reverse_charge || null, data.applicable_tax_rate_pct || null,
          data.invoice_type || null, data.note_type || null, data.ecommerce_gstin || null, data.other_amount || 0,
          data.sales_ledger_name || null, data.vch_type || null, data.voucher_reference || null,
          data.invoice_value || 0, data.taxable_value || 0, data.igst || 0, data.cgst || 0, data.sgst || 0, data.cess || 0,
          data.rate || 0, data.hsn_code, data.description,
          resolvedGstinId,
        ]
      );

    res.status(201).json({
      success: true,
      message: 'Sales record added.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Add sales error:', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Server error.',
    });
  }
});

// Update sale record
router.put('/sales/:id', async (req, res) => {
  try {
    const id = toPositiveInt(req.params.id);
    const data = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'Valid record id is required.' });
    }

    const scoped = await ensureScopedRecordAccess({ req, tableName: 'books_sales', recordId: id });

    if (data.book_date === null || data.book_date === '') {
      return res.status(400).json({ success: false, message: 'Book Date is required.' });
    }
    const nextReturnPeriod = data.book_date ? getReturnPeriodFromDate(data.book_date) : null;
    const result = await pool.query(
      `UPDATE books_sales SET
        invoice_number = COALESCE($1, invoice_number),
        invoice_date = COALESCE($2, invoice_date),
        book_date = COALESCE($3, book_date),
        return_period = COALESCE($4, return_period),
        customer_name = COALESCE($5, customer_name),
        customer_gstin = COALESCE($6, customer_gstin),
        place_of_supply = COALESCE($7, place_of_supply),
        reverse_charge = COALESCE($8, reverse_charge),
        applicable_tax_rate_pct = COALESCE($9, applicable_tax_rate_pct),
        invoice_type = COALESCE($10, invoice_type),
        note_type = COALESCE($11, note_type),
        ecommerce_gstin = COALESCE($12, ecommerce_gstin),
        other_amount = COALESCE($13, other_amount),
        sales_ledger_name = COALESCE($14, sales_ledger_name),
        vch_type = COALESCE($15, vch_type),
        voucher_reference = COALESCE($16, voucher_reference),
        invoice_value = COALESCE($17, invoice_value),
        taxable_value = COALESCE($18, taxable_value),
        igst = COALESCE($19, igst),
        cgst = COALESCE($20, cgst),
        sgst = COALESCE($21, sgst),
        cess = COALESCE($22, cess),
        rate = COALESCE($23, rate),
        hsn_code = COALESCE($24, hsn_code),
        description = COALESCE($25, description)
      WHERE id = $26 AND client_id = $27 RETURNING *`,
      [
        data.invoice_number, data.invoice_date, data.book_date, nextReturnPeriod,
        data.customer_name, data.customer_gstin, data.place_of_supply, data.reverse_charge,
        data.applicable_tax_rate_pct, data.invoice_type, data.note_type, data.ecommerce_gstin,
        data.other_amount, data.sales_ledger_name, data.vch_type, data.voucher_reference,
        data.invoice_value, data.taxable_value, data.igst, data.cgst, data.sgst, data.cess,
        data.rate, data.hsn_code, data.description, id, scoped.clientId,
      ]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'Sales record not found.' });
    }

    res.json({
      success: true,
      message: 'Sales record updated.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Update sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete sale record
router.delete('/sales/:id', async (req, res) => {
  try {
    const id = toPositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Valid record id is required.' });
    }

    const scoped = await ensureScopedRecordAccess({ req, tableName: 'books_sales', recordId: id });
    const deleted = await pool.query('DELETE FROM books_sales WHERE id = $1 AND client_id = $2', [id, scoped.clientId]);
    if (!deleted.rowCount) {
      return res.status(404).json({ success: false, message: 'Sales record not found.' });
    }
    res.json({ success: true, message: 'Sales record deleted.' });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Delete sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete all sales for a client
router.delete('/sales/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    await pool.query('DELETE FROM books_sales WHERE client_id = $1', [clientId]);
    res.json({ success: true, message: 'All sales records deleted.' });
  } catch (error) {
    console.error('Delete all sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete sales for a specific period
router.delete('/sales/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;

    let query = 'DELETE FROM books_sales WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Sales records for the period deleted.' });
  } catch (error) {
    console.error('Delete sales by period error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete sales for a date range (uses book_date or invoice_date)
router.delete('/sales/client/:clientId/range', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { start_date, end_date, financialYearId } = req.query;
    if (!start_date || !end_date) {
      return res.status(400).json({ success: false, message: 'start_date and end_date are required' });
    }

    const dateExpr = 'COALESCE(book_date, invoice_date)';
    let query = `DELETE FROM books_sales WHERE client_id = $1 AND ${dateExpr} BETWEEN $2 AND $3`;
    const params = [clientId, start_date, end_date];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Sales records for the range deleted.' });
  } catch (error) {
    console.error('Delete sales by range error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// ============= PURCHASES ROUTES =============

// Get purchases data
router.get('/purchases/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const parsedClientId = toPositiveInt(clientId);
    const filters = parseBooksFilters(req, 'purchases');
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '25'), 10) || 25;
    const limit = Math.min(1000, Math.max(1, requestedLimit));

    if (!parsedClientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    if (!filters.financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    const dateError = validateRangeFilters(filters);
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError });
    }

    const dataset = await loadBooksDataset({
      moduleKey: 'purchases',
      clientId: parsedClientId,
      filters,
      page,
      limit,
    });

    res.json({
      success: true,
      data: {
        records: dataset.records,
        summary: dataset.summary,
        total: dataset.totalRecords,
        pagination: dataset.pagination,
      },
    });
  } catch (error) {
    console.error('Get purchases error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import purchases data
  router.post('/purchases/import', upload.single('file'), async (req, res) => {
    let uploadRecord;
    try {
      const { clientId, financialYearId, returnPeriod, gstinId } = req.body;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client ID is required.' });
    }

    if (!financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }

    const financialYear = await loadFinancialYearById(pool, financialYearId);
    if (!financialYear) {
      return res.status(400).json({ success: false, message: 'Invalid financial year.' });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType: 'books_purchases',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const rawData = parseExcelFile(filePath);
    const purchaseData = normalizePurchaseData(rawData);
    
    const resolvedGstinId = await resolvePrimaryGstinId(clientId, gstinId);
    let importedCount = 0;
    const errors = [];

    await withDbTransaction(pool, async (db) => {
      for (let i = 0; i < purchaseData.length; i++) {
        const record = purchaseData[i];
        if (!record.book_voucher_date) {
          errors.push({
            row_number: i + 2,
            field_name: 'Book Voucher Date',
            field_value: record.book_voucher_date || '',
            error: 'Book Voucher Date is required',
          });
          continue;
        }
        const recordReturnPeriod = getReturnPeriodFromDate(record.book_voucher_date);
        if (!isReturnPeriodInFinancialYear(recordReturnPeriod, financialYear)) {
          errors.push({
            row_number: i + 2,
            field_name: 'Return Period',
            field_value: recordReturnPeriod || '',
            error: `Book voucher date maps to period ${recordReturnPeriod || '-'} outside financial year ${financialYear.name}`,
          });
          continue;
        }
        try {
          const fingerprint = buildBooksPurchasesFingerprint(record);
          const insertResult = await db.query(
            `INSERT INTO books_purchases (
              client_id, financial_year_id, return_period, invoice_number, invoice_date,
              supplier_name, supplier_gstin, book_voucher_number, book_voucher_date, voucher_type,
              ledger_name, expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
              note_type, other_amount, boe_date, boe_number, invoice_value,
              taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible, gstin_id, fingerprint
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31)
            ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
            WHERE fingerprint IS NOT NULL
            DO NOTHING`,
            [
              clientId, financialYearId, recordReturnPeriod, record.invoice_number, record.invoice_date || null,
              record.supplier_name, record.supplier_gstin, record.book_voucher_number, record.book_voucher_date || null,
              record.voucher_type, record.ledger_name, record.expense_category, record.place_of_supply,
              record.reverse_charge, record.applicable_tax_rate_pct, record.note_type, record.other_amount,
              record.boe_date || null, record.boe_number, record.invoice_value, record.taxable_value, record.igst,
              record.cgst, record.sgst, record.cess, record.rate, record.hsn_code, record.description, record.itc_eligible,
              resolvedGstinId, fingerprint,
            ]
          );
          importedCount += insertResult.rowCount || 0;
        } catch (err) {
          errors.push({
            row_number: i + 2,
            field_name: 'Invoice Number',
            field_value: record.invoice_number,
            error: err.message,
          });
        }
      }
    });

    if (uploadRecord?.id) {
      await recordValidationErrors(uploadRecord.id, errors);
      await finalizeUpload(uploadRecord.id, {
        processed: importedCount + errors.length,
        success: importedCount,
        failed: errors.length,
        errorMessage: errors[0]?.error || null,
        returnPeriod,
      });
    }

    res.json({
      success: true,
      message: `Imported ${importedCount} purchase records.`,
      data: { imported: importedCount, errors: errors.length, errorDetails: errors.slice(0, 10) },
    });
  } catch (error) {
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: error.message,
        });
      } catch (finalizeErr) {
        console.error('Finalize upload error:', finalizeErr);
      }
    }
    console.error('Import purchases error:', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Server error during import.',
    });
  } finally {
    safeUnlink(req.file?.path);
  }
});

router.get('/purchases/client/:clientId/export', async (req, res) => {
  try {
    const { clientId } = req.params;
    const parsedClientId = toPositiveInt(clientId);
    const filters = parseBooksFilters(req, 'purchases');

    if (!parsedClientId) {
      return res.status(400).json({ success: false, message: 'Valid clientId is required.' });
    }
    if (!filters.financialYearId) {
      return res.status(400).json({ success: false, message: 'Financial year is required.' });
    }
    const dateError = validateRangeFilters(filters);
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError });
    }

    const format = String(req.query.format || 'csv').trim().toLowerCase();
    if (!['csv', 'xlsx'].includes(format)) {
      return res.status(400).json({ success: false, message: 'Unsupported export format. Use csv or xlsx.' });
    }

    const idsRaw = String(req.query.ids || '').trim();
    const ids = idsRaw
      ? Array.from(new Set(idsRaw.split(',').map((id) => toPositiveInt(id)).filter(Boolean)))
      : [];

    const dataset = await loadBooksDataset({
      moduleKey: 'purchases',
      clientId: parsedClientId,
      filters,
      page: 1,
      limit: 0,
      ids,
    });

    const safePeriod = filters.returnPeriod || 'all';
    const safeScope = ids.length > 0 ? 'selected' : 'filtered';
    const filename = `books_purchases_${filters.financialYearId}_${safePeriod}_${safeScope}.${format}`;
    const exportRows = orderRowsForExport(dataset.records || [], PURCHASE_EXPORT_COLUMN_ORDER);

    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(exportRows, 'books_purchases');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = rowsToCsv(exportRows);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('Export purchases error:', error);
    return res.status(500).json({ success: false, message: 'Server error during export.' });
  }
});

// Add single purchase record
router.post('/purchases', async (req, res) => {
  try {
    const data = req.body;

    if (!data.client_id || !data.invoice_number) {
      return res.status(400).json({ success: false, message: 'Client ID and Invoice Number are required.' });
    }

    if (!data.book_voucher_date) {
      return res.status(400).json({ success: false, message: 'Book Voucher Date is required.' });
    }

    const recordReturnPeriod = getReturnPeriodFromDate(data.book_voucher_date);
    const resolvedGstinId = await resolvePrimaryGstinId(data.client_id, data.gstin_id || data.gstinId);
    const result = await pool.query(
      `INSERT INTO books_purchases (
          client_id, financial_year_id, return_period, invoice_number, invoice_date,
          supplier_name, supplier_gstin, book_voucher_number, book_voucher_date, voucher_type,
          ledger_name, expense_category, place_of_supply, reverse_charge, applicable_tax_rate_pct,
          note_type, other_amount, boe_date, boe_number, invoice_value,
          taxable_value, igst, cgst, sgst, cess, rate, hsn_code, description, itc_eligible, gstin_id
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30)
        RETURNING *`,
        [
          data.client_id, data.financial_year_id, recordReturnPeriod, data.invoice_number, data.invoice_date || null,
          data.supplier_name, data.supplier_gstin, data.book_voucher_number || null, data.book_voucher_date || null,
          data.voucher_type || null, data.ledger_name, data.expense_category, data.place_of_supply,
          data.reverse_charge || null, data.applicable_tax_rate_pct || null, data.note_type || null,
          data.other_amount || 0, data.boe_date || null, data.boe_number || null,
          data.invoice_value || 0, data.taxable_value || 0, data.igst || 0, data.cgst || 0, data.sgst || 0,
          data.cess || 0, data.rate || 0, data.hsn_code, data.description, data.itc_eligible !== false,
          resolvedGstinId,
        ]
      );

    res.status(201).json({
      success: true,
      message: 'Purchase record added.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Add purchase error:', error);
    res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : 'Server error.',
    });
  }
});

// Update purchase record
router.put('/purchases/:id', async (req, res) => {
  try {
    const id = toPositiveInt(req.params.id);
    const data = req.body;
    if (!id) {
      return res.status(400).json({ success: false, message: 'Valid record id is required.' });
    }

    const scoped = await ensureScopedRecordAccess({ req, tableName: 'books_purchases', recordId: id });

    if (data.book_voucher_date === null || data.book_voucher_date === '') {
      return res.status(400).json({ success: false, message: 'Book Voucher Date is required.' });
    }
    const nextReturnPeriod = data.book_voucher_date ? getReturnPeriodFromDate(data.book_voucher_date) : null;
    const result = await pool.query(
      `UPDATE books_purchases SET
        invoice_number = COALESCE($1, invoice_number),
        invoice_date = COALESCE($2, invoice_date),
        return_period = COALESCE($3, return_period),
        supplier_name = COALESCE($4, supplier_name),
        supplier_gstin = COALESCE($5, supplier_gstin),
        book_voucher_number = COALESCE($6, book_voucher_number),
        book_voucher_date = COALESCE($7, book_voucher_date),
        voucher_type = COALESCE($8, voucher_type),
        ledger_name = COALESCE($9, ledger_name),
        expense_category = COALESCE($10, expense_category),
        place_of_supply = COALESCE($11, place_of_supply),
        reverse_charge = COALESCE($12, reverse_charge),
        applicable_tax_rate_pct = COALESCE($13, applicable_tax_rate_pct),
        note_type = COALESCE($14, note_type),
        other_amount = COALESCE($15, other_amount),
        boe_date = COALESCE($16, boe_date),
        boe_number = COALESCE($17, boe_number),
        invoice_value = COALESCE($18, invoice_value),
        taxable_value = COALESCE($19, taxable_value),
        igst = COALESCE($20, igst),
        cgst = COALESCE($21, cgst),
        sgst = COALESCE($22, sgst),
        cess = COALESCE($23, cess),
        rate = COALESCE($24, rate),
        hsn_code = COALESCE($25, hsn_code),
        description = COALESCE($26, description),
        itc_eligible = COALESCE($27, itc_eligible)
      WHERE id = $28 AND client_id = $29 RETURNING *`,
      [
        data.invoice_number, data.invoice_date, nextReturnPeriod, data.supplier_name,
        data.supplier_gstin, data.book_voucher_number, data.book_voucher_date, data.voucher_type,
        data.ledger_name, data.expense_category, data.place_of_supply, data.reverse_charge,
        data.applicable_tax_rate_pct, data.note_type, data.other_amount, data.boe_date, data.boe_number,
        data.invoice_value, data.taxable_value, data.igst, data.cgst, data.sgst, data.cess, data.rate,
        data.hsn_code, data.description, data.itc_eligible, id, scoped.clientId,
      ]
    );
    if (!result.rows.length) {
      return res.status(404).json({ success: false, message: 'Purchase record not found.' });
    }

    res.json({
      success: true,
      message: 'Purchase record updated.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Update purchase error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete purchase record
router.delete('/purchases/:id', async (req, res) => {
  try {
    const id = toPositiveInt(req.params.id);
    if (!id) {
      return res.status(400).json({ success: false, message: 'Valid record id is required.' });
    }

    const scoped = await ensureScopedRecordAccess({ req, tableName: 'books_purchases', recordId: id });
    const deleted = await pool.query('DELETE FROM books_purchases WHERE id = $1 AND client_id = $2', [id, scoped.clientId]);
    if (!deleted.rowCount) {
      return res.status(404).json({ success: false, message: 'Purchase record not found.' });
    }
    res.json({ success: true, message: 'Purchase record deleted.' });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ success: false, message: error.message });
    }
    console.error('Delete purchase error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete all purchases for a client
router.delete('/purchases/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    await pool.query('DELETE FROM books_purchases WHERE client_id = $1', [clientId]);
    res.json({ success: true, message: 'All purchase records deleted.' });
  } catch (error) {
    console.error('Delete all purchases error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete purchases for a specific period
router.delete('/purchases/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;

    let query = 'DELETE FROM books_purchases WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Purchase records for the period deleted.' });
  } catch (error) {
    console.error('Delete purchases by period error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete purchases for a date range (uses book_voucher_date or invoice_date)
router.delete('/purchases/client/:clientId/range', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { start_date, end_date, financialYearId } = req.query;
    if (!start_date || !end_date) {
      return res.status(400).json({ success: false, message: 'start_date and end_date are required' });
    }

    const dateExpr = 'COALESCE(book_voucher_date, invoice_date)';
    let query = `DELETE FROM books_purchases WHERE client_id = $1 AND ${dateExpr} BETWEEN $2 AND $3`;
    const params = [clientId, start_date, end_date];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    await pool.query(query, params);
    res.json({ success: true, message: 'Purchase records for the range deleted.' });
  } catch (error) {
    console.error('Delete purchases by range error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
