const MONEY_TOLERANCE = 1;

const GST_STATE_CODE_TO_NAME = {
  '01': 'JAMMU AND KASHMIR',
  '02': 'HIMACHAL PRADESH',
  '03': 'PUNJAB',
  '04': 'CHANDIGARH',
  '05': 'UTTARAKHAND',
  '06': 'HARYANA',
  '07': 'DELHI',
  '08': 'RAJASTHAN',
  '09': 'UTTAR PRADESH',
  '10': 'BIHAR',
  '11': 'SIKKIM',
  '12': 'ARUNACHAL PRADESH',
  '13': 'NAGALAND',
  '14': 'MANIPUR',
  '15': 'MIZORAM',
  '16': 'TRIPURA',
  '17': 'MEGHALAYA',
  '18': 'ASSAM',
  '19': 'WEST BENGAL',
  '20': 'JHARKHAND',
  '21': 'ODISHA',
  '22': 'CHHATTISGARH',
  '23': 'MADHYA PRADESH',
  '24': 'GUJARAT',
  '25': 'DAMAN AND DIU',
  '26': 'DADRA AND NAGAR HAVELI AND DAMAN AND DIU',
  '27': 'MAHARASHTRA',
  '28': 'ANDHRA PRADESH',
  '29': 'KARNATAKA',
  '30': 'GOA',
  '31': 'LAKSHADWEEP',
  '32': 'KERALA',
  '33': 'TAMIL NADU',
  '34': 'PUDUCHERRY',
  '35': 'ANDAMAN AND NICOBAR ISLANDS',
  '36': 'TELANGANA',
  '37': 'ANDHRA PRADESH',
  '38': 'LADAKH',
  '97': 'OTHER TERRITORY',
};

const GST_STATE_NAME_TO_CODE = Object.entries(GST_STATE_CODE_TO_NAME).reduce((acc, [code, name]) => {
  const key = name.replace(/[^A-Z0-9]/g, '');
  if (!acc[key]) acc[key] = code;
  return acc;
}, {});

function normalizeInvoiceNumber(value) {
  if (!value) return '';
  return String(value).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizeText(value) {
  return String(value || '').trim().toUpperCase();
}

function normalizeGstin(value) {
  return normalizeText(value);
}

function normalizeDateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function normalizePos(value) {
  const raw = normalizeText(value);
  if (!raw) return '';
  const code = raw.match(/\b\d{2}\b/);
  if (code && GST_STATE_CODE_TO_NAME[code[0]]) return code[0];
  const withoutPrefix = raw.replace(/^\d{1,2}\s*[-–]\s*/, '');
  const normalizedName = withoutPrefix.replace(/[^A-Z0-9]/g, '');
  return GST_STATE_NAME_TO_CODE[normalizedName] || normalizedName;
}

function numberValue(value) {
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function moneyDiff(gstr2b, books) {
  const left = numberValue(gstr2b);
  const right = numberValue(books);
  return {
    gstr2b: left,
    books: right,
    difference: left - right,
    mismatched: Math.abs(left - right) > MONEY_TOLERANCE,
  };
}

function isTruthyFlag(value) {
  const normalized = normalizeText(value);
  return ['Y', 'YES', 'TRUE', 'AVAILABLE', 'AVAIL', 'ELIGIBLE', '1'].includes(normalized);
}

function isFalseyFlag(value) {
  const normalized = normalizeText(value);
  return ['N', 'NO', 'FALSE', 'UNAVAILABLE', 'NOT AVAILABLE', 'INELIGIBLE', '0'].includes(normalized);
}

function isGstr2bItcAvailable(value) {
  if (value === null || value === undefined || value === '') return true;
  if (isFalseyFlag(value)) return false;
  if (isTruthyFlag(value)) return true;
  return true;
}

function isBooksItcClaimed(value) {
  if (value === false) return false;
  if (value === true) return true;
  if (value === null || value === undefined || value === '') return true;
  if (isFalseyFlag(value)) return false;
  if (isTruthyFlag(value)) return true;
  return true;
}

function inferGstr2bSection(row = {}) {
  if (row.is_rejected === true || normalizeText(row.is_rejected) === 'TRUE') return 'REJECTED';
  const raw = normalizeText(row.document_type || row.invoice_type || row.note_type || row.source_type);
  const note = normalizeText(row.note_type);
  const source = normalizeText(row.source_type);
  const reverseCharge = normalizeText(row.reverse_charge);

  if (raw.includes('ISD') || source.includes('ISD')) return 'ISD';
  if (raw.includes('IMPGSEZ')) return 'IMPORT_SEZ';
  if (raw.includes('IMPG') || raw.includes('IMPORT')) return 'IMPORT';
  if (raw.includes('CDN') || raw.includes('DNR') || note.includes('CREDIT') || note.includes('DEBIT')) {
    return 'CREDIT_DEBIT_NOTE';
  }
  if (raw.includes('B2BA') || raw.includes('AMEND')) return 'B2B_AMENDMENT';
  if (reverseCharge === 'Y' || reverseCharge === 'YES' || raw.includes('RCM')) return 'RCM';
  if (raw.includes('B2B')) return 'B2B';
  return raw || 'B2B';
}

function inferBooksPurchaseSection(row = {}) {
  const raw = normalizeText(row.invoice_type || row.note_type || row.voucher_type);
  const note = normalizeText(row.note_type);
  const reverseCharge = normalizeText(row.reverse_charge);

  if (raw.includes('ISD')) return 'ISD';
  if (raw.includes('IMPGSEZ')) return 'IMPORT_SEZ';
  if (raw.includes('IMPG') || raw.includes('IMPORT') || row.boe_number || row.boe_date) return 'IMPORT';
  if (raw.includes('CDN') || raw.includes('DNR') || note.includes('CREDIT') || note.includes('DEBIT')) {
    return 'CREDIT_DEBIT_NOTE';
  }
  if (reverseCharge === 'Y' || reverseCharge === 'YES' || raw.includes('RCM')) return 'RCM';
  if (raw.includes('B2B')) return 'B2B';
  return raw || 'B2B';
}

function formatSection(section) {
  if (section === 'CREDIT_DEBIT_NOTE') return 'Credit/Debit Note';
  if (section === 'IMPORT_SEZ') return 'Import SEZ';
  if (section === 'B2B_AMENDMENT') return 'B2B Amendment';
  return section || '-';
}

function difference(field, code, gstr2b, books, diffValue = null) {
  return {
    field,
    code,
    gstr2b,
    books,
    difference: diffValue,
  };
}

function comparePurchaseItcInvoices(gstr2bItem = {}, booksItem = {}) {
  const differences = [];

  const gstr2bInvoice = normalizeInvoiceNumber(gstr2bItem.invoice_number);
  const booksInvoice = normalizeInvoiceNumber(booksItem.invoice_number);
  if (gstr2bInvoice && booksInvoice && gstr2bInvoice !== booksInvoice) {
    differences.push(difference(
      'Invoice Number',
      'INVOICE_NUMBER_MISMATCH',
      gstr2bItem.invoice_number || '',
      booksItem.invoice_number || '',
      'Invoice number mismatch'
    ));
  }

  const gstr2bSection = inferGstr2bSection(gstr2bItem);
  const booksSection = inferBooksPurchaseSection(booksItem);
  if (gstr2bSection && booksSection && gstr2bSection !== booksSection) {
    differences.push(difference(
      'Classification',
      'SECTION_MISMATCH',
      formatSection(gstr2bSection),
      formatSection(booksSection),
      `${formatSection(gstr2bSection)} vs ${formatSection(booksSection)}`
    ));
  }

  const gstr2bGstin = normalizeGstin(gstr2bItem.supplier_gstin);
  const booksGstin = normalizeGstin(booksItem.supplier_gstin);
  if (gstr2bGstin && booksGstin && gstr2bGstin !== booksGstin) {
    differences.push(difference(
      'Supplier GSTIN',
      'GSTIN_MISMATCH',
      gstr2bGstin,
      booksGstin,
      'Supplier GSTIN mismatch'
    ));
  }

  const gstr2bPos = normalizePos(gstr2bItem.place_of_supply);
  const booksPos = normalizePos(booksItem.place_of_supply);
  if (gstr2bPos && booksPos && gstr2bPos !== booksPos) {
    differences.push(difference(
      'Place of Supply',
      'POS_MISMATCH',
      gstr2bItem.place_of_supply || gstr2bPos,
      booksItem.place_of_supply || booksPos,
      'POS mismatch'
    ));
  }

  [
    ['Taxable Value', 'TAXABLE_VALUE_MISMATCH', 'taxable_value'],
    ['IGST', 'IGST_MISMATCH', 'igst'],
    ['CGST', 'CGST_MISMATCH', 'cgst'],
    ['SGST', 'SGST_MISMATCH', 'sgst'],
    ['CESS', 'CESS_MISMATCH', 'cess'],
    ['Invoice Value', 'INVOICE_VALUE_MISMATCH', 'invoice_value'],
  ].forEach(([field, code, key]) => {
    const amount = moneyDiff(gstr2bItem[key], booksItem[key]);
    if (amount.mismatched) {
      differences.push(difference(field, code, amount.gstr2b, amount.books, amount.difference));
    }
  });

  const gstr2bTax = numberValue(gstr2bItem.igst) + numberValue(gstr2bItem.cgst) + numberValue(gstr2bItem.sgst) + numberValue(gstr2bItem.cess);
  const booksTax = numberValue(booksItem.igst) + numberValue(booksItem.cgst) + numberValue(booksItem.sgst) + numberValue(booksItem.cess);
  const hasTaxHeadMismatch = differences.some((item) => ['IGST_MISMATCH', 'CGST_MISMATCH', 'SGST_MISMATCH', 'CESS_MISMATCH'].includes(item.code));
  if (hasTaxHeadMismatch && Math.abs(gstr2bTax - booksTax) <= MONEY_TOLERANCE) {
    differences.push(difference('Tax Head Split', 'TAX_HEAD_MISMATCH', gstr2bTax, booksTax, 'Tax total matches, head split differs'));
  }

  const gstr2bDate = normalizeDateKey(gstr2bItem.invoice_date);
  const booksDate = normalizeDateKey(booksItem.book_voucher_date || booksItem.invoice_date);
  if (gstr2bDate && booksDate && gstr2bDate !== booksDate) {
    differences.push(difference(
      'Invoice vs Book Date',
      'DATE_MISMATCH',
      gstr2bItem.invoice_date,
      booksItem.book_voucher_date || booksItem.invoice_date,
      'Date mismatch'
    ));
  }

  const gstr2bPeriod = normalizeText(gstr2bItem.return_period);
  const booksPeriod = normalizeText(booksItem.return_period);
  if (gstr2bPeriod && booksPeriod && gstr2bPeriod !== booksPeriod) {
    differences.push(difference(
      'Return Period',
      'RETURN_PERIOD_MISMATCH',
      gstr2bItem.return_period,
      booksItem.return_period,
      'Return period mismatch'
    ));
  }

  return differences;
}

function checkItcMismatch(gstr2bItem = {}, booksItem = {}) {
  const gstr2bItcAvailable = isGstr2bItcAvailable(gstr2bItem.itc_availability);
  const booksItcClaimed = isBooksItcClaimed(booksItem.itc_eligible);

  if (gstr2bItcAvailable && !booksItcClaimed) {
    return {
      issue: 'ITC available in GSTR-2B but not claimed in Books',
      code: 'ITC_AVAILABLE_NOT_CLAIMED',
      action_label: 'ITC Claim Opportunity',
      action_bucket: 'itc_opportunity',
      action_severity: 'info',
    };
  }

  if (!gstr2bItcAvailable && booksItcClaimed) {
    return {
      issue: `ITC claimed in Books but not available in GSTR-2B. Reason: ${gstr2bItem.reason || 'Unknown'}`,
      code: 'ITC_CLAIMED_NOT_AVAILABLE',
      action_label: 'Reverse / Defer ITC',
      action_bucket: 'itc_at_risk',
      action_severity: 'error',
    };
  }

  return null;
}

function chooseCorrectionLabel(differences = []) {
  const codes = new Set(differences.map((item) => item.code));
  if (codes.has('SECTION_MISMATCH')) return 'Classification Review Required';
  if (codes.has('TAX_HEAD_MISMATCH')) return 'Tax Head Reclassification';
  if (codes.has('GSTIN_MISMATCH')) return 'Supplier GSTIN Review';
  if (codes.has('INVOICE_NUMBER_MISMATCH')) return 'Invoice Number Review';
  if (codes.has('POS_MISMATCH')) return 'Place of Supply Review';
  if (codes.has('DATE_MISMATCH')) return 'Period / Date Review';
  if (codes.has('RETURN_PERIOD_MISMATCH')) return 'Return Period Review';
  if ([...codes].some((code) => code.endsWith('_MISMATCH'))) return 'Value / ITC Correction Required';
  return 'Need Correction / Supplier Amendment';
}

function classifyPurchaseItcPair({ gstr2b, books, differences = [], tagType = null, multipleBooks = false } = {}) {
  const itcIssue = checkItcMismatch(gstr2b, books);
  const reasonCodes = [
    ...differences.map((item) => item.code),
    ...(itcIssue ? [itcIssue.code] : []),
  ];

  if (differences.length === 0 && !itcIssue) {
    return {
      tag_status: tagType ? 'tagged' : 'auto_matched',
      reconciliation_status: 'matched',
      action_bucket: 'matched',
      action_label: 'Matched',
      reason_codes: [],
      action_severity: 'success',
      requires_action: false,
      multiple_books: multipleBooks,
    };
  }

  if (itcIssue && differences.length === 0) {
    return {
      tag_status: tagType ? 'tagged' : 'auto_matched',
      reconciliation_status: itcIssue.action_bucket,
      action_bucket: itcIssue.action_bucket,
      action_label: itcIssue.action_label,
      reason_codes: reasonCodes,
      action_severity: itcIssue.action_severity,
      requires_action: true,
      issue: itcIssue.issue,
      multiple_books: multipleBooks,
    };
  }

  if (reasonCodes.includes('SECTION_MISMATCH')) {
    return {
      tag_status: tagType ? 'tagged' : 'auto_matched',
      reconciliation_status: 'classification_issue',
      action_bucket: 'classification_issue',
      action_label: 'Classification Review Required',
      reason_codes: reasonCodes,
      action_severity: 'warning',
      requires_action: true,
      issue: itcIssue?.issue || 'GSTR-2B and Books classify the inward supply differently.',
      multiple_books: multipleBooks,
    };
  }

  return {
    tag_status: tagType ? 'tagged' : 'auto_matched',
    reconciliation_status: itcIssue?.action_bucket || 'need_correction',
    action_bucket: itcIssue?.action_bucket || 'need_correction',
    action_label: itcIssue?.action_label || chooseCorrectionLabel(differences),
    reason_codes: reasonCodes,
    action_severity: itcIssue?.action_severity || 'warning',
    requires_action: true,
    issue: itcIssue?.issue || 'Tagged GSTR-2B and Books purchase values do not match.',
    multiple_books: multipleBooks,
  };
}

function classifyMissingBooksPurchase(row = {}) {
  return {
    tag_status: 'untagged',
    reconciliation_status: 'itc_at_risk',
    action_bucket: 'itc_at_risk',
    action_label: 'ITC at Risk - Missing in GSTR-2B',
    reason_codes: ['MISSING_IN_GSTR2B'],
    action_severity: 'error',
    requires_action: true,
    issue: 'Invoice available in Books but not in GSTR-2B; ITC should be held or supplier follow-up is required.',
    suggested_action: 'Do not consider this invoice for ITC claim until it appears in GSTR-2B or a conscious override is recorded.',
    ...row,
  };
}

function classifyMissingGstr2b(row = {}) {
  return {
    tag_status: 'untagged',
    reconciliation_status: 'potential_itc_claim',
    action_bucket: 'potential_itc_claim',
    action_label: 'Potential ITC Claim - Missing in Books',
    reason_codes: ['MISSING_IN_BOOKS'],
    action_severity: 'info',
    requires_action: true,
    issue: 'Invoice available in GSTR-2B but not in Books; Books purchase entry or claim review may be required.',
    suggested_action: 'Verify whether the purchase is unbooked, booked under another voucher, or intentionally ignored.',
    ...row,
  };
}

function duplicateGroups(rows = [], keyFn = (row) => `${normalizeGstin(row.supplier_gstin)}_${normalizeInvoiceNumber(row.invoice_number)}`) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = keyFn(row);
    if (!key || key === '_') return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return Array.from(groups.entries())
    .filter(([, items]) => items.length > 1)
    .map(([key, items]) => ({ key, records: items }));
}

function classifyDuplicatePurchaseReview({ source, group }) {
  const isGstr2b = source === 'gstr2b';
  const first = group.records[0] || {};
  return {
    id: `${source}-duplicate-${group.key}`,
    source,
    invoice_number: first.invoice_number || group.key,
    supplier_gstin: first.supplier_gstin || '',
    record_count: group.records.length,
    records: group.records,
    tag_status: 'review',
    reconciliation_status: 'review_required',
    action_bucket: 'review_required',
    action_label: isGstr2b ? 'Duplicate in GSTR-2B' : 'Duplicate in Books Purchases',
    reason_codes: [isGstr2b ? 'DUPLICATE_GSTR2B' : 'DUPLICATE_BOOKS_PURCHASES'],
    action_severity: 'warning',
    requires_action: true,
    issue: isGstr2b ? 'Multiple GSTR-2B records share the same supplier GSTIN and invoice number' : 'Multiple Books purchases share the same supplier GSTIN and invoice number',
  };
}

module.exports = {
  MONEY_TOLERANCE,
  normalizeInvoiceNumber,
  normalizeGstin,
  isGstr2bItcAvailable,
  isBooksItcClaimed,
  inferGstr2bSection,
  inferBooksPurchaseSection,
  comparePurchaseItcInvoices,
  checkItcMismatch,
  classifyPurchaseItcPair,
  classifyMissingBooksPurchase,
  classifyMissingGstr2b,
  duplicateGroups,
  classifyDuplicatePurchaseReview,
};
