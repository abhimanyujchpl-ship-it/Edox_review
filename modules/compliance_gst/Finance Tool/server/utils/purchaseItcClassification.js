const TOLERANCE = 1;

const toAmount = (value) => {
  const parsed = Number.parseFloat(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const normalizeInvoiceNumber = (value) =>
  String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const normalizeGstin = (value) =>
  String(value || '').trim().toUpperCase();

const dateOnly = (value) => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
};

const positiveWords = new Set(['Y', 'YES', 'TRUE', '1', 'AVAILABLE', 'AVAIL', 'ELIGIBLE', 'CLAIMED']);
const negativeWords = new Set(['N', 'NO', 'FALSE', '0', 'NOT AVAILABLE', 'INELIGIBLE', 'BLOCKED']);

const normalizeFlag = (value) => String(value ?? '').trim().toUpperCase().replace(/\s+/g, ' ');

const isGstr2bItcAvailable = (value) => {
  const normalized = normalizeFlag(value);
  if (!normalized) return false;
  if (positiveWords.has(normalized)) return true;
  if (negativeWords.has(normalized)) return false;
  return normalized.includes('AVAIL') && !normalized.includes('NOT');
};

const isBooksItcClaimed = (value) => {
  if (value === true) return true;
  const normalized = normalizeFlag(value);
  if (!normalized) return false;
  if (positiveWords.has(normalized)) return true;
  if (negativeWords.has(normalized)) return false;
  return normalized.includes('ELIG') || normalized.includes('CLAIM');
};

const pushAmountDifference = (differences, field, gstr2b, books, code) => {
  if (Math.abs(gstr2b - books) <= TOLERANCE) return;
  differences.push({ field, gstr2b, books, difference: gstr2b - books, code });
};

const comparePurchaseItcInvoices = (gstr2b = {}, books = {}) => {
  const differences = [];

  pushAmountDifference(differences, 'Taxable Value', toAmount(gstr2b.taxable_value), toAmount(books.taxable_value), 'TAXABLE_VALUE_MISMATCH');
  pushAmountDifference(differences, 'IGST', toAmount(gstr2b.igst), toAmount(books.igst), 'IGST_MISMATCH');
  pushAmountDifference(differences, 'CGST', toAmount(gstr2b.cgst), toAmount(books.cgst), 'CGST_MISMATCH');
  pushAmountDifference(differences, 'SGST', toAmount(gstr2b.sgst), toAmount(books.sgst), 'SGST_MISMATCH');
  pushAmountDifference(differences, 'Cess', toAmount(gstr2b.cess), toAmount(books.cess), 'CESS_MISMATCH');

  const gstrInvoiceValue = toAmount(gstr2b.invoice_value);
  const booksInvoiceValue = toAmount(books.invoice_value);
  if (gstrInvoiceValue || booksInvoiceValue) {
    pushAmountDifference(differences, 'Invoice Value', gstrInvoiceValue, booksInvoiceValue, 'INVOICE_VALUE_MISMATCH');
  }

  const gstrDate = dateOnly(gstr2b.invoice_date);
  const booksDate = dateOnly(books.book_voucher_date || books.invoice_date);
  if (gstrDate && booksDate && gstrDate !== booksDate) {
    differences.push({
      field: 'Invoice vs Book Date',
      gstr2b: gstr2b.invoice_date,
      books: books.book_voucher_date || books.invoice_date,
      difference: 'Date mismatch',
      code: 'DATE_MISMATCH',
    });
  }

  const gstrGstin = normalizeGstin(gstr2b.supplier_gstin);
  const booksGstin = normalizeGstin(books.supplier_gstin);
  if (gstrGstin && booksGstin && gstrGstin !== booksGstin) {
    differences.push({ field: 'Supplier GSTIN', gstr2b: gstrGstin, books: booksGstin, difference: 'GSTIN mismatch', code: 'SUPPLIER_GSTIN_MISMATCH' });
  }

  const available = isGstr2bItcAvailable(gstr2b.itc_availability);
  const claimed = isBooksItcClaimed(books.itc_eligible ?? books.itc_claimed);
  if (!available && claimed) {
    differences.push({ field: 'ITC Availability', gstr2b: gstr2b.itc_availability, books: books.itc_eligible, difference: 'ITC claimed in books but not available in GSTR-2B', code: 'ITC_BOOKS_CLAIMED_BUT_2B_NOT_AVAILABLE' });
  } else if (available && !claimed) {
    differences.push({ field: 'ITC Availability', gstr2b: gstr2b.itc_availability, books: books.itc_eligible, difference: 'ITC available in GSTR-2B but not claimed in books', code: 'ITC_2B_AVAILABLE_BUT_BOOKS_NOT_CLAIMED' });
  }

  return differences;
};

const action = (bucket, label, severity, reasonCodes = []) => ({
  action_bucket: bucket,
  reconciliation_status: bucket,
  action_label: label,
  action_severity: severity,
  reason_codes: reasonCodes,
  requires_action: bucket !== 'matched',
});

const classifyPurchaseItcPair = ({ differences = [], multipleBooks = false } = {}) => {
  if (!differences.length && !multipleBooks) {
    return action('matched', 'Matched', 'success');
  }

  const reasonCodes = differences.map((diff) => diff.code || diff.field).filter(Boolean);
  if (reasonCodes.includes('SUPPLIER_GSTIN_MISMATCH')) {
    return action('classification_issue', 'Classification Issue', 'warning', reasonCodes);
  }
  if (reasonCodes.includes('ITC_BOOKS_CLAIMED_BUT_2B_NOT_AVAILABLE')) {
    return action('itc_at_risk', 'ITC at Risk', 'error', reasonCodes);
  }
  if (reasonCodes.includes('ITC_2B_AVAILABLE_BUT_BOOKS_NOT_CLAIMED')) {
    return action('itc_opportunity', 'ITC Opportunity', 'info', reasonCodes);
  }
  if (!differences.length && multipleBooks) {
    return action('review_required', 'Multiple Books Matched', 'warning', ['MULTIPLE_BOOKS']);
  }

  return action('need_correction', 'Need Correction', 'warning', reasonCodes);
};

const classifyMissingBooksPurchase = (row = {}) => ({
  ...row,
  ...action('itc_at_risk', 'Missing in GSTR-2B', 'error', ['MISSING_IN_GSTR2B', 'ITC_AT_RISK']),
  issue: 'Purchase present in Books but missing in GSTR-2B',
});

const classifyMissingGstr2b = (row = {}) => ({
  ...row,
  ...action('itc_opportunity', 'Missing in Books', 'info', ['MISSING_IN_BOOKS', 'ITC_OPPORTUNITY']),
  issue: 'Invoice present in GSTR-2B but missing in Books',
});

const duplicateGroups = (rows = []) => {
  const groups = new Map();
  rows.forEach((row) => {
    const invoice = normalizeInvoiceNumber(row.invoice_number);
    if (!invoice) return;
    const supplier = normalizeGstin(row.supplier_gstin);
    const key = `${supplier}|${invoice}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return Array.from(groups.values()).filter((group) => group.length > 1);
};

const classifyDuplicatePurchaseReview = ({ source, group = [] } = {}) => ({
  source,
  records: group,
  record_count: group.length,
  invoice_number: group[0]?.invoice_number || '',
  ...action('review_required', 'Review Duplicate Invoices', 'warning', ['DUPLICATE_INVOICE']),
  issue: `Duplicate invoice number found in ${source || 'source'}`,
});

module.exports = {
  comparePurchaseItcInvoices,
  classifyPurchaseItcPair,
  classifyMissingBooksPurchase,
  classifyMissingGstr2b,
  duplicateGroups,
  classifyDuplicatePurchaseReview,
  isGstr2bItcAvailable,
  isBooksItcClaimed,
};
