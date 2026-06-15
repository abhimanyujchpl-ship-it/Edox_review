const test = require('node:test');
const assert = require('node:assert/strict');

const {
  comparePurchaseItcInvoices,
  classifyPurchaseItcPair,
  classifyMissingBooksPurchase,
  classifyMissingGstr2b,
  duplicateGroups,
  classifyDuplicatePurchaseReview,
} = require('../utils/purchaseItcClassification');

test('classifies matching purchase ITC pair as matched', () => {
  const gstr2b = {
    invoice_number: 'P-100',
    invoice_date: '2026-04-10',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_availability: 'Y',
  };
  const books = {
    invoice_number: 'P-100',
    invoice_date: '2026-04-10',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_eligible: true,
  };

  const differences = comparePurchaseItcInvoices(gstr2b, books);
  const result = classifyPurchaseItcPair({ gstr2b, books, differences, tagType: 'exact' });

  assert.equal(result.reconciliation_status, 'matched');
  assert.equal(result.action_label, 'Matched');
  assert.equal(result.requires_action, false);
});

test('classifies claimed ITC not available in GSTR-2B as at risk', () => {
  const gstr2b = {
    invoice_number: 'P-101',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_availability: 'N',
    reason: 'Supplier has not filed',
  };
  const books = {
    invoice_number: 'P-101',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_eligible: true,
  };

  const result = classifyPurchaseItcPair({
    gstr2b,
    books,
    differences: comparePurchaseItcInvoices(gstr2b, books),
  });

  assert.equal(result.reconciliation_status, 'itc_at_risk');
  assert.equal(result.action_label, 'Reverse / Defer ITC');
  assert.ok(result.reason_codes.includes('ITC_CLAIMED_NOT_AVAILABLE'));
});

test('classifies available ITC not claimed in books as opportunity', () => {
  const gstr2b = {
    invoice_number: 'P-102',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_availability: 'Y',
  };
  const books = {
    invoice_number: 'P-102',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_eligible: false,
  };

  const result = classifyPurchaseItcPair({
    gstr2b,
    books,
    differences: comparePurchaseItcInvoices(gstr2b, books),
  });

  assert.equal(result.reconciliation_status, 'itc_opportunity');
  assert.equal(result.action_label, 'ITC Claim Opportunity');
  assert.ok(result.reason_codes.includes('ITC_AVAILABLE_NOT_CLAIMED'));
});

test('classifies value difference as correction required', () => {
  const gstr2b = {
    invoice_number: 'P-103',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1200,
    igst: 216,
    itc_availability: 'Y',
  };
  const books = {
    invoice_number: 'P-103',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    itc_eligible: true,
  };

  const differences = comparePurchaseItcInvoices(gstr2b, books);
  const result = classifyPurchaseItcPair({ gstr2b, books, differences });

  assert.equal(result.reconciliation_status, 'need_correction');
  assert.equal(result.action_label, 'Value / ITC Correction Required');
  assert.ok(result.reason_codes.includes('TAXABLE_VALUE_MISMATCH'));
});

test('classifies purchase document classification mismatch', () => {
  const gstr2b = {
    invoice_number: 'P-104',
    supplier_gstin: '29ABCDE1234F1Z5',
    document_type: 'CDNR',
    taxable_value: 1000,
    cgst: 90,
    sgst: 90,
    itc_availability: 'Y',
  };
  const books = {
    invoice_number: 'P-104',
    supplier_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    cgst: 90,
    sgst: 90,
    itc_eligible: true,
  };

  const differences = comparePurchaseItcInvoices(gstr2b, books);
  const result = classifyPurchaseItcPair({ gstr2b, books, differences });

  assert.equal(result.reconciliation_status, 'classification_issue');
  assert.equal(result.action_label, 'Classification Review Required');
  assert.ok(result.reason_codes.includes('SECTION_MISMATCH'));
});

test('classifies purchase missing-side actions and duplicates', () => {
  const booksOnly = classifyMissingBooksPurchase({ invoice_number: 'P-105' });
  const gstrOnly = classifyMissingGstr2b({ invoice_number: 'P-106' });
  const groups = duplicateGroups([
    { supplier_gstin: '29ABCDE1234F1Z5', invoice_number: 'P-107' },
    { supplier_gstin: '29ABCDE1234F1Z5', invoice_number: 'P/107' },
  ]);
  const duplicateReview = classifyDuplicatePurchaseReview({ source: 'gstr2b', group: groups[0] });

  assert.equal(booksOnly.reconciliation_status, 'itc_at_risk');
  assert.equal(gstrOnly.reconciliation_status, 'potential_itc_claim');
  assert.equal(groups.length, 1);
  assert.equal(duplicateReview.action_label, 'Duplicate in GSTR-2B');
});
