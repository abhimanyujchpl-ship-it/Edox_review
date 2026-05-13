const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeReturnPeriod,
  buildFinancialYearReturnPeriods,
  isReturnPeriodInFinancialYear,
} = require('../utils/financialYearPeriod');

test('normalizeReturnPeriod validates and normalizes MMYYYY', () => {
  assert.equal(normalizeReturnPeriod('42025'), '042025');
  assert.equal(normalizeReturnPeriod('042025'), '042025');
  assert.equal(normalizeReturnPeriod('132025'), null);
  assert.equal(normalizeReturnPeriod('ab2025'), null);
});

test('buildFinancialYearReturnPeriods expands full Apr-Mar cycle', () => {
  const periods = buildFinancialYearReturnPeriods({
    year_start: '2025-04-01',
    year_end: '2026-03-31',
  });
  assert.equal(periods.size, 12);
  assert.equal(periods.has('042025'), true);
  assert.equal(periods.has('032026'), true);
  assert.equal(periods.has('042026'), false);
});

test('isReturnPeriodInFinancialYear checks membership correctly', () => {
  const fy = { year_start: '2025-04-01', year_end: '2026-03-31' };
  assert.equal(isReturnPeriodInFinancialYear('112025', fy), true);
  assert.equal(isReturnPeriodInFinancialYear('032026', fy), true);
  assert.equal(isReturnPeriodInFinancialYear('042026', fy), false);
});

