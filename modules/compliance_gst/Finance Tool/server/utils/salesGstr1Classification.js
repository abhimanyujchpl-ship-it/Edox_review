const VALUE_TOLERANCE = 1;

const toAmount = (value) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const normalizeInvoiceNumber = (invoiceNo) =>
  String(invoiceNo || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

const normalizeGstin = (gstin) => String(gstin || '').trim().toUpperCase();

const normalizeText = (value) =>
  String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '');

const normalizeDate = (value) => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const dmy = raw.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const date = new Date(raw);
  return Number.isNaN(date.getTime()) ? raw : date.toISOString().slice(0, 10);
};

const diffDays = (left, right) => {
  const a = new Date(left);
  const b = new Date(right);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Math.round((a.getTime() - b.getTime()) / 86400000);
};

const isBlankOrUnregistered = (gstin) => {
  const value = normalizeGstin(gstin);
  return !value || ['NA', 'N/A', 'B2C', 'URP', 'UNREGISTERED', 'UNREG'].includes(value);
};

const normalizedType = (type) => normalizeText(type);

function inferGstr1Section(row = {}) {
  const type = normalizedType(row.invoice_type);
  if (type.startsWith('B2CL')) return 'B2CL';
  if (type.startsWith('B2CS') || type === 'B2C') return 'B2C';
  if (type.startsWith('B2B')) return 'B2B';
  if (type.startsWith('CDNUR')) return 'CDNUR';
  if (type.startsWith('CDNR')) return 'CDNR';
  if (type.startsWith('EXP')) return 'EXP';
  if (type.startsWith('SEZ')) return 'SEZ';
  if (type.startsWith('NIL')) return 'NIL';
  if (type.startsWith('HSN')) return 'HSN';
  if (isBlankOrUnregistered(row.receiver_gstin || row.party_gstin)) return 'B2C';
  return 'B2B';
}

function inferBooksSection(row = {}) {
  const type = normalizedType(row.invoice_type || row.note_type);
  if (type.startsWith('B2CL')) return 'B2CL';
  if (type.startsWith('B2C')) return 'B2C';
  if (type.includes('CREDIT') || type.includes('DEBIT') || type.startsWith('CDN')) {
    return isBlankOrUnregistered(row.customer_gstin) ? 'CDNUR' : 'CDNR';
  }
  if (isBlankOrUnregistered(row.customer_gstin)) return 'B2C';
  return 'B2B';
}

const addAmountDifference = (differences, field, gstr1, books) => {
  const left = toAmount(gstr1);
  const right = toAmount(books);
  const difference = left - right;
  if (Math.abs(difference) > VALUE_TOLERANCE) {
    differences.push({ field, gstr1: left, books: right, difference });
  }
};

function compareSalesGstr1Invoices(gstr1 = {}, books = {}) {
  const differences = [];

  addAmountDifference(differences, 'Taxable Value', gstr1.taxable_value, books.taxable_value);
  addAmountDifference(differences, 'IGST', gstr1.igst, books.igst);
  addAmountDifference(differences, 'CGST', gstr1.cgst, books.cgst);
  addAmountDifference(differences, 'SGST', gstr1.sgst, books.sgst);
  addAmountDifference(differences, 'CESS', gstr1.cess, books.cess);

  const gstr1Date = normalizeDate(gstr1.invoice_date);
  const booksDate = normalizeDate(books.invoice_date || books.book_date);
  if (gstr1Date && booksDate && gstr1Date !== booksDate) {
    differences.push({
      field: 'Invoice Date',
      gstr1: gstr1Date,
      books: booksDate,
      varianceDays: diffDays(gstr1Date, booksDate),
    });
  }

  const gstr1Gstin = normalizeGstin(gstr1.party_gstin || gstr1.receiver_gstin);
  const booksGstin = normalizeGstin(books.customer_gstin);
  if (gstr1Gstin && booksGstin && gstr1Gstin !== booksGstin) {
    differences.push({ field: 'GSTIN', gstr1: gstr1Gstin, books: booksGstin });
  }

  const gstr1Pos = normalizeText(gstr1.place_of_supply);
  const booksPos = normalizeText(books.place_of_supply);
  if (gstr1Pos && booksPos && gstr1Pos !== booksPos) {
    differences.push({ field: 'Place of Supply', gstr1: gstr1.place_of_supply, books: books.place_of_supply });
  }

  const gstr1Section = inferGstr1Section(gstr1);
  const booksSection = inferBooksSection(books);
  if (gstr1Section !== booksSection) {
    differences.push({ field: 'Classification', gstr1: gstr1Section, books: booksSection });
  }

  return differences;
}

const hasOnlyDateDifference = (differences) =>
  differences.length > 0 && differences.every((diff) => diff.field === 'Invoice Date' || diff.field === 'Invoice vs Book Date');

function classifySalesGstr1Pair({ gstr1 = {}, books = {}, differences = [], tagType = '', multipleBooks = false } = {}) {
  const reasonCodes = differences.map((diff) => normalizeText(diff.field)).filter(Boolean);

  if (differences.length === 0 || hasOnlyDateDifference(differences)) {
    return {
      reconciliation_status: differences.length === 0 ? 'matched' : 'matched_date_variance',
      action_bucket: 'matched',
      action_label: differences.length === 0 ? 'Matched' : 'Matched - Date Variance',
      action_severity: differences.length === 0 ? 'success' : 'info',
      reason_codes: reasonCodes,
      requires_action: false,
      tag_type: tagType || undefined,
      multiple_books: multipleBooks || undefined,
    };
  }

  const classificationIssue = differences.some((diff) => diff.field === 'Classification' || diff.field === 'GSTIN');
  if (classificationIssue) {
    return {
      reconciliation_status: 'classification_issue',
      action_bucket: 'classification_issue',
      action_label: 'Review Classification',
      action_severity: 'warning',
      reason_codes: reasonCodes,
      requires_action: true,
      tag_type: tagType || undefined,
      multiple_books: multipleBooks || undefined,
    };
  }

  return {
    reconciliation_status: gstr1.is_amended ? 'need_further_amendment' : 'need_amendment',
    action_bucket: 'need_amendment',
    action_label: gstr1.is_amended ? 'Further Amendment Required' : 'Amend GSTR-1',
    action_severity: 'warning',
    reason_codes: reasonCodes,
    requires_action: true,
    tag_type: tagType || undefined,
    multiple_books: multipleBooks || undefined,
  };
}

function classifyMissingBooksSales(row = {}) {
  return {
    ...row,
    reconciliation_status: 'invoice_to_add',
    action_bucket: 'invoice_to_add',
    action_label: 'Invoice to be Added',
    action_severity: 'error',
    reason_codes: ['MISSING_IN_GSTR1'],
    requires_action: true,
  };
}

function classifyMissingGstr1(row = {}) {
  return {
    ...row,
    reconciliation_status: 'delete_from_gstr1',
    action_bucket: 'delete_from_gstr1',
    action_label: 'Delete / Amend from GSTR-1',
    action_severity: 'info',
    reason_codes: ['MISSING_IN_BOOKS'],
    requires_action: true,
  };
}

function duplicateGroups(rows = []) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = normalizeInvoiceNumber(row.invoice_number);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return [...groups.entries()]
    .filter(([, records]) => records.length > 1)
    .map(([invoiceNumber, records]) => ({ invoice_number: invoiceNumber, records }));
}

function classifyDuplicateReview({ source, group } = {}) {
  return {
    source,
    invoice_number: group?.records?.[0]?.invoice_number || group?.invoice_number || '',
    records: group?.records || [],
    record_count: group?.records?.length || 0,
    issue: `Duplicate invoice number in ${source === 'gstr1' ? 'GSTR-1' : 'Books'}`,
    reconciliation_status: 'review_required',
    action_bucket: 'review_required',
    action_label: 'Review Duplicate',
    action_severity: 'warning',
    reason_codes: ['DUPLICATE_INVOICE'],
    requires_action: true,
  };
}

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
