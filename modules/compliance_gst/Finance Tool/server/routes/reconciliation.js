const express = require('express');
const router = express.Router();
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { enforceClientAccess } = require('../middleware/clientAccess');
const {
  buildEffectiveGstr1Rows,
  filterEffectiveGstr1Rows,
} = require('../utils/gstr1Amendments');
const {
  compareSalesGstr1Invoices,
  inferGstr1Section,
  inferBooksSection,
  classifySalesGstr1Pair,
  classifyMissingBooksSales,
  classifyMissingGstr1,
  duplicateGroups,
  classifyDuplicateReview,
} = require('../utils/salesGstr1Classification');
const {
  comparePurchaseItcInvoices,
  classifyPurchaseItcPair,
  classifyMissingBooksPurchase,
  classifyMissingGstr2b,
  duplicateGroups: duplicatePurchaseGroups,
  classifyDuplicatePurchaseReview,
  isGstr2bItcAvailable,
  isBooksItcClaimed,
} = require('../utils/purchaseItcClassification');

// Apply auth middleware to all routes
router.use(authMiddleware);
router.use(enforceClientAccess());

const appendPeriodFilters = (
  query,
  params,
  returnPeriod,
  startDate,
  endDate,
  prefix = '',
  dateExprOverride = ''
) => {
  const col = prefix ? `${prefix}.return_period` : 'return_period';
  const dateExpr = dateExprOverride || `to_date(${col}, 'MMYYYY')`;
  let nextQuery = query;
  if (returnPeriod) {
    params.push(returnPeriod);
    nextQuery += ` AND ${col} = $${params.length}`;
  }
  if (startDate) {
    params.push(startDate);
    nextQuery += ` AND ${dateExpr} >= $${params.length}::date`;
  }
  if (endDate) {
    params.push(endDate);
    nextQuery += ` AND ${dateExpr} <= $${params.length}::date`;
  }
  return nextQuery;
};

const parsePositiveInt = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
};

const normalizeSelectedGstin = (value) => {
  const raw = String(value || '').trim().toUpperCase();
  return /^[0-9A-Z]{15}$/.test(raw) ? raw : '';
};

const resolveSelectedGstinScope = async (req, clientId) => {
  const explicitGstinId = parsePositiveInt(req.query.gstin_id || req.query.gstinId);
  if (explicitGstinId) {
    const result = await pool.query(
      `SELECT id, gstin FROM client_gstins WHERE id = $1 AND client_id = $2 LIMIT 1`,
      [explicitGstinId, clientId]
    );
    if (result.rows[0]) {
      return {
        gstinId: Number(result.rows[0].id),
        gstin: normalizeSelectedGstin(result.rows[0].gstin),
      };
    }
  }

  const selectedGstin = normalizeSelectedGstin(
    req.query.gstin ||
    req.query.selectedGstin ||
    req.query.selected_gstin ||
    req.headers['x-selected-gstin'] ||
    req.headers['x-company-gstin'] ||
    req.platformContext?.selectedGstin
  );
  if (!selectedGstin) return { gstinId: null, gstin: '', requested: Boolean(explicitGstinId) };

  const result = await pool.query(
    `SELECT id, gstin FROM client_gstins WHERE client_id = $1 AND UPPER(gstin) = $2 LIMIT 1`,
    [clientId, selectedGstin]
  );
  if (!result.rows[0]) return { gstinId: null, gstin: selectedGstin, requested: true };
  return {
    gstinId: Number(result.rows[0].id),
    gstin: normalizeSelectedGstin(result.rows[0].gstin),
    requested: true,
  };
};

const appendGstinScope = (query, params, gstinScope, prefix = '') => {
  if (!gstinScope?.gstinId) {
    return gstinScope?.requested ? `${query} AND 1 = 0` : query;
  }
  params.push(gstinScope.gstinId);
  const column = prefix ? `${prefix}.gstin_id` : 'gstin_id';
  return `${query} AND ${column} = $${params.length}`;
};

const isB2cSalesSection = (section) => section === 'B2C' || section === 'B2CL';

const isRegularGstr1SalesRow = (row) => !isB2cSalesSection(inferGstr1Section(row));

const isRegularBooksSalesRow = (row) => !isB2cSalesSection(inferBooksSection(row));

const E_INVOICE_APPLICABLE_DOCUMENT_TYPES = new Set(['B2B', 'CDNR']);
const E_INVOICE_GENERATION_WINDOW_DAYS = 30;
const E_INVOICE_EXPIRING_SOON_DAYS = 5;

const normalizeEinvoiceDocumentType = (value) => String(value || '').trim().toUpperCase();

const isEinvoiceApplicableDocument = (row) => {
  const documentType = normalizeEinvoiceDocumentType(row.document_type || row.invoice_type);
  return E_INVOICE_APPLICABLE_DOCUMENT_TYPES.has(documentType);
};

const countBy = (rows, keyFn) => rows.reduce((acc, row) => {
  const key = keyFn(row) || 'unknown';
  acc[key] = (acc[key] || 0) + 1;
  return acc;
}, {});

const isValidGstinFormat = (value) => /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(normalizeGstin(value));

const parseAmount = (value) => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (value === null || value === undefined || value === '') return 0;
  let text = String(value).trim();
  if (!text) return 0;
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
  const parsed = parseFloat(text);
  if (!Number.isFinite(parsed)) return 0;
  return negative ? -Math.abs(parsed) : parsed;
};

const noteSignal = (row = {}) => [
  row.note_type,
  row.document_type,
  row.invoice_type,
  row.vch_type,
  row.voucher_reference,
  row.invoice_number,
].map((value) => String(value || '').toLowerCase()).join(' ');

const hasDebitNoteSignal = (row = {}) => /\b(debit|dr[ ._-]?note|dn|dbn)\b/.test(noteSignal(row));

const hasCreditNoteSignal = (row = {}) => {
  if (hasDebitNoteSignal(row)) return false;
  const signal = noteSignal(row);
  return /\b(credit|cr[ ._-]?note|cn|crn)\b/.test(signal)
    || parseAmount(row.taxable_value) < 0
    || parseAmount(row.invoice_value) < 0;
};

const isCreditOrDebitNote = (row = {}) => hasCreditNoteSignal(row)
  || hasDebitNoteSignal(row)
  || ['CDNR', 'CDNUR'].includes(normalizeEinvoiceDocumentType(row.document_type || row.invoice_type));

const signedAmount = (row = {}, field) => {
  const value = parseAmount(row[field]);
  if (hasDebitNoteSignal(row)) return Math.abs(value);
  if (hasCreditNoteSignal(row)) return -Math.abs(value);
  return value;
};

const signedTaxTotal = (row = {}) =>
  signedAmount(row, 'igst') + signedAmount(row, 'cgst') + signedAmount(row, 'sgst') + signedAmount(row, 'cess');

const sumSignedAmount = (rows = [], field) => rows.reduce((sum, item) => sum + signedAmount(item, field), 0);
const sumSignedTaxTotal = (rows = []) => rows.reduce((sum, item) => sum + signedTaxTotal(item), 0);

const classifyBooksEinvoiceDocumentType = (row) => {
  const invoiceType = String(row.invoice_type || '').trim().toUpperCase();
  const noteType = String(row.note_type || '').trim().toUpperCase();
  if (invoiceType.includes('EXPORT') || invoiceType === 'EXP' || invoiceType === 'EXPWP' || invoiceType === 'EXPWOP') {
    return 'EXP';
  }
  if (noteType.includes('CREDIT') || noteType.includes('DEBIT')) {
    return normalizeGstin(row.customer_gstin) ? 'CDNR' : 'CDNUR';
  }
  return normalizeGstin(row.customer_gstin) ? 'B2B' : 'B2C';
};

const getBooksEinvoiceExclusion = (row) => {
  const invoiceType = String(row.invoice_type || '').trim().toUpperCase();
  const documentType = classifyBooksEinvoiceDocumentType(row);
  const booksSection = inferBooksSection(row);
  const totalTax = parseAmount(row.igst) + parseAmount(row.cgst) + parseAmount(row.sgst) + parseAmount(row.cess);
  const taxableValue = parseAmount(row.taxable_value);
  const explicitB2b = invoiceType.includes('B2B') || documentType === 'CDNR';

  if (row.is_ignored === true || String(row.is_ignored || '').toLowerCase() === 'true') {
    return {
      action_bucket: 'einvoice_excluded_ignored',
      action_label: 'Ignored in Books',
      exclusion_reason: 'Books row is marked ignored',
      exception_code: 'IGNORED',
    };
  }
  if (documentType === 'EXP') {
    return {
      action_bucket: 'einvoice_excluded_export',
      action_label: 'Export row excluded',
      exclusion_reason: 'Export transactions are outside this B2B E-Invoice vs Sales queue',
      exception_code: 'EXPORT',
    };
  }
  if (!normalizeGstin(row.customer_gstin)) {
    if (explicitB2b) {
      return {
        action_bucket: 'einvoice_gstin_missing',
        action_label: 'GSTIN missing',
        exclusion_reason: 'B2B transaction is missing customer GSTIN',
        exception_code: 'GSTIN_MISSING',
      };
    }
    return {
      action_bucket: 'einvoice_excluded_b2c',
      action_label: 'B2C not required',
      exclusion_reason: 'B2C sales and B2C credit/debit notes do not require E-Invoice',
      exception_code: 'B2C',
    };
  }
  if (isB2cSalesSection(booksSection) || documentType === 'B2C' || documentType === 'CDNUR') {
    return {
      action_bucket: 'einvoice_excluded_b2c',
      action_label: 'B2C not required',
      exclusion_reason: 'B2C sales and B2C credit/debit notes do not require E-Invoice',
      exception_code: 'B2C',
    };
  }
  if (!E_INVOICE_APPLICABLE_DOCUMENT_TYPES.has(documentType)) {
    return {
      action_bucket: 'einvoice_invalid_b2b_data',
      action_label: 'Invalid document type',
      exclusion_reason: `Document type ${documentType || '-'} is not part of the B2B E-Invoice reconciliation queue`,
      exception_code: 'INVALID_DOCUMENT_TYPE',
    };
  }
  if (Math.abs(taxableValue) <= 0.005 && Math.abs(totalTax) <= 0.005) {
    return {
      action_bucket: 'einvoice_invalid_b2b_data',
      action_label: 'Non-taxable row',
      exclusion_reason: 'Taxable value and tax breakup are both zero',
      exception_code: 'NON_TAXABLE',
    };
  }
  return null;
};

const isBooksEinvoiceCandidate = (row) => !getBooksEinvoiceExclusion(row);

const buildEinvoiceMatchKey = (row) => [
  normalizeEinvoiceDocumentType(row.document_type || row.invoice_type),
  normalizeGstin(row.receiver_gstin),
  normalizeInvoiceNumber(row.invoice_number || row.note_number),
].join('_');

const buildBooksEinvoiceMatchKey = (row) => [
  classifyBooksEinvoiceDocumentType(row),
  normalizeGstin(row.customer_gstin),
  normalizeInvoiceNumber(row.invoice_number),
].join('_');

const parseDateOnlyUtc = (value) => {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate());
};

const daysBetweenDates = (fromValue, toValue = new Date()) => {
  const from = parseDateOnlyUtc(fromValue);
  const to = parseDateOnlyUtc(toValue);
  if (from === null || to === null) return null;
  return Math.floor((to - from) / (24 * 60 * 60 * 1000));
};

const validateBooksForEinvoiceGeneration = (booksItem) => {
  const documentType = classifyBooksEinvoiceDocumentType(booksItem);
  const totalTax = parseAmount(booksItem.igst) + parseAmount(booksItem.cgst) + parseAmount(booksItem.sgst) + parseAmount(booksItem.cess);
  const taxableValue = parseAmount(booksItem.taxable_value);
  const invoiceValue = parseAmount(booksItem.invoice_value);
  const errors = [];

  if (!E_INVOICE_APPLICABLE_DOCUMENT_TYPES.has(documentType)) {
    errors.push({ code: 'INVALID_DOCUMENT_TYPE', message: 'Document type is not valid for B2B E-Invoice creation.' });
  }
  if (!normalizeInvoiceNumber(booksItem.invoice_number)) {
    errors.push({ code: 'INVOICE_NUMBER_MISSING', message: 'Invoice number is missing.' });
  }
  if (!normalizeGstin(booksItem.customer_gstin)) {
    errors.push({ code: 'GSTIN_MISSING', message: 'Customer GSTIN is missing.' });
  } else if (!isValidGstinFormat(booksItem.customer_gstin)) {
    errors.push({ code: 'GSTIN_INVALID', message: 'Customer GSTIN format is invalid.' });
  }
  if (!booksItem.invoice_date && !booksItem.book_date) {
    errors.push({ code: 'INVOICE_DATE_MISSING', message: 'Invoice date is missing.' });
  }
  if (Math.abs(invoiceValue) <= 0.005) {
    errors.push({ code: 'INVOICE_VALUE_MISSING', message: 'Invoice value must be non-zero.' });
  }
  if (Math.abs(taxableValue) <= 0.005 && Math.abs(totalTax) <= 0.005) {
    errors.push({ code: 'TAX_BREAKUP_MISSING', message: 'Taxable value or tax breakup is required.' });
  }
  if (!String(booksItem.place_of_supply || '').trim()) {
    errors.push({ code: 'PLACE_OF_SUPPLY_MISSING', message: 'Place of supply is missing.' });
  }
  if (!String(booksItem.hsn_code || booksItem.description || '').trim()) {
    errors.push({ code: 'ITEM_DETAILS_MISSING', message: 'HSN or item description is missing.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    document_type: documentType,
  };
};

const getEinvoiceGenerationStatus = (booksItem) => {
  const validation = validateBooksForEinvoiceGeneration(booksItem);
  const gstinMissing = validation.errors.find((error) => error.code === 'GSTIN_MISSING' || error.code === 'GSTIN_INVALID');
  if (gstinMissing) {
    return {
      action_bucket: 'einvoice_gstin_missing',
      action_label: gstinMissing.code === 'GSTIN_INVALID' ? 'GSTIN invalid' : 'GSTIN missing',
      validation_errors: validation.errors,
      reason_codes: validation.errors.map((error) => error.code),
      days_since_invoice: null,
      days_remaining: null,
    };
  }
  const dateMissing = validation.errors.find((error) => error.code === 'INVOICE_DATE_MISSING');
  if (dateMissing) {
    return {
      action_bucket: 'einvoice_date_missing',
      action_label: 'Invoice date missing',
      validation_errors: validation.errors,
      reason_codes: validation.errors.map((error) => error.code),
      days_since_invoice: null,
      days_remaining: null,
    };
  }
  if (!validation.valid) {
    return {
      action_bucket: 'einvoice_invalid_b2b_data',
      action_label: 'Invalid B2B data',
      validation_errors: validation.errors,
      reason_codes: validation.errors.map((error) => error.code),
      days_since_invoice: null,
      days_remaining: null,
    };
  }

  const sourceDate = booksItem.invoice_date || booksItem.book_date;
  const daysSinceInvoice = daysBetweenDates(sourceDate);
  if (daysSinceInvoice === null) {
    return {
      action_bucket: 'einvoice_date_missing',
      action_label: 'Invoice date missing',
      days_since_invoice: null,
      days_remaining: null,
    };
  }
  if (daysSinceInvoice <= E_INVOICE_GENERATION_WINDOW_DAYS) {
    const normalizedDaysSince = Math.max(0, daysSinceInvoice);
    const daysRemaining = Math.max(0, E_INVOICE_GENERATION_WINDOW_DAYS - normalizedDaysSince);
    if (daysRemaining <= E_INVOICE_EXPIRING_SOON_DAYS) {
      return {
        action_bucket: 'einvoice_expiring_soon',
        action_label: 'Expiring soon - create E-Invoice',
        validation_errors: [],
        reason_codes: [],
        days_since_invoice: normalizedDaysSince,
        days_remaining: daysRemaining,
      };
    }
    return {
      action_bucket: 'can_create_einvoice',
      action_label: 'You can create E-Invoice',
      validation_errors: [],
      reason_codes: [],
      days_since_invoice: normalizedDaysSince,
      days_remaining: daysRemaining,
    };
  }
  return {
    action_bucket: 'einvoice_creation_expired',
    action_label: 'Invoice creation not possible',
    validation_errors: [],
    reason_codes: [],
    days_since_invoice: daysSinceInvoice,
    days_remaining: 0,
  };
};

const getEinvoiceIrnStatus = (row) => {
  const statusText = [
    row.einvoice_status,
    row.irn_status,
    row.gstr1_autopop_status,
  ].map((value) => String(value || '').trim().toUpperCase()).filter(Boolean).join(' ');
  if (statusText.includes('CANCEL')) return 'cancelled';
  if (statusText.includes('FAIL') || statusText.includes('ERROR') || statusText.includes('REJECT')) return 'failed';
  if (statusText.includes('PENDING') || statusText.includes('PROCESS')) return 'pending';
  if (String(row.irn || '').trim()) return 'generated';
  return 'not_generated';
};

const getEinvoiceStatusLabel = (status) => ({
  generated: 'Generated',
  cancelled: 'Cancelled',
  pending: 'Pending',
  failed: 'Failed',
  not_generated: 'Not Generated',
}[status] || 'Unknown');

const buildDuplicateWarnings = (einvoiceRows, booksRows) => {
  const warnings = [];
  const addGroups = (source, duplicateType, groups) => {
    groups.forEach(([key, rows]) => {
      if (!key || rows.length <= 1) return;
      warnings.push({
        source,
        duplicate_type: duplicateType,
        duplicate_key: key,
        count: rows.length,
        action_bucket: 'duplicate_warning',
        action_label: duplicateType === 'IRN' ? 'Duplicate IRN' : 'Duplicate invoice/GSTIN',
        records: rows.map((row) => ({
          id: row.id,
          invoice_number: row.invoice_number || row.note_number || '',
          invoice_date: row.invoice_date || row.note_date || '',
          gstin: row.receiver_gstin || row.customer_gstin || '',
          irn: row.irn || '',
        })),
      });
    });
  };

  const groupRows = (rows, keyFn) => {
    const map = new Map();
    rows.forEach((row) => {
      const key = keyFn(row);
      if (!key) return;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(row);
    });
    return Array.from(map.entries());
  };

  addGroups('einvoice', 'IRN', groupRows(einvoiceRows, (row) => String(row.irn || '').trim().toUpperCase()));
  addGroups('einvoice', 'Invoice/GSTIN', groupRows(einvoiceRows, (row) =>
    normalizeInvoiceNumber(row.invoice_number || row.note_number) ? buildEinvoiceMatchKey(row) : ''
  ));
  addGroups('books', 'Invoice/GSTIN', groupRows(booksRows, (row) =>
    normalizeInvoiceNumber(row.invoice_number) ? buildBooksEinvoiceMatchKey(row) : ''
  ));
  return warnings;
};

const GST_STATE_CODE_TO_NAME = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '96': 'Foreign Country',
  '97': 'Other Territory',
};

const normalizeGstStateText = (value) =>
  String(value || '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/\([^)]*\)/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();

const GST_STATE_NAME_TO_CODE = Object.entries(GST_STATE_CODE_TO_NAME).reduce((acc, [code, name]) => {
  acc[normalizeGstStateText(name)] = code;
  return acc;
}, {});

const normalizeGstStateCode = (value) => {
  const text = String(value || '').trim();
  if (!text) return null;
  const codeMatch = text.match(/^(\d{1,2})(?:\s*[-\u2013]\s*.*)?$/);
  if (codeMatch) {
    const code = codeMatch[1].padStart(2, '0');
    if (GST_STATE_CODE_TO_NAME[code]) return code;
  }
  const normalized = normalizeGstStateText(text.replace(/^\d{1,2}\s*[-\u2013]\s*/, ''));
  return GST_STATE_NAME_TO_CODE[normalized] || null;
};

const formatGstPlaceOfSupply = (value) => {
  const text = String(value || '').trim();
  const code = normalizeGstStateCode(text);
  if (code) return `${code} - ${GST_STATE_CODE_TO_NAME[code]}`;
  return text || '-';
};

const gstPlaceOfSupplyKey = (value) => {
  const code = normalizeGstStateCode(value);
  if (code) return `state:${code}`;
  const text = normalizeGstStateText(value);
  return text ? `text:${text}` : 'blank';
};

const toAmount = (value) => {
  const parsed = parseFloat(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const totalTax = (row) =>
  toAmount(row.igst) + toAmount(row.cgst) + toAmount(row.sgst) + toAmount(row.cess);

const isB2cTaggedBucketMatched = (bucket) =>
  Math.abs(bucket.gstr1.taxable_value - bucket.books.taxable_value) < 1 &&
  Math.abs(bucket.gstr1.igst - bucket.books.igst) < 1 &&
  Math.abs(bucket.gstr1.cgst - bucket.books.cgst) < 1 &&
  Math.abs(bucket.gstr1.sgst - bucket.books.sgst) < 1 &&
  Math.abs(bucket.gstr1.cess - bucket.books.cess) < 1;

const addB2cAggregateSide = (side, row, prefix) => {
  side.taxable_value += toAmount(row[`${prefix}_taxable_value`]);
  side.igst += toAmount(row[`${prefix}_igst`]);
  side.cgst += toAmount(row[`${prefix}_cgst`]);
  side.sgst += toAmount(row[`${prefix}_sgst`]);
  side.cess += toAmount(row[`${prefix}_cess`]);
};

const buildSalesB2cTaggedMatches = async ({ clientId, financialYearId, returnPeriod, startDate, endDate, gstinScope }) => {
  const params = [clientId, financialYearId];
  let query = `SELECT
      t.id as tag_id,
      t.match_type,
      g.id as gstr1_id,
      g.invoice_type as gstr1_invoice_type,
      g.return_period as gstr1_return_period,
      g.invoice_number as gstr1_invoice_number,
      g.invoice_date as gstr1_invoice_date,
      g.receiver_name as gstr1_receiver_name,
      g.receiver_gstin as gstr1_receiver_gstin,
      g.place_of_supply as gstr1_place_of_supply,
      g.taxable_value as gstr1_taxable_value,
      g.igst as gstr1_igst,
      g.cgst as gstr1_cgst,
      g.sgst as gstr1_sgst,
      g.cess as gstr1_cess,
      g.invoice_value as gstr1_invoice_value,
      g.rate as gstr1_rate,
      b.id as books_sales_id,
      b.invoice_type as books_invoice_type,
      b.return_period as books_return_period,
      b.invoice_number as books_invoice_number,
      b.invoice_date as books_invoice_date,
      b.book_date as books_book_date,
      b.customer_name as books_customer_name,
      b.customer_gstin as books_customer_gstin,
      b.place_of_supply as books_place_of_supply,
      b.taxable_value as books_taxable_value,
      b.igst as books_igst,
      b.cgst as books_cgst,
      b.sgst as books_sgst,
      b.cess as books_cess,
      b.invoice_value as books_invoice_value,
      b.rate as books_rate
    FROM gstr1_books_tags t
    JOIN gstr1_data g ON t.gstr1_id = g.id
    JOIN books_sales b ON t.books_sales_id = b.id
    WHERE t.client_id = $1
      AND t.financial_year_id = $2
      AND t.is_confirmed = true
      AND (
        g.invoice_type IN ('B2CS', 'B2CL')
        OR UPPER(COALESCE(b.invoice_type, '')) LIKE 'B2C%'
        OR NULLIF(TRIM(COALESCE(b.customer_gstin, '')), '') IS NULL
        OR UPPER(TRIM(COALESCE(b.customer_gstin, ''))) IN ('NA', 'B2C', 'URP', 'UNREGISTERED')
      )`;
  query = appendGstinScope(query, params, gstinScope, 'g');
  query = appendGstinScope(query, params, gstinScope, 'b');
  query = appendPeriodFilters(
    query,
    params,
    returnPeriod,
    startDate,
    endDate,
    'g',
    `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
  );

  const result = await pool.query(query, params);
  const buckets = new Map();
  const getBucket = (rawPos) => {
    const key = gstPlaceOfSupplyKey(rawPos);
    if (!buckets.has(key)) {
      const posLabel = formatGstPlaceOfSupply(rawPos);
      buckets.set(key, {
        pos: rawPos || '',
        posLabel,
        tagIds: [],
        matchTypes: new Set(),
        gstr1Ids: new Set(),
        booksIds: new Set(),
        gstr1: {
          taxable_value: 0,
          igst: 0,
          cgst: 0,
          sgst: 0,
          cess: 0,
          transactions: [],
        },
        books: {
          taxable_value: 0,
          igst: 0,
          cgst: 0,
          sgst: 0,
          cess: 0,
          transactions: [],
        },
      });
    }
    return buckets.get(key);
  };

  result.rows.forEach((row) => {
    const rawPos = row.gstr1_place_of_supply || row.books_place_of_supply || '';
    const bucket = getBucket(rawPos);
    bucket.tagIds.push(row.tag_id);
    bucket.matchTypes.add(row.match_type || 'manual');

    if (!bucket.gstr1Ids.has(row.gstr1_id)) {
      bucket.gstr1Ids.add(row.gstr1_id);
      addB2cAggregateSide(bucket.gstr1, row, 'gstr1');
      bucket.gstr1.transactions.push({
        id: row.gstr1_id,
        invoice_type: row.gstr1_invoice_type,
        return_period: row.gstr1_return_period,
        invoice_number: row.gstr1_invoice_number,
        invoice_date: row.gstr1_invoice_date,
        receiver_name: row.gstr1_receiver_name,
        receiver_gstin: row.gstr1_receiver_gstin,
        place_of_supply: row.gstr1_place_of_supply,
        taxable_value: row.gstr1_taxable_value,
        igst: row.gstr1_igst,
        cgst: row.gstr1_cgst,
        sgst: row.gstr1_sgst,
        cess: row.gstr1_cess,
        invoice_value: row.gstr1_invoice_value,
        rate: row.gstr1_rate,
      });
    }

    if (!bucket.booksIds.has(row.books_sales_id)) {
      bucket.booksIds.add(row.books_sales_id);
      addB2cAggregateSide(bucket.books, row, 'books');
      bucket.books.transactions.push({
        id: row.books_sales_id,
        invoice_type: row.books_invoice_type,
        return_period: row.books_return_period,
        invoice_number: row.books_invoice_number,
        invoice_date: row.books_invoice_date,
        book_date: row.books_book_date,
        customer_name: row.books_customer_name,
        customer_gstin: row.books_customer_gstin,
        place_of_supply: row.books_place_of_supply,
        taxable_value: row.books_taxable_value,
        igst: row.books_igst,
        cgst: row.books_cgst,
        sgst: row.books_sgst,
        cess: row.books_cess,
        invoice_value: row.books_invoice_value,
        rate: row.books_rate,
      });
    }
  });

  return Array.from(buckets.values())
    .filter(isB2cTaggedBucketMatched)
    .map((bucket) => {
      const gstr1Tax = totalTax(bucket.gstr1);
      const booksTax = totalTax(bucket.books);
      const gstr1Count = bucket.gstr1Ids.size;
      const booksCount = bucket.booksIds.size;
      return {
        gstr1: {
          id: Array.from(bucket.gstr1Ids).join(','),
          invoice_number: `B2C ${bucket.posLabel}`,
          invoice_type: 'B2C Tagged',
          place_of_supply: bucket.posLabel,
          receiver_name: `${gstr1Count} GSTR-1 row(s)`,
          taxable_value: bucket.gstr1.taxable_value,
          igst: bucket.gstr1.igst,
          cgst: bucket.gstr1.cgst,
          sgst: bucket.gstr1.sgst,
          cess: bucket.gstr1.cess,
          invoice_value: bucket.gstr1.taxable_value + gstr1Tax,
          _transactions: bucket.gstr1.transactions,
        },
        books: {
          id: Array.from(bucket.booksIds).join(','),
          invoice_number: `B2C ${bucket.posLabel}`,
          invoice_type: 'B2C Tagged',
          place_of_supply: bucket.posLabel,
          customer_name: `${booksCount} Books row(s)`,
          taxable_value: bucket.books.taxable_value,
          igst: bucket.books.igst,
          cgst: bucket.books.cgst,
          sgst: bucket.books.sgst,
          cess: bucket.books.cess,
          invoice_value: bucket.books.taxable_value + booksTax,
          _books_details: bucket.books.transactions,
        },
        source_scope: 'b2c',
        match_by: bucket.posLabel,
        tag_type: Array.from(bucket.matchTypes).join(', '),
        tagged_count: bucket.tagIds.length,
        gstr1_count: gstr1Count,
        books_count: booksCount,
        differences: [],
        tag_status: 'tagged',
        reconciliation_status: 'matched',
        action_bucket: 'matched',
        action_label: 'B2C Tagged Matched',
        reason_codes: [],
        action_severity: 'success',
        requires_action: false,
      };
    });
};

// ============================================
// SALES RECONCILIATION (GSTR-1 vs Books Sales)
// ============================================

/**
 * GET /api/reconciliation/sales/:clientId
 * Perform sales reconciliation between GSTR-1 and Books Sales
 */
router.get('/sales/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year is required',
      });
    }

    const gstinScope = await resolveSelectedGstinScope(req, clientId);

    // Build all queries
    let gstr1Query = `SELECT id, invoice_number, invoice_date, return_period, receiver_gstin, receiver_name, party_gstin, place_of_supply,
               invoice_type, taxable_value, COALESCE(tax_rate, rate) as tax_rate, igst, cgst, sgst, cess, invoice_value,
               filing_date, created_at, supplier_gstin, raw_data
       FROM gstr1_data
       WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr1Params = [clientId, financialYearId];
    gstr1Query = appendGstinScope(gstr1Query, gstr1Params, gstinScope);
    gstr1Query += ` ORDER BY invoice_number`;

    let booksQuery = `SELECT id, invoice_number, invoice_date, book_date, return_period, customer_gstin, place_of_supply,
               taxable_value, COALESCE(tax_rate, rate) as tax_rate, igst, cgst, sgst, cess, invoice_value,
               customer_name, invoice_type, note_type
       FROM books_sales
       WHERE client_id = $1 AND financial_year_id = $2
         AND COALESCE(is_ignored, false) = false`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendGstinScope(booksQuery, booksParams, gstinScope);
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    booksQuery += ` ORDER BY invoice_number`;

    let tagsQuery = `
      SELECT t.gstr1_id, t.books_sales_id, t.match_type
      FROM gstr1_books_tags t
      JOIN gstr1_data g ON g.id = t.gstr1_id
      JOIN books_sales b ON b.id = t.books_sales_id
      WHERE t.client_id = $1 AND t.financial_year_id = $2 AND t.is_confirmed = true
    `;
    const tagsParams = [clientId, financialYearId];
    tagsQuery = appendGstinScope(tagsQuery, tagsParams, gstinScope, 'g');
    tagsQuery = appendGstinScope(tagsQuery, tagsParams, gstinScope, 'b');
    tagsQuery = appendPeriodFilters(
      tagsQuery,
      tagsParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );

    // Run all 3 queries in parallel for better performance
    const [gstr1Result, booksResult, tagsResult] = await Promise.all([
      pool.query(gstr1Query, gstr1Params),
      pool.query(booksQuery, booksParams),
      pool.query(tagsQuery, tagsParams)
    ]);

    const gstr1Data = filterEffectiveGstr1Rows(
      buildEffectiveGstr1Rows(gstr1Result.rows),
      { returnPeriod, startDate: start_date, endDate: end_date }
    );
    const booksData = booksResult.rows;
    const regularGstr1Data = gstr1Data.filter(isRegularGstr1SalesRow);
    const regularBooksData = booksData.filter(isRegularBooksSalesRow);

    const gstr1ById = new Map();
    regularGstr1Data.forEach((item) => {
      gstr1ById.set(item.id, item);
      (item.superseded_gstr1_ids || []).forEach((id) => gstr1ById.set(id, item));
    });

    const booksById = new Map();
    regularBooksData.forEach((item) => {
      booksById.set(item.id, item);
    });

    // Reconciliation results
    const matched = [];
    const mismatched = [];
    const missingInGstr1 = [];
    const missingInBooks = [];
    const needAmendment = [];
    const invoiceToAdd = [];
    const deleteFromGstr1 = [];
    const classificationIssues = [];
    const reviewRequired = [];

    const taggedGstr1Ids = new Set();
    const taggedBooksIds = new Set();

    // Group tags by gstr1_id to handle multiple books per GSTR-1
    const gstr1TagsMap = new Map();
    tagsResult.rows.forEach((tag) => {
      const gstr1Item = gstr1ById.get(tag.gstr1_id);
      const booksItem = booksById.get(tag.books_sales_id);
      if (!gstr1Item || !booksItem) return;
      taggedGstr1Ids.add(gstr1Item.id);
      taggedBooksIds.add(booksItem.id);
      
      const tagGroupKey = gstr1Item.id;
      if (!gstr1TagsMap.has(tagGroupKey)) {
        gstr1TagsMap.set(tagGroupKey, { gstr1: gstr1Item, booksItems: [], matchTypes: [] });
      }
      gstr1TagsMap.get(tagGroupKey).booksItems.push(booksItem);
      gstr1TagsMap.get(tagGroupKey).matchTypes.push(tag.match_type);
    });

    // Process grouped tags
    gstr1TagsMap.forEach((group) => {
      const { gstr1, booksItems, matchTypes } = group;
      
      // Aggregate books values if multiple books records
      const aggregatedBooks = booksItems.length === 1 ? booksItems[0] : {
        id: booksItems.map(b => b.id).join(','),
        invoice_number: booksItems.map(b => b.invoice_number).join(', '),
        invoice_date: booksItems[0].invoice_date,
        customer_gstin: booksItems[0].customer_gstin,
        customer_name: booksItems[0].customer_name,
        taxable_value: booksItems.reduce((sum, b) => sum + parseFloat(b.taxable_value || 0), 0),
        igst: booksItems.reduce((sum, b) => sum + parseFloat(b.igst || 0), 0),
        cgst: booksItems.reduce((sum, b) => sum + parseFloat(b.cgst || 0), 0),
        sgst: booksItems.reduce((sum, b) => sum + parseFloat(b.sgst || 0), 0),
        cess: booksItems.reduce((sum, b) => sum + parseFloat(b.cess || 0), 0),
        invoice_value: booksItems.reduce((sum, b) => sum + parseFloat(b.invoice_value || 0), 0),
        _multiple: true,
        _books_count: booksItems.length,
        _books_details: booksItems,
      };
      
      const differences = compareSalesGstr1Invoices(gstr1, aggregatedBooks);
      const action = classifySalesGstr1Pair({
        gstr1,
        books: aggregatedBooks,
        differences,
        tagType: matchTypes.join(', '),
        multipleBooks: booksItems.length > 1,
      });
      const resultObj = {
        gstr1,
        books: aggregatedBooks,
        tag_type: matchTypes.join(', '),
        multiple_books: booksItems.length > 1,
        books_count: booksItems.length,
        differences,
        ...action,
      };
      
      if (action.action_bucket === 'matched') {
        matched.push(resultObj);
      } else if (action.action_bucket === 'classification_issue') {
        classificationIssues.push(resultObj);
        mismatched.push(resultObj);
      } else if (action.action_bucket === 'need_amendment') {
        needAmendment.push(resultObj);
        mismatched.push(resultObj);
      } else {
        reviewRequired.push(resultObj);
        mismatched.push(resultObj);
      }
    });

    // Create lookup maps for untagged records only
    const gstr1Map = new Map();
    regularGstr1Data.forEach((item) => {
      if (taggedGstr1Ids.has(item.id)) return;
      const key = normalizeInvoiceNumber(item.invoice_number);
      gstr1Map.set(key, item);
    });

    const booksMap = new Map();
    regularBooksData.forEach((item) => {
      if (taggedBooksIds.has(item.id)) return;
      const key = normalizeInvoiceNumber(item.invoice_number);
      booksMap.set(key, item);
    });

    // Compare Books with GSTR-1
    regularBooksData.forEach((booksItem) => {
      if (taggedBooksIds.has(booksItem.id)) return;
      const key = normalizeInvoiceNumber(booksItem.invoice_number);
      const gstr1Item = gstr1Map.get(key);

      if (!gstr1Item) {
        const item = classifyMissingBooksSales({
          source: 'books',
          ...booksItem,
        });
        missingInGstr1.push(item);
        invoiceToAdd.push(item);
      } else {
        const differences = compareSalesGstr1Invoices(gstr1Item, booksItem);
        const action = classifySalesGstr1Pair({ gstr1: gstr1Item, books: booksItem, differences });
        const resultObj = {
          gstr1: gstr1Item,
          books: booksItem,
          differences,
          ...action,
        };
        if (action.action_bucket === 'matched') {
          matched.push(resultObj);
        } else if (action.action_bucket === 'classification_issue') {
          classificationIssues.push(resultObj);
          mismatched.push(resultObj);
        } else if (action.action_bucket === 'need_amendment') {
          needAmendment.push(resultObj);
          mismatched.push(resultObj);
        } else {
          reviewRequired.push(resultObj);
          mismatched.push(resultObj);
        }
      }
    });

    // Find invoices in GSTR-1 but not in Books
    regularGstr1Data.forEach((gstr1Item) => {
      if (taggedGstr1Ids.has(gstr1Item.id)) return;
      const key = normalizeInvoiceNumber(gstr1Item.invoice_number);
      if (!booksMap.has(key)) {
        const item = classifyMissingGstr1({
          source: 'gstr1',
          ...gstr1Item,
        });
        missingInBooks.push(item);
        deleteFromGstr1.push(item);
      }
    });

    duplicateGroups(regularGstr1Data).forEach((group) => {
      reviewRequired.push(classifyDuplicateReview({ source: 'gstr1', group }));
    });
    duplicateGroups(regularBooksData).forEach((group) => {
      reviewRequired.push(classifyDuplicateReview({ source: 'books', group }));
    });

    const regularMatchedCount = matched.length;
    const b2cTaggedMatched = await buildSalesB2cTaggedMatches({
      clientId,
      financialYearId,
      returnPeriod,
      startDate: start_date,
      endDate: end_date,
      gstinScope,
    });
    matched.push(...b2cTaggedMatched);

    // Calculate summary
    const summary = {
      totalGstr1: regularGstr1Data.length,
      totalBooks: regularBooksData.length,
      b2cGstr1Excluded: gstr1Data.length - regularGstr1Data.length,
      b2cBooksExcluded: booksData.length - regularBooksData.length,
      regularMatched: regularMatchedCount,
      b2cTaggedMatched: b2cTaggedMatched.length,
      matched: matched.length,
      mismatched: mismatched.length,
      missingInGstr1: missingInGstr1.length,
      missingInBooks: missingInBooks.length,
      needAmendment: needAmendment.length,
      invoiceToAdd: invoiceToAdd.length,
      deleteFromGstr1: deleteFromGstr1.length,
      classificationIssues: classificationIssues.length,
      reviewRequired: reviewRequired.length,
      gstr1TaxableValue: sumSignedAmount(regularGstr1Data, 'taxable_value'),
      booksTaxableValue: sumSignedAmount(regularBooksData, 'taxable_value'),
      gstr1TotalTax: sumSignedTaxTotal(regularGstr1Data),
      booksTotalTax: sumSignedTaxTotal(regularBooksData),
    };

    summary.taxableValueDifference = summary.gstr1TaxableValue - summary.booksTaxableValue;
    summary.taxDifference = summary.gstr1TotalTax - summary.booksTotalTax;

    res.json({
      success: true,
      data: {
        summary,
        matched,
        mismatched,
        missingInGstr1,
        missingInBooks,
        needAmendment,
        invoiceToAdd,
        deleteFromGstr1,
        classificationIssues,
        reviewRequired,
      },
    });
  } catch (error) {
    console.error('Sales reconciliation error:', error);
    res.status(500).json({ success: false, message: 'Failed to perform reconciliation' });
  }
});

// ============================================
// SALES RECONCILIATION (E-INVOICE vs Books Sales)
// ============================================

/**
 * GET /api/reconciliation/einvoice/:clientId
 * Perform sales reconciliation between E-Invoice and Books Sales
 */
router.get('/einvoice/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year is required',
      });
    }

    const gstinScope = await resolveSelectedGstinScope(req, clientId);

    // Fetch E-Invoice data (including einvoice_status and irn)
    let einvoiceQuery = `SELECT id, invoice_number, invoice_date, return_period, receiver_gstin, receiver_name, place_of_supply,
              document_type, invoice_type, export_type, taxable_value, rate as tax_rate, igst, cgst, sgst, cess, invoice_value,
              einvoice_status, irn, irn_date, gstr1_autopop_status
       FROM e_invoice_data
       WHERE client_id = $1 AND financial_year_id = $2`;
    const einvoiceParams = [clientId, financialYearId];
    einvoiceQuery = appendGstinScope(einvoiceQuery, einvoiceParams, gstinScope);
    einvoiceQuery = appendPeriodFilters(
      einvoiceQuery,
      einvoiceParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    einvoiceQuery += ` ORDER BY invoice_number`;
    const einvoiceResult = await pool.query(einvoiceQuery, einvoiceParams);

    // Fetch Books Sales data
    let booksQuery = `SELECT id, invoice_number, invoice_date, book_date, return_period, customer_gstin, place_of_supply,
              taxable_value, COALESCE(tax_rate, rate) as tax_rate, igst, cgst, sgst, cess, invoice_value,
              customer_name, invoice_type, note_type, hsn_code, description, is_ignored
       FROM books_sales
       WHERE client_id = $1 AND financial_year_id = $2`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendGstinScope(booksQuery, booksParams, gstinScope);
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(book_date, invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    booksQuery += ` ORDER BY invoice_number`;
    const booksResult = await pool.query(booksQuery, booksParams);

    const rawEinvoiceData = einvoiceResult.rows;
    const rawBooksData = booksResult.rows;
    const enrichEinvoiceRow = (row) => {
      const irnStatus = getEinvoiceIrnStatus(row);
      return {
        ...row,
        irn_status_bucket: irnStatus,
        irn_status_label: getEinvoiceStatusLabel(irnStatus),
      };
    };
    const enrichBooksRow = (row) => ({
      ...row,
      einvoice_document_type: classifyBooksEinvoiceDocumentType(row),
    });
    const rawEinvoiceById = new Map(rawEinvoiceData.map((row) => [row.id, enrichEinvoiceRow(row)]));
    const rawBooksById = new Map(rawBooksData.map((row) => [row.id, enrichBooksRow(row)]));
    const einvoiceData = rawEinvoiceData
      .filter(isEinvoiceApplicableDocument)
      .map(enrichEinvoiceRow);
    const excludedBooks = rawBooksData
      .map((row) => {
        const exclusion = getBooksEinvoiceExclusion(row);
        if (!exclusion) return null;
        return {
          source: 'books',
          ...enrichBooksRow(row),
          ...exclusion,
        };
      })
      .filter(Boolean);
    const excludedBooksById = new Map(excludedBooks.map((row) => [row.id, row]));
    const booksData = rawBooksData
      .filter(isBooksEinvoiceCandidate)
      .map(enrichBooksRow);
    const duplicateWarnings = buildDuplicateWarnings(einvoiceData, booksData);

    const einvoiceById = new Map();
    einvoiceData.forEach((item) => {
      einvoiceById.set(item.id, item);
    });

    const booksById = new Map();
    booksData.forEach((item) => {
      booksById.set(item.id, item);
    });

    const matched = [];
    const mismatched = [];
    const missingInEinvoice = [];
    const missingInBooks = [];

    // Pull confirmed tags and treat them as matched/mismatched
    let tagsQuery = `
      SELECT t.id as tag_id, t.einvoice_id, t.books_sales_id, t.match_type
      FROM einvoice_books_tags t
      JOIN e_invoice_data e ON e.id = t.einvoice_id
      JOIN books_sales b ON b.id = t.books_sales_id
      WHERE t.client_id = $1 AND t.financial_year_id = $2 AND t.is_confirmed = true
    `;
    const tagsParams = [clientId, financialYearId];
    tagsQuery = appendGstinScope(tagsQuery, tagsParams, gstinScope, 'e');
    tagsQuery = appendGstinScope(tagsQuery, tagsParams, gstinScope, 'b');
    tagsQuery = appendPeriodFilters(
      tagsQuery,
      tagsParams,
      returnPeriod,
      start_date,
      end_date,
      'e',
      `COALESCE(e.invoice_date, to_date(e.return_period, 'MMYYYY'))`
    );
    tagsQuery = appendPeriodFilters(
      tagsQuery,
      tagsParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );
    const tagsResult = await pool.query(tagsQuery, tagsParams);

    const taggedEinvoiceIds = new Set();
    const taggedBooksIds = new Set();
    let outOfScopeTaggedCount = 0;
    tagsResult.rows.forEach((tag) => {
      const einvoiceItem = einvoiceById.get(tag.einvoice_id) || rawEinvoiceById.get(tag.einvoice_id);
      const booksItem = booksById.get(tag.books_sales_id) || excludedBooksById.get(tag.books_sales_id) || rawBooksById.get(tag.books_sales_id);
      if (!einvoiceItem || !booksItem) return;
      taggedEinvoiceIds.add(einvoiceItem.id);
      taggedBooksIds.add(booksItem.id);
      const differences = compareEinvoiceInvoices(einvoiceItem, booksItem);
      const scopeDifferences = [];
      if (!einvoiceById.has(tag.einvoice_id)) {
        scopeDifferences.push({
          field: 'E-Invoice Scope',
          einvoice: normalizeEinvoiceDocumentType(einvoiceItem.document_type || einvoiceItem.invoice_type) || 'Unknown',
          books: 'B2B/CDNR only',
          difference: 'Tagged E-Invoice row is outside E-Invoice vs Books reconciliation scope',
        });
      }
      if (!booksById.has(tag.books_sales_id)) {
        const exclusion = excludedBooksById.get(tag.books_sales_id);
        scopeDifferences.push({
          field: 'Books Scope',
          einvoice: 'Tagged',
          books: exclusion?.reason || exclusion?.action_label || 'Books row is outside E-Invoice reconciliation scope',
          difference: 'Tagged Books row is outside E-Invoice vs Books reconciliation scope',
        });
      }
      if (scopeDifferences.length > 0) {
        outOfScopeTaggedCount += 1;
        mismatched.push({
          einvoice: einvoiceItem,
          books: booksItem,
          differences: [...scopeDifferences, ...differences],
          tag_type: tag.match_type,
          tag_id: tag.tag_id,
          reconciliation_status: 'tagged_out_of_scope',
          action_bucket: 'tagged_out_of_scope',
          action_label: 'Tagged row outside current E-Invoice scope',
          reason_codes: ['TAGGED_OUT_OF_SCOPE'],
          requires_action: true,
        });
        return;
      }
      if (differences.length > 0) {
        mismatched.push({
          einvoice: einvoiceItem,
          books: booksItem,
          differences,
          tag_type: tag.match_type,
          tag_id: tag.tag_id,
        });
      } else {
        matched.push({
          einvoice: einvoiceItem,
          books: booksItem,
          tag_type: tag.match_type,
          tag_id: tag.tag_id,
        });
      }
    });

    // One-to-one auto matching for untagged rows. Keys include applicable document type,
    // customer GSTIN, and normalized invoice number to avoid cross-GSTIN matches.
    const usedEinvoiceIds = new Set(taggedEinvoiceIds);
    const usedBooksIds = new Set(taggedBooksIds);
    const einvoiceBuckets = new Map();
    einvoiceData.forEach((item) => {
      if (usedEinvoiceIds.has(item.id)) return;
      const key = buildEinvoiceMatchKey(item);
      if (!einvoiceBuckets.has(key)) einvoiceBuckets.set(key, []);
      einvoiceBuckets.get(key).push(item);
    });
    einvoiceBuckets.forEach((bucket) => {
      bucket.sort((a, b) => {
        const rank = { generated: 0, pending: 1, failed: 2, not_generated: 3, cancelled: 4 };
        return (rank[a.irn_status_bucket] ?? 9) - (rank[b.irn_status_bucket] ?? 9);
      });
    });

    // Compare Books with E-Invoice
    booksData.forEach((booksItem) => {
      if (usedBooksIds.has(booksItem.id)) return;
      const key = buildBooksEinvoiceMatchKey(booksItem);
      const bucket = einvoiceBuckets.get(key) || [];
      const einvoiceItem = bucket.find((item) => !usedEinvoiceIds.has(item.id));

      if (!einvoiceItem) {
        missingInEinvoice.push({
          source: 'books',
          ...booksItem,
          issue: 'Invoice present in Books but missing in E-Invoice',
          ...getEinvoiceGenerationStatus(booksItem),
        });
      } else {
        usedEinvoiceIds.add(einvoiceItem.id);
        usedBooksIds.add(booksItem.id);
        const differences = compareEinvoiceInvoices(einvoiceItem, booksItem);
        if (differences.length > 0) {
          mismatched.push({
            einvoice: einvoiceItem,
            books: booksItem,
            differences,
          });
        } else {
          matched.push({
            einvoice: einvoiceItem,
            books: booksItem,
          });
        }
      }
    });

    // Find invoices in E-Invoice but not in Books
    einvoiceData.forEach((einvoiceItem) => {
      if (usedEinvoiceIds.has(einvoiceItem.id)) return;
        missingInBooks.push({
          source: 'einvoice',
          ...einvoiceItem,
          issue: 'Invoice present in E-Invoice but missing in Books',
          action_bucket: 'add_to_books',
          action_label: 'Add or verify Books entry',
        });
    });

    const einvoiceActionQueue = [
      ...missingInEinvoice,
      ...excludedBooks.filter((item) =>
        ['einvoice_gstin_missing', 'einvoice_invalid_b2b_data', 'einvoice_date_missing'].includes(item.action_bucket)
      ),
    ];
    const actionQueueCounts = countBy(einvoiceActionQueue, (item) => item.action_bucket);
    const excludedBooksCounts = countBy(excludedBooks, (item) => item.exception_code);
    const duplicateWarningCounts = countBy(duplicateWarnings, (item) => `${item.source}_${item.duplicate_type}`);
    const irnStatusCounts = countBy(einvoiceData, (item) => item.irn_status_bucket);
    const booksWithEinvoiceCount = Math.max(0, booksData.length - missingInEinvoice.length);
    const generatedPercent = booksData.length > 0
      ? Math.round((booksWithEinvoiceCount / booksData.length) * 10000) / 100
      : 0;

    const summary = {
      totalEinvoice: einvoiceData.length,
      totalBooks: booksData.length,
      nonApplicableEinvoiceExcluded: rawEinvoiceData.length - einvoiceData.length,
      nonApplicableBooksExcluded: excludedBooks.length,
      matched: matched.length,
      mismatched: mismatched.length,
      missingInEinvoice: missingInEinvoice.length,
      missingInBooks: missingInBooks.length,
      actionQueue: einvoiceActionQueue.length,
      canCreateEinvoice: actionQueueCounts.can_create_einvoice || 0,
      expiringSoonEinvoice: actionQueueCounts.einvoice_expiring_soon || 0,
      einvoiceCreationExpired: actionQueueCounts.einvoice_creation_expired || 0,
      einvoiceDateMissing: actionQueueCounts.einvoice_date_missing || 0,
      einvoiceGstinMissing: actionQueueCounts.einvoice_gstin_missing || 0,
      invalidB2bEinvoiceData: actionQueueCounts.einvoice_invalid_b2b_data || 0,
      excludedBooksCounts,
      duplicateWarnings: duplicateWarnings.length,
      duplicateWarningCounts,
      irnStatusCounts,
      outOfScopeTagged: outOfScopeTaggedCount,
      periodDashboard: {
        booksB2bCount: booksData.length,
        einvoiceCount: einvoiceData.length,
        generatedCount: booksWithEinvoiceCount,
        generatedPercent,
        missingCount: missingInEinvoice.length,
        expiredCount: actionQueueCounts.einvoice_creation_expired || 0,
        canCreateCount: actionQueueCounts.can_create_einvoice || 0,
        expiringSoonCount: actionQueueCounts.einvoice_expiring_soon || 0,
      },
      einvoiceTaxableValue: sumSignedAmount(einvoiceData, 'taxable_value'),
      booksTaxableValue: sumSignedAmount(booksData, 'taxable_value'),
      einvoiceTotalTax: sumSignedTaxTotal(einvoiceData),
      booksTotalTax: sumSignedTaxTotal(booksData),
    };

    summary.taxableValueDifference = summary.einvoiceTaxableValue - summary.booksTaxableValue;
    summary.taxDifference = summary.einvoiceTotalTax - summary.booksTotalTax;

    res.json({
      success: true,
      data: {
        summary,
        matched,
        mismatched,
        missingInEinvoice,
        missingInBooks,
        einvoiceActionQueue,
        excludedBooks,
        duplicateWarnings,
      },
    });
  } catch (error) {
    console.error('E-Invoice reconciliation error:', error);
    res.status(500).json({ success: false, message: 'Failed to perform reconciliation' });
  }
});

// ================================================
// PURCHASE RECONCILIATION (GSTR-2B vs Books Purchases)
// ================================================

/**
 * GET /api/reconciliation/purchases/:clientId
 * Perform purchase reconciliation between GSTR-2B and Books Purchases
 */
router.get('/purchases/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year is required',
      });
    }

    const gstinScope = await resolveSelectedGstinScope(req, clientId);

    // Build all queries
    let gstr2bQuery = `SELECT id, supplier_gstin, supplier_name, invoice_number, invoice_date, return_period,
              place_of_supply, reverse_charge, taxable_value, igst, cgst, sgst, cess,
              itc_availability, reason, invoice_value, document_type, source_type, note_type, is_rejected
       FROM gstr2b_data
       WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr2bParams = [clientId, financialYearId];
    gstr2bQuery = appendGstinScope(gstr2bQuery, gstr2bParams, gstinScope);
    gstr2bQuery = appendPeriodFilters(
      gstr2bQuery,
      gstr2bParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    gstr2bQuery += ` ORDER BY supplier_gstin, invoice_number`;

    let booksQuery = `SELECT id, supplier_gstin, supplier_name, invoice_number, invoice_date, book_voucher_date, return_period,
              place_of_supply, reverse_charge, note_type, boe_number, boe_date,
              taxable_value, COALESCE(tax_rate, rate) as tax_rate, igst, cgst, sgst, cess,
              itc_eligible, invoice_value
       FROM books_purchases
       WHERE client_id = $1 AND financial_year_id = $2`;
    const booksParams = [clientId, financialYearId];
    booksQuery = appendGstinScope(booksQuery, booksParams, gstinScope);
    booksQuery = appendPeriodFilters(
      booksQuery,
      booksParams,
      returnPeriod,
      start_date,
      end_date,
      '',
      `COALESCE(book_voucher_date, invoice_date, to_date(return_period, 'MMYYYY'))`
    );
    booksQuery += ` ORDER BY supplier_gstin, invoice_number`;

    let tagsQuery = `
      SELECT t.gstr2b_id, t.books_purchases_id, t.match_type
      FROM gstr2b_purchases_tags t
      JOIN gstr2b_data g ON g.id = t.gstr2b_id
      JOIN books_purchases b ON b.id = t.books_purchases_id
      WHERE t.client_id = $1 AND t.financial_year_id = $2 AND t.is_confirmed = true
    `;
    const tagsParams = [clientId, financialYearId];
    tagsQuery = appendGstinScope(tagsQuery, tagsParams, gstinScope, 'g');
    tagsQuery = appendGstinScope(tagsQuery, tagsParams, gstinScope, 'b');
    tagsQuery = appendPeriodFilters(
      tagsQuery,
      tagsParams,
      returnPeriod,
      start_date,
      end_date,
      'g',
      `COALESCE(g.invoice_date, to_date(g.return_period, 'MMYYYY'))`
    );
    tagsQuery = appendPeriodFilters(
      tagsQuery,
      tagsParams,
      returnPeriod,
      start_date,
      end_date,
      'b',
      `COALESCE(b.book_voucher_date, b.invoice_date, to_date(b.return_period, 'MMYYYY'))`
    );

    // Run all 3 queries in parallel for better performance
    const [gstr2bResult, booksResult, tagsResult] = await Promise.all([
      pool.query(gstr2bQuery, gstr2bParams),
      pool.query(booksQuery, booksParams),
      pool.query(tagsQuery, tagsParams)
    ]);

    const gstr2bData = gstr2bResult.rows;
    const booksData = booksResult.rows;

    const gstr2bById = new Map();
    gstr2bData.forEach((item) => {
      gstr2bById.set(item.id, item);
    });

    const booksById = new Map();
    booksData.forEach((item) => {
      booksById.set(item.id, item);
    });

    // Reconciliation results
    const matched = [];
    const mismatched = [];
    const missingIn2B = [];
    const missingInBooks = [];
    const itcMismatches = [];
    const needCorrection = [];
    const itcAtRisk = [];
    const itcOpportunity = [];
    const classificationIssues = [];
    const reviewRequired = [];

    const taggedGstr2bIds = new Set();
    const taggedBooksIds = new Set();
    
    // Group tags by gstr2b_id to handle multiple books per GSTR-2B
    const gstr2bTagsMap = new Map();
    tagsResult.rows.forEach((tag) => {
      const gstr2bItem = gstr2bById.get(tag.gstr2b_id);
      const booksItem = booksById.get(tag.books_purchases_id);
      if (!gstr2bItem || !booksItem) return;
      taggedGstr2bIds.add(gstr2bItem.id);
      taggedBooksIds.add(booksItem.id);
      
      if (!gstr2bTagsMap.has(tag.gstr2b_id)) {
        gstr2bTagsMap.set(tag.gstr2b_id, { gstr2b: gstr2bItem, booksItems: [], matchTypes: [] });
      }
      gstr2bTagsMap.get(tag.gstr2b_id).booksItems.push(booksItem);
      gstr2bTagsMap.get(tag.gstr2b_id).matchTypes.push(tag.match_type);
    });
    
    // Process grouped tags
    gstr2bTagsMap.forEach((group) => {
      const { gstr2b, booksItems, matchTypes } = group;
      
      // Aggregate books values if multiple books records
      const aggregatedBooks = booksItems.length === 1 ? booksItems[0] : {
        id: booksItems.map(b => b.id).join(','),
        invoice_number: booksItems.map(b => b.invoice_number).join(', '),
        invoice_date: booksItems[0].invoice_date,
        supplier_gstin: booksItems[0].supplier_gstin,
        supplier_name: booksItems[0].supplier_name,
        taxable_value: booksItems.reduce((sum, b) => sum + parseFloat(b.taxable_value || 0), 0),
        igst: booksItems.reduce((sum, b) => sum + parseFloat(b.igst || 0), 0),
        cgst: booksItems.reduce((sum, b) => sum + parseFloat(b.cgst || 0), 0),
        sgst: booksItems.reduce((sum, b) => sum + parseFloat(b.sgst || 0), 0),
        cess: booksItems.reduce((sum, b) => sum + parseFloat(b.cess || 0), 0),
        invoice_value: booksItems.reduce((sum, b) => sum + parseFloat(b.invoice_value || 0), 0),
        itc_claimed: booksItems.some(b => b.itc_claimed),
        _multiple: true,
        _books_count: booksItems.length,
        _books_details: booksItems,
      };
      
      const tagType = matchTypes.join(', ');
      const differences = comparePurchaseItcInvoices(gstr2b, aggregatedBooks);
      const action = classifyPurchaseItcPair({
        gstr2b,
        books: aggregatedBooks,
        differences,
        tagType,
        multipleBooks: booksItems.length > 1,
      });
      const resultObj = {
        gstr2b,
        books: aggregatedBooks,
        tag_type: tagType,
        multiple_books: booksItems.length > 1,
        books_count: booksItems.length,
        differences,
        ...action,
      };

      if (action.reason_codes?.some((code) => String(code).startsWith('ITC_'))) {
        itcMismatches.push(resultObj);
      }

      if (action.action_bucket === 'matched') {
        matched.push(resultObj);
      } else {
        mismatched.push(resultObj);
        if (action.action_bucket === 'classification_issue') classificationIssues.push(resultObj);
        else if (action.action_bucket === 'itc_at_risk') itcAtRisk.push(resultObj);
        else if (action.action_bucket === 'itc_opportunity') itcOpportunity.push(resultObj);
        else needCorrection.push(resultObj);
      }
    });

    // Create lookup maps (using GSTIN + Invoice Number as key) for untagged records only
    const gstr2bMap = new Map();
    gstr2bData.forEach((item) => {
      if (taggedGstr2bIds.has(item.id)) return;
      const key = `${normalizeGstin(item.supplier_gstin)}_${normalizeInvoiceNumber(item.invoice_number)}`;
      gstr2bMap.set(key, item);
    });

    const booksMap = new Map();
    booksData.forEach((item) => {
      if (taggedBooksIds.has(item.id)) return;
      const key = `${normalizeGstin(item.supplier_gstin)}_${normalizeInvoiceNumber(item.invoice_number)}`;
      booksMap.set(key, item);
    });

    // Compare Books with GSTR-2B
    booksData.forEach((booksItem) => {
      if (taggedBooksIds.has(booksItem.id)) return;
      const key = `${normalizeGstin(booksItem.supplier_gstin)}_${normalizeInvoiceNumber(booksItem.invoice_number)}`;
      const gstr2bItem = gstr2bMap.get(key);

      if (!gstr2bItem) {
        const item = classifyMissingBooksPurchase({
          source: 'books',
          ...booksItem,
        });
        missingIn2B.push(item);
        itcAtRisk.push(item);
      } else {
        const differences = comparePurchaseItcInvoices(gstr2bItem, booksItem);
        const action = classifyPurchaseItcPair({ gstr2b: gstr2bItem, books: booksItem, differences });

        const resultObj = {
          gstr2b: gstr2bItem,
          books: booksItem,
          differences,
          ...action,
        };

        if (action.reason_codes?.some((code) => String(code).startsWith('ITC_'))) {
          itcMismatches.push(resultObj);
        }

        if (action.action_bucket === 'matched') {
          matched.push(resultObj);
        } else {
          mismatched.push(resultObj);
          if (action.action_bucket === 'classification_issue') classificationIssues.push(resultObj);
          else if (action.action_bucket === 'itc_at_risk') itcAtRisk.push(resultObj);
          else if (action.action_bucket === 'itc_opportunity') itcOpportunity.push(resultObj);
          else needCorrection.push(resultObj);
        }
      }
    });

    // Find invoices in GSTR-2B but not in Books
    gstr2bData.forEach((gstr2bItem) => {
      if (taggedGstr2bIds.has(gstr2bItem.id)) return;
      const key = `${normalizeGstin(gstr2bItem.supplier_gstin)}_${normalizeInvoiceNumber(gstr2bItem.invoice_number)}`;
      if (!booksMap.has(key)) {
        const item = classifyMissingGstr2b({
          source: 'gstr2b',
          ...gstr2bItem,
        });
        missingInBooks.push(item);
        itcOpportunity.push(item);
      }
    });

    duplicatePurchaseGroups(gstr2bData).forEach((group) => {
      reviewRequired.push(classifyDuplicatePurchaseReview({ source: 'gstr2b', group }));
    });
    duplicatePurchaseGroups(booksData).forEach((group) => {
      reviewRequired.push(classifyDuplicatePurchaseReview({ source: 'books', group }));
    });

    // Calculate summary
    const gstr2bItcAvailable = gstr2bData
      .filter((item) => isGstr2bItcAvailable(item.itc_availability))
      .reduce((sum, item) => sum + parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0) + parseFloat(item.cess || 0), 0);

    const booksItcClaimed = booksData
      .filter((item) => isBooksItcClaimed(item.itc_eligible))
      .reduce((sum, item) => sum + parseFloat(item.igst || 0) + parseFloat(item.cgst || 0) + parseFloat(item.sgst || 0) + parseFloat(item.cess || 0), 0);

    const summary = {
      totalGstr2b: gstr2bData.length,
      totalBooks: booksData.length,
      matched: matched.length,
      mismatched: mismatched.length,
      missingIn2B: missingIn2B.length,
      missingInBooks: missingInBooks.length,
      itcMismatches: itcMismatches.length,
      needCorrection: needCorrection.length,
      itcAtRisk: itcAtRisk.length,
      itcOpportunity: itcOpportunity.length,
      classificationIssues: classificationIssues.length,
      reviewRequired: reviewRequired.length,
      gstr2bTaxableValue: gstr2bData.reduce((sum, item) => sum + parseFloat(item.taxable_value || 0), 0),
      booksTaxableValue: booksData.reduce((sum, item) => sum + parseFloat(item.taxable_value || 0), 0),
      gstr2bItcAvailable,
      booksItcClaimed,
      itcDifference: gstr2bItcAvailable - booksItcClaimed,
    };

    res.json({
      success: true,
      data: {
        summary,
        matched,
        mismatched,
        missingIn2B,
        missingInBooks,
        itcMismatches,
        needCorrection,
        itcAtRisk,
        itcOpportunity,
        classificationIssues,
        reviewRequired,
      },
    });
  } catch (error) {
    console.error('Purchase reconciliation error:', error);
    res.status(500).json({ success: false, message: 'Failed to perform reconciliation' });
  }
});

// ================================================
// GSTR-3B RECONCILIATION
// ================================================

/**
 * GET /api/reconciliation/gstr3b/:clientId
 * Compare GSTR-3B with GSTR-1 summary and GSTR-2B ITC
 */
router.get('/gstr3b/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod, start_date, end_date } = req.query;

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year is required',
      });
    }
    const gstinScope = await resolveSelectedGstinScope(req, clientId);

    // Fetch GSTR-3B data
    let gstr3bQuery = `SELECT * FROM gstr3b_data
       WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr3bParams = [clientId, financialYearId];
    gstr3bQuery = appendPeriodFilters(gstr3bQuery, gstr3bParams, returnPeriod, start_date, end_date);
    gstr3bQuery = appendGstinScope(gstr3bQuery, gstr3bParams, gstinScope);
    const gstr3bResult = await pool.query(gstr3bQuery, gstr3bParams);

    // Fetch GSTR-1 summary
    let gstr1Query = `SELECT 
         invoice_type,
         SUM(taxable_value) as taxable_value,
         SUM(igst) as igst,
         SUM(cgst) as cgst,
         SUM(sgst) as sgst,
         SUM(cess) as cess,
         COUNT(*) as invoice_count
       FROM gstr1_data
       WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr1Params = [clientId, financialYearId];
    gstr1Query = appendPeriodFilters(gstr1Query, gstr1Params, returnPeriod, start_date, end_date);
    gstr1Query = appendGstinScope(gstr1Query, gstr1Params, gstinScope);
    gstr1Query += ` GROUP BY invoice_type`;
    const gstr1Result = await pool.query(gstr1Query, gstr1Params);

    // Fetch GSTR-2B ITC summary (including note_type for credit note handling)
    let gstr2bQuery = `SELECT 
         itc_availability,
         note_type,
         SUM(taxable_value) as taxable_value,
         SUM(igst) as igst,
         SUM(cgst) as cgst,
         SUM(sgst) as sgst,
         SUM(cess) as cess,
         COUNT(*) as invoice_count
       FROM gstr2b_data
       WHERE client_id = $1 AND financial_year_id = $2`;
    const gstr2bParams = [clientId, financialYearId];
    gstr2bQuery = appendPeriodFilters(gstr2bQuery, gstr2bParams, returnPeriod, start_date, end_date);
    gstr2bQuery = appendGstinScope(gstr2bQuery, gstr2bParams, gstinScope);
    gstr2bQuery += ` GROUP BY itc_availability, note_type`;
    const gstr2bResult = await pool.query(gstr2bQuery, gstr2bParams);

    const gstr3bRows = gstr3bResult.rows;
    const gstr3b = gstr3bRows.length === 0
      ? null
      : (gstr3bRows.length === 1 ? gstr3bRows[0] : aggregateGstr3bRows(gstr3bRows));
    const gstr1Summary = gstr1Result.rows;
    const gstr2bSummary = gstr2bResult.rows;

    // Calculate GSTR-1 totals (outward supplies)
    // Credit Notes (CDNR-C, CDNUR-C) should be SUBTRACTED from invoices
    const gstr1Totals = {
      taxableValue: 0,
      igst: 0,
      cgst: 0,
      sgst: 0,
      cess: 0,
    };

    gstr1Summary.forEach((row) => {
      const invoiceType = (row.invoice_type || '').toUpperCase();
      // Credit notes (CDNR, CDNUR, CDNR-C, CDNUR-C) reduce the total - subtract them
      // Debit notes (CDNR-D, CDNUR-D) increase the total - add them
      // Plain CDNR/CDNUR without suffix are typically credit notes
      const isCreditNoteType = 
        invoiceType === 'CDNR' || 
        invoiceType === 'CDNUR' || 
        invoiceType.includes('CDNR-C') || 
        invoiceType.includes('CDNUR-C') || 
        invoiceType === 'CREDIT NOTE';
      // Debit notes are additions, not subtractions
      const isDebitNoteType = invoiceType.includes('CDNR-D') || invoiceType.includes('CDNUR-D');
      const multiplier = isCreditNoteType && !isDebitNoteType ? -1 : 1;
      
      gstr1Totals.taxableValue += multiplier * parseFloat(row.taxable_value || 0);
      gstr1Totals.igst += multiplier * parseFloat(row.igst || 0);
      gstr1Totals.cgst += multiplier * parseFloat(row.cgst || 0);
      gstr1Totals.sgst += multiplier * parseFloat(row.sgst || 0);
      gstr1Totals.cess += multiplier * parseFloat(row.cess || 0);
    });

    const isItcAvailable = (value) => {
      const normalized = String(value || '').trim().toLowerCase();
      if (!normalized) return false;
      if (['y', 'yes', 'available', 'avail', 'true', 'eligible'].includes(normalized)) return true;
      return normalized.includes('avail');
    };

    // Helper to check if it's a credit note (for GSTR-2B)
    const isCreditNote = (noteType) => {
      if (!noteType) return false;
      const nt = String(noteType).toUpperCase().trim();
      return nt === 'C' || nt === 'CN' || nt.includes('CREDIT');
    };

    // Calculate GSTR-2B ITC totals
    // Credit notes from suppliers reduce the ITC, so subtract them
    const gstr2bTotals = {
      itcAvailable: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
      itcNotAvailable: { igst: 0, cgst: 0, sgst: 0, cess: 0 },
    };

    gstr2bSummary.forEach((row) => {
      // Credit notes reduce ITC, so use negative multiplier
      const multiplier = isCreditNote(row.note_type) ? -1 : 1;
      
      if (isItcAvailable(row.itc_availability)) {
        gstr2bTotals.itcAvailable.igst += multiplier * parseFloat(row.igst || 0);
        gstr2bTotals.itcAvailable.cgst += multiplier * parseFloat(row.cgst || 0);
        gstr2bTotals.itcAvailable.sgst += multiplier * parseFloat(row.sgst || 0);
        gstr2bTotals.itcAvailable.cess += multiplier * parseFloat(row.cess || 0);
      } else {
        gstr2bTotals.itcNotAvailable.igst += multiplier * parseFloat(row.igst || 0);
        gstr2bTotals.itcNotAvailable.cgst += multiplier * parseFloat(row.cgst || 0);
        gstr2bTotals.itcNotAvailable.sgst += multiplier * parseFloat(row.sgst || 0);
        gstr2bTotals.itcNotAvailable.cess += multiplier * parseFloat(row.cess || 0);
      }
    });

    // Compare with GSTR-3B if available
    const reconciliation = {
      gstr3bExists: !!gstr3b,
      outwardSupplies: {
        title: 'Table 3.1 - Outward Supplies',
        comparisons: [],
      },
      itcClaimed: {
        title: 'Table 4 - ITC Claimed',
        comparisons: [],
      },
      taxLiability: {
        title: 'Table 6.1 - Tax Liability',
        comparisons: [],
      },
    };

    if (gstr3b) {
      // Outward supplies comparison (3.1(a) - Taxable supplies)
      const gstr3bOutward = {
        igst: parseFloat(gstr3b.outward_taxable_igst || 0),
        cgst: parseFloat(gstr3b.outward_taxable_cgst || 0),
        sgst: parseFloat(gstr3b.outward_taxable_sgst || 0),
        cess: parseFloat(gstr3b.outward_taxable_cess || 0),
      };

      reconciliation.outwardSupplies.comparisons = [
        {
          field: 'IGST',
          gstr1: gstr1Totals.igst,
          gstr3b: gstr3bOutward.igst,
          difference: gstr1Totals.igst - gstr3bOutward.igst,
          status: Math.abs(gstr1Totals.igst - gstr3bOutward.igst) < 1 ? 'match' : 'mismatch',
        },
        {
          field: 'CGST',
          gstr1: gstr1Totals.cgst,
          gstr3b: gstr3bOutward.cgst,
          difference: gstr1Totals.cgst - gstr3bOutward.cgst,
          status: Math.abs(gstr1Totals.cgst - gstr3bOutward.cgst) < 1 ? 'match' : 'mismatch',
        },
        {
          field: 'SGST/UTGST',
          gstr1: gstr1Totals.sgst,
          gstr3b: gstr3bOutward.sgst,
          difference: gstr1Totals.sgst - gstr3bOutward.sgst,
          status: Math.abs(gstr1Totals.sgst - gstr3bOutward.sgst) < 1 ? 'match' : 'mismatch',
        },
      ];

      const resolvedItc = (base, net, reversed, ineligible, paidItc) => {
        if (net > 0) return net;
        if (base > 0) return base - reversed - ineligible;
        return paidItc > 0 ? paidItc : 0;
      };

      // ITC claimed comparison (Table 4)
      const gstr3bItc = {
        igst: resolvedItc(
          parseFloat(gstr3b.itc_igst || 0),
          parseFloat(gstr3b.itc_net_igst || 0),
          parseFloat(gstr3b.itc_reversed_igst || 0) + parseFloat(gstr3b.itc_reversed_other_igst || 0),
          parseFloat(gstr3b.itc_ineligible_igst || 0) + parseFloat(gstr3b.itc_ineligible_other_igst || 0),
          parseFloat(gstr3b.tax_paid_itc_igst || 0)
        ),
        cgst: resolvedItc(
          parseFloat(gstr3b.itc_cgst || 0),
          parseFloat(gstr3b.itc_net_cgst || 0),
          parseFloat(gstr3b.itc_reversed_cgst || 0) + parseFloat(gstr3b.itc_reversed_other_cgst || 0),
          parseFloat(gstr3b.itc_ineligible_cgst || 0) + parseFloat(gstr3b.itc_ineligible_other_cgst || 0),
          parseFloat(gstr3b.tax_paid_itc_cgst || 0)
        ),
        sgst: resolvedItc(
          parseFloat(gstr3b.itc_sgst || 0),
          parseFloat(gstr3b.itc_net_sgst || 0),
          parseFloat(gstr3b.itc_reversed_sgst || 0) + parseFloat(gstr3b.itc_reversed_other_sgst || 0),
          parseFloat(gstr3b.itc_ineligible_sgst || 0) + parseFloat(gstr3b.itc_ineligible_other_sgst || 0),
          parseFloat(gstr3b.tax_paid_itc_sgst || 0)
        ),
        cess: resolvedItc(
          parseFloat(gstr3b.itc_cess || 0),
          parseFloat(gstr3b.itc_net_cess || 0),
          parseFloat(gstr3b.itc_reversed_cess || 0) + parseFloat(gstr3b.itc_reversed_other_cess || 0),
          parseFloat(gstr3b.itc_ineligible_cess || 0) + parseFloat(gstr3b.itc_ineligible_other_cess || 0),
          parseFloat(gstr3b.tax_paid_itc_cess || 0)
        ),
      };

      reconciliation.itcClaimed.comparisons = [
        {
          field: 'IGST',
          gstr2b: gstr2bTotals.itcAvailable.igst,
          gstr3b: gstr3bItc.igst,
          difference: gstr2bTotals.itcAvailable.igst - gstr3bItc.igst,
          status: Math.abs(gstr2bTotals.itcAvailable.igst - gstr3bItc.igst) < 1 ? 'match' : 'mismatch',
        },
        {
          field: 'CGST',
          gstr2b: gstr2bTotals.itcAvailable.cgst,
          gstr3b: gstr3bItc.cgst,
          difference: gstr2bTotals.itcAvailable.cgst - gstr3bItc.cgst,
          status: Math.abs(gstr2bTotals.itcAvailable.cgst - gstr3bItc.cgst) < 1 ? 'match' : 'mismatch',
        },
        {
          field: 'SGST/UTGST',
          gstr2b: gstr2bTotals.itcAvailable.sgst,
          gstr3b: gstr3bItc.sgst,
          difference: gstr2bTotals.itcAvailable.sgst - gstr3bItc.sgst,
          status: Math.abs(gstr2bTotals.itcAvailable.sgst - gstr3bItc.sgst) < 1 ? 'match' : 'mismatch',
        },
      ];

      // Tax liability comparison
      const outputTax = {
        igst: gstr3bOutward.igst,
        cgst: gstr3bOutward.cgst,
        sgst: gstr3bOutward.sgst,
      };

      const netLiability = {
        igst: outputTax.igst - gstr3bItc.igst,
        cgst: outputTax.cgst - gstr3bItc.cgst,
        sgst: outputTax.sgst - gstr3bItc.sgst,
      };

      const taxPaid = {
        igst: parseFloat(gstr3b.tax_paid_cash_igst || 0) + parseFloat(gstr3b.tax_paid_itc_igst || 0),
        cgst: parseFloat(gstr3b.tax_paid_cash_cgst || 0) + parseFloat(gstr3b.tax_paid_itc_cgst || 0),
        sgst: parseFloat(gstr3b.tax_paid_cash_sgst || 0) + parseFloat(gstr3b.tax_paid_itc_sgst || 0),
      };

      reconciliation.taxLiability.comparisons = [
        {
          field: 'IGST Liability',
          computed: Math.max(netLiability.igst, 0),
          declared: parseFloat(gstr3b.tax_payable_igst || 0),
          paid: taxPaid.igst,
          status: Math.abs(Math.max(netLiability.igst, 0) - parseFloat(gstr3b.tax_payable_igst || 0)) < 1 ? 'match' : 'mismatch',
        },
        {
          field: 'CGST Liability',
          computed: Math.max(netLiability.cgst, 0),
          declared: parseFloat(gstr3b.tax_payable_cgst || 0),
          paid: taxPaid.cgst,
          status: Math.abs(Math.max(netLiability.cgst, 0) - parseFloat(gstr3b.tax_payable_cgst || 0)) < 1 ? 'match' : 'mismatch',
        },
        {
          field: 'SGST/UTGST Liability',
          computed: Math.max(netLiability.sgst, 0),
          declared: parseFloat(gstr3b.tax_payable_sgst || 0),
          paid: taxPaid.sgst,
          status: Math.abs(Math.max(netLiability.sgst, 0) - parseFloat(gstr3b.tax_payable_sgst || 0)) < 1 ? 'match' : 'mismatch',
        },
      ];
    }

    res.json({
      success: true,
      data: {
        gstr3b,
        gstr1Summary,
        gstr1Totals,
        gstr2bSummary,
        gstr2bTotals,
        reconciliation,
      },
    });
  } catch (error) {
    console.error('GSTR-3B reconciliation error:', error);
    res.status(500).json({ success: false, message: 'Failed to perform reconciliation' });
  }
});

// ============================================
// HELPER FUNCTIONS
// ============================================

function aggregateGstr3bRows(rows) {
  if (!rows || rows.length === 0) return null;
  const sumFields = [
    'outward_taxable_igst', 'outward_taxable_cgst', 'outward_taxable_sgst', 'outward_taxable_cess',
    'itc_igst', 'itc_cgst', 'itc_sgst', 'itc_cess',
    'itc_reversed_igst', 'itc_reversed_cgst', 'itc_reversed_sgst', 'itc_reversed_cess',
    'itc_ineligible_igst', 'itc_ineligible_cgst', 'itc_ineligible_sgst', 'itc_ineligible_cess',
    'tax_paid_cash_igst', 'tax_paid_cash_cgst', 'tax_paid_cash_sgst', 'tax_paid_cash_cess',
    'tax_paid_itc_igst', 'tax_paid_itc_cgst', 'tax_paid_itc_sgst', 'tax_paid_itc_cess',
    'tax_payable_igst', 'tax_payable_cgst', 'tax_payable_sgst', 'tax_payable_cess',
  ];
  const base = { ...rows[0] };
  sumFields.forEach((field) => {
    base[field] = rows.reduce((sum, row) => sum + parseFloat(row[field] || 0), 0);
  });
  base.return_period = rows.length === 1 ? rows[0].return_period : null;
  return base;
}

function normalizeInvoiceNumber(invoiceNo) {
  if (!invoiceNo) return '';
  return invoiceNo.toString().trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeGstin(gstin) {
  if (!gstin) return '';
  return gstin.toString().trim().toUpperCase();
}

function compareInvoices(gstr1Item, booksItem) {
  const differences = [];
  const tolerance = 1; // Allow ₹1 tolerance for rounding

  // Compare taxable value
  const gstr1Taxable = parseFloat(gstr1Item.taxable_value || 0);
  const booksTaxable = parseFloat(booksItem.taxable_value || 0);
  if (Math.abs(gstr1Taxable - booksTaxable) > tolerance) {
    differences.push({
      field: 'Taxable Value',
      gstr1: gstr1Taxable,
      books: booksTaxable,
      difference: gstr1Taxable - booksTaxable,
    });
  }

  // Compare IGST
  const gstr1Igst = parseFloat(gstr1Item.igst || 0);
  const booksIgst = parseFloat(booksItem.igst || 0);
  if (Math.abs(gstr1Igst - booksIgst) > tolerance) {
    differences.push({
      field: 'IGST',
      gstr1: gstr1Igst,
      books: booksIgst,
      difference: gstr1Igst - booksIgst,
    });
  }

  // Compare CGST
  const gstr1Cgst = parseFloat(gstr1Item.cgst || 0);
  const booksCgst = parseFloat(booksItem.cgst || 0);
  if (Math.abs(gstr1Cgst - booksCgst) > tolerance) {
    differences.push({
      field: 'CGST',
      gstr1: gstr1Cgst,
      books: booksCgst,
      difference: gstr1Cgst - booksCgst,
    });
  }

  // Compare SGST
  const gstr1Sgst = parseFloat(gstr1Item.sgst || 0);
  const booksSgst = parseFloat(booksItem.sgst || 0);
  if (Math.abs(gstr1Sgst - booksSgst) > tolerance) {
    differences.push({
      field: 'SGST',
      gstr1: gstr1Sgst,
      books: booksSgst,
      difference: gstr1Sgst - booksSgst,
    });
  }

  // Compare invoice date vs book date (reporting uses book date when available)
  const gstr1Date = new Date(gstr1Item.invoice_date).toDateString();
  const booksDateValue = booksItem.book_date || booksItem.invoice_date;
  const booksDate = new Date(booksDateValue).toDateString();
  if (gstr1Date !== booksDate) {
    differences.push({
      field: 'Invoice vs Book Date',
      gstr1: gstr1Item.invoice_date,
      books: booksDateValue,
      difference: 'Date mismatch',
    });
  }

  return differences;
}

function compareEinvoiceInvoices(einvoiceItem, booksItem) {
  const differences = [];
  const tolerance = 1;

  const compareText = (field, einvoiceValue, booksValue, normalizer = (value) => String(value || '').trim().toUpperCase()) => {
    const left = normalizer(einvoiceValue);
    const right = normalizer(booksValue);
    if (left && right && left !== right) {
      differences.push({
        field,
        einvoice: einvoiceValue || '',
        books: booksValue || '',
        difference: 'Mismatch',
      });
    }
  };

  const einvoiceDocumentType = normalizeEinvoiceDocumentType(einvoiceItem.document_type || einvoiceItem.invoice_type);
  const booksDocumentType = classifyBooksEinvoiceDocumentType(booksItem);
  const compareNoteAmountsByMagnitude = isCreditOrDebitNote(einvoiceItem) || isCreditOrDebitNote(booksItem);
  const comparableAmount = (row, field) => {
    const value = parseAmount(row?.[field]);
    return compareNoteAmountsByMagnitude ? Math.abs(value) : value;
  };
  if (einvoiceDocumentType && booksDocumentType && einvoiceDocumentType !== booksDocumentType) {
    differences.push({
      field: 'Document Type',
      einvoice: einvoiceDocumentType,
      books: booksDocumentType,
      difference: 'Mismatch',
    });
  }

  const irnStatus = getEinvoiceIrnStatus(einvoiceItem);
  if (irnStatus !== 'generated') {
    differences.push({
      field: 'IRN Status',
      einvoice: getEinvoiceStatusLabel(irnStatus),
      books: 'Generated E-Invoice required',
      difference: irnStatus === 'cancelled'
        ? 'Cancelled E-Invoice cannot be treated as a valid match'
        : 'E-Invoice is not in generated status',
    });
  }

  compareText('Receiver GSTIN', einvoiceItem.receiver_gstin, booksItem.customer_gstin, normalizeGstin);
  compareText('Place of Supply', einvoiceItem.place_of_supply, booksItem.place_of_supply);

  const einvoiceRate = parseFloat(einvoiceItem.tax_rate || einvoiceItem.rate || 0);
  const booksRate = parseFloat(booksItem.tax_rate || booksItem.rate || 0);
  if ((einvoiceRate || booksRate) && Math.abs(einvoiceRate - booksRate) > 0.01) {
    differences.push({
      field: 'Tax Rate',
      einvoice: einvoiceRate,
      books: booksRate,
      difference: einvoiceRate - booksRate,
    });
  }

  const einvoiceTaxable = comparableAmount(einvoiceItem, 'taxable_value');
  const booksTaxable = comparableAmount(booksItem, 'taxable_value');
  if (Math.abs(einvoiceTaxable - booksTaxable) > tolerance) {
    differences.push({
      field: 'Taxable Value',
      einvoice: einvoiceTaxable,
      books: booksTaxable,
      difference: einvoiceTaxable - booksTaxable,
    });
  }

  const einvoiceIgst = comparableAmount(einvoiceItem, 'igst');
  const booksIgst = comparableAmount(booksItem, 'igst');
  if (Math.abs(einvoiceIgst - booksIgst) > tolerance) {
    differences.push({
      field: 'IGST',
      einvoice: einvoiceIgst,
      books: booksIgst,
      difference: einvoiceIgst - booksIgst,
    });
  }

  const einvoiceCgst = comparableAmount(einvoiceItem, 'cgst');
  const booksCgst = comparableAmount(booksItem, 'cgst');
  if (Math.abs(einvoiceCgst - booksCgst) > tolerance) {
    differences.push({
      field: 'CGST',
      einvoice: einvoiceCgst,
      books: booksCgst,
      difference: einvoiceCgst - booksCgst,
    });
  }

  const einvoiceSgst = comparableAmount(einvoiceItem, 'sgst');
  const booksSgst = comparableAmount(booksItem, 'sgst');
  if (Math.abs(einvoiceSgst - booksSgst) > tolerance) {
    differences.push({
      field: 'SGST',
      einvoice: einvoiceSgst,
      books: booksSgst,
      difference: einvoiceSgst - booksSgst,
    });
  }

  const einvoiceCess = comparableAmount(einvoiceItem, 'cess');
  const booksCess = comparableAmount(booksItem, 'cess');
  if (Math.abs(einvoiceCess - booksCess) > tolerance) {
    differences.push({
      field: 'CESS',
      einvoice: einvoiceCess,
      books: booksCess,
      difference: einvoiceCess - booksCess,
    });
  }

  const einvoiceValue = comparableAmount(einvoiceItem, 'invoice_value');
  const booksValue = comparableAmount(booksItem, 'invoice_value');
  if ((einvoiceValue || booksValue) && Math.abs(einvoiceValue - booksValue) > tolerance) {
    differences.push({
      field: 'Invoice Value',
      einvoice: einvoiceValue,
      books: booksValue,
      difference: einvoiceValue - booksValue,
    });
  }

  const einvoiceDate = parseDateOnlyUtc(einvoiceItem.invoice_date);
  const booksDateValue = booksItem.book_date || booksItem.invoice_date;
  const booksDate = parseDateOnlyUtc(booksDateValue);
  if (einvoiceDate !== null && booksDate !== null && einvoiceDate !== booksDate) {
    differences.push({
      field: 'Invoice vs Book Date',
      einvoice: einvoiceItem.invoice_date,
      books: booksDateValue,
      difference: 'Date mismatch',
    });
  }

  return differences;
}

function comparePurchaseInvoices(gstr2bItem, booksItem) {
  const differences = [];
  const tolerance = 1;

  // Compare taxable value
  const gstr2bTaxable = parseFloat(gstr2bItem.taxable_value || 0);
  const booksTaxable = parseFloat(booksItem.taxable_value || 0);
  if (Math.abs(gstr2bTaxable - booksTaxable) > tolerance) {
    differences.push({
      field: 'Taxable Value',
      gstr2b: gstr2bTaxable,
      books: booksTaxable,
      difference: gstr2bTaxable - booksTaxable,
    });
  }

  // Compare IGST
  const gstr2bIgst = parseFloat(gstr2bItem.igst || 0);
  const booksIgst = parseFloat(booksItem.igst || 0);
  if (Math.abs(gstr2bIgst - booksIgst) > tolerance) {
    differences.push({
      field: 'IGST',
      gstr2b: gstr2bIgst,
      books: booksIgst,
      difference: gstr2bIgst - booksIgst,
    });
  }

  // Compare CGST
  const gstr2bCgst = parseFloat(gstr2bItem.cgst || 0);
  const booksCgst = parseFloat(booksItem.cgst || 0);
  if (Math.abs(gstr2bCgst - booksCgst) > tolerance) {
    differences.push({
      field: 'CGST',
      gstr2b: gstr2bCgst,
      books: booksCgst,
      difference: gstr2bCgst - booksCgst,
    });
  }

  // Compare SGST
  const gstr2bSgst = parseFloat(gstr2bItem.sgst || 0);
  const booksSgst = parseFloat(booksItem.sgst || 0);
  if (Math.abs(gstr2bSgst - booksSgst) > tolerance) {
    differences.push({
      field: 'SGST',
      gstr2b: gstr2bSgst,
      books: booksSgst,
      difference: gstr2bSgst - booksSgst,
    });
  }

  // Compare invoice date vs book date (reporting uses book date when available)
  const gstr2bDate = new Date(gstr2bItem.invoice_date).toDateString();
  const booksDateValue = booksItem.book_voucher_date || booksItem.invoice_date;
  const booksDate = new Date(booksDateValue).toDateString();
  if (gstr2bDate !== booksDate) {
    differences.push({
      field: 'Invoice vs Book Date',
      gstr2b: gstr2bItem.invoice_date,
      books: booksDateValue,
      difference: 'Date mismatch',
    });
  }

  return differences;
}

function checkItcMismatch(gstr2bItem, booksItem) {
  const gstr2bItcAvailable = ['Y', 'Yes', 'Available'].includes(gstr2bItem.itc_availability);
  const booksItcClaimed = booksItem.itc_eligible === true;

  if (gstr2bItcAvailable && !booksItcClaimed) {
    return 'ITC available in GSTR-2B but not claimed in Books';
  }
  
  if (!gstr2bItcAvailable && booksItcClaimed) {
    return `ITC claimed in Books but not available in GSTR-2B. Reason: ${gstr2bItem.reason || 'Unknown'}`;
  }

  return null;
}

module.exports = router;
