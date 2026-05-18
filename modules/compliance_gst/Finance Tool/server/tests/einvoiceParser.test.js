const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const xlsx = require('xlsx');

const { _internals } = require('../routes/einvoice');

const writeWorkbook = (workbook) => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'einvoice-parser-'));
  const filePath = path.join(tempDir, 'generated-einvoice.xlsx');
  xlsx.writeFile(workbook, filePath);
  return { tempDir, filePath };
};

test('parseEinvoiceWorkbook reads GST generated e-invoice report sheets', () => {
  const workbook = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(
    workbook,
    xlsx.utils.aoa_to_sheet([
      ['List of e-Invoices Generated'],
      ['Financial Year', '', '2025-26'],
      [' Period', '', '112025'],
      [' GSTIN ', '', '29ACCFM2759A1ZC'],
    ]),
    'Read me'
  );
  xlsx.utils.book_append_sheet(
    workbook,
    xlsx.utils.aoa_to_sheet([
      ['List of e-Invoices Generated'],
      [],
      [],
      ['', '', '', '', '', '', 'Invoices -B2B, SEZ, DE,EXP'],
      ['Sl. No.', 'Recipient GSTIN', 'Document Number', 'Document Date', 'Supply Type Code', 'Total Invoice Amount', 'e-Way Bill No. (if any)', 'IRN', 'IRN Status', 'Ack. No', 'IRN Date'],
      ['1', '33AARFJ8991J1ZI', 'MG/S/3788/25-26', '25/11/2025', 'B2B', '252000.00', '', 'irn-1', 'Active', '1125', '2025-11-25 17:16:00'],
    ]),
    'Invoices-B2B,SEZ,DE,EXP'
  );
  xlsx.utils.book_append_sheet(
    workbook,
    xlsx.utils.aoa_to_sheet([
      ['List of e-Invoices Generated'],
      [],
      [],
      ['', '', '', '', '', '', '', 'CDN-B2B, SEZ, DE,EXP'],
      ['Sl. No.', 'Recipient GSTIN', 'Document Number', 'Document Date', 'Document Type ', 'Supply Type Code', 'Total Invoice Amount', 'e-Way Bill No. (if any)', 'IRN', 'IRN Status', 'Ack. No', 'IRN  Date'],
      ['1', '27AAHFF2602A1Z4', 'MG/SR/219/25-26', '28/11/2025', 'Credit', 'B2B', '11813.00', '', 'irn-2', 'Active', '1126', '2025-11-28 16:56:00'],
    ]),
    'CDN-B2B,SEZ,DE,EXP'
  );

  const { tempDir, filePath } = writeWorkbook(workbook);
  try {
    const parsed = _internals.parseEinvoiceWorkbook(filePath);
    assert.equal(parsed.gstin, '29ACCFM2759A1ZC');
    assert.equal(parsed.taxPeriod, '112025');
    assert.equal(parsed.records.length, 2);

    const invoice = parsed.records[0];
    assert.equal(invoice.document_type, 'B2B');
    assert.equal(invoice.receiver_gstin, '33AARFJ8991J1ZI');
    assert.equal(invoice.invoice_number, 'MG/S/3788/25-26');
    assert.equal(invoice.invoice_date, '2025-11-25');
    assert.equal(invoice.invoice_value, 252000);
    assert.equal(invoice.einvoice_status, 'Active');
    assert.equal(invoice.return_period, '112025');

    const creditNote = parsed.records[1];
    assert.equal(creditNote.document_type, 'CDNR');
    assert.equal(creditNote.note_number, 'MG/SR/219/25-26');
    assert.equal(creditNote.note_type, 'Credit');
    assert.equal(creditNote.note_date, '2025-11-28');
    assert.equal(creditNote.invoice_value, 11813);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('expandSheetRange includes cells beyond a stale worksheet !ref', () => {
  const sheet = {
    '!ref': 'A1:A1',
    A1: { t: 's', v: 'List of e-Invoices Generated' },
    A5: { t: 's', v: 'Document Number' },
    B5: { t: 's', v: 'Document Date' },
    C5: { t: 's', v: 'IRN' },
    A6: { t: 's', v: 'INV-1' },
    B6: { t: 's', v: '25/11/2025' },
    C6: { t: 's', v: 'irn-1' },
  };

  _internals.expandSheetRange(sheet);
  assert.equal(sheet['!ref'], 'A1:C6');

  const rows = xlsx.utils.sheet_to_json(sheet, { range: 4, raw: true, defval: '', blankrows: false });
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['Document Number'], 'INV-1');
});
