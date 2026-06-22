const express = require('express');
const multer = require('multer');
const xlsx = require('xlsx');
const path = require('path');
const fs = require('fs');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const { createFingerprint, safeUnlink } = require('../utils/importUtils');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');
const { loadFinancialYearById, isReturnPeriodInFinancialYear } = require('../utils/financialYearPeriod');
const {
  appendGstinIdScope,
  hasRequestedGstinScope,
  resolveGstinId,
  resolveGstinScope,
} = require('../utils/gstinScope');

const router = express.Router();
router.use(authMiddleware);
router.use(enforceClientAccess());

// E-invoice schema guarantees are handled by centralized startup migrations.

const buildEinvoiceFingerprint = (record, gstinId) => createFingerprint([
  gstinId || '',
  record.document_type || '',
  record.receiver_gstin || '',
  record.invoice_number || record.note_number || '',
  record.invoice_date || record.note_date || '',
  record.taxable_value || 0,
  record.igst || 0,
  record.cgst || 0,
  record.sgst || 0,
  record.cess || 0,
  record.irn || '',
]);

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
  limits: { fileSize: 25 * 1024 * 1024 },
});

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

function einvoiceNoteSignalSql() {
  return `LOWER(CONCAT_WS(' ', note_type, document_type, invoice_type, note_number, invoice_number))`;
}

function einvoiceCreditNoteSql() {
  const signal = einvoiceNoteSignalSql();
  return `(UPPER(COALESCE(note_type, '')) = 'C' OR ${signal} ~ '\\m(credit|cr[ ._-]?note|cn|crn)\\M' OR COALESCE(taxable_value, 0) < 0 OR COALESCE(invoice_value, 0) < 0)`;
}

function einvoiceDebitNoteSql() {
  return `(UPPER(COALESCE(note_type, '')) = 'D' OR ${einvoiceNoteSignalSql()} ~ '\\m(debit|dr[ ._-]?note|dn|dbn)\\M')`;
}

function einvoiceSignedAmountSql(column) {
  const value = `COALESCE(${column}, 0)`;
  return `CASE
      WHEN ${einvoiceDebitNoteSql()} THEN ABS(${value})
      WHEN ${einvoiceCreditNoteSql()} THEN -ABS(${value})
      ELSE ${value}
    END`;
}

const parseDateValue = (value) => {
  if (value === null || value === undefined || value === '') return null;
  // JS Date object from xlsx/csv: treat as local calendar date to avoid TZ rollback
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  // Excel serial -> use xlsx library's correct conversion
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = xlsx.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }
  let s = String(value).trim();
  if (!s) return null;
  if (s.includes(' ')) s = s.split(' ')[0];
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
  const dmmmy = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  if (dmmmy) {
    const [, d, mon, y] = dmmmy;
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const idx = months.indexOf(mon.toLowerCase());
    if (idx >= 0) {
      return `${y}-${String(idx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }
  return null;
};

const normalizeReturnPeriod = (value) => {
  if (!value) return null;
  const s = String(value).trim();
  if (!s) return null;
  if (/^\d{6}$/.test(s)) return s;
  const mmyyyy = s.match(/^(\d{2})[\/\-](\d{4})$/);
  if (mmyyyy) return `${mmyyyy[1]}${mmyyyy[2]}`;
  const mmmyyyy = s.match(/^([A-Za-z]{3})[\/\-](\d{4})$/);
  if (mmmyyyy) {
    const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
    const idx = months.indexOf(mmmyyyy[1].toLowerCase());
    if (idx >= 0) return `${String(idx + 1).padStart(2, '0')}${mmmyyyy[2]}`;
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

const findSheet = (workbook, names) =>
  workbook.SheetNames.find((sheet) =>
    names.some((name) => sheet.toLowerCase() === name.toLowerCase())
  );

const normalizeHeaderKey = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const normalizeSheetKey = (value) => normalizeHeaderKey(value);

const hasCellValue = (value) =>
  value !== null && value !== undefined && String(value).trim() !== '';

const expandSheetRange = (sheet) => {
  const addresses = Object.keys(sheet || {}).filter((key) => !key.startsWith('!'));
  if (!addresses.length) return sheet;

  const decoded = addresses.map((address) => xlsx.utils.decode_cell(address));
  const range = decoded.reduce(
    (acc, cell) => ({
      s: {
        r: Math.min(acc.s.r, cell.r),
        c: Math.min(acc.s.c, cell.c),
      },
      e: {
        r: Math.max(acc.e.r, cell.r),
        c: Math.max(acc.e.c, cell.c),
      },
    }),
    { s: { r: decoded[0].r, c: decoded[0].c }, e: { r: decoded[0].r, c: decoded[0].c } }
  );

  sheet['!ref'] = xlsx.utils.encode_range(range);
  return sheet;
};

const getRowValue = (row, aliases, fallback = '') => {
  const lookup = Object.entries(row).reduce((acc, [key, value]) => {
    const normalized = normalizeHeaderKey(key);
    if (normalized && acc[normalized] === undefined) {
      acc[normalized] = value;
    }
    return acc;
  }, {});

  for (const alias of aliases) {
    if (Object.prototype.hasOwnProperty.call(row, alias) && hasCellValue(row[alias])) {
      return row[alias];
    }
    const normalized = normalizeHeaderKey(alias);
    if (normalized && hasCellValue(lookup[normalized])) {
      return lookup[normalized];
    }
  }
  return fallback;
};

const findHeaderRowIndex = (sheet, aliases, fallback = 3) => {
  const expandedSheet = expandSheetRange(sheet);
  const rows = xlsx.utils.sheet_to_json(expandedSheet, { header: 1, raw: true, defval: '', blankrows: true });
  const wanted = new Set(aliases.map(normalizeHeaderKey).filter(Boolean));
  let best = { index: fallback, hits: 0 };

  rows.slice(0, 20).forEach((row, index) => {
    const hits = row.reduce((count, cell) => count + (wanted.has(normalizeHeaderKey(cell)) ? 1 : 0), 0);
    if (hits > best.hits) {
      best = { index, hits };
    }
  });

  return best.hits >= 2 ? best.index : fallback;
};

const parseSheetRows = (sheet, headerAliases) => {
  const expandedSheet = expandSheetRange(sheet);
  const headerRowIndex = findHeaderRowIndex(expandedSheet, headerAliases);
  return xlsx.utils
    .sheet_to_json(expandedSheet, { range: headerRowIndex, raw: true, defval: '', blankrows: false })
    .filter((row) => Object.values(row).some(hasCellValue));
};

const findSheetByPredicate = (workbook, predicate) =>
  workbook.SheetNames.find((sheet) => {
    const normalized = normalizeSheetKey(sheet);
    if (normalized === 'readme') return false;
    return predicate(normalized, sheet);
  });

const inferInvoiceDocumentType = (supplyType) => {
  const normalized = String(supplyType || '').toUpperCase().replace(/\s/g, '');
  if (normalized.startsWith('EXP')) return 'EXP';
  return 'B2B';
};

const inferCreditDocumentType = (receiverGstin) => (receiverGstin ? 'CDNR' : 'CDNUR');

const extractReadmeInfo = (workbook) => {
  const readmeName = findSheet(workbook, ['Read me', 'Readme', 'README']);
  if (!readmeName) return { gstin: null, taxPeriod: null };
  const rows = xlsx.utils.sheet_to_json(workbook.Sheets[readmeName], { header: 1, defval: '' });
  let gstin = null;
  let taxPeriod = null;
  rows.forEach((row) => {
    const label = String(row[0] || '').toLowerCase().trim();
    if (label === 'gstin') {
      gstin = row[2] || row[1] || row[3] || null;
    }
    if (label === 'tax period' || label === 'period') {
      taxPeriod = row[2] || row[1] || row[3] || null;
    }
  });
  return {
    gstin: gstin ? String(gstin).trim() : null,
    taxPeriod: normalizeReturnPeriod(taxPeriod),
  };
};

const parseEinvoiceWorkbook = (filePath) => {
  // Do NOT use cellDates: true - it creates incorrect Date objects
  const workbook = xlsx.readFile(filePath);
  const { gstin, taxPeriod } = extractReadmeInfo(workbook);

  const records = [];

  const b2bSheetName = findSheet(workbook, ['b2b, sez, de', 'B2B, SEZ, DE', 'B2B']);
  const generatedInvoiceSheetName = findSheetByPredicate(
    workbook,
    (sheet) => sheet.startsWith('invoices') && (sheet.includes('b2b') || sheet.includes('exp'))
  );
  const cdnrSheetName = findSheet(workbook, ['cdnr', 'CDNR']);
  const generatedCdnSheetName = findSheetByPredicate(
    workbook,
    (sheet) => !['cdnr', 'cdnur'].includes(sheet) && (sheet.startsWith('cdn') || sheet.includes('creditdebitnote'))
  );
  const cdnurSheetName = findSheet(workbook, ['cdnur', 'CDNUR']);
  const expSheetName = findSheet(workbook, ['exp', 'EXP']);

  const commonHeaderAliases = [
    'GSTIN/UIN of Recipient',
    'Recipient GSTIN',
    'Invoice number',
    'Invoice Number',
    'Document Number',
    'Invoice date',
    'Invoice Date',
    'Document Date',
    'Note Number',
    'Note Date',
    'IRN',
  ];

  const pushRecord = (record) => {
    if (!record.invoice_number && !record.note_number) return;
    records.push(record);
  };

  const invoiceSheetName = b2bSheetName || generatedInvoiceSheetName;
  if (invoiceSheetName) {
    const rows = parseSheetRows(workbook.Sheets[invoiceSheetName], commonHeaderAliases);
    rows.forEach((row) => {
      const invoiceDate = parseDateValue(getRowValue(row, ['Invoice date', 'Invoice Date', 'Document Date']));
      const supplyType = getRowValue(row, ['Supply Type Code', 'Supply Type']);
      const documentType = inferInvoiceDocumentType(supplyType);
      pushRecord({
        document_type: documentType,
        receiver_gstin: getRowValue(row, ['GSTIN/UIN of Recipient', 'Recipient GSTIN']),
        receiver_name: getRowValue(row, ['Receiver Name', 'Recipient Name']),
        invoice_number: getRowValue(row, ['Invoice number', 'Invoice Number', 'Document Number']),
        invoice_date: invoiceDate,
        invoice_value: parseNumber(getRowValue(row, ['Invoice value', 'Invoice Value', 'Total Invoice Amount( ₹)', 'Total Invoice Amount'])),
        place_of_supply: getRowValue(row, ['Place of Supply']),
        reverse_charge: getRowValue(row, ['Reverse Charge'], null),
        applicable_tax_rate_pct: parseNumber(getRowValue(row, ['Applicable % of Tax Rate']), null),
        invoice_type: getRowValue(row, ['Invoice Type', 'Supply Type Code', 'Supply Type'], null),
        ecommerce_gstin: getRowValue(row, ['E-Commerce GSTIN'], null),
        rate: parseNumber(getRowValue(row, ['Rate']), null),
        taxable_value: parseNumber(getRowValue(row, ['Taxable Value'])),
        igst: parseNumber(getRowValue(row, ['Integrated Tax', 'IGST'])),
        cgst: parseNumber(getRowValue(row, ['Central Tax', 'CGST'])),
        sgst: parseNumber(getRowValue(row, ['State/UT Tax', 'State Tax', 'SGST'])),
        cess: parseNumber(getRowValue(row, ['Cess Amount', 'Cess'])),
        irn: getRowValue(row, ['IRN'], null),
        irn_date: parseDateValue(getRowValue(row, ['IRN date', 'IRN Date'])),
        einvoice_status: getRowValue(row, ['E-invoice status', 'IRN Status'], null),
        gstr1_autopop_date: parseDateValue(getRowValue(row, ['GSTR-1 auto-population/ deletion upon cancellation date'])),
        gstr1_autopop_status: getRowValue(row, ['GSTR-1 auto-population/ deletion status'], null),
        gstr1_autopop_error: getRowValue(row, ['Error in auto-population/ deletion'], null),
        raw_data: row,
        return_period: getReturnPeriodFromDate(invoiceDate) || taxPeriod,
      });
    });
  }

  const registeredCdnSheetName = cdnrSheetName || generatedCdnSheetName;
  if (registeredCdnSheetName) {
    const rows = parseSheetRows(workbook.Sheets[registeredCdnSheetName], commonHeaderAliases);
    rows.forEach((row) => {
      const receiverGstin = getRowValue(row, ['GSTIN/UIN of Recipient', 'Recipient GSTIN']);
      const noteDate = parseDateValue(getRowValue(row, ['Note Date', 'Document Date']));
      const noteNumber = getRowValue(row, ['Note Number', 'Document Number']);
      pushRecord({
        document_type: inferCreditDocumentType(receiverGstin),
        receiver_gstin: receiverGstin,
        receiver_name: getRowValue(row, ['Receiver Name', 'Recipient Name']),
        invoice_number: noteNumber,
        invoice_date: noteDate,
        invoice_value: parseNumber(getRowValue(row, ['Note value', 'Note Value', 'Total Invoice Amount( ₹)', 'Total Invoice Amount'])),
        place_of_supply: getRowValue(row, ['Place of Supply']),
        reverse_charge: getRowValue(row, ['Reverse Charge'], null),
        applicable_tax_rate_pct: parseNumber(getRowValue(row, ['Applicable % of Tax Rate']), null),
        note_number: noteNumber,
        note_date: noteDate,
        note_type: getRowValue(row, ['Note Type', 'Document Type'], null),
        note_supply_type: getRowValue(row, ['Note Supply Type', 'Supply Type Code', 'Supply Type'], null),
        rate: parseNumber(getRowValue(row, ['Rate']), null),
        taxable_value: parseNumber(getRowValue(row, ['Taxable Value'])),
        igst: parseNumber(getRowValue(row, ['Integrated Tax', 'IGST'])),
        cgst: parseNumber(getRowValue(row, ['Central Tax', 'CGST'])),
        sgst: parseNumber(getRowValue(row, ['State/UT Tax', 'State Tax', 'SGST'])),
        cess: parseNumber(getRowValue(row, ['Cess Amount', 'Cess'])),
        irn: getRowValue(row, ['IRN'], null),
        irn_date: parseDateValue(getRowValue(row, ['IRN date', 'IRN Date'])),
        einvoice_status: getRowValue(row, ['E-invoice status', 'IRN Status'], null),
        gstr1_autopop_date: parseDateValue(getRowValue(row, ['GSTR-1 auto-population/ deletion upon cancellation date'])),
        gstr1_autopop_status: getRowValue(row, ['GSTR-1 auto-population/ deletion status'], null),
        gstr1_autopop_error: getRowValue(row, ['Error in auto-population/ deletion'], null),
        raw_data: row,
        return_period: getReturnPeriodFromDate(noteDate) || taxPeriod,
      });
    });
  }

  if (cdnurSheetName) {
    const rows = parseSheetRows(workbook.Sheets[cdnurSheetName], commonHeaderAliases);
    rows.forEach((row) => {
      const noteDate = parseDateValue(getRowValue(row, ['Note Date', 'Document Date']));
      const noteNumber = getRowValue(row, ['Note Number', 'Document Number']);
      pushRecord({
        document_type: 'CDNUR',
        receiver_gstin: null,
        receiver_name: null,
        invoice_number: noteNumber,
        invoice_date: noteDate,
        invoice_value: parseNumber(getRowValue(row, ['Note value', 'Note Value', 'Total Invoice Amount( ₹)', 'Total Invoice Amount'])),
        place_of_supply: getRowValue(row, ['Place of Supply']),
        applicable_tax_rate_pct: parseNumber(getRowValue(row, ['Applicable % of Tax Rate']), null),
        note_number: noteNumber,
        note_date: noteDate,
        note_type: getRowValue(row, ['Note Type', 'Document Type'], null),
        ur_type: getRowValue(row, ['UR Type'], null),
        rate: parseNumber(getRowValue(row, ['Rate']), null),
        taxable_value: parseNumber(getRowValue(row, ['Taxable Value'])),
        igst: parseNumber(getRowValue(row, ['Integrated Tax', 'IGST'])),
        cgst: 0,
        sgst: 0,
        cess: parseNumber(getRowValue(row, ['Cess Amount', 'Cess'])),
        irn: getRowValue(row, ['IRN'], null),
        irn_date: parseDateValue(getRowValue(row, ['IRN date', 'IRN Date'])),
        einvoice_status: getRowValue(row, ['E-invoice status', 'IRN Status'], null),
        gstr1_autopop_date: parseDateValue(getRowValue(row, ['GSTR-1 auto-population/ deletion upon cancellation date'])),
        gstr1_autopop_status: getRowValue(row, ['GSTR-1 auto-population/ deletion status'], null),
        gstr1_autopop_error: getRowValue(row, ['Error in auto-population/ deletion'], null),
        raw_data: row,
        return_period: getReturnPeriodFromDate(noteDate) || taxPeriod,
      });
    });
  }

  if (expSheetName) {
    const rows = parseSheetRows(workbook.Sheets[expSheetName], commonHeaderAliases);
    rows.forEach((row) => {
      const invoiceDate = parseDateValue(getRowValue(row, ['Invoice Date', 'Invoice date', 'Document Date']));
      pushRecord({
        document_type: 'EXP',
        receiver_gstin: null,
        receiver_name: null,
        invoice_number: getRowValue(row, ['Invoice Number', 'Invoice number', 'Document Number']),
        invoice_date: invoiceDate,
        invoice_value: parseNumber(getRowValue(row, ['Invoice value', 'Invoice Value', 'Total Invoice Amount( ₹)', 'Total Invoice Amount'])),
        export_type: getRowValue(row, ['Export Type', 'Supply Type Code', 'Supply Type'], null),
        port_code: getRowValue(row, ['Port Code'], null),
        shipping_bill_number: getRowValue(row, ['Shipping Bill Number'], null),
        shipping_bill_date: parseDateValue(getRowValue(row, ['Shipping Bill Date'])),
        rate: parseNumber(getRowValue(row, ['Rate']), null),
        taxable_value: parseNumber(getRowValue(row, ['Taxable Value'])),
        igst: parseNumber(getRowValue(row, ['Integrated Tax', 'IGST'])),
        cgst: 0,
        sgst: 0,
        cess: parseNumber(getRowValue(row, ['Cess Amount', 'Cess'])),
        irn: getRowValue(row, ['IRN'], null),
        irn_date: parseDateValue(getRowValue(row, ['IRN date', 'IRN Date'])),
        einvoice_status: getRowValue(row, ['E-invoice status', 'IRN Status'], null),
        gstr1_autopop_date: parseDateValue(getRowValue(row, ['GSTR-1 auto-population/ deletion upon cancellation date'])),
        gstr1_autopop_status: getRowValue(row, ['GSTR-1 auto-population/ deletion status'], null),
        gstr1_autopop_error: getRowValue(row, ['Error in auto-population/ deletion'], null),
        raw_data: row,
        return_period: getReturnPeriodFromDate(invoiceDate) || taxPeriod,
      });
    });
  }

  return { records, gstin, taxPeriod };
};

// Get E-invoice data for a client
router.get('/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { returnPeriod, financialYearId, start_date, end_date, document_type, section } = req.query;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });
    const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '0'), 10) || 0;
    const limit = requestedLimit > 0 ? Math.min(1000, requestedLimit) : 0;
    const offset = limit > 0 ? (page - 1) * limit : 0;
    const periodDateExpr = `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`;

    let query = `SELECT * FROM e_invoice_data WHERE client_id = $1`;
    const params = [clientId];

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND ${periodDateExpr} >= $${params.length}::date`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND ${periodDateExpr} <= $${params.length}::date`;
    }

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND (financial_year_id = $${params.length} OR financial_year_id IS NULL)`;
    }

    query = appendGstinIdScope(query, params, gstinScope);

    if (document_type) {
      params.push(document_type);
      query += ` AND document_type = $${params.length}`;
    }
    const normalizedSection = String(section || 'all').trim().toLowerCase();
    if (normalizedSection === 'b2b') {
      query += ` AND COALESCE(UPPER(document_type), UPPER(invoice_type), '') NOT IN ('CDNR', 'CDNUR', 'EXP')`;
    } else if (normalizedSection === 'cdnr' || normalizedSection === 'cdnur' || normalizedSection === 'exp') {
      params.push(normalizedSection.toUpperCase());
      query += ` AND COALESCE(UPPER(document_type), UPPER(invoice_type)) = $${params.length}`;
    }

    query += ` ORDER BY ${periodDateExpr} DESC NULLS LAST`;
    if (limit > 0) {
      params.push(limit);
      params.push(offset);
      query += ` LIMIT $${params.length - 1} OFFSET $${params.length}`;
    }

    let summaryQuery = `SELECT
        document_type,
        COUNT(*) AS count,
        SUM(${einvoiceSignedAmountSql('taxable_value')}) AS total_taxable,
        SUM(${einvoiceSignedAmountSql('igst')}) AS total_igst,
        SUM(${einvoiceSignedAmountSql('cgst')}) AS total_cgst,
        SUM(${einvoiceSignedAmountSql('sgst')}) AS total_sgst,
        SUM(${einvoiceSignedAmountSql('cess')}) AS total_cess
      FROM e_invoice_data
      WHERE client_id = $1`;
    const summaryParams = [clientId];
    if (returnPeriod) {
      summaryParams.push(returnPeriod);
      summaryQuery += ` AND return_period = $${summaryParams.length}`;
    }
    if (start_date) {
      summaryParams.push(start_date);
      summaryQuery += ` AND ${periodDateExpr} >= $${summaryParams.length}::date`;
    }
    if (end_date) {
      summaryParams.push(end_date);
      summaryQuery += ` AND ${periodDateExpr} <= $${summaryParams.length}::date`;
    }
    if (financialYearId) {
      summaryParams.push(financialYearId);
      summaryQuery += ` AND (financial_year_id = $${summaryParams.length} OR financial_year_id IS NULL)`;
    }
    summaryQuery = appendGstinIdScope(summaryQuery, summaryParams, gstinScope);
    summaryQuery += ` GROUP BY document_type ORDER BY document_type`;

    let countQuery = `SELECT COUNT(*)::int AS total FROM e_invoice_data WHERE client_id = $1`;
    const countParams = [clientId];
    if (returnPeriod) {
      countParams.push(returnPeriod);
      countQuery += ` AND return_period = $${countParams.length}`;
    }
    if (start_date) {
      countParams.push(start_date);
      countQuery += ` AND ${periodDateExpr} >= $${countParams.length}::date`;
    }
    if (end_date) {
      countParams.push(end_date);
      countQuery += ` AND ${periodDateExpr} <= $${countParams.length}::date`;
    }
    if (financialYearId) {
      countParams.push(financialYearId);
      countQuery += ` AND (financial_year_id = $${countParams.length} OR financial_year_id IS NULL)`;
    }
    countQuery = appendGstinIdScope(countQuery, countParams, gstinScope);
    if (document_type) {
      countParams.push(document_type);
      countQuery += ` AND document_type = $${countParams.length}`;
    }
    if (normalizedSection === 'b2b') {
      countQuery += ` AND COALESCE(UPPER(document_type), UPPER(invoice_type), '') NOT IN ('CDNR', 'CDNUR', 'EXP')`;
    } else if (normalizedSection === 'cdnr' || normalizedSection === 'cdnur' || normalizedSection === 'exp') {
      countParams.push(normalizedSection.toUpperCase());
      countQuery += ` AND COALESCE(UPPER(document_type), UPPER(invoice_type)) = $${countParams.length}`;
    }

    const [data, summary, countResult] = await Promise.all([
      pool.query(query, params),
      pool.query(summaryQuery, summaryParams),
      pool.query(countQuery, countParams),
    ]);

    const totalRecords = Number(data.rowCount != null && limit === 0 ? data.rowCount : countResult.rows[0]?.total || 0);
    res.json({
      success: true,
      data: {
        records: data.rows,
        summary: summary.rows,
        total: totalRecords,
        pagination: {
          page,
          limit: limit || totalRecords || data.rows.length,
          totalRecords,
          totalPages: limit > 0 ? Math.max(1, Math.ceil(totalRecords / limit)) : 1,
        },
      },
    });
  } catch (error) {
    console.error('Get e-invoice error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import E-invoice Excel file
router.post('/import', upload.single('file'), async (req, res) => {
  let uploadRecord;
  try {
    const { clientId, returnPeriod, financialYearId, gstinId: requestedGstinId } = req.body;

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
      uploadType: 'einvoice',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    const parsed = parseEinvoiceWorkbook(filePath);
    const detectedReturnPeriod = normalizeReturnPeriod(returnPeriod) || parsed.taxPeriod || null;
    const resolvedGstinId = await resolveGstinId(pool, clientId, parsed.gstin, requestedGstinId, req);

    if (!detectedReturnPeriod) {
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: 'Return period is required or should be detectable from file.',
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Return period is required or should be detectable from file.',
      });
    }

    if (!isReturnPeriodInFinancialYear(detectedReturnPeriod, financialYear)) {
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: `Return period ${detectedReturnPeriod} is outside financial year ${financialYear.name}.`,
          returnPeriod: detectedReturnPeriod,
        });
      }
      return res.status(400).json({
        success: false,
        message: `Return period ${detectedReturnPeriod} is outside financial year ${financialYear.name}.`,
      });
    }

    if (hasRequestedGstinScope(req, requestedGstinId) && !resolvedGstinId) {
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: 'Selected GSTIN does not belong to selected client.',
          returnPeriod: detectedReturnPeriod || null,
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Selected GSTIN does not belong to selected client.',
      });
    }

    let importedCount = 0;
    let duplicateCount = 0;
    const errors = [];

    for (let i = 0; i < parsed.records.length; i++) {
      const record = parsed.records[i];
      const recordReturnPeriod = record.return_period || detectedReturnPeriod || null;
      if (!isReturnPeriodInFinancialYear(recordReturnPeriod, financialYear)) {
        errors.push({
          row_number: i + 5,
          field_name: 'Return Period',
          field_value: recordReturnPeriod || '',
          error: `Return period ${recordReturnPeriod || '-'} is outside financial year ${financialYear.name}`,
        });
        continue;
      }
      try {
        const fingerprint = buildEinvoiceFingerprint(record, resolvedGstinId);
        const insertResult = await pool.query(
          `INSERT INTO e_invoice_data (
            client_id, financial_year_id, return_period, document_type,
            receiver_gstin, receiver_name, invoice_number, invoice_date,
            invoice_value, place_of_supply, reverse_charge, applicable_tax_rate_pct,
            invoice_type, ecommerce_gstin, rate, taxable_value,
            igst, cgst, sgst, cess,
            note_number, note_date, note_type, note_supply_type, ur_type, export_type,
            port_code, shipping_bill_number, shipping_bill_date,
            irn, irn_date, einvoice_status,
            gstr1_autopop_date, gstr1_autopop_status, gstr1_autopop_error,
            raw_data, gstin_id, fingerprint
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
            $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30,
            $31, $32, $33, $34, $35, $36, $37, $38
          )
          ON CONFLICT (client_id, financial_year_id, return_period, fingerprint)
          WHERE fingerprint IS NOT NULL
          DO NOTHING
          RETURNING id`,
          [
            clientId, financialYearId, recordReturnPeriod, record.document_type,
            record.receiver_gstin || null, record.receiver_name || null, record.invoice_number || null, record.invoice_date || null,
            record.invoice_value || 0, record.place_of_supply || null, record.reverse_charge || null, record.applicable_tax_rate_pct || null,
            record.invoice_type || null, record.ecommerce_gstin || null, record.rate || null, record.taxable_value || 0,
            record.igst || 0, record.cgst || 0, record.sgst || 0, record.cess || 0,
            record.note_number || null, record.note_date || null, record.note_type || null, record.note_supply_type || null,
            record.ur_type || null, record.export_type || null,
            record.port_code || null, record.shipping_bill_number || null, record.shipping_bill_date || null,
            record.irn || null, record.irn_date || null, record.einvoice_status || null,
            record.gstr1_autopop_date || null, record.gstr1_autopop_status || null, record.gstr1_autopop_error || null,
            JSON.stringify(record.raw_data || record),
            resolvedGstinId,
            fingerprint,
          ]
        );
        if (insertResult.rowCount > 0) importedCount++;
        else duplicateCount++;
      } catch (err) {
        errors.push({
          row_number: i + 5,
          field_name: 'Invoice/Note Number',
          field_value: record.invoice_number || record.note_number,
          error: err.message,
        });
      }
    }

    if (uploadRecord?.id) {
      await recordValidationErrors(uploadRecord.id, errors);
      await finalizeUpload(uploadRecord.id, {
        processed: importedCount + duplicateCount + errors.length,
        success: importedCount,
        failed: errors.length,
        errorMessage: errors[0]?.error || null,
        returnPeriod: detectedReturnPeriod,
      });
    }

    res.json({
      success: true,
      message: `Imported ${importedCount} e-invoice records${duplicateCount ? `, skipped ${duplicateCount} duplicate(s)` : ''}.`,
      data: {
        imported: importedCount,
        duplicates: duplicateCount,
        errors: errors.length,
        errorDetails: errors.slice(0, 10),
        returnPeriod: detectedReturnPeriod,
      },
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
    console.error('Import e-invoice error:', error);
    res.status(500).json({ success: false, message: 'Server error during import.' });
  } finally {
    safeUnlink(req.file?.path);
  }
});

// Delete single record
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const record = await pool.query(
      `SELECT e.id, e.client_id
       FROM e_invoice_data e
       JOIN clients c ON c.id = e.client_id
       JOIN workspace_members wm ON wm.workspace_id = c.workspace_id
       WHERE e.id = $1 AND wm.user_id = $2
       LIMIT 1`,
      [id, req.user.id]
    );
    if (record.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Record not found.' });
    }
    await pool.query('DELETE FROM e_invoice_data WHERE id = $1 AND client_id = $2', [id, record.rows[0].client_id]);
    res.json({ success: true, message: 'Record deleted.' });
  } catch (error) {
    console.error('Delete e-invoice record error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete e-invoice data for a period
router.delete('/client/:clientId/period/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    const { financialYearId } = req.query;
    const gstinScope = await resolveGstinScope(pool, clientId, req, { fallbackToPrimary: false });

    let query = 'DELETE FROM e_invoice_data WHERE client_id = $1 AND return_period = $2';
    const params = [clientId, returnPeriod];

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    query = appendGstinIdScope(query, params, gstinScope);

    const result = await pool.query(query, params);
    res.json({ success: true, message: `Deleted ${result.rowCount} e-invoice records.` });
  } catch (error) {
    console.error('Delete e-invoice error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
module.exports._internals = {
  parseEinvoiceWorkbook,
  parseDateValue,
  extractReadmeInfo,
  expandSheetRange,
  normalizeHeaderKey,
};
