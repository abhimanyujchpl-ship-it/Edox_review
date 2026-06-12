const TOLERANCE = 1;

const toAmount = (value) => {
  const parsed = Number.parseFloat(value || 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

const normalizeInvoiceNumber = (value) =>
  String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const normalizeGstin = (value) =>
  String(value || '').trim().toUpperCase();

const normalizeText = (value) =>
  String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const dateOnly = (value) => {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
};

const typeText = (value) => String(value || '').trim().toUpperCase();

const inferGstr1Section = (row = {}) => {
  const type = typeText(row.effective_invoice_type || row.invoice_type);
  if (type.startsWith('B2CS')) return 'B2C';
  if (type.startsWith('B2CL')) return 'B2CL';
  if (type.startsWith('B2B')) return 'B2B';
  if (type.startsWith('CDNR') || type.startsWith('CDNUR') || type.includes('CREDIT') || type.includes('DEBIT')) return 'CDN';
  if (type.startsWith('EXP')) return 'EXP';
  if (type.startsWith('HSN')) return 'HSN';
  if (type.startsWith('NIL')) return 'NIL';
  if (type.startsWith('AT')) return 'ADVANCE';
  return type || 'B2B';
};

const inferBooksSection = (row = {}) => {
  const type = typeText(row.invoice_type || row.vch_type);
  const noteType = typeText(row.note_type);
  const gstin = normalizeGstin(row.customer_gstin || row.receiver_gstin || row.party_gstin);
  if (type.startsWith('B2C') || ['NA', 'URP', 'UNREGISTERED', 'B2C'].includes(gstin) || !gstin) return 'B2C';
  if (noteType.includes('CREDIT') || noteType.includes('DEBIT') || type.includes('CREDIT') || type.includes('DEBIT')) return 'CDN';
  return 'B2B';
};

const pushAmountDifference = (differences, field, gstr1, books, code) => {
  if (Math.abs(gstr1 - books) <= TOLERANCE) return;
  differences.push({ field, gstr1, books, difference: gstr1 - books, code });
};

const compareSalesGstr1Invoices = (gstr1 = {}, books = {}) => {
  const differences = [];

  pushAmountDifference(differences, 'Taxable Value', toAmount(gstr1.taxable_value), toAmount(books.taxable_value), 'TAXABLE_VALUE_MISMATCH');
  pushAmountDifference(differences, 'IGST', toAmount(gstr1.igst), toAmount(books.igst), 'IGST_MISMATCH');
  pushAmountDifference(differences, 'CGST', toAmount(gstr1.cgst), toAmount(books.cgst), 'CGST_MISMATCH');
  pushAmountDifference(differences, 'SGST', toAmount(gstr1.sgst), toAmount(books.sgst), 'SGST_MISMATCH');
  pushAmountDifference(differences, 'Cess', toAmount(gstr1.cess), toAmount(books.cess), 'CESS_MISMATCH');

  const gstrInvoiceValue = toAmount(gstr1.invoice_value);
  const booksInvoiceValue = toAmount(books.invoice_value);
  if (gstrInvoiceValue || booksInvoiceValue) {
    pushAmountDifference(differences, 'Invoice Value', gstrInvoiceValue, booksInvoiceValue, 'INVOICE_VALUE_MISMATCH');
  }

  const gstrDate = dateOnly(gstr1.invoice_date);
  const booksDate = dateOnly(books.book_date || books.invoice_date);
  if (gstrDate && booksDate && gstrDate !== booksDate) {
    differences.push({
      field: 'Invoice vs Book Date',
      gstr1: gstr1.invoice_date,
      books: books.book_date || books.invoice_date,
      difference: 'Date mismatch',
      code: 'DATE_MISMATCH',
    });
  }

  const gstrGstin = normalizeGstin(gstr1.receiver_gstin || gstr1.party_gstin);
  const booksGstin = normalizeGstin(books.customer_gstin);
  if (gstrGstin && booksGstin && gstrGstin !== booksGstin) {
    differences.push({ field: 'GSTIN', gstr1: gstrGstin, books: booksGstin, difference: 'GSTIN mismatch', code: 'GSTIN_MISMATCH' });
  }

  const gstrPos = normalizeText(gstr1.place_of_supply);
  const booksPos = normalizeText(books.place_of_supply);
  if (gstrPos && booksPos && gstrPos !== booksPos) {
    differences.push({ field: 'Place of Supply', gstr1: gstr1.place_of_supply, books: books.place_of_supply, difference: 'POS mismatch', code: 'POS_MISMATCH' });
  }

  const gstrSection = inferGstr1Section(gstr1);
  const booksSection = inferBooksSection(books);
  if (gstrSection !== booksSection && !(['B2B', 'CDN'].includes(gstrSection) && ['B2B', 'CDN'].includes(booksSection))) {
    differences.push({ field: 'Invoice Classification', gstr1: gstrSection, books: booksSection, difference: 'Classification mismatch', code: 'SECTION_MISMATCH' });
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

const classifySalesGstr1Pair = ({ differences = [], multipleBooks = false } = {}) => {
  if (!differences.length && !multipleBooks) {
    return action('matched', 'Matched', 'success');
  }

  const reasonCodes = differences.map((diff) => diff.code || diff.field).filter(Boolean);
  if (reasonCodes.includes('SECTION_MISMATCH')) {
    return action('classification_issue', 'Classification Issue', 'warning', reasonCodes);
  }

  if (!differences.length && multipleBooks) {
    return action('review_required', 'Multiple Books Matched', 'warning', ['MULTIPLE_BOOKS']);
  }

  return action('need_amendment', 'Need Amendment', 'warning', reasonCodes);
};

const classifyMissingBooksSales = (row = {}) => ({
  ...row,
  ...action('invoice_to_add', 'Invoice to be Added', 'error', ['MISSING_IN_GSTR1']),
  issue: 'Invoice present in Books but missing in GSTR-1',
});

const classifyMissingGstr1 = (row = {}) => ({
  ...row,
  ...action('delete_from_gstr1', 'Delete / Amend from GSTR-1', 'info', ['MISSING_IN_BOOKS']),
  issue: 'Invoice present in GSTR-1 but missing in Books',
});

const duplicateGroups = (rows = []) => {
  const groups = new Map();
  rows.forEach((row) => {
    const invoice = normalizeInvoiceNumber(row.invoice_number);
    if (!invoice) return;
    const party = normalizeGstin(row.receiver_gstin || row.party_gstin || row.customer_gstin);
    const key = `${party}|${invoice}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return Array.from(groups.values()).filter((group) => group.length > 1);
};

const classifyDuplicateReview = ({ source, group = [] } = {}) => ({
  source,
  records: group,
  record_count: group.length,
  invoice_number: group[0]?.invoice_number || '',
  ...action('review_required', 'Review Duplicate Invoices', 'warning', ['DUPLICATE_INVOICE']),
  issue: `Duplicate invoice number found in ${source || 'source'}`,
});

module.exports = {
  compareSalesGstr1Invoices,
  inferGstr1Section,
  inferBooksSection,
  classifySalesGstr1Pair,
  classifyMissingBooksSales,
  classifyMissingGstr1,
  duplicateGroups,
  classifyDuplicateReview,
};
