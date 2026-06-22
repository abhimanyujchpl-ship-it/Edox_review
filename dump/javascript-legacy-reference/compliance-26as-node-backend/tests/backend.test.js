import assert from 'assert';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { form26asZipService } from '../backend/src/services/form26asZipService.js';
import { service } from '../backend/src/services/coreService.js';
import { tdsReceivablesService } from '../backend/src/services/tdsReceivablesService.js';
import { scoreMatch, classifyStatus } from '../backend/src/utils/matching.js';
import { validateRecord } from '../backend/src/utils/validation.js';
import { db } from '../backend/src/store/db.js';

const a = { pan: 'ALPFP1234M', tan: 'MUMA12345B', section: '194C', deductorName: 'North Retail', amountPaidCredited: 100000, tdsDeducted: 10000, transactionDate: '2025-06-01' };
const b = { pan: 'ALPFP1234M', tan: 'MUMA12345B', section: '194C', deductorName: 'North Retail', amountPaidCredited: 100000, tdsDeducted: 10000, date: '2025-06-04' };

assert.equal(validateRecord({ pan: 'BADPAN', tan: 'MUMA12345B', financialYear: '2025-26', assessmentYear: '2026-27' }).length > 0, true);
const score = scoreMatch(a, b, 10, 30);
assert.equal(score >= 85, true);
assert.equal(classifyStatus(score, a, b), 'Matched');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const tempRoot = path.resolve(repoRoot, 'tests/.tmp');
await fs.mkdir(tempRoot, { recursive: true });

const sampleText = [
  'PAN : ALPFP1234M',
  'FINANCIAL YEAR : 2025-26',
  'ASSESSMENT YEAR : 2026-27',
  'NAME OF ASSESSEE : ACME PRIVATE LIMITED',
  'PART-I - Details of Tax Deducted at Source',
  'MUMA12345B^North Retail Ltd',
  '194C^01/05/2025^F^02/05/2025^B^100000^10000^10000',
  'PART-VI - Details of Tax Collected at Source',
  'ABCD12345E^Collector One',
  '206C^03/05/2025^F^04/05/2025^G^20000^2000^2000',
  'PART-X - TDS/TCS Defaults',
  'MUMA12345B^2025-26^0^-500^25^15^0^0^-460'
].join('\n');

const txtPath = path.join(tempRoot, 'sample_26as.txt');
await fs.writeFile(txtPath, sampleText, 'utf8');
const zipBuffer = (() => {
  const name = Buffer.from('sample_26as.txt');
  const data = Buffer.from(sampleText, 'utf8');
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(0, 8);
  local.writeUInt16LE(0, 10); local.writeUInt16LE(0, 12); local.writeUInt32LE(0, 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0, 8); central.writeUInt16LE(0, 10);
  central.writeUInt16LE(0, 12); central.writeUInt16LE(0, 14); central.writeUInt32LE(0, 16); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(name.length, 28); central.writeUInt16LE(0, 30); central.writeUInt16LE(0, 32); central.writeUInt16LE(0, 34); central.writeUInt16LE(0, 36);
  central.writeUInt32LE(0, 38); central.writeUInt32LE(0, 42);
  const cdOffset = local.length + name.length + data.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(0, 4); eocd.writeUInt16LE(0, 6); eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(central.length + name.length, 12); eocd.writeUInt32LE(cdOffset, 16); eocd.writeUInt16LE(0, 20);
  return Buffer.concat([local, name, data, central, name, eocd]);
})();

const manualBatchId = 'BATCH-TEST-1';
db.form26ASImportBatch.push({ import_batch_id: manualBatchId, entity_id: 'E1', entity_name: 'Acme', client_id: 'C1', pan: 'ALPFP1234M', financial_year: '2025-26', assessment_year: '2026-27', uploaded_file_name: 'sample_26as.zip' });
db.form26ASDocument.push({ import_batch_id: manualBatchId, raw_text: sampleText });
const parsed = form26asZipService.listPreview({ import_batch_id: manualBatchId });
assert.equal(parsed.parts.length >= 10, true);
assert.equal(parsed.parts.some((row) => row.part_name === 'PART-I'), true);
assert.equal(parsed.parts.some((row) => row.part_name === 'PART-VI'), true);
assert.equal(parsed.parts.some((row) => row.part_name === 'PART-X'), true);
assert.equal((parsed.normalized?.tds || []).length > 0, true);
assert.equal((parsed.normalized?.tcs || []).length > 0, true);

const saveCheck = form26asZipService.savePreview({ import_batch_id: manualBatchId }, 'test-user');
if (saveCheck.duplicate_warning) {
  const saveResult = form26asZipService.savePreview({ import_batch_id: manualBatchId, duplicate_action: 'skip' }, 'test-user');
  assert.equal(saveResult.saved, true);
} else {
  assert.equal(saveCheck.saved, true);
}
assert.equal(db.form26ASPart.length > 0, true);
assert.equal(db.form26ASTable.length > 0, true);
assert.equal(db.form26ASRow.length > 0, true);
assert.equal(db.form26ASData.some((row) => row.import_batch_id === manualBatchId), true);
assert.equal(db.form26ASTCSData.some((row) => row.import_batch_id === manualBatchId), true);

const demoYear = service.addYear({
  clientId: 'C1',
  financialYear: '2025-26',
  assessmentYear: '2026-27',
  status: 'Not Started'
}, 'test-user');
const demoGeneration = service.generateDemoBooksData({
  clientId: 'C1',
  clientYearId: demoYear.id,
  entityId: 'E1',
  financialYear: '2025-26',
  assessmentYear: '2026-27',
  maxRows: 48,
  overwrite: true,
  autoRunReconciliation: true,
  initiatedBy: 'test-user',
  preset: 'Balanced',
  demoProfile: 'high_match'
});
assert.equal(demoGeneration.createdBooksRows > 0, true);
assert.equal(Object.keys(demoGeneration.scenarioCounts || {}).length >= 1, true);
assert.equal(Boolean(demoGeneration.reconciliationRun?.id), true);
assert.equal(demoGeneration.demoProfile === 'high_match', true);
assert.equal(db.booksDataEntries.some((row) => row.clientId === 'C1' && row.financial_year === '2025-26'), true);

const receivableYear = service.addYear({
  clientId: 'E-RCV',
  financialYear: '2025-26',
  assessmentYear: '2026-27',
  status: 'Not Started'
}, 'test-user');
db.form26ASData.push({
  id: 'F26-RCV-1',
  client_id: 'E-RCV',
  client_year_id: receivableYear.id,
  entity_id: 'E-RCV',
  pan: 'ALPFP1234M',
  financial_year: '2025-26',
  assessment_year: '2026-27',
  tan: 'MUMA12345B',
  deductor_name: 'Name From 26AS',
  section_code: '194C',
  transaction_date: '2025-04-15',
  amount_paid_or_credited: 50000,
  tds_deducted: 5000,
  tds_deposited: 5000
});
db.tdsReceivablesSectionMaps.push(
  {
    id: 'RCV-BOOK-1',
    company_id: 'E-RCV',
    entity_id: 'E-RCV',
    record_key: 'RCV|BOOK|1',
    accounting_date: '2025-04-20',
    party_tan: 'MUMA12345B',
    party_name: 'Name From TDS Receivable',
    section_map: '194C',
    taxable_value: 50000,
    tds_accounted: 5000,
    source: 'Edox Connector',
    books_source: 'Edox Connector'
  },
  {
    id: 'RCV-BOOK-Q2',
    company_id: 'E-RCV',
    entity_id: 'E-RCV',
    record_key: 'RCV|BOOK|Q2',
    accounting_date: '2025-07-01',
    party_tan: 'MUMA12345B',
    party_name: 'Name From TDS Receivable',
    section_map: '194C',
    taxable_value: 75000,
    tds_accounted: 7500,
    source: 'Edox Connector',
    books_source: 'Edox Connector'
  },
  {
    id: 'RCV-BOOK-PREV-FY',
    company_id: 'E-RCV',
    entity_id: 'E-RCV',
    record_key: 'RCV|BOOK|PREV',
    accounting_date: '2025-03-31',
    party_tan: 'MUMA12345B',
    party_name: 'Previous FY Row',
    section_map: '194C',
    taxable_value: 25000,
    tds_accounted: 2500,
    source: 'Edox Connector',
    books_source: 'Edox Connector'
  }
);
const receivableBooks = tdsReceivablesService.buildReconBooksRows({
  clientId: 'E-RCV',
  entityId: 'E-RCV',
  financialYear: '2025-26',
  form26asRows: db.form26ASData.filter((row) => row.entity_id === 'E-RCV')
});
assert.equal(receivableBooks.length, 2);
assert.equal(receivableBooks[0].party_name, 'Name From 26AS');
assert.equal(receivableBooks[0].section_code, '194C');
assert.equal(receivableBooks[0].booksTaxable, 50000);
assert.equal(receivableBooks[0].booksTdsAmount, 5000);

const savedReceivableBooks = tdsReceivablesService.buildReconBooksRowsFromRows(
  [
    {
      record_key: 'RCV|SAVED|AMOUNTS',
      company_id: 'E-SAVED',
      entity_id: 'E-SAVED',
      accounting_date: '2025-04-25',
      party_tan: 'MUMA12345B',
      party_name: 'Saved Receivable Name',
      section_map: '194C',
      taxable_value: '88,000',
      tds_deducted: '8,800'
    }
  ],
  {
    clientId: 'E-SAVED',
    entityId: 'E-SAVED',
    financialYear: '2025-26',
    form26asRows: []
  }
);
assert.equal(savedReceivableBooks.length, 1);
assert.equal(savedReceivableBooks[0].booksTaxable, 88000);
assert.equal(savedReceivableBooks[0].booksTdsAmount, 8800);

const liveReceivableBooks = tdsReceivablesService.buildReconBooksRowsFromRows(
  [
    {
      record_key: 'RCV|LIVE|NO-COMPANY',
      accounting_date: '2025-04-20',
      TAN: 'MUMA12345B',
      party_name: 'Live Receivable Name',
      section_map: '194J',
      taxable_value: '123,456.78',
      tds_deducted: '12,345.67'
    }
  ],
  {
    clientId: 'E-LIVE',
    entityId: 'E-LIVE',
    financialYear: '2025-26',
    form26asRows: [{ tan: 'MUMA12345B', deductor_name: 'Live Name From 26AS', pan: 'LIVEPAN26AS' }],
    assumeScopedByQuery: true
  }
);
assert.equal(liveReceivableBooks.length, 1);
assert.equal(liveReceivableBooks[0].party_name, 'Live Name From 26AS');
assert.equal(liveReceivableBooks[0].section_code, '194J');
assert.equal(liveReceivableBooks[0].booksTaxable, 123456.78);
assert.equal(liveReceivableBooks[0].booksTdsAmount, 12345.67);

const screenshotReceivableRawRows = [
  {
    SOURCE: 'Tally-Transaction',
    'ACCOUNTING DATE': '2022-04-14',
    TAN: 'AHME03047C',
    'PARTY NAME': 'ERIS HEALTHCARE PRIVATE LIMITED',
    'SECTION MAP': '194J',
    'TAXABLE VALUE': '1,02,344',
    'TDS/TCS ACCOUNTED': '8,232'
  }
];
const screenshotReceivableBooks = tdsReceivablesService.buildReconBooksRowsFromRows(
  screenshotReceivableRawRows,
  {
    clientId: 'E-SCREENSHOT',
    entityId: 'E-SCREENSHOT',
    financialYear: '2022-23',
    assumeScopedByQuery: true,
    booksSource: 'tally_transaction'
  }
);
assert.equal(screenshotReceivableBooks.length, 1);
assert.equal(screenshotReceivableBooks[0].books_source, 'Tally-Transaction');
assert.equal(screenshotReceivableBooks[0].transaction_date, '2022-04-14');
assert.equal(screenshotReceivableBooks[0].party_tan, 'AHME03047C');
assert.equal(screenshotReceivableBooks[0].party_name, 'ERIS HEALTHCARE PRIVATE LIMITED');
assert.equal(screenshotReceivableBooks[0].section_code, '194J');
assert.equal(screenshotReceivableBooks[0].booksTaxable, 102344);
assert.equal(screenshotReceivableBooks[0].booksTdsAmount, 8232);

const aliasSectionReceivableBooks = tdsReceivablesService.buildReconBooksRowsFromRows(
  [
    {
      source: 'Tally-Transaction',
      accounting_date: '2022-04-15',
      party_tan: 'AHME03047C',
      party_name: 'Section Alias Party',
      applicability_rule_section_no: '194Q',
      taxable_value: 25000,
      tds_accounted: 250
    }
  ],
  {
    clientId: 'E-SECTION-ALIAS',
    entityId: 'E-SECTION-ALIAS',
    financialYear: '2022-23',
    assumeScopedByQuery: true,
    booksSource: 'tally_transaction'
  }
);
assert.equal(aliasSectionReceivableBooks.length, 1);
assert.equal(aliasSectionReceivableBooks[0].section_code, '194Q');

const mappedReceivableBooks = tdsReceivablesService.buildReconBooksRowsFromRows(
  [
    {
      source: 'Tally-Ledger',
      accounting_date: '2022-12-31',
      party_tan: 'AHME03047C',
      party_name: 'ERIS HEALTHCARE PRIVATE LIMITED',
      against_ledger: 'Sales',
      taxable_value: 103123,
      tds_accounted: 10312
    }
  ],
  {
    clientId: 'E-SECTION-MAP',
    entityId: 'E-SECTION-MAP',
    financialYear: '2022-23',
    assumeScopedByQuery: true,
    booksSource: 'tally_ledger',
    sectionMapRows: [
      {
        ledger_name: 'Sales',
        section: '194J(b)'
      }
    ]
  }
);
assert.equal(mappedReceivableBooks.length, 1);
assert.equal(mappedReceivableBooks[0].section_code, '194JB');
assert.equal(mappedReceivableBooks[0].nature_of_transaction_ledger_name, 'Sales');

const originalFetch = globalThis.fetch;
const isolatedSectionMapCompanyId = '42';
db.tdsReceivablesFinalRows.push({
  id: 'SECTION-MAP-ISO-42',
  company_id: isolatedSectionMapCompanyId,
  entity_id: isolatedSectionMapCompanyId,
  financial_year: '2022-23',
  books_source: 'tally_ledger',
  books_source_label: 'Tally-Ledger',
  source_module: '26as_tds_receivables',
  rows: [
    {
      SOURCE: 'Tally-Ledger',
      company_id: isolatedSectionMapCompanyId,
      entity_id: isolatedSectionMapCompanyId,
      branch: 'APPL2I',
      accounting_date: '2022-12-31',
      party_tan: 'AHME03047C',
      party_name: 'ERIS HEALTHCARE PRIVATE LIMITED',
      against_ledger: 'Sales',
      taxable_value: 103123,
      tds_accounted: 10312
    }
  ],
  row_count: 1,
  cachedAt: Date.now()
});
const requestedSectionMapCompanyIds = [];
globalThis.fetch = async (url) => {
  const parsedUrl = new URL(String(url));
  const companyId = parsedUrl.searchParams.get('company_id') || '';
  if (parsedUrl.pathname.endsWith('/ingestion/chart_of_accounts/tds-ledger-mappings')) {
    requestedSectionMapCompanyIds.push(companyId);
  }
  const rows = companyId === '260000042'
    ? [{ ledger_name: 'Sales', branch: 'APPL2I', section: '194J(b)', mapping_update: 'manual' }]
    : [];
  return new Response(JSON.stringify({ rows }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const isolatedSectionMapReceivableResult = await tdsReceivablesService.fetchReconBooksResult(
  { headers: {}, query: { entity_id: isolatedSectionMapCompanyId } },
  {
    clientId: isolatedSectionMapCompanyId,
    entityId: isolatedSectionMapCompanyId,
    financialYear: '2022-23',
    booksSource: 'tally_ledger'
  }
);
globalThis.fetch = originalFetch;
assert.equal(requestedSectionMapCompanyIds.includes('260000042'), true);
assert.equal(isolatedSectionMapReceivableResult.rows.length, 1);
assert.equal(isolatedSectionMapReceivableResult.rows[0].section_code, '194JB');

let fetchAttemptCount = 0;
globalThis.fetch = async () => {
  fetchAttemptCount += 1;
  throw new Error('ReconHub should not fetch TDS Receivables backend when local 26AS rows are missing.');
};
const noLocalReceivableResult = await tdsReceivablesService.fetchReconBooksResult(
  { headers: {}, query: {} },
  {
    clientId: 'E-SCREENSHOT',
    entityId: 'E-SCREENSHOT',
    financialYear: '2022-23',
    assumeScopedByQuery: true,
    booksSource: 'tally_transaction'
  }
);
globalThis.fetch = originalFetch;
assert.equal(fetchAttemptCount, 0);
assert.equal(noLocalReceivableResult.rows.length, 0);
assert.equal(noLocalReceivableResult.meta.reason, 'saved_26as_tds_receivable_rows_missing');

const defaultOnlyYear = service.addYear({
  clientId: 'E-DEFAULT-EXCLUDE',
  financialYear: '2022-23',
  assessmentYear: '2023-24',
  status: 'Not Started'
}, 'test-user');
db.form26ASDefaultData.push({
  id: 'F26-DEFAULT-EXCLUDE-1',
  client_id: 'E-DEFAULT-EXCLUDE',
  client_year_id: defaultOnlyYear.id,
  entity_id: 'E-DEFAULT-EXCLUDE',
  pan: 'SRCFP1234K',
  financial_year: '2022-23',
  assessment_year: '2023-24',
  tan: '',
  short_payment: 2,
  short_deduction_or_collection: 0,
  total_default: 55
});
const defaultExcludedRun = service.runReconciliation({
  clientId: 'E-DEFAULT-EXCLUDE',
  clientYearId: defaultOnlyYear.id,
  initiatedBy: 'test-user',
  config: {
    financialYear: '2022-23',
    assessmentYear: '2023-24',
    excludeDefault26ASRows: true,
    booksRows: []
  },
  preset: 'Balanced'
});
assert.equal(defaultExcludedRun.total26Rows, 0);

const dbCacheCompanyId = 'E-DBCACHE';
globalThis.fetch = async (url) => {
  const parsedUrl = new URL(String(url));
  assert.equal(parsedUrl.pathname.endsWith('/accounted/transactions'), true);
  return new Response(JSON.stringify({
    filters: {
      company_id: dbCacheCompanyId,
      financial_year: '2022-23'
    },
    deducted_rows: screenshotReceivableRawRows.map((row) => ({ ...row, SOURCE: 'Tally-Ledger' })),
    meta: {}
  }), { status: 200, headers: { 'content-type': 'application/json' } });
};
const persistedProxyResult = await tdsReceivablesService.forwardJson(
  {
    headers: {},
    query: {
      company_id: dbCacheCompanyId,
      financial_year: '2022-23',
      table: 'deducted',
      deducted_subview: 'final'
    }
  },
  '/accounted/transactions',
  { queryOverrides: { tds_mapping_category: 'tds_receivable' } }
);
assert.equal(persistedProxyResult.status, 200);
assert.equal(db.tdsReceivablesFinalRows.some((row) => row.company_id === dbCacheCompanyId && row.row_count === 1), false);

const explicitDbSaveResult = await tdsReceivablesService.saveFinalRows({
  headers: {},
  query: {},
  body: {
    company_id: dbCacheCompanyId,
    financial_year: '2022-23',
    books_source: 'tally_ledger',
    rows: screenshotReceivableRawRows.map((row) => ({
      ...row,
      SOURCE: 'Tally-Ledger',
      company_id: '260000006',
      entity_id: '260000006',
      source_company_id: '260000006'
    }))
  }
});
assert.equal(explicitDbSaveResult.saved, 1);
assert.equal(explicitDbSaveResult.rows[0].company_id, dbCacheCompanyId);
assert.equal('source_company_id' in explicitDbSaveResult.rows[0], false);
assert.equal(db.tdsReceivablesFinalRows.some((row) => row.company_id === dbCacheCompanyId && row.row_count === 1), true);

globalThis.fetch = async () => {
  throw new Error('ReconHub should use persisted TDS Receivable final rows before upstream fetch.');
};
const dbCachedReceivableResult = await tdsReceivablesService.fetchReconBooksResult(
  { headers: {}, query: {} },
  {
    clientId: dbCacheCompanyId,
    entityId: dbCacheCompanyId,
    financialYear: '2022-23',
    booksSource: 'tally_ledger'
  }
);
globalThis.fetch = originalFetch;
assert.equal(dbCachedReceivableResult.rows.length, 1);
assert.equal(dbCachedReceivableResult.rows[0].books_source, 'Tally-Ledger');
assert.equal(dbCachedReceivableResult.meta.source, 'tds_receivables_db_cache_exact');
assert.equal(dbCachedReceivableResult.meta.persisted, true);

db.clients.push({
  id: 'CLIENT-ISO-6',
  name: 'Isolated Company',
  externalEntityId: 6
});
db.tdsReceivablesFinalRows.push({
  id: 'LEGACY-ISO-6',
  company_id: '260000006',
  entity_id: '260000006',
  financial_year: '2022-23',
  books_source: 'tally_ledger',
  books_source_label: 'Tally-Ledger',
  source_module: '26as_tds_receivables',
  rows: screenshotReceivableRawRows.map((row) => ({
    ...row,
    SOURCE: 'Tally-Ledger',
    company_id: '260000006',
    entity_id: '260000006',
    source_company_id: '260000006'
  })),
  row_count: 1,
  cachedAt: Date.now()
});
globalThis.fetch = async () => {
  throw new Error('ReconHub should migrate legacy isolated 26AS saved rows without upstream fetch.');
};
const isolatedReceivableResult = await tdsReceivablesService.fetchReconBooksResult(
  { headers: {}, query: { entity_id: '6' } },
  {
    clientId: 'CLIENT-ISO-6',
    entityId: '6',
    financialYear: '2022-23',
    booksSource: 'tally_ledger'
  }
);
globalThis.fetch = originalFetch;
assert.equal(isolatedReceivableResult.rows.length, 1);
assert.equal(isolatedReceivableResult.meta.company_id, '6');
assert.equal('source_company_id' in isolatedReceivableResult.meta, false);
assert.equal(isolatedReceivableResult.rows[0].company_id, '6');
assert.equal(isolatedReceivableResult.rows[0].books_source, 'Tally-Ledger');
assert.equal(db.tdsReceivablesFinalRows.some((row) => row.company_id === '260000006'), false);
assert.equal(db.tdsReceivablesFinalRows.some((row) => row.company_id === '6' && row.row_count === 1), true);

const injectedRunYear = service.addYear({
  clientId: 'E-SCREENSHOT',
  financialYear: '2022-23',
  assessmentYear: '2023-24',
  status: 'Not Started'
}, 'test-user');
db.form26ASData.push({
  id: 'F26-SCREENSHOT-1',
  client_id: 'E-SCREENSHOT',
  client_year_id: injectedRunYear.id,
  entity_id: 'E-SCREENSHOT',
  pan: 'SRCFP1234K',
  financial_year: '2022-23',
  assessment_year: '2023-24',
  tan: 'AHME03047C',
  deductor_name: 'ERIS HEALTHCARE PRIVATE LIMITED',
  section_code: '194J',
  transaction_date: '2022-04-14',
  amount_paid_or_credited: 102344,
  tds_deducted: 8232,
  tds_deposited: 8232
});
const screenshotReceivableBooksForRun = tdsReceivablesService.buildReconBooksRowsFromRows(
  screenshotReceivableRawRows,
  {
    clientId: 'E-SCREENSHOT',
    entityId: 'E-SCREENSHOT',
    financialYear: '2022-23',
    assessmentYear: '2023-24',
    assumeScopedByQuery: true,
    booksSource: 'tally_transaction',
    form26asRows: db.form26ASData.filter((row) => row.entity_id === 'E-SCREENSHOT')
  }
);
const injectedReceivableRun = service.runReconciliation({
  clientId: 'E-SCREENSHOT',
  clientYearId: injectedRunYear.id,
  initiatedBy: 'test-user',
  config: {
    booksSource: 'tally_transaction',
    financialYear: '2022-23',
    assessmentYear: '2023-24',
    period: { frequency: 'yearly' },
    booksRows: screenshotReceivableBooksForRun
  },
  preset: 'Balanced'
});
assert.equal(injectedReceivableRun.total26Rows, 1);
assert.equal(injectedReceivableRun.totalBooksRows, 1);
assert.equal(injectedReceivableRun.matchedCount, 1);

const autoSectionReceivableBooks = tdsReceivablesService.buildReconBooksRowsFromRows(
  [
    {
      source: 'Tally-Ledger',
      accounting_date: '2022-05-10',
      party_tan: 'DELA12345C',
      party_name: 'Auto Section Party',
      transaction_section_ledger_name: 'Professional Fees',
      taxable_value: 45000,
      tds_deducted: 4500
    }
  ],
  {
    clientId: 'E-AUTO-SECTION',
    entityId: 'E-AUTO-SECTION',
    financialYear: '2022-23',
    assumeScopedByQuery: true,
    booksSource: 'tally_ledger',
    sectionMapRows: [
      {
        ledger_name: 'Professional Fees',
        section: '194J',
        mapping_update: 'manual'
      }
    ]
  }
);
assert.equal(autoSectionReceivableBooks.length, 1);
assert.equal(autoSectionReceivableBooks[0].section_code, '194J');

const receivableRun = service.runReconciliation({
  clientId: 'E-RCV',
  clientYearId: receivableYear.id,
  initiatedBy: 'test-user',
  config: {
    booksSource: 'edox_connector',
    financialYear: '2025-26',
    assessmentYear: '2026-27',
    period: { frequency: 'quarterly', quarter: 'Q1' }
  },
  preset: 'Balanced'
});
assert.equal(receivableRun.total26Rows, 1);
assert.equal(receivableRun.totalBooksRows, 1);
assert.equal(receivableRun.matchedCount, 1);

const sourceYear = service.addYear({
  clientId: 'E-SRC',
  financialYear: '2025-26',
  assessmentYear: '2026-27',
  status: 'Not Started'
}, 'test-user');
db.form26ASData.push({
  id: 'F26-SRC-1',
  client_id: 'E-SRC',
  client_year_id: sourceYear.id,
  entity_id: 'E-SRC',
  pan: 'SRCFP1234K',
  financial_year: '2025-26',
  assessment_year: '2026-27',
  tan: 'DELA12345C',
  deductor_name: 'Source Test Party',
  section_code: '194J',
  transaction_date: '2025-05-10',
  amount_paid_or_credited: 1000,
  tds_deducted: 100,
  tds_deposited: 100
});
db.tdsReceivablesSectionMaps.push({
  id: 'RCV-SRC-TALLY',
  company_id: 'E-SRC',
  entity_id: 'E-SRC',
  record_key: 'RCV|SRC|TALLY',
  accounting_date: '2025-05-10',
  party_tan: 'DELA12345C',
  party_name: 'Source Test Party',
  section_map: '194J',
  taxable_value: 1000,
  tds_accounted: 100,
  financial_year: '2025-26',
  source: 'Tally-Ledger',
  books_source: 'Tally-Ledger',
  data_source: 'Tally-Ledger'
});
const tallySourceRun = service.runReconciliation({
  clientId: 'E-SRC',
  clientYearId: sourceYear.id,
  initiatedBy: 'test-user',
  config: {
    booksSource: 'tally_ledger',
    financialYear: '2025-26',
    assessmentYear: '2026-27',
    period: { frequency: 'yearly' }
  },
  preset: 'Balanced'
});
assert.equal(tallySourceRun.totalBooksRows, 1);
assert.equal(tallySourceRun.total26Rows, 1);
const zohoSourceRun = service.runReconciliation({
  clientId: 'E-SRC',
  clientYearId: sourceYear.id,
  initiatedBy: 'test-user',
  config: {
    booksSource: 'zoho_transaction',
    financialYear: '2025-26',
    assessmentYear: '2026-27',
    period: { frequency: 'yearly' }
  },
  preset: 'Balanced'
});
assert.equal(zohoSourceRun.totalBooksRows, 0);

console.log('TaxLens 26AS tests passed including ZIP parser flow');
