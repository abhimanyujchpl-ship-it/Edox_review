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
const { loadFinancialYearById, isReturnPeriodInFinancialYear } = require('../utils/financialYearPeriod');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

// Column guarantees are now handled by centralized schema migrations during server startup.

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/i;
const SALES_SORT_COLUMNS = new Map([
  ['invoice_number', 'invoice_number'],
  ['invoice_date', 'invoice_date'],
  ['book_date', 'book_date'],
  ['customer_name', 'customer_name'],
  ['customer_gstin', 'customer_gstin'],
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
  if (requestedGstinId) return Number(requestedGstinId) || null;
  const primary = await pool.query(
    `SELECT id FROM client_gstins WHERE client_id = $1 ORDER BY is_primary DESC, created_at LIMIT 1`,
    [clientId]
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
  const cleaned = String(value).replace(/,/g, '').trim();
  const n = parseFloat(cleaned);
  return Number.isFinite(n) ? n : fallback;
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
    vch_type: row['Vch Type'] || row['Voucher Type'] || '',
    voucher_reference: row['Voucher Reference'] || row['Voucher Ref'] || '',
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
    book_voucher_number: row['Book Voucher Number'] || row['Book Voucher No'] || row['Voucher Number'] || row['Voucher No'] || '',
    book_voucher_date: parseDateValue(
      row['Book Voucher Date'] ||
      row['Voucher Date'] ||
      row['Book Date'] ||
      row['Posting Date'] ||
      ''
    ),
    voucher_type: row['Voucher Type'] || row['Vch Type'] || row['Vch'] || '',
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
    whereClauses.push(
      `(invoice_number ILIKE $${params.push(like)} OR ${partyField} ILIKE $${params.length} OR ${gstinField} ILIKE $${params.length})`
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

function booksSelectFields(moduleKey, gstinField, dateExpr) {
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

  const summarySql = `
    SELECT
      COUNT(*)::int AS total_invoices,
      COALESCE(SUM(taxable_value), 0) AS total_taxable,
      COALESCE(SUM(igst), 0) AS total_igst,
      COALESCE(SUM(cgst), 0) AS total_cgst,
      COALESCE(SUM(sgst), 0) AS total_sgst,
      COALESCE(SUM(cess), 0) AS total_cess,
      COALESCE(SUM(invoice_value), 0) AS total_value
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

// ============= SALES ROUTES =============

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

    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(dataset.records || [], 'books_sales');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = rowsToCsv(dataset.records || []);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return res.send(csv);
  } catch (error) {
    console.error('Export sales error:', error);
    return res.status(500).json({ success: false, message: 'Server error during export.' });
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
    res.status(500).json({ success: false, message: 'Server error during import.' });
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
          data.gstin_id || data.gstinId || null,
        ]
      );

    res.status(201).json({
      success: true,
      message: 'Sales record added.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Add sales error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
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
    res.status(500).json({ success: false, message: 'Server error during import.' });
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

    if (format === 'xlsx') {
      const buffer = rowsToXlsxBuffer(dataset.records || [], 'books_purchases');
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      return res.send(buffer);
    }

    const csv = rowsToCsv(dataset.records || []);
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
          data.gstin_id || data.gstinId || null,
        ]
      );

    res.status(201).json({
      success: true,
      message: 'Purchase record added.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Add purchase error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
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
