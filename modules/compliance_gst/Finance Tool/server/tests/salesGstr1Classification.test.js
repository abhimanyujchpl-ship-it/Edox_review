const test = require('node:test');
const assert = require('node:assert/strict');

const {
  compareSalesGstr1Invoices,
  classifySalesGstr1Pair,
  classifyMissingBooksSales,
  classifyMissingGstr1,
  duplicateGroups,
  classifyDuplicateReview,
} = require('../utils/salesGstr1Classification');

test('classifies Books B2B vs GSTR-1 B2C as classification amendment', () => {
  const gstr1 = {
    invoice_number: 'S-100',
    invoice_date: '2026-04-10',
    invoice_type: 'B2CS',
    taxable_value: 1000,
    igst: 180,
    cgst: 0,
    sgst: 0,
  };
  const books = {
    invoice_number: 'S-100',
    invoice_date: '2026-04-10',
    invoice_type: 'B2B',
    customer_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    cgst: 0,
    sgst: 0,
  };

  const differences = compareSalesGstr1Invoices(gstr1, books);
  const result = classifySalesGstr1Pair({ gstr1, books, differences, tagType: 'manual' });

  assert.equal(result.reconciliation_status, 'classification_issue');
  assert.equal(result.action_label, 'B2C to B2B Amendment');
  assert.ok(result.reason_codes.includes('SECTION_MISMATCH'));
});

test('classifies tagged value differences as need amendment', () => {
  const gstr1 = {
    invoice_number: 'S-101',
    invoice_date: '2026-04-11',
    invoice_type: 'B2B',
    receiver_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1200,
    igst: 216,
  };
  const books = {
    invoice_number: 'S-101',
    invoice_date: '2026-04-11',
    invoice_type: 'B2B',
    customer_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
  };

  const differences = compareSalesGstr1Invoices(gstr1, books);
  const result = classifySalesGstr1Pair({ gstr1, books, differences, tagType: 'exact' });

  assert.equal(result.reconciliation_status, 'need_amendment');
  assert.equal(result.action_bucket, 'need_amendment');
  assert.ok(result.reason_codes.includes('TAXABLE_VALUE_MISMATCH'));
});

test('classifies amended matched transaction as matched amended', () => {
  const gstr1 = {
    invoice_number: 'S-102',
    invoice_date: '2026-04-12',
    invoice_type: 'B2B',
    receiver_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
    is_amended: true,
    amendment_count: 1,
  };
  const books = {
    invoice_number: 'S-102',
    invoice_date: '2026-04-12',
    invoice_type: 'B2B',
    customer_gstin: '29ABCDE1234F1Z5',
    taxable_value: 1000,
    igst: 180,
  };

  const differences = compareSalesGstr1Invoices(gstr1, books);
  const result = classifySalesGstr1Pair({ gstr1, books, differences });

  assert.equal(result.reconciliation_status, 'matched_amended');
  assert.equal(result.action_label, 'Matched - Amended');
});

test('classifies missing side actions', () => {
  const booksOnly = classifyMissingBooksSales({ invoice_number: 'S-103' });
  const gstrOnly = classifyMissingGstr1({ invoice_number: 'S-104' });

  assert.equal(booksOnly.reconciliation_status, 'invoice_to_add');
  assert.equal(booksOnly.action_label, 'Invoice to be Added');
  assert.equal(gstrOnly.reconciliation_status, 'delete_from_gstr1');
  assert.equal(gstrOnly.action_label, 'Delete / Amend from GSTR-1');
});

test('builds duplicate review groups', () => {
  const groups = duplicateGroups([
    { invoice_number: 'S-105', taxable_value: 100 },
    { invoice_number: 'S/105', taxable_value: 100 },
    { invoice_number: 'S-106', taxable_value: 200 },
  ]);
  const review = classifyDuplicateReview({ source: 'books', group: groups[0] });

  assert.equal(groups.length, 1);
  assert.equal(review.reconciliation_status, 'review_required');
  assert.equal(review.action_label, 'Duplicate in Books');
});
