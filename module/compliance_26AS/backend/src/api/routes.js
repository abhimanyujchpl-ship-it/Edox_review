import express from 'express';
import multer from 'multer';
import { db, createEntity, pushAudit } from '../store/db.js';
import { service } from '../services/coreService.js';
import { portalAutomation } from '../services/portalAutomationService.js';
import { form26asZipService } from '../services/form26asZipService.js';

const upload = multer({ storage: multer.memoryStorage() });
export const router = express.Router();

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

router.post('/data/import', (req, res) => res.status(201).json(service.importRecords(req.body, req.headers['x-user-id'])));
router.get('/data/import-history', (_req, res) => res.json({ batches: db.importBatches, documents: db.uploadedDocuments }));
router.get('/data/preview', (_req, res) => res.json({ form26as: db.form26asRecords.slice(0, 50), books: db.booksRecords.slice(0, 50) }));

router.post('/reconciliation/run', (req, res) => res.status(201).json(service.runReconciliation(req.body)));
router.get('/reconciliation/results/:runId', (req, res) => {
  res.json({
    matches: db.matchResults.filter((x) => x.runId === req.params.runId),
    mismatches: db.mismatches.filter((x) => x.runId === req.params.runId)
  });
});
router.post('/reconciliation/manual-match', (req, res) => {
  const m = createEntity({ ...req.body, matchingType: 'Manual match', status: 'Matched', confidence: 100, trace: 'Manual override' });
  db.matchResults.push(m);
  pushAudit(req.headers['x-user-id'], 'MANUAL_MATCH', 'MatchResult', m.id, null, m);
  res.status(201).json(m);
});
router.post('/reconciliation/manual-unmatch', (req, res) => {
  const x = db.matchResults.find((m) => m.id === req.body.matchResultId);
  if (!x) return res.status(404).json({ error: 'Match result not found' });
  const before = { ...x };
  x.status = 'Needs Review';
  x.matchingType = 'Manual unmatch';
  x.updatedAt = new Date().toISOString();
  pushAudit(req.headers['x-user-id'], 'MANUAL_UNMATCH', 'MatchResult', x.id, before, x);
  return res.json(x);
});

router.get('/gaps', (req, res) => {
  let rows = [...db.mismatches];
  if (req.query.risk) rows = rows.filter((r) => r.riskLevel === req.query.risk);
  if (req.query.type) rows = rows.filter((r) => r.type === req.query.type);
  res.json(rows);
});
router.patch('/gaps/:id/review', (req, res) => {
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  m.reviewed = true;
  m.updatedAt = new Date().toISOString();
  return res.json(m);
});
router.patch('/gaps/:id/ignore', (req, res) => {
  if (!req.body.reason) return res.status(400).json({ error: 'Ignore reason required' });
  const m = db.mismatches.find((x) => x.id === req.params.id);
  if (!m) return res.status(404).json({ error: 'Mismatch not found' });
  m.ignored = true;
  m.ignoreReason = req.body.reason;
  m.updatedAt = new Date().toISOString();
  return res.json(m);
});

router.post('/tax-impact', (req, res) => res.status(201).json(service.computeTaxImpact(req.body)));
router.get('/tax-impact', (_req, res) => res.json(db.taxImpactSummaries));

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

router.post('/reports', (req, res) => {
  const report = createEntity({ ...req.body, payload: req.body.payload || {} });
  db.reports.push(report);
  res.status(201).json(report);
});
router.get('/reports', (_req, res) => res.json(db.reports));
router.post('/reports/generate-pack', (req, res) => {
  const { clientId, clientYearId, generatedBy = 'system' } = req.body;
  const payloads = [
    '26AS reconciliation report',
    'TDS mismatch report',
    'Amount mismatch report',
    'Deductor-wise report',
    'Section-wise report',
    'Client-wise summary',
    'High-risk mismatch report',
    'Pending action report',
    'Final tax credit report',
    'Reviewer exception report',
    'Audit trail report',
    'Portal download history report',
    'Sync status report'
  ].map((reportType) => createEntity({ clientId, clientYearId, reportType, format: 'JSON', generatedBy, payload: { generatedAt: new Date().toISOString() } }));
  db.reports.push(...payloads);
  res.status(201).json(payloads);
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
router.get('/control-panel/roles', (_req, res) => res.json({ roles: db.roles, permissions: db.permissions }));
router.get('/control-panel/audit', (_req, res) => res.json(db.auditLogs));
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
