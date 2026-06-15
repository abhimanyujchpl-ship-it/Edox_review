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

function isValidGstin(value) {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(normalizeGstin(value));
}

function numberValue(value) {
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
}

function noteSignal(row = {}) {
  return [
    row.note_type,
    row.document_type,
    row.invoice_type,
    row.vch_type,
    row.voucher_reference,
    row.invoice_number,
  ].map((value) => String(value || '').toLowerCase()).join(' ');
}

function hasDebitNoteSignal(row = {}) {
  return /\b(debit|dr[ ._-]?note|dn|dbn)\b/.test(noteSignal(row));
}

function hasCreditNoteSignal(row = {}) {
  if (hasDebitNoteSignal(row)) return false;
  return /\b(credit|cr[ ._-]?note|cn|crn)\b/.test(noteSignal(row))
    || numberValue(row.taxable_value) < 0
    || numberValue(row.invoice_value) < 0;
}

function isCreditOrDebitNote(row = {}) {
  return hasCreditNoteSignal(row)
    || hasDebitNoteSignal(row)
    || ['CDNR', 'CDNUR'].includes(normalizeText(row.document_type || row.invoice_type));
}

function moneyDiff(gstr1, books, options = {}) {
  const rawLeft = numberValue(gstr1);
  const rawRight = numberValue(books);
  const left = options.absolute ? Math.abs(rawLeft) : rawLeft;
  const right = options.absolute ? Math.abs(rawRight) : rawRight;
  return {
    gstr1: left,
    books: right,
    difference: left - right,
    mismatched: Math.abs(left - right) > MONEY_TOLERANCE,
  };
}

function inferGstr1Section(row = {}) {
  const type = normalizeText(row.invoice_type);
  if (type.includes('B2B')) return 'B2B';
  if (type.includes('B2CL')) return 'B2CL';
  if (type.includes('B2CS') || type === 'B2C') return 'B2C';
  if (type.includes('CDNR') || type.includes('CDNUR') || type.includes('CREDIT') || type.includes('DEBIT')) {
    return 'CREDIT_DEBIT_NOTE';
  }
  if (type.includes('EXP') || type.includes('EXPORT')) return 'EXPORT';
  if (type.includes('NIL') || type.includes('EXEMPT')) return 'NIL_EXEMPT';
  if (type.includes('HSN')) return 'HSN';
  return type || (isValidGstin(row.receiver_gstin || row.party_gstin) ? 'B2B' : 'B2C');
}

function inferBooksSection(row = {}) {
  const type = normalizeText(row.invoice_type);
  if (type.includes('B2B')) return 'B2B';
  if (type.includes('B2CL')) return 'B2CL';
  if (type.includes('B2CS') || type.includes('B2C')) return 'B2C';
  if (type.includes('CDNR') || type.includes('CDNUR') || type.includes('CREDIT') || type.includes('DEBIT')) {
    return 'CREDIT_DEBIT_NOTE';
  }
  if (type.includes('EXP') || type.includes('EXPORT')) return 'EXPORT';
  return isValidGstin(row.customer_gstin) ? 'B2B' : 'B2C';
}

function formatSection(section) {
  if (section === 'CREDIT_DEBIT_NOTE') return 'Credit/Debit Note';
  if (section === 'NIL_EXEMPT') return 'Nil/Exempt';
  return section || '-';
}

function difference(field, code, gstr1, books, diffValue = null) {
  return {
    field,
    code,
    gstr1,
    books,
    difference: diffValue,
  };
}

function compareSalesGstr1Invoices(gstr1Item = {}, booksItem = {}) {
  const differences = [];

  const gstr1Invoice = normalizeInvoiceNumber(gstr1Item.invoice_number);
  const booksInvoice = normalizeInvoiceNumber(booksItem.invoice_number);
  if (gstr1Invoice && booksInvoice && gstr1Invoice !== booksInvoice) {
    differences.push(difference(
      'Invoice Number',
      'INVOICE_NUMBER_MISMATCH',
      gstr1Item.invoice_number || '',
      booksItem.invoice_number || '',
      'Invoice number mismatch'
    ));
  }

  const gstr1Section = inferGstr1Section(gstr1Item);
  const booksSection = inferBooksSection(booksItem);
  if (gstr1Section && booksSection && gstr1Section !== booksSection) {
    differences.push(difference(
      'Classification',
      'SECTION_MISMATCH',
      formatSection(gstr1Section),
      formatSection(booksSection),
      `${formatSection(gstr1Section)} vs ${formatSection(booksSection)}`
    ));
  }

  const gstr1Gstin = normalizeGstin(gstr1Item.party_gstin || gstr1Item.receiver_gstin);
  const booksGstin = normalizeGstin(booksItem.customer_gstin);
  const gstinRequired = gstr1Section === 'B2B' || booksSection === 'B2B';
  if (gstinRequired && gstr1Gstin !== booksGstin) {
    differences.push(difference(
      'Customer GSTIN',
      'GSTIN_MISMATCH',
      gstr1Gstin || '-',
      booksGstin || '-',
      'GSTIN mismatch'
    ));
  }

  const gstr1Pos = normalizePos(gstr1Item.place_of_supply);
  const booksPos = normalizePos(booksItem.place_of_supply);
  if (gstr1Pos && booksPos && gstr1Pos !== booksPos) {
    differences.push(difference(
      'Place of Supply',
      'POS_MISMATCH',
      gstr1Item.place_of_supply || gstr1Pos,
      booksItem.place_of_supply || booksPos,
      'POS mismatch'
    ));
  }

  const rate = moneyDiff(gstr1Item.tax_rate, booksItem.tax_rate);
  if (rate.mismatched && (gstr1Item.tax_rate !== null || booksItem.tax_rate !== null)) {
    differences.push(difference('Tax Rate', 'TAX_RATE_MISMATCH', rate.gstr1, rate.books, rate.difference));
  }

  const compareNoteAmountsByMagnitude = isCreditOrDebitNote(gstr1Item) || isCreditOrDebitNote(booksItem);
  [
    ['Taxable Value', 'TAXABLE_VALUE_MISMATCH', 'taxable_value'],
    ['IGST', 'IGST_MISMATCH', 'igst'],
    ['CGST', 'CGST_MISMATCH', 'cgst'],
    ['SGST', 'SGST_MISMATCH', 'sgst'],
    ['CESS', 'CESS_MISMATCH', 'cess'],
    ['Invoice Value', 'INVOICE_VALUE_MISMATCH', 'invoice_value'],
  ].forEach(([field, code, key]) => {
    const amount = moneyDiff(gstr1Item[key], booksItem[key], { absolute: compareNoteAmountsByMagnitude });
    if (amount.mismatched) {
      differences.push(difference(field, code, amount.gstr1, amount.books, amount.difference));
    }
  });

  const taxValue = (row, key) => {
    const value = numberValue(row[key]);
    return compareNoteAmountsByMagnitude ? Math.abs(value) : value;
  };
  const gstr1Tax = taxValue(gstr1Item, 'igst') + taxValue(gstr1Item, 'cgst') + taxValue(gstr1Item, 'sgst') + taxValue(gstr1Item, 'cess');
  const booksTax = taxValue(booksItem, 'igst') + taxValue(booksItem, 'cgst') + taxValue(booksItem, 'sgst') + taxValue(booksItem, 'cess');
  const hasTaxHeadMismatch = differences.some((item) => ['IGST_MISMATCH', 'CGST_MISMATCH', 'SGST_MISMATCH', 'CESS_MISMATCH'].includes(item.code));
  if (hasTaxHeadMismatch && Math.abs(gstr1Tax - booksTax) <= MONEY_TOLERANCE) {
    differences.push(difference('Tax Head Split', 'TAX_HEAD_MISMATCH', gstr1Tax, booksTax, 'Tax total matches, head split differs'));
  }

  const gstr1Date = normalizeDateKey(gstr1Item.invoice_date);
  const booksDate = normalizeDateKey(booksItem.book_date || booksItem.invoice_date);
  if (gstr1Date && booksDate && gstr1Date !== booksDate) {
    differences.push(difference(
      'Invoice vs Book Date',
      'DATE_MISMATCH',
      gstr1Item.invoice_date,
      booksItem.book_date || booksItem.invoice_date,
      'Date mismatch'
    ));
  }

  const gstr1Period = normalizeText(gstr1Item.return_period);
  const booksPeriod = normalizeText(booksItem.return_period);
  if (gstr1Period && booksPeriod && gstr1Period !== booksPeriod) {
    differences.push(difference(
      'Return Period',
      'RETURN_PERIOD_MISMATCH',
      gstr1Item.return_period,
      booksItem.return_period,
      'Return period mismatch'
    ));
  }

  return differences;
}

function classifySectionAction(gstr1 = {}, books = {}) {
  const gstr1Section = inferGstr1Section(gstr1);
  const booksSection = inferBooksSection(books);
  if (gstr1Section === 'B2C' && booksSection === 'B2B') return 'B2C to B2B Amendment';
  if (gstr1Section === 'B2B' && booksSection === 'B2C') return 'B2B to B2C Amendment';
  if (gstr1Section === 'B2CL' && booksSection === 'B2B') return 'B2CL to B2B Amendment';
  if (gstr1Section === 'B2B' && booksSection === 'B2CL') return 'B2B to B2CL Amendment';
  return 'Amendment Required - Classification Issue';
}

function chooseActionLabel(differences = [], gstr1 = {}, books = {}) {
  const codes = new Set(differences.map((item) => item.code));
  if (codes.has('SECTION_MISMATCH')) return classifySectionAction(gstr1, books);
  if (codes.has('TAX_HEAD_MISMATCH')) return 'Tax Head Reclassification';
  if (codes.has('GSTIN_MISMATCH')) return 'Customer GSTIN Amendment Required';
  if (codes.has('INVOICE_NUMBER_MISMATCH')) return 'Invoice Number Amendment Required';
  if (codes.has('POS_MISMATCH')) return 'POS Amendment Required';
  if (codes.has('TAX_RATE_MISMATCH')) return 'Rate Amendment Required';
  if (codes.has('DATE_MISMATCH')) return 'Date Amendment Required';
  if (codes.has('RETURN_PERIOD_MISMATCH')) return 'Period Review';
  if ([...codes].some((code) => code.endsWith('_MISMATCH'))) return 'Value/Tax Amendment Required';
  return 'Need Amendment / Correction';
}

function classifySalesGstr1Pair({ gstr1, books, differences = [], tagType = null, multipleBooks = false } = {}) {
  const reasonCodes = differences.map((item) => item.code);
  const isAmended = Boolean(gstr1?.is_amended || Number(gstr1?.amendment_count || 0) > 0);

  if (differences.length === 0) {
    return {
      tag_status: tagType ? 'tagged' : 'auto_matched',
      reconciliation_status: isAmended ? 'matched_amended' : 'matched',
      action_bucket: 'matched',
      action_label: isAmended ? 'Matched - Amended' : 'Matched',
      reason_codes: [],
      action_severity: 'success',
      requires_action: false,
      is_amended_effective: isAmended,
    };
  }

  if (reasonCodes.includes('SECTION_MISMATCH')) {
    return {
      tag_status: tagType ? 'tagged' : 'auto_matched',
      reconciliation_status: 'classification_issue',
      action_bucket: 'classification_issue',
      action_label: chooseActionLabel(differences, gstr1, books),
      reason_codes: reasonCodes,
      action_severity: 'warning',
      requires_action: true,
      is_amended_effective: isAmended,
      multiple_books: multipleBooks,
    };
  }

  return {
    tag_status: tagType ? 'tagged' : 'auto_matched',
    reconciliation_status: isAmended ? 'need_further_amendment' : 'need_amendment',
    action_bucket: 'need_amendment',
    action_label: isAmended ? 'Need Further Amendment' : chooseActionLabel(differences, gstr1, books),
    reason_codes: reasonCodes,
    action_severity: 'warning',
    requires_action: true,
    is_amended_effective: isAmended,
    multiple_books: multipleBooks,
  };
}

function classifyMissingBooksSales(row = {}) {
  return {
    tag_status: 'untagged',
    reconciliation_status: 'invoice_to_add',
    action_bucket: 'invoice_to_add',
    action_label: 'Invoice to be Added',
    reason_codes: ['MISSING_IN_GSTR1'],
    action_severity: 'error',
    requires_action: true,
    issue: 'Invoice available in Books but not in GSTR-1',
    suggested_action: 'Add or amend this invoice into GSTR-1.',
    ...row,
  };
}

function classifyMissingGstr1(row = {}) {
  return {
    tag_status: 'untagged',
    reconciliation_status: 'delete_from_gstr1',
    action_bucket: 'delete_from_gstr1',
    action_label: 'Delete / Amend from GSTR-1',
    reason_codes: ['MISSING_IN_BOOKS'],
    action_severity: 'info',
    requires_action: true,
    issue: 'Invoice available in GSTR-1 but not in Books',
    suggested_action: 'Amend or delete this invoice from GSTR-1, unless Books import is incomplete.',
    ...row,
  };
}

function duplicateGroups(rows = [], keyFn = (row) => normalizeInvoiceNumber(row.invoice_number)) {
  const groups = new Map();
  rows.forEach((row) => {
    const key = keyFn(row);
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  });
  return Array.from(groups.entries())
    .filter(([, items]) => items.length > 1)
    .map(([key, items]) => ({ key, records: items }));
}

function classifyDuplicateReview({ source, group }) {
  const isGstr1 = source === 'gstr1';
  const first = group.records[0] || {};
  return {
    id: `${source}-duplicate-${group.key}`,
    source,
    invoice_number: first.invoice_number || group.key,
    record_count: group.records.length,
    records: group.records,
    tag_status: 'review',
    reconciliation_status: 'review_required',
    action_bucket: 'review_required',
    action_label: isGstr1 ? 'Duplicate in GSTR-1' : 'Duplicate in Books',
    reason_codes: [isGstr1 ? 'DUPLICATE_GSTR1' : 'DUPLICATE_BOOKS'],
    action_severity: 'warning',
    requires_action: true,
    issue: isGstr1 ? 'Multiple GSTR-1 records share the same invoice number' : 'Multiple Books records share the same invoice number',
  };
}

module.exports = {
  MONEY_TOLERANCE,
  normalizeInvoiceNumber,
  normalizeGstin,
  inferGstr1Section,
  inferBooksSection,
  compareSalesGstr1Invoices,
  classifySalesGstr1Pair,
  classifyMissingBooksSales,
  classifyMissingGstr1,
  duplicateGroups,
  classifyDuplicateReview,
};
