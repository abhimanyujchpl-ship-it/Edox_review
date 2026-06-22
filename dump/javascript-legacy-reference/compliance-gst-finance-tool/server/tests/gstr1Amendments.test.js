const test = require('node:test');
const assert = require('node:assert/strict');

const {
  buildEffectiveGstr1Rows,
  filterEffectiveGstr1Rows,
} = require('../utils/gstr1Amendments');

test('GSTR-1 amendment replaces original transaction and keeps history', () => {
  const rows = [
    {
      id: 10,
      invoice_type: 'B2B',
      return_period: '042025',
      receiver_gstin: '29ABCDE1234F1Z5',
      invoice_number: 'INV-001',
      invoice_date: '2025-04-12',
      taxable_value: 1000,
      igst: 180,
      cgst: 0,
      sgst: 0,
      cess: 0,
      invoice_value: 1180,
    },
    {
      id: 20,
      invoice_type: 'B2BA',
      return_period: '052025',
      receiver_gstin: '29ABCDE1234F1Z5',
      invoice_number: 'INV-001-A',
      invoice_date: '2025-04-13',
      taxable_value: 1200,
      igst: 216,
      cgst: 0,
      sgst: 0,
      cess: 0,
      invoice_value: 1416,
      raw_data: {
        oinum: 'INV-001',
        oidt: '12-04-2025',
        inum: 'INV-001-A',
        idt: '13-04-2025',
      },
    },
  ];

  const effective = buildEffectiveGstr1Rows(rows);

  assert.equal(effective.length, 1);
  assert.equal(effective[0].invoice_number, 'INV-001-A');
  assert.equal(effective[0].is_amended, true);
  assert.equal(effective[0].original_transaction.invoice_number, 'INV-001');
  assert.equal(effective[0].amendment_history.length, 2);
  assert.deepEqual(effective[0].superseded_gstr1_ids, [10, 20]);
});

test('GSTR-1 period filter keeps amendment when original period is selected', () => {
  const effective = buildEffectiveGstr1Rows([
    {
      id: 10,
      invoice_type: 'B2B',
      return_period: '042025',
      receiver_gstin: '29ABCDE1234F1Z5',
      invoice_number: 'INV-001',
      invoice_date: '2025-04-12',
    },
    {
      id: 20,
      invoice_type: 'B2BA',
      return_period: '052025',
      receiver_gstin: '29ABCDE1234F1Z5',
      invoice_number: 'INV-001-A',
      invoice_date: '2025-04-13',
      raw_data: { oinum: 'INV-001', oidt: '12-04-2025' },
    },
  ]);

  const filtered = filterEffectiveGstr1Rows(effective, { returnPeriod: '042025' });

  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].invoice_number, 'INV-001-A');
});
