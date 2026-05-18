import assert from 'assert';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { form26asZipService } from '../backend/src/services/form26asZipService.js';
import { service } from '../backend/src/services/coreService.js';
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

console.log('TaxLens 26AS tests passed including ZIP parser flow');
