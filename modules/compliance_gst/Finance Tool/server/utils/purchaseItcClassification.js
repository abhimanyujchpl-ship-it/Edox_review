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

function isGstr2bItcAvailable(value) {
  const normalized = normalizeText(value);
  return ['Y', 'YES', 'AVAILABLE', 'ITCAVAILABLE', 'TRUE', '1'].includes(normalized);
}

function isBooksItcClaimed(value) {
  if (typeof value === 'boolean') return value;
  const normalized = normalizeText(value);
  return ['Y', 'YES', 'ELIGIBLE', 'CLAIMED', 'TRUE', '1'].includes(normalized);
}

const addAmountDifference = (differences, field, gstr2b, books) => {
  const left = toAmount(gstr2b);
  const right = toAmount(books);
  const difference = left - right;
  if (Math.abs(difference) > VALUE_TOLERANCE) {
    differences.push({ field, gstr2b: left, books: right, difference });
  }
};

function comparePurchaseItcInvoices(gstr2b = {}, books = {}) {
  const differences = [];

  addAmountDifference(differences, 'Taxable Value', gstr2b.taxable_value, books.taxable_value);
  addAmountDifference(differences, 'IGST', gstr2b.igst, books.igst);
  addAmountDifference(differences, 'CGST', gstr2b.cgst, books.cgst);
  addAmountDifference(differences, 'SGST', gstr2b.sgst, books.sgst);
  addAmountDifference(differences, 'CESS', gstr2b.cess, books.cess);

  const gstr2bDate = normalizeDate(gstr2b.invoice_date);
  const booksDate = normalizeDate(books.invoice_date || books.book_date);
  if (gstr2bDate && booksDate && gstr2bDate !== booksDate) {
    differences.push({
      field: 'Invoice Date',
      gstr2b: gstr2bDate,
      books: booksDate,
      varianceDays: diffDays(gstr2bDate, booksDate),
    });
  }

  const gstr2bGstin = normalizeGstin(gstr2b.supplier_gstin);
  const booksGstin = normalizeGstin(books.supplier_gstin);
  if (gstr2bGstin && booksGstin && gstr2bGstin !== booksGstin) {
    differences.push({ field: 'Supplier GSTIN', gstr2b: gstr2bGstin, books: booksGstin });
  }

  const gstr2bItc = isGstr2bItcAvailable(gstr2b.itc_availability);
  const booksItc = isBooksItcClaimed(books.itc_eligible ?? books.itc_claimed);
  if (gstr2b.itc_availability !== undefined && (books.itc_eligible !== undefined || books.itc_claimed !== undefined) && gstr2bItc !== booksItc) {
    differences.push({
      field: 'ITC Eligibility',
      gstr2b: gstr2b.itc_availability,
      books: booksItc ? 'Eligible' : 'Not Eligible',
      code: gstr2bItc ? 'ITC_OPPORTUNITY' : 'ITC_AT_RISK',
    });
  }

  return differences;
}

const hasOnlyDateDifference = (differences) =>
  differences.length > 0 && differences.every((diff) => diff.field === 'Invoice Date' || diff.field === 'Invoice vs Book Date');

function classifyPurchaseItcPair({ gstr2b = {}, books = {}, differences = [], tagType = '', multipleBooks = false } = {}) {
  const reasonCodes = differences.map((diff) => diff.code || normalizeText(diff.field)).filter(Boolean);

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

  const hasItcAtRisk = differences.some((diff) => diff.code === 'ITC_AT_RISK');
  const hasItcOpportunity = differences.some((diff) => diff.code === 'ITC_OPPORTUNITY');
  const hasClassificationIssue = differences.some((diff) => diff.field === 'Supplier GSTIN');

  if (hasItcAtRisk) {
    return {
      reconciliation_status: 'itc_at_risk',
      action_bucket: 'itc_at_risk',
      action_label: 'ITC at Risk',
      action_severity: 'error',
      reason_codes: reasonCodes,
      requires_action: true,
      gstr2bItc: gstr2b.itc_availability,
      booksItc: isBooksItcClaimed(books.itc_eligible ?? books.itc_claimed),
      tag_type: tagType || undefined,
      multiple_books: multipleBooks || undefined,
    };
  }

  if (hasItcOpportunity) {
    return {
      reconciliation_status: 'itc_opportunity',
      action_bucket: 'itc_opportunity',
      action_label: 'ITC Opportunity',
      action_severity: 'info',
      reason_codes: reasonCodes,
      requires_action: true,
      gstr2bItc: gstr2b.itc_availability,
      booksItc: isBooksItcClaimed(books.itc_eligible ?? books.itc_claimed),
      tag_type: tagType || undefined,
      multiple_books: multipleBooks || undefined,
    };
  }

  if (hasClassificationIssue) {
    return {
      reconciliation_status: 'classification_issue',
      action_bucket: 'classification_issue',
      action_label: 'Review Supplier Classification',
      action_severity: 'warning',
      reason_codes: reasonCodes,
      requires_action: true,
      tag_type: tagType || undefined,
      multiple_books: multipleBooks || undefined,
    };
  }

  return {
    reconciliation_status: 'need_correction',
    action_bucket: 'need_correction',
    action_label: 'Correction Required',
    action_severity: 'warning',
    reason_codes: reasonCodes,
    requires_action: true,
    tag_type: tagType || undefined,
    multiple_books: multipleBooks || undefined,
  };
}

function classifyMissingBooksPurchase(row = {}) {
  return {
    ...row,
    reconciliation_status: 'missing_in_2b',
    action_bucket: 'itc_at_risk',
    action_label: 'Missing in GSTR-2B',
    action_severity: 'error',
    reason_codes: ['MISSING_IN_2B', 'ITC_AT_RISK'],
    requires_action: true,
  };
}

function classifyMissingGstr2b(row = {}) {
  return {
    ...row,
    reconciliation_status: 'missing_in_books',
    action_bucket: 'itc_opportunity',
    action_label: 'Missing in Books',
    action_severity: 'info',
    reason_codes: ['MISSING_IN_BOOKS', 'ITC_OPPORTUNITY'],
    requires_action: true,
  };
}

function duplicateGroups(rows = []) {
  const groups = new Map();
  rows.forEach((row) => {
    const invoice = normalizeInvoiceNumber(row.invoice_number);
    if (!invoice) return;
    const key = `${normalizeGstin(row.supplier_gstin)}|${invoice}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return [...groups.entries()]
    .filter(([, records]) => records.length > 1)
    .map(([key, records]) => ({ key, invoice_number: records[0]?.invoice_number || key, records }));
}

function classifyDuplicatePurchaseReview({ source, group } = {}) {
  return {
    source,
    invoice_number: group?.records?.[0]?.invoice_number || group?.invoice_number || '',
    records: group?.records || [],
    record_count: group?.records?.length || 0,
    issue: `Duplicate invoice number in ${source === 'gstr2b' ? 'GSTR-2B' : 'Books'}`,
    reconciliation_status: 'review_required',
    action_bucket: 'review_required',
    action_label: 'Review Duplicate',
    action_severity: 'warning',
    reason_codes: ['DUPLICATE_INVOICE'],
    requires_action: true,
  };
}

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
