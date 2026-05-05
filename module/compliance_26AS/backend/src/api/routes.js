import express from 'express';
import multer from 'multer';
import * as XLSX from 'xlsx';
import path from 'path';
import { db, createEntity, pushAudit } from '../store/db.js';
import { service } from '../services/coreService.js';
import { portalAutomation } from '../services/portalAutomationService.js';
import { form26asZipService } from '../services/form26asZipService.js';
import { tracesTdsService } from '../services/tracesTdsService.js';
import { reportService } from '../services/reportService.js';

const upload = multer({ storage: multer.memoryStorage() });
export const router = express.Router();
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const BOOKS_COLUMNS = [
  'Accounting date', 'Vch type', 'vch no', 'Invoice date', 'Invoice no', 'Party name', 'Party PAN', 'Party TAN',
  'Party A/cs Classification', 'Party - Head Classification', 'Books Ledger Name', 'Expense A/cs Classification',
  'Expense - Head Classification', 'taxable value', 'gst amount', 'other', 'Total invoice amount',
  'TDS Payable amount', 'TDS Receivable amount', 'narration'
];

function parseCsvLine(line) {
  const out = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  out.push(current.trim());
  return out;
}

function parseBooksCsv(buffer) {
  const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
  const lines = text.split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (!lines.length) return [];
  const headers = parseCsvLine(lines[0]).map((x) => x.trim().toLowerCase());
  const headerIndex = Object.fromEntries(headers.map((h, idx) => [h, idx]));
  return lines.slice(1).map((line) => {
    const cells = parseCsvLine(line);
    const get = (name) => cells[headerIndex[String(name).toLowerCase()]] || '';
    return {
      accounting_date: get('Accounting date'),
      voucher_type: get('Vch type'),
      voucher_no: get('vch no'),
      invoice_date: get('Invoice date'),
      invoice_no: get('Invoice no'),
      party_name: get('Party name'),
      party_pan: get('Party PAN'),
      party_tan: get('Party TAN'),
      party_accounts_classification: get('Party A/cs Classification'),
      party_head_classification: get('Party - Head Classification'),
      books_ledger_name: get('Books Ledger Name'),
      expense_accounts_classification: get('Expense A/cs Classification'),
      expense_head_classification: get('Expense - Head Classification'),
      taxable_value: get('taxable value'),
      gst_amount: get('gst amount'),
      other: get('other'),
      total_invoice_amount: get('Total invoice amount'),
      tds_payable_amount: get('TDS Payable amount'),
      tds_receivable_amount: get('TDS Receivable amount'),
      narration: get('narration')
    };
  });
}

function normalizeBooksHeaders(rawHeaders) {
  return rawHeaders.map((h) => String(h || '').trim().toLowerCase());
}

function mapBooksRowFromValues(get) {
  return {
    accounting_date: get('Accounting date'),
    voucher_type: get('Vch type'),
    voucher_no: get('vch no'),
    invoice_date: get('Invoice date'),
    invoice_no: get('Invoice no'),
    party_name: get('Party name'),
    party_pan: get('Party PAN'),
    party_tan: get('Party TAN'),
    party_accounts_classification: get('Party A/cs Classification'),
    party_head_classification: get('Party - Head Classification'),
    books_ledger_name: get('Books Ledger Name'),
    expense_accounts_classification: get('Expense A/cs Classification'),
    expense_head_classification: get('Expense - Head Classification'),
    taxable_value: get('taxable value'),
    gst_amount: get('gst amount'),
    other: get('other'),
    total_invoice_amount: get('Total invoice amount'),
    tds_payable_amount: get('TDS Payable amount'),
    tds_receivable_amount: get('TDS Receivable amount'),
    narration: get('narration')
  };
}

function parseBooksXlsx(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const firstSheet = wb.Sheets[wb.SheetNames[0]];
  if (!firstSheet) return [];
  const matrix = XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: '' });
  if (!Array.isArray(matrix) || matrix.length === 0) return [];
  const headers = normalizeBooksHeaders(matrix[0]);
  const headerIndex = Object.fromEntries(headers.map((h, idx) => [h, idx]));
  return matrix.slice(1)
    .filter((row) => Array.isArray(row) && row.some((cell) => String(cell || '').trim()))
    .map((row) => {
      const get = (name) => String(row[headerIndex[String(name).toLowerCase()]] ?? '').trim();
      return mapBooksRowFromValues(get);
    });
}

function parseBooksFile(file) {
  const name = String(file?.originalname || '').toLowerCase();
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) return parseBooksXlsx(file.buffer);
  return parseBooksCsv(file.buffer);
}

function isValidDateLike(value) {
  if (!value) return false;
  const d = new Date(value);
  return !Number.isNaN(d.getTime());
}

function toNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function validateBooksRows(rows) {
  const duplicateCount = new Map();
  rows.forEach((row) => {
    const key = String(row.invoice_no || '').trim().toUpperCase();
    if (!key) return;
    duplicateCount.set(key, (duplicateCount.get(key) || 0) + 1);
  });
  return rows.map((row, index) => {
    const errors = [];
    const required = ['accounting_date', 'voucher_type', 'voucher_no', 'invoice_date', 'invoice_no', 'party_name', 'party_pan'];
    required.forEach((field) => {
      if (!String(row[field] || '').trim()) errors.push(`${field.replace(/_/g, ' ')} is required`);
    });
    if (row.accounting_date && !isValidDateLike(row.accounting_date)) errors.push('Invalid accounting date');
    if (row.invoice_date && !isValidDateLike(row.invoice_date)) errors.push('Invalid invoice date');
    const pan = String(row.party_pan || '').trim().toUpperCase();
    const tan = String(row.party_tan || '').trim().toUpperCase();
    if (pan && !PAN_RE.test(pan)) errors.push('Invalid Party PAN format');
    if (tan && !TAN_RE.test(tan)) errors.push('Invalid Party TAN format');
    const numericFields = ['taxable_value', 'gst_amount', 'other', 'total_invoice_amount', 'tds_payable_amount', 'tds_receivable_amount'];
    numericFields.forEach((f) => {
      if (String(row[f] || '').trim() && Number.isNaN(toNum(row[f]))) errors.push(`${f.replace(/_/g, ' ')} must be numeric`);
    });
    const taxable = toNum(row.taxable_value || 0);
    const gst = toNum(row.gst_amount || 0);
    const other = toNum(row.other || 0);
    const total = toNum(row.total_invoice_amount || 0);
    if ([taxable, gst, other, total].every((n) => !Number.isNaN(n))) {
      const expected = taxable + gst + other;
      if (Math.abs(expected - total) > 0.01) errors.push('Total invoice amount must equal taxable value + gst amount + other');
    }
    const invKey = String(row.invoice_no || '').trim().toUpperCase();
    if (invKey && (duplicateCount.get(invKey) || 0) > 1) errors.push('Duplicate invoice number in upload');
    return { ...row, party_pan: pan, party_tan: tan, _row_no: index + 2, _errors: errors, _is_valid: errors.length === 0 };
  });
}

router.get('/health', (_req, res) => res.json({ module: 'TaxLens 26AS', ok: true }));

router.get('/dashboard', (_req, res) => {
  const totalClients = db.clients.filter((x) => !x.archived).length;
  const inProgress = db.clientYears.filter((y) => y.status === 'Matching').length;
  const completed = db.clientYears.filter((y) => y.status === 'Completed').length;
  const highRisk = db.mismatches.filter((m) => m.riskLevel === 'High' || m.riskLevel === 'Critical').length;
  const total26AS = db.form26asRecords.reduce((a, b) => a + (b.tdsDeducted || 0), 0);
  const totalBooks = db.booksRecords.reduce((a, b) => a + (b.tdsDeducted || 0), 0);
  res.json({
    totalClients,
    clientsPending26AS: db.clientYears.filter((y) => y.status === 'Portal Pending').length,
    clientsPendingBooks: db.clientYears.filter((y) => y.status === 'Data Pending').length,
    reconciliationInProgress: inProgress,
    completed,
    highRiskMismatches: highRisk,
    total26AS,
    totalBooks,
    totalMismatch: Math.abs(total26AS - totalBooks),
    blockedTDS: Math.max(0, total26AS - totalBooks),
    pendingClientQueries: db.clientQueries.filter((q) => q.status === 'Open').length,
    pendingDeductorFollowUps: db.deductorFollowUps.length,
    pendingReviewerApprovals: db.clientYears.filter((y) => y.status === 'Under Review').length,
    recentActivity: db.auditLogs.slice(-10).reverse()
  });
});

router.get('/clients', (_req, res) => res.json(service.listClients()));
router.get('/years', (_req, res) => res.json(db.clientYears));
router.post('/clients', (req, res) => res.status(201).json(service.addClient(req.body, req.headers['x-user-id'])));
router.patch('/clients/:id', (req, res) => {
  const result = service.updateClient(req.params.id, req.body, req.headers['x-user-id']);
  if (!result) return res.status(404).json({ error: 'Client not found' });
  return res.json(result);
});
router.post('/years', (req, res) => res.status(201).json(service.addYear(req.body, req.headers['x-user-id'])));

router.post('/portal/consent', (req, res) => res.status(201).json(service.recordConsent(req.body, req.headers['x-user-id'])));
router.post('/portal/connect', (req, res) => {
  const encrypted = req.body.password ? `enc:${Buffer.from(req.body.password).toString('base64')}` : undefined;
  const conn = service.upsertPortalConnection({
    clientId: req.body.clientId,
    clientYearId: req.body.clientYearId,
    panOrLoginId: req.body.panOrLoginId,
    encryptedCredentialRef: req.body.storeCredential ? encrypted : undefined,
    status: req.body.status || 'Consent Pending',
    lastSyncedAt: req.body.lastSyncedAt
  }, req.headers['x-user-id']);
  res.json({ ...conn, encryptedCredentialRef: conn.encryptedCredentialRef ? 'stored-encrypted' : undefined });
});
router.post('/portal/sync/:connectionId', (req, res) => res.status(201).json(service.startPortalJob(req.params.connectionId, req.headers['x-user-id'] || 'system')));
router.get('/portal/history', (_req, res) => res.json({ jobs: db.portalDownloadJobs, logs: db.portalSyncLogs }));
router.get('/portal/form26as/statuses', (_req, res) => res.json(service.getForm26ASStatuses()));
router.post('/portal/form26as/automation/start', async (req, res) => {
  try {
    const started = await portalAutomation.start({
      sessionId: req.body.session_id,
      portalType: req.body.portal_type,
      pan: req.body.pan,
      password: req.body.password,
      financialYear: req.body.financial_year,
      assessmentYear: req.body.assessment_year,
      actorId: req.headers['x-user-id'] || 'system'
    });
    return res.status(201).json(started);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/portal/form26as/automation/:runId/otp', async (req, res) => {
  try {
    return res.json(await portalAutomation.submitOtp(req.params.runId, req.body.otp, req.headers['x-user-id'] || 'system'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/portal/form26as/automation/:runId/captcha', async (req, res) => {
  try {
    return res.json(await portalAutomation.submitCaptcha(req.params.runId, req.body.captcha, req.headers['x-user-id'] || 'system'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/portal/form26as/automation/:runId/continue', async (req, res) => {
  try {
    return res.json(await portalAutomation.continueFromCurrentPage(req.params.runId, req.headers['x-user-id'] || 'system'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/portal/form26as/automation/:runId/status', (req, res) => {
  try {
    return res.json(portalAutomation.status(req.params.runId));
  } catch (error) {
    return res.status(404).json({ error: error.message });
  }
});
router.post('/portal/form26as/automation/:runId/close', async (req, res) => {
  try {
    return res.json(await portalAutomation.close(req.params.runId));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/portal/form26as/sync/start', (req, res) => {
  try {
    const session = service.createForm26ASSyncSession({
      entityId: req.body.entity_id,
      entityName: req.body.entity_name,
      clientId: req.body.client_id,
      pan: req.body.pan,
      financialYear: req.body.financial_year,
      portalType: req.body.portal_type
    }, req.headers['x-user-id']);
    if (req.body.save_credentials && req.body.password) {
      service.savePortalCredential({
        connectionId: session.id,
        panOrLoginId: req.body.pan,
        password: req.body.password,
        consent: req.body.save_credentials
      }, req.headers['x-user-id']);
    }
    return res.status(201).json(session);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/portal/form26as/sync/:sessionId/step', (req, res) => {
  try {
    const session = service.progressForm26ASSync({
      sessionId: req.params.sessionId,
      step: req.body.step,
      otp: req.body.otp,
      captcha: req.body.captcha,
      actorId: req.headers['x-user-id']
    });
    return res.json(session);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/portal/form26as/upload/:sessionId', upload.single('file'), (req, res) => {
  try {
    const file = req.file;
    if (!file) return res.status(400).json({ error: 'File is required' });
    const parsed = service.attachAndParse26ASFile({
      sessionId: req.params.sessionId,
      fileName: file.originalname,
      rawText: file.buffer.toString('utf8'),
      sourceType: req.body.source_type || 'Manual Upload'
    }, req.headers['x-user-id']);
    return res.status(201).json(parsed);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/portal/form26as/preview', (req, res) => {
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.max(1, Number(req.query.pageSize || 10));
  const sortBy = String(req.query.sortBy || 'createdAt');
  const sortOrder = String(req.query.sortOrder || 'desc') === 'asc' ? 'asc' : 'desc';
  const search = String(req.query.search || '').toLowerCase();
  let rows = [...db.form26ASData];
  if (req.query.financial_year) rows = rows.filter((x) => x.financial_year === req.query.financial_year);
  if (req.query.entity_id) rows = rows.filter((x) => String(x.entity_id) === String(req.query.entity_id));
  if (req.query.tan) rows = rows.filter((x) => String(x.tan).toLowerCase().includes(String(req.query.tan).toLowerCase()));
  if (req.query.section_code) rows = rows.filter((x) => x.section_code === req.query.section_code);
  if (search) {
    rows = rows.filter((x) => [x.entity_name, x.pan, x.tan, x.deductor_name, x.section_code, x.remarks].join(' ').toLowerCase().includes(search));
  }
  rows.sort((a, b) => {
    const av = a[sortBy];
    const bv = b[sortBy];
    if (av === bv) return 0;
    if (sortOrder === 'asc') return av > bv ? 1 : -1;
    return av < bv ? 1 : -1;
  });
  const total = rows.length;
  const start = (page - 1) * pageSize;
  return res.json({ rows: rows.slice(start, start + pageSize), total, page, pageSize });
});
router.post('/portal/form26as/save', (req, res) => {
  try {
    return res.status(201).json(service.saveForm26ASBatch({ syncBatchId: req.body.sync_batch_id, actorId: req.headers['x-user-id'] || 'system' }));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/portal/form26as/history', (_req, res) => {
  res.json({
    sessions: db.form26ASSyncSessions,
    history: db.form26ASSyncHistory,
    audit: db.auditLogs.filter((x) => String(x.entityName).includes('Form26AS') || String(x.action).includes('PORTAL_SYNC') || String(x.action).includes('FORM26AS'))
  });
});
router.post('/portal/form26as/retry/:sessionId', (req, res) => {
  const session = db.form26ASSyncSessions.find((x) => x.id === req.params.sessionId);
  if (!session) return res.status(404).json({ error: 'Sync session not found' });
  session.status = 'Retry Required';
  session.error_message = req.body.error_message || '';
  session.updatedAt = new Date().toISOString();
  db.form26ASSyncHistory.push(createEntity({
    sync_batch_id: session.sync_batch_id,
    sync_date_time: new Date().toISOString(),
    status: 'Retry Required',
    error_message: session.error_message,
    file_name: session.source_file_name || '',
    record_count: session.record_count || 0
  }));
  pushAudit(req.headers['x-user-id'] || 'system', 'PORTAL_SYNC_RETRY', 'Form26ASSyncSession', session.id, null, { status: 'Retry Required' });
  return res.json(session);
});
router.delete('/portal/form26as/credentials/:sessionId', (req, res) => {
  const before = db.portalCredentialVault.length;
  db.portalCredentialVault = db.portalCredentialVault.filter((x) => x.connectionId !== req.params.sessionId);
  pushAudit(req.headers['x-user-id'] || 'system', 'PORTAL_CREDENTIAL_DELETE', 'PortalCredential', req.params.sessionId, { count: before }, { count: db.portalCredentialVault.length });
  return res.json({ ok: true });
});
router.get('/portal/form26as/source-file/:syncBatchId', (req, res) => {
  const found = db.form26ASSourceFiles.find((x) => x.sync_batch_id === req.params.syncBatchId);
  if (!found) return res.status(404).json({ error: 'Source file not found' });
  return res.json(found);
});
router.get('/portal/form26as/download/:syncBatchId/:format', (req, res) => {
  const rows = db.form26ASData.filter((x) => x.sync_batch_id === req.params.syncBatchId);
  if (!rows.length) return res.status(404).json({ error: 'No data found for batch' });
  const fy = rows[0].financial_year || rows[0].financial_year;
  const entity = String(rows[0].entity_name || 'ENTITY').replace(/[^a-zA-Z0-9_-]/g, '_');
  const baseName = `26AS_${fy}_${entity}`;
  if (req.params.format === 'pdf') {
    const pdfLike = `FORM 26AS\n${rows.map((x) => `${x.tan} | ${x.deductor_name} | ${x.amount_paid_or_credited} | ${x.tds_deducted}`).join('\n')}`;
    db.uploadedDocuments.push(createEntity({ clientId: rows[0].client_id, clientYearId: '', name: `${baseName}.pdf`, type: '26AS', sourceTag: 'User Entry', version: 1, archived: false, fileSize: pdfLike.length }));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.pdf"`);
    return res.send(Buffer.from(pdfLike, 'utf8'));
  }
  const header = ['Entity Name', 'PAN', 'Financial Year', 'Assessment Year', 'TAN', 'Deductor Name', 'Section', 'Transaction Date', 'Booking Date', 'Amount Paid/Credited', 'TDS Deducted', 'TDS Deposited', 'Quarter', 'Source', 'Status', 'Remarks'];
  const csv = [header.join(','), ...rows.map((x) => [x.entity_name, x.pan, x.financial_year, x.assessment_year, x.tan, x.deductor_name, x.section_code, x.transaction_date, x.booking_date, x.amount_paid_or_credited, x.tds_deducted, x.tds_deposited, x.quarter, x.source_type, x.status, x.remarks].map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(','))].join('\n');
  db.uploadedDocuments.push(createEntity({ clientId: rows[0].client_id, clientYearId: '', name: `${baseName}.xlsx`, type: '26AS', sourceTag: 'User Entry', version: 1, archived: false, fileSize: csv.length }));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.xlsx"`);
  return res.send(Buffer.from(csv, 'utf8'));
});
router.delete('/portal/credentials/:connectionId', (req, res) => {
  const c = db.portalConnections.find((x) => x.id === req.params.connectionId);
  if (!c) return res.status(404).json({ error: 'Connection not found' });
  c.encryptedCredentialRef = undefined;
  c.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'], 'DELETE_CREDENTIAL', 'PortalConnection', c.id, null, { encryptedCredentialRef: null });
  return res.json({ ok: true });
});

router.post('/data/upload', upload.array('files'), (req, res) => {
  const docs = (req.files || []).map((f, i) => ({
    clientId: req.body.clientId,
    clientYearId: req.body.clientYearId,
    name: f.originalname,
    type: req.body.type || 'Support',
    sourceTag: req.body.sourceTag || 'Manual Upload',
    version: Number(req.body.version || 1),
    archived: false,
    linkedMismatchId: req.body.linkedMismatchId || undefined,
    fileSize: f.size,
    ordinal: i + 1
  }));
  res.status(201).json(service.addDocuments(docs, req.headers['x-user-id']));
});

router.get('/data-dock/books/template', (req, res) => {
  const header = BOOKS_COLUMNS.join(',');
  const sample = ['2026-04-01', 'Journal', 'JV-001', '2026-04-01', 'INV-001', 'ABC Traders', 'ABCDE1234F', 'ABCD12345E', 'Sundry Creditors', 'Trade Payables', 'Expenses Ledger', 'Direct Expense', 'Professional Fees', '10000', '1800', '200', '12000', '1000', '0', 'Sample narration']
    .map((x) => `"${String(x).replace(/"/g, '""')}"`).join(',');
  const csv = `${header}\n${sample}\n`;
  const asXlsx = String(req.query.format || 'csv').toLowerCase() === 'xlsx';
  const fileName = asXlsx ? 'books_data_template.xlsx' : 'books_data_template.csv';
  res.setHeader('Content-Type', asXlsx ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.send(Buffer.from(csv, 'utf8'));
});

router.post('/data-dock/books/upload-preview', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Books file is required' });
    const rows = parseBooksFile(req.file);
    const validatedRows = validateBooksRows(rows);
    const draft = createEntity({
      clientId: req.body.clientId || '',
      clientYearId: req.body.clientYearId || '',
      fileName: req.file.originalname,
      rows: validatedRows
    });
    db.booksUploadDrafts.push(draft);
    const errors = validatedRows.flatMap((row) => row._errors.map((message) => ({ row: row._row_no, message })));
    return res.status(201).json({ draft_id: draft.id, rows: validatedRows, total_rows: validatedRows.length, error_count: errors.length, errors });
  } catch (error) {
    return res.status(400).json({ error: error.message || 'Unable to parse Books upload' });
  }
});

router.post('/data-dock/books/save', (req, res) => {
  const draft = db.booksUploadDrafts.find((x) => x.id === req.body.draft_id);
  if (!draft) return res.status(404).json({ error: 'Upload draft not found' });
  const invalid = (draft.rows || []).filter((row) => !row._is_valid);
  if (invalid.length) return res.status(400).json({ error: 'Resolve validation errors before saving', invalid_rows: invalid.length });
  const saved = draft.rows.map((row) => createEntity({
    clientId: req.body.clientId || draft.clientId || '',
    clientYearId: req.body.clientYearId || draft.clientYearId || '',
    accounting_date: row.accounting_date,
    voucher_type: row.voucher_type,
    voucher_no: row.voucher_no,
    invoice_date: row.invoice_date,
    invoice_no: row.invoice_no,
    party_name: row.party_name,
    party_pan: row.party_pan,
    party_tan: row.party_tan,
    party_accounts_classification: row.party_accounts_classification,
    party_head_classification: row.party_head_classification,
    books_ledger_name: row.books_ledger_name,
    expense_accounts_classification: row.expense_accounts_classification,
    expense_head_classification: row.expense_head_classification,
    taxable_value: Number(row.taxable_value || 0),
    gst_amount: Number(row.gst_amount || 0),
    other: Number(row.other || 0),
    total_invoice_amount: Number(row.total_invoice_amount || 0),
    tds_payable_amount: Number(row.tds_payable_amount || 0),
    tds_receivable_amount: Number(row.tds_receivable_amount || 0),
    narration: row.narration
  }));
  db.booksDataEntries.push(...saved);
  pushAudit(req.headers['x-user-id'] || 'system', 'BOOKS_DATA_SAVE', 'BooksData', draft.id, null, { saved: saved.length });
  return res.status(201).json({ saved_count: saved.length });
});

router.get('/data-dock/books/saved', (req, res) => {
  let rows = [...db.booksDataEntries];
  const q = req.query || {};
  if (q.from_date) rows = rows.filter((x) => String(x.accounting_date || '') >= String(q.from_date));
  if (q.to_date) rows = rows.filter((x) => String(x.accounting_date || '') <= String(q.to_date));
  if (q.party_name) rows = rows.filter((x) => String(x.party_name || '').toLowerCase().includes(String(q.party_name).toLowerCase()));
  if (q.pan) rows = rows.filter((x) => String(x.party_pan || '').toLowerCase().includes(String(q.pan).toLowerCase()));
  if (q.invoice_no) rows = rows.filter((x) => String(x.invoice_no || '').toLowerCase().includes(String(q.invoice_no).toLowerCase()));
  if (q.voucher_type) rows = rows.filter((x) => String(x.voucher_type || '').toLowerCase().includes(String(q.voucher_type).toLowerCase()));
  const totals = rows.reduce((acc, row) => ({
    taxable_value: acc.taxable_value + Number(row.taxable_value || 0),
    gst_amount: acc.gst_amount + Number(row.gst_amount || 0),
    total_invoice_amount: acc.total_invoice_amount + Number(row.total_invoice_amount || 0),
    tds_payable_amount: acc.tds_payable_amount + Number(row.tds_payable_amount || 0),
    tds_receivable_amount: acc.tds_receivable_amount + Number(row.tds_receivable_amount || 0)
  }), { taxable_value: 0, gst_amount: 0, total_invoice_amount: 0, tds_payable_amount: 0, tds_receivable_amount: 0 });
  return res.json({ rows, totals, total_rows: rows.length });
});

router.patch('/data-dock/books/saved/:id', (req, res) => {
  const row = db.booksDataEntries.find((x) => x.id === req.params.id);
  if (!row) return res.status(404).json({ error: 'Books row not found' });
  Object.assign(row, req.body, { updatedAt: new Date().toISOString() });
  return res.json(row);
});

router.delete('/data-dock/books/saved/:id', (req, res) => {
  const before = db.booksDataEntries.length;
  db.booksDataEntries = db.booksDataEntries.filter((x) => x.id !== req.params.id);
  return res.json({ deleted: before - db.booksDataEntries.length });
});

router.get('/data-dock/books/export/:format', (req, res) => {
  const rows = db.booksDataEntries;
  const header = BOOKS_COLUMNS;
  const csvRows = rows.map((row) => ([
    row.accounting_date, row.voucher_type, row.voucher_no, row.invoice_date, row.invoice_no, row.party_name, row.party_pan, row.party_tan,
    row.party_accounts_classification, row.party_head_classification, row.books_ledger_name, row.expense_accounts_classification,
    row.expense_head_classification, row.taxable_value, row.gst_amount, row.other, row.total_invoice_amount, row.tds_payable_amount,
    row.tds_receivable_amount, row.narration
  ].map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')));
  const csv = [header.join(','), ...csvRows].join('\n');
  const format = String(req.params.format || 'csv').toLowerCase();
  const fileName = format === 'xlsx' ? 'books_saved_data.xlsx' : 'books_saved_data.csv';
  res.setHeader('Content-Type', format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  return res.send(Buffer.from(csv, 'utf8'));
});

router.post('/data-dock/26as/upload-zip', upload.single('file'), async (req, res) => {
  try {
    const result = await form26asZipService.uploadAndParse({
      file: req.file,
      payload: req.body || {},
      actorId: req.headers['x-user-id'] || 'system'
    });
    return res.status(201).json(result);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/data-dock/26as/preview/:importBatchId', (req, res) => {
  try {
    return res.json(form26asZipService.listPreview({ import_batch_id: req.params.importBatchId }));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.post('/data-dock/26as/save', (req, res) => {
  try {
    return res.status(201).json(form26asZipService.savePreview({
      import_batch_id: req.body.import_batch_id,
      duplicate_action: req.body.duplicate_action
    }, req.headers['x-user-id'] || 'system'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/data-dock/26as/import-batches', (_req, res) => res.json(db.form26ASImportBatch));
router.get('/data-dock/26as/download/:importBatchId/excel', (req, res) => {
  try {
    const batch = db.form26ASImportBatch.find((x) => x.import_batch_id === req.params.importBatchId);
    if (!batch) return res.status(404).json({ error: 'Batch not found' });
    const partI = db.form26ASData.filter((x) => x.import_batch_id === batch.import_batch_id);
    const partVI = db.form26ASTCSData.filter((x) => x.import_batch_id === batch.import_batch_id);
    const rows = [
      ...partI.map((x) => ({ part: 'PART-I', name: x.deductor_name, tan: x.tan, section: x.section_code, transaction_date: x.transaction_date, booking_date: x.booking_date, booking_status: x.booking_status, remarks: x.remarks, amount: x.amount_paid_or_credited, tax: x.tds_deducted, deposited: x.tds_deposited, status: x.status })),
      ...partVI.map((x) => ({ part: 'PART-VI', name: x.collector_name, tan: x.tan, section: x.section_code, transaction_date: x.transaction_date, booking_date: x.booking_date, booking_status: x.booking_status, remarks: x.remarks, amount: x.amount_paid_or_debited, tax: x.tax_collected, deposited: x.tcs_deposited, status: x.status }))
    ];
    const csv = [
      'Entity Name,PAN,Financial Year,Assessment Year,Part,Deductor/Collector Name,TAN,Section,Transaction Date,Booking Date,Booking Status,Remarks,Amount,TDS/TCS,Deposited,Source File,Status',
      ...rows.map((row) => [batch.entity_name, batch.pan, batch.financial_year, batch.assessment_year, row.part, row.name, row.tan, row.section, row.transaction_date, row.booking_date, row.booking_status, row.remarks, row.amount, row.tax, row.deposited, batch.uploaded_file_name, row.status].map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    ].join('\n');
    const fileName = `26AS_${batch.financial_year}_${String(batch.entity_name || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`;
    pushAudit('system', 'FORM26AS_DOWNLOAD_EXCEL', 'Form26ASImportBatch', batch.import_batch_id, null, { fileName });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(Buffer.from(csv, 'utf8'));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/data-dock/traces/parse', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required' });
    const parsed = tracesTdsService.parseFileBuffer(req.file.buffer);
    return res.status(201).json(parsed);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/data-dock/traces/export/xlsx', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'File is required' });
    const parsed = tracesTdsService.parseFileBuffer(req.file.buffer);
    const xlsxLike = tracesTdsService.toXlsxLikeBuffer(parsed);
    const baseName = String(req.file.originalname || 'traces').replace(/\.[^.]+$/, '');
    const fileName = `${baseName}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    return res.send(xlsxLike);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.post('/data/import', (req, res) => res.status(201).json(service.importRecords(req.body, req.headers['x-user-id'])));
router.get('/data/import-history', (_req, res) => res.json({ batches: db.importBatches, documents: db.uploadedDocuments }));
router.get('/data/preview', (_req, res) => res.json({ form26as: db.form26asRecords.slice(0, 50), books: db.booksRecords.slice(0, 50) }));

router.post('/reconciliation/run', (req, res) => {
  try {
    return res.status(201).json(service.runReconciliation({
      clientId: req.body.clientId,
      clientYearId: req.body.clientYearId,
      initiatedBy: req.body.initiatedBy || req.headers['x-user-id'] || 'system',
      config: req.body.config || {},
      preset: req.body.preset
    }));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/reconciliation/runs', (req, res) => {
  res.json(service.listReconciliationRuns({ clientId: req.query.clientId, clientYearId: req.query.clientYearId }));
});
router.get('/reconciliation/metrics/:runId', (req, res) => {
  try {
    return res.json(service.getReconciliationMetrics(req.params.runId));
  } catch (error) {
    return res.status(404).json({ error: error.message });
  }
});
router.get('/reconciliation/dashboard', (req, res) => {
  const runs = service.listReconciliationRuns({ clientId: req.query.clientId, clientYearId: req.query.clientYearId });
  const run = runs[0];
  if (!run) {
    return res.json({
      total26Rows: 0,
      totalBooksRows: 0,
      matchedCount: 0,
      partialCount: 0,
      needsReviewCount: 0,
      missingBooksCount: 0,
      missing26ASCount: 0,
      duplicateCount: 0,
      groupedMatchCount: 0,
      totalMismatchValue: 0,
      total26ASTDS: 0,
      totalBooksTDS: 0,
      claimableTDS: 0,
      blockedTDS: 0,
      matchPercentage: 0,
      riskScore: 0,
      riskLevel: 'Low'
    });
  }
  const metric = service.getReconciliationMetrics(run.id);
  const tax = metric.taxImpact || {};
  return res.json({
    total26Rows: metric.total26Rows,
    totalBooksRows: metric.totalBooksRows,
    matchedCount: metric.matchedCount,
    partialCount: metric.partialCount,
    needsReviewCount: metric.needsReviewCount,
    missingBooksCount: metric.missingBooksCount,
    missing26ASCount: metric.missing26ASCount,
    duplicateCount: metric.duplicateCount,
    groupedMatchCount: metric.groupedMatchCount,
    totalMismatchValue: metric.totalMismatchValue,
    total26ASTDS: tax.total26AS || 0,
    totalBooksTDS: tax.totalBooks || 0,
    claimableTDS: tax.claimableTds || 0,
    blockedTDS: tax.blockedTds || 0,
    matchPercentage: metric.matchPercentage || 0,
    riskScore: tax.clientRiskScore || 0,
    riskLevel: tax.riskLevel || 'Low',
    run
  });
});
router.get('/reconciliation/results/:runId', (req, res) => {
  try {
    return res.json(service.getReconciliationResults(req.params.runId));
  } catch (error) {
    return res.status(404).json({ error: error.message });
  }
});
router.get('/reconciliation/match/:id', (req, res) => {
  const match = db.matchResults.find((item) => item.id === req.params.id);
  if (!match) return res.status(404).json({ error: 'Match result not found' });
  return res.json(match);
});
router.patch('/reconciliation/match/:id/confirm', (req, res) => {
  const match = db.matchResults.find((item) => item.id === req.params.id);
  if (!match) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...match };
  match.status = 'Matched';
  match.manualOverride = true;
  match.confirmedBy = req.headers['x-user-id'] || 'system';
  match.confirmedAt = new Date().toISOString();
  match.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_MATCH_OVERRIDE', 'MatchResult', match.id, before, match, {
    reconciliationRunId: match.runId,
    clientId: req.body.clientId || null,
    clientYearId: req.body.clientYearId || null
  });
  return res.json(match);
});
router.patch('/reconciliation/match/:id/reject', (req, res) => {
  const match = db.matchResults.find((item) => item.id === req.params.id);
  if (!match) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...match };
  match.status = 'Needs Review';
  match.manualOverride = true;
  match.rejectedBy = req.headers['x-user-id'] || 'system';
  match.rejectedAt = new Date().toISOString();
  match.rejectionReason = req.body.reason || 'Rejected by reviewer';
  match.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_MATCH_REJECT', 'MatchResult', match.id, before, match, {
    reconciliationRunId: match.runId
  });
  return res.json(match);
});
router.post('/reconciliation/manual-match', (req, res) => {
  const m = createEntity({
    ...req.body,
    matchType: req.body.matchType || 'Manual',
    matchingType: 'Manual match',
    status: 'Matched',
    confidence: 100,
    finalScore: 100,
    explanation: req.body.explanation || 'Manual override',
    matchReasonCodes: ['MANUAL_OVERRIDE'],
    trace: 'Manual override'
  });
  db.matchResults.push(m);
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_MATCH', 'MatchResult', m.id, null, m, {
    reconciliationRunId: m.runId || null
  });
  res.status(201).json(m);
});
router.post('/reconciliation/manual-unmatch', (req, res) => {
  const x = db.matchResults.find((m) => m.id === req.body.matchResultId);
  if (!x) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...x };
  x.status = 'Needs Review';
  x.matchingType = 'Manual unmatch';
  x.manualOverride = true;
  x.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'MANUAL_UNMATCH', 'MatchResult', x.id, before, x, {
    reconciliationRunId: x.runId || null
  });
  return res.json(x);
});

router.get('/gaps', (req, res) => {
  let rows = [...db.mismatches];
  if (req.query.runId) rows = rows.filter((r) => String(r.runId || '') === String(req.query.runId));
  if (req.query.risk) rows = rows.filter((r) => String(r.riskLevel || '') === String(req.query.risk));
  if (req.query.type) rows = rows.filter((r) => String(r.type || r.gapType || '') === String(req.query.type));
  if (req.query.status) rows = rows.filter((r) => String(r.workflowStatus || r.status || '') === String(req.query.status));
  if (req.query.owner) rows = rows.filter((r) => String(r.assignedTo || '').toLowerCase().includes(String(req.query.owner).toLowerCase()));
  if (req.query.priority) rows = rows.filter((r) => String(r.priority || '') === String(req.query.priority));
  if (req.query.section) rows = rows.filter((r) => String(r.sectionGroup || '').toLowerCase().includes(String(req.query.section).toLowerCase()));
  if (req.query.deductor) rows = rows.filter((r) => String(r.deductorGroup || '').toLowerCase().includes(String(req.query.deductor).toLowerCase()));
  if (req.query.minImpact) rows = rows.filter((r) => Number(r.financialImpact || 0) >= Number(req.query.minImpact || 0));
  if (req.query.maxImpact) rows = rows.filter((r) => Number(r.financialImpact || 0) <= Number(req.query.maxImpact || Number.MAX_SAFE_INTEGER));
  res.json(rows);
});
router.patch('/gaps/:id/review', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  const before = { ...m };
  m.workflowStatus = 'In Review';
  m.status = 'In Review';
  m.reviewed = true;
  m.reviewedBy = req.headers['x-user-id'] || 'system';
  m.reviewedAt = new Date().toISOString();
  m.reviewerComments = [...(m.reviewerComments || []), req.body.comment || 'Marked as In Review'];
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/:id/ignore', (req, res) => {
  if (!req.body.reason) return res.status(400).json({ error: 'Ignore reason required' });
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  const before = { ...m };
  m.ignored = true;
  m.ignoreReason = req.body.reason;
  m.workflowStatus = 'Ignored';
  m.status = 'Ignored';
  m.reviewedBy = req.headers['x-user-id'] || 'system';
  m.reviewedAt = new Date().toISOString();
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/:id/resolve', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  if (!req.body.reason) return res.status(400).json({ error: 'Resolution reason required' });
  const before = { ...m };
  m.workflowStatus = 'Resolved';
  m.status = 'Resolved';
  m.resolutionReason = req.body.reason;
  m.reviewed = true;
  m.reviewedBy = req.headers['x-user-id'] || 'system';
  m.reviewedAt = new Date().toISOString();
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/:id/assign', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  const before = { ...m };
  m.assignedTo = req.body.assignedTo || null;
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.post('/gaps/:id/comment', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  if (!String(req.body.comment || '').trim()) return res.status(400).json({ error: 'Comment is required' });
  const before = { ...m };
  m.reviewerComments = [...(m.reviewerComments || []), String(req.body.comment).trim()];
  m.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'] || 'system', 'REVIEWER_COMMENT_ADDED', 'Mismatch', m.id, before, m, {
    reconciliationRunId: m.runId || null
  });
  return res.json(m);
});
router.patch('/gaps/bulk', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  if (!ids.length) return res.status(400).json({ error: 'ids are required' });
  const action = String(req.body.action || '');
  const updated = [];
  ids.forEach((id) => {
    const gap = db.mismatches.find((x) => x.id === id);
    if (!gap) return;
    const before = { ...gap };
    if (action === 'assign') {
      gap.assignedTo = req.body.assignedTo || null;
    } else if (action === 'resolve') {
      gap.workflowStatus = 'Resolved';
      gap.status = 'Resolved';
      gap.resolutionReason = req.body.reason || 'Bulk resolved';
      gap.reviewed = true;
    } else if (action === 'ignore') {
      gap.workflowStatus = 'Ignored';
      gap.status = 'Ignored';
      gap.ignoreReason = req.body.reason || 'Bulk ignored';
      gap.ignored = true;
    } else if (action === 'review') {
      gap.workflowStatus = 'In Review';
      gap.status = 'In Review';
      gap.reviewed = true;
    }
    gap.reviewedBy = req.headers['x-user-id'] || 'system';
    gap.reviewedAt = new Date().toISOString();
    gap.updatedAt = new Date().toISOString();
    updated.push(gap);
    pushAudit(req.headers['x-user-id'] || 'system', 'GAP_STATUS_CHANGED', 'Mismatch', gap.id, before, gap, {
      reconciliationRunId: gap.runId || null
    });
  });
  return res.json({ updatedCount: updated.length, rows: updated });
});
router.post('/gaps/export', (req, res) => {
  const ids = Array.isArray(req.body.ids) ? req.body.ids : [];
  const rows = ids.length ? db.mismatches.filter((item) => ids.includes(item.id)) : db.mismatches;
  const csv = [
    'Gap ID,Run ID,Gap Type,Root Cause,Risk,Priority,Financial Impact,TDS Impact,Status,Owner',
    ...rows.map((row) => [
      row.id,
      row.runId || '',
      row.gapType || row.type || '',
      row.rootCause || '',
      row.riskLevel || '',
      row.priority || '',
      row.financialImpact || 0,
      row.tdsImpact || 0,
      row.workflowStatus || row.status || '',
      row.assignedTo || ''
    ].map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
  ].join('\n');
  res.setHeader('Content-Type', 'text/csv');
  res.setHeader('Content-Disposition', 'attachment; filename="gaps_export.csv"');
  return res.send(Buffer.from(csv, 'utf8'));
});

router.post('/tax-impact', (req, res) => {
  try {
    return res.status(201).json(service.computeTaxImpact({
      clientId: req.body.clientId,
      clientYearId: req.body.clientYearId,
      runId: req.body.runId,
      initiatedBy: req.headers['x-user-id'] || 'system'
    }));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/tax-impact', (req, res) => {
  let rows = [...db.taxImpactSummaries];
  if (req.query.runId) rows = rows.filter((item) => String(item.reconciliationRunId || '') === String(req.query.runId));
  if (req.query.clientId) rows = rows.filter((item) => String(item.clientId || '') === String(req.query.clientId));
  if (req.query.clientYearId) rows = rows.filter((item) => String(item.clientYearId || '') === String(req.query.clientYearId));
  return res.json(rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))));
});
router.get('/tax-impact/:id', (req, res) => {
  const item = db.taxImpactSummaries.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Tax impact summary not found' });
  return res.json(item);
});

router.post('/actions', (req, res) => {
  const action = createEntity({ comments: [], ...req.body });
  db.mismatchActions.push(action);
  res.status(201).json(action);
});
router.patch('/actions/:id', (req, res) => {
  const action = db.mismatchActions.find((x) => x.id === req.params.id);
  if (!action) return res.status(404).json({ error: 'Action not found' });
  Object.assign(action, req.body, { updatedAt: new Date().toISOString() });
  res.json(action);
});
router.get('/actions', (_req, res) => res.json(db.mismatchActions));
router.post('/follow-ups', (req, res) => {
  const item = createEntity({ history: [], ...req.body });
  db.deductorFollowUps.push(item);
  res.status(201).json(item);
});
router.patch('/follow-ups/:id', (req, res) => {
  const item = db.deductorFollowUps.find((x) => x.id === req.params.id);
  if (!item) return res.status(404).json({ error: 'Follow-up not found' });
  Object.assign(item, req.body, { updatedAt: new Date().toISOString() });
  item.history = [...(item.history || []), `Updated at ${new Date().toISOString()}`];
  return res.json(item);
});
router.get('/follow-ups', (_req, res) => res.json(db.deductorFollowUps));

router.get('/reports/sections', (_req, res) => res.json(reportService.listSections()));
router.post('/reports', (req, res) => {
  try {
    const report = reportService.generate({
      reportType: req.body.reportType,
      format: req.body.format || 'CSV',
      generatedBy: req.body.generatedBy || req.headers['x-user-id'] || 'system',
      sections: req.body.sections,
      reconciliationRunId: req.body.reconciliationRunId || req.body.sourceReconciliationRunId,
      taxImpactSummaryId: req.body.taxImpactSummaryId || req.body.sourceTaxImpactSummaryId,
      clientId: req.body.clientId,
      clientYearId: req.body.clientYearId,
      actorId: req.headers['x-user-id'] || 'system'
    });
    return res.status(201).json(report);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/reports', (req, res) => {
  let rows = [...db.reports];
  if (req.query.clientId) rows = rows.filter((item) => String(item.clientId || '') === String(req.query.clientId));
  if (req.query.clientYearId) rows = rows.filter((item) => String(item.clientYearId || '') === String(req.query.clientYearId));
  if (req.query.runId) rows = rows.filter((item) => String(item.sourceReconciliationRunId || '') === String(req.query.runId));
  return res.json(rows.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))));
});
router.post('/reports/generate-pack', (req, res) => {
  try {
    const run = req.body.reconciliationRunId
      ? db.reconciliationRuns.find((item) => item.id === req.body.reconciliationRunId)
      : [...db.reconciliationRuns].reverse().find((item) =>
        String(item.clientId || '') === String(req.body.clientId || '')
          && String(item.clientYearId || '') === String(req.body.clientYearId || '')
      );
    if (!run) return res.status(404).json({ error: 'Reconciliation run not found for report pack' });
    const formats = ['CSV', 'XLSX'];
    const generated = formats.map((format) => reportService.generate({
      reportType: '26AS reconciliation report',
      format,
      generatedBy: req.body.generatedBy || req.headers['x-user-id'] || 'system',
      sections: req.body.sections || reportService.listSections(),
      reconciliationRunId: run.id,
      taxImpactSummaryId: run.taxImpactSummaryId || null,
      clientId: run.clientId,
      clientYearId: run.clientYearId,
      actorId: req.headers['x-user-id'] || 'system'
    }));
    return res.status(201).json(generated);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/reports/:id/download', (req, res) => {
  try {
    const report = reportService.download(req.params.id, req.headers['x-user-id'] || 'system');
    return res.sendFile(path.resolve(report.filePath));
  } catch (error) {
    return res.status(404).json({ error: error.message });
  }
});

router.post('/review/submit', (req, res) => {
  const y = db.clientYears.find((x) => x.id === req.body.clientYearId);
  if (!y) return res.status(404).json({ error: 'Client year not found' });
  y.status = 'Under Review';
  y.updatedAt = new Date().toISOString();
  db.auditLogs.push(createEntity({ actorId: req.headers['x-user-id'] || 'system', action: 'REVIEW_SUBMIT', entityName: 'ClientYear', entityId: y.id, after: y }));
  res.json(y);
});
router.post('/review/approve', (req, res) => {
  const y = db.clientYears.find((x) => x.id === req.body.clientYearId);
  if (!y) return res.status(404).json({ error: 'Client year not found' });
  const run = db.reconciliationRuns.filter((r) => r.clientYearId === y.id).slice(-1)[0];
  const unresolvedCritical = db.mismatches.filter((m) => m.runId === run?.id && (m.riskLevel === 'High' || m.riskLevel === 'Critical') && !m.reviewed).length;
  if (unresolvedCritical > 0) return res.status(400).json({ error: 'High-risk mismatch cannot be closed without review' });
  y.status = 'Completed';
  y.locked = true;
  y.updatedAt = new Date().toISOString();
  db.auditLogs.push(createEntity({ actorId: req.headers['x-user-id'] || 'system', action: 'REVIEW_APPROVE', entityName: 'ClientYear', entityId: y.id, after: y }));
  return res.json(y);
});
router.post('/review/reject', (req, res) => {
  const y = db.clientYears.find((x) => x.id === req.body.clientYearId);
  if (!y) return res.status(404).json({ error: 'Client year not found' });
  y.status = 'Reopened';
  y.locked = false;
  y.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'], 'REOPEN_RECON', 'ClientYear', y.id, null, { reason: req.body.reason || 'Reviewer rejected' });
  return res.json(y);
});
router.get('/review/history/:clientYearId', (req, res) => {
  const rows = db.auditLogs.filter((a) => a.entityName === 'ClientYear' && a.entityId === req.params.clientYearId);
  res.json(rows);
});

router.get('/client-room/:clientId', (req, res) => {
  const client = db.clients.find((c) => c.id === req.params.clientId);
  if (!client) return res.status(404).json({ error: 'Client not found' });
  res.json({
    client,
    pendingDocuments: db.uploadedDocuments.filter((d) => d.clientId === client.id && !d.archived),
    queries: db.clientQueries.filter((q) => q.clientId === client.id),
    years: db.clientYears.filter((y) => y.clientId === client.id)
  });
});
router.post('/client-room/query', (req, res) => {
  const q = createEntity({ ...req.body, status: req.body.status || 'Open', replies: req.body.replies || [] });
  db.clientQueries.push(q);
  db.notifications.push(createEntity({
    userId: req.body.assignedTo || 'manager',
    title: 'New Client Query',
    message: `Client query raised for client ${req.body.clientId}`,
    read: false
  }));
  res.status(201).json(q);
});
router.patch('/client-room/query/:id/reply', (req, res) => {
  const q = db.clientQueries.find((x) => x.id === req.params.id);
  if (!q) return res.status(404).json({ error: 'Query not found' });
  q.replies = [...(q.replies || []), req.body.reply];
  if (req.body.status) q.status = req.body.status;
  q.updatedAt = new Date().toISOString();
  return res.json(q);
});
router.get('/client-room/queries', (_req, res) => res.json(db.clientQueries));

router.get('/documents', (_req, res) => res.json(db.uploadedDocuments));
router.patch('/documents/:id/archive', (req, res) => {
  const d = db.uploadedDocuments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: 'Document not found' });
  d.archived = true;
  d.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'], 'ARCHIVE_DOCUMENT', 'UploadedDocument', d.id, null, d);
  return res.json(d);
});
router.patch('/documents/:id/link-mismatch', (req, res) => {
  const d = db.uploadedDocuments.find((x) => x.id === req.params.id);
  if (!d) return res.status(404).json({ error: 'Document not found' });
  d.linkedMismatchId = req.body.linkedMismatchId;
  d.updatedAt = new Date().toISOString();
  return res.json(d);
});
router.post('/documents/:id/tags', (req, res) => {
  const tag = createEntity({ documentId: req.params.id, tag: req.body.tag });
  db.documentTags.push(tag);
  return res.status(201).json(tag);
});
router.get('/documents/:id/tags', (req, res) => res.json(db.documentTags.filter((t) => t.documentId === req.params.id)));

router.get('/users', (_req, res) => res.json(db.users));
router.post('/users', (req, res) => {
  const user = createEntity(req.body);
  db.users.push(user);
  return res.status(201).json(user);
});
router.patch('/users/:id', (req, res) => {
  const user = db.users.find((x) => x.id === req.params.id);
  if (!user) return res.status(404).json({ error: 'User not found' });
  Object.assign(user, req.body, { updatedAt: new Date().toISOString() });
  return res.json(user);
});

router.get('/notifications', (_req, res) => res.json(db.notifications));
router.patch('/notifications/:id/read', (req, res) => {
  const n = db.notifications.find((x) => x.id === req.params.id);
  if (!n) return res.status(404).json({ error: 'Notification not found' });
  n.read = true;
  n.updatedAt = new Date().toISOString();
  return res.json(n);
});

router.get('/control-panel/settings', (_req, res) => res.json(db.firmSettings[0] || null));
router.post('/control-panel/settings', (req, res) => {
  const current = db.firmSettings[0];
  if (current) {
    Object.assign(current, req.body, { updatedAt: new Date().toISOString() });
    return res.json(current);
  }
  const created = createEntity(req.body);
  db.firmSettings.push(created);
  return res.status(201).json(created);
});
router.get('/control-panel/rules', (req, res) => {
  if (req.query.clientId || req.query.clientYearId) {
    return res.json(service.getRuleConfig({ clientId: req.query.clientId, clientYearId: req.query.clientYearId }));
  }
  return res.json(service.listRuleConfigs());
});
router.post('/control-panel/rules', (req, res) => {
  try {
    return res.status(201).json(service.saveRuleConfig({
      clientId: req.body.clientId,
      clientYearId: req.body.clientYearId,
      config: req.body.config || req.body,
      active: req.body.active !== false,
      actorId: req.headers['x-user-id'] || 'system'
    }));
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});
router.get('/control-panel/mapping', (req, res) => {
  return res.json(service.getFieldMapping({ clientId: req.query.clientId, clientYearId: req.query.clientYearId }));
});
router.post('/control-panel/mapping', (req, res) => {
  return res.status(201).json(service.saveFieldMapping({
    clientId: req.body.clientId,
    clientYearId: req.body.clientYearId,
    mapping: req.body.mapping || req.body,
    actorId: req.headers['x-user-id'] || 'system'
  }));
});
router.get('/control-panel/roles', (_req, res) => res.json({ roles: db.roles, permissions: db.permissions }));
router.get('/control-panel/audit', (req, res) => {
  let rows = [...db.auditLogs];
  if (req.query.user) rows = rows.filter((item) => String(item.userId || item.actorId || '').toLowerCase().includes(String(req.query.user).toLowerCase()));
  if (req.query.action) rows = rows.filter((item) => String(item.action || '').toLowerCase().includes(String(req.query.action).toLowerCase()));
  if (req.query.entity) rows = rows.filter((item) => String(item.entityType || item.entityName || '').toLowerCase().includes(String(req.query.entity).toLowerCase()));
  if (req.query.runId) rows = rows.filter((item) => String(item.reconciliationRunId || '') === String(req.query.runId));
  if (req.query.dateFrom) rows = rows.filter((item) => String(item.timestamp || item.createdAt || '') >= String(req.query.dateFrom));
  if (req.query.dateTo) rows = rows.filter((item) => String(item.timestamp || item.createdAt || '') <= String(req.query.dateTo));
  return res.json(rows);
});
router.get('/control-panel/run-history', (req, res) => {
  const runs = service.listReconciliationRuns({ clientId: req.query.clientId, clientYearId: req.query.clientYearId });
  const rows = runs.map((run) => ({
    runId: run.id,
    runDate: run.createdAt,
    clientId: run.clientId,
    clientYearId: run.clientYearId,
    matchPercentage: run.matchPercentage || 0,
    blockedTds: db.taxImpactSummaries.find((item) => item.id === run.taxImpactSummaryId)?.blockedTds || 0,
    riskLevel: db.taxImpactSummaries.find((item) => item.id === run.taxImpactSummaryId)?.riskLevel || '-',
    reportStatus: db.reports.some((item) => item.sourceReconciliationRunId === run.id) ? 'Generated' : 'Pending'
  }));
  return res.json(rows);
});
router.post('/control-panel/bulk', (req, res) => {
  const operation = req.body.operation;
  const payload = req.body.payload || [];
  let result = 0;
  if (operation === 'bulk-client-create') {
    payload.forEach((p) => service.addClient(p));
    result = payload.length;
  }
  if (operation === 'bulk-status-update') {
    payload.forEach((p) => service.updateClient(p.clientId, { status: p.status }));
    result = payload.length;
  }
  if (operation === 'bulk-assignment') {
    payload.forEach((p) => {
      const c = db.clients.find((x) => x.id === p.clientId);
      if (c) {
        c.assignedPreparerId = p.assignedPreparerId || c.assignedPreparerId;
        c.assignedReviewerId = p.assignedReviewerId || c.assignedReviewerId;
      }
    });
    result = payload.length;
  }
  if (operation === 'bulk-reminders') {
    payload.forEach((p) => db.notifications.push(createEntity({ userId: p.userId || 'manager', title: p.title || 'Reminder', message: p.message || 'Pending action', read: false })));
    result = payload.length;
  }
  if (operation === 'bulk-reconciliation-run') {
    payload.forEach((p) => service.runReconciliation({ clientId: p.clientId, clientYearId: p.clientYearId, initiatedBy: p.initiatedBy || 'system' }));
    result = payload.length;
  }
  if (operation === 'bulk-report-generation') {
    payload.forEach((p) => {
      const report = createEntity({ clientId: p.clientId, clientYearId: p.clientYearId, reportType: p.reportType || '26AS reconciliation report', format: p.format || 'JSON', generatedBy: p.generatedBy || 'system', payload: p.payload || {} });
      db.reports.push(report);
    });
    result = payload.length;
  }
  res.json({ operation, processed: result });
});
