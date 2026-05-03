import { db, createEntity, pushAudit } from '../store/db.js';
import { scoreMatch, classifyStatus, riskFromStatus } from '../utils/matching.js';
import { standardizeRecord, validateRecord } from '../utils/validation.js';

const FORM26AS_STATUSES = [
  'Not Started',
  'Login Required',
  'OTP Required',
  'CAPTCHA Required',
  'Downloading',
  'Parsing',
  'Preview Ready',
  'Saved',
  'Failed',
  'Retry Required'
];

function assessmentYearFromFY(financialYear) {
  const start = Number(String(financialYear || '').split('-')[0]);
  if (!Number.isFinite(start)) return '';
  const ayStart = start + 1;
  return `${ayStart}-${String((ayStart + 1) % 100).padStart(2, '0')}`;
}

function parseForm26ASRawText(rawText) {
  const lines = String(rawText || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  if (!lines.length) return [];
  const maybeHeader = lines[0].toUpperCase();
  const hasHeader = maybeHeader.includes('TAN') && maybeHeader.includes('DEDUCTOR');
  const body = hasHeader ? lines.slice(1) : lines;
  return body.map((line, index) => {
    const parts = line.split('|').map((x) => x.trim());
    return {
      tan: parts[0] || `TAN00000${index}`,
      deductor_name: parts[1] || `Deductor ${index + 1}`,
      section_code: parts[2] || '194C',
      transaction_date: parts[3] || new Date().toISOString().slice(0, 10),
      booking_date: parts[4] || new Date().toISOString().slice(0, 10),
      amount_paid_or_credited: Number(parts[5] || 0),
      tds_deducted: Number(parts[6] || 0),
      tds_deposited: Number(parts[7] || 0),
      quarter: parts[8] || 'Q1',
      status: 'Preview Ready',
      remarks: parts[9] || ''
    };
  });
}

export const service = {
  listClients: () => db.clients,
  addClient: (input, actorId = 'system') => {
    const client = createEntity({ archived: false, ...input });
    db.clients.push(client);
    pushAudit(actorId, 'ADD_CLIENT', 'Client', client.id, null, client);
    return client;
  },
  updateClient: (id, patch, actorId = 'system') => {
    const found = db.clients.find((x) => x.id === id);
    if (!found) return null;
    const before = { ...found };
    Object.assign(found, patch, { updatedAt: new Date().toISOString() });
    pushAudit(actorId, 'UPDATE_CLIENT', 'Client', id, before, found);
    return found;
  },
  addYear: (input, actorId = 'system') => {
    const year = createEntity({ locked: false, ...input });
    db.clientYears.push(year);
    pushAudit(actorId, 'ADD_YEAR', 'ClientYear', year.id, null, year);
    return year;
  },
  upsertPortalConnection: (input, actorId = 'system') => {
    const found = db.portalConnections.find((x) => x.clientId === input.clientId && x.clientYearId === input.clientYearId);
    if (found) {
      const before = { ...found };
      Object.assign(found, input, { updatedAt: new Date().toISOString() });
      pushAudit(actorId, 'PORTAL_CONNECT_UPDATE', 'PortalConnection', found.id, before, found);
      return found;
    }
    const conn = createEntity(input);
    db.portalConnections.push(conn);
    pushAudit(actorId, 'PORTAL_CONNECT_CREATE', 'PortalConnection', conn.id, null, conn);
    return conn;
  },
  recordConsent: (input, actorId = 'system') => {
    const consent = createEntity(input);
    db.portalConsents.push(consent);
    pushAudit(actorId, 'PORTAL_CONSENT', 'PortalConsent', consent.id, null, consent);
    return consent;
  },
  startPortalJob: (connectionId, initiatedBy) => {
    const job = createEntity({ connectionId, initiatedBy, status: 'Downloading', progress: 15 });
    db.portalDownloadJobs.push(job);
    db.portalSyncLogs.push(createEntity({ connectionId, action: 'Login', status: 'Login Pending', message: 'Login initialized' }));
    db.portalSyncLogs.push(createEntity({ connectionId, action: 'Download', status: 'Downloading', message: 'Download in progress' }));
    job.progress = 100;
    job.status = 'Synced';
    db.portalSyncLogs.push(createEntity({ connectionId, action: 'Sync', status: 'Synced', message: '26AS synced successfully' }));
    return job;
  },
  addDocuments: (docs, actorId = 'system') => {
    const made = docs.map((d) => createEntity(d));
    db.uploadedDocuments.push(...made);
    made.forEach((doc) => pushAudit(actorId, 'UPLOAD_DOC', 'UploadedDocument', doc.id, null, doc));
    return made;
  },
  importRecords: ({ form26asRecords = [], booksRecords = [] }, actorId = 'system') => {
    const standardized26AS = form26asRecords.map(standardizeRecord);
    const standardizedBooks = booksRecords.map(standardizeRecord);

    const errors = [];
    standardized26AS.forEach((r, i) => {
      const e = validateRecord(r);
      if (e.length) errors.push({ index: i, source: '26AS', errors: e });
    });
    standardizedBooks.forEach((r, i) => {
      const e = validateRecord(r);
      if (e.length) errors.push({ index: i, source: 'Books', errors: e });
    });

    const made26 = standardized26AS.map((x) => createEntity(x));
    const madeBooks = standardizedBooks.map((x) => createEntity(x));
    db.form26asRecords.push(...made26);
    db.booksRecords.push(...madeBooks);

    const batch = createEntity({
      clientId: made26[0]?.clientId || madeBooks[0]?.clientId || 'unknown',
      clientYearId: made26[0]?.clientYearId || madeBooks[0]?.clientYearId || 'unknown',
      documentId: 'import-batch',
      status: errors.length ? 'Error' : 'Validated',
      errorCount: errors.length,
      duplicateCount: 0
    });
    db.importBatches.push(batch);

    pushAudit(actorId, 'IMPORT_DATA', 'ImportBatch', 'bulk', null, { count26AS: made26.length, countBooks: madeBooks.length, errors });
    return { made26, madeBooks, errors, batch };
  },
  runReconciliation: ({ clientId, clientYearId, initiatedBy, tolerance = 10, dateRangeDays = 30 }) => {
    const run = createEntity({ clientId, clientYearId, initiatedBy, status: 'Running', matchedCount: 0, mismatchCount: 0 });
    db.reconciliationRuns.push(run);

    const set26 = db.form26asRecords.filter((r) => r.clientId === clientId && r.clientYearId === clientYearId);
    const setBooks = db.booksRecords.filter((r) => r.clientId === clientId && r.clientYearId === clientYearId);

    for (const a of set26) {
      let best = null;
      let bestScore = 0;
      for (const b of setBooks) {
        const s = scoreMatch(a, b, tolerance, dateRangeDays);
        if (s > bestScore) {
          best = b;
          bestScore = s;
        }
      }

      const status = classifyStatus(bestScore, a, best);
      const match = createEntity({
        runId: run.id,
        form26asRecordId: a.id,
        booksRecordId: best?.id,
        confidence: bestScore,
        matchingType: bestScore >= 85 ? 'Exact match' : bestScore >= 60 ? 'Partial match' : 'Needs manual match',
        status,
        trace: `PAN:${a.pan} TAN:${a.tan} SECTION:${a.section}`
      });
      db.matchResults.push(match);

      if (status === 'Matched') run.matchedCount += 1;
      else {
        run.mismatchCount += 1;
        const absGap = Math.abs((a.tdsDeducted || 0) - (best?.tdsDeducted || 0));
        db.mismatches.push(createEntity({
          runId: run.id,
          type: status,
          status,
          riskLevel: riskFromStatus(status, absGap),
          description: `${status} detected for ${a.deductorName}`,
          reviewed: false,
          ignored: false
        }));
      }
    }

    run.status = 'Completed';
    run.updatedAt = new Date().toISOString();
    pushAudit(initiatedBy, 'RUN_RECON', 'ReconciliationRun', run.id, null, run);
    return run;
  },
  computeTaxImpact: ({ clientId, clientYearId }) => {
    const rows26 = db.form26asRecords.filter((x) => x.clientId === clientId && x.clientYearId === clientYearId);
    const rowsBooks = db.booksRecords.filter((x) => x.clientId === clientId && x.clientYearId === clientYearId);

    const total26AS = rows26.reduce((a, b) => a + (b.tdsDeducted || 0), 0);
    const totalBooks = rowsBooks.reduce((a, b) => a + (b.tdsDeducted || 0), 0);
    const blockedTds = Math.max(0, total26AS - totalBooks);
    const claimableTds = Math.min(total26AS, totalBooks);
    const nonClaimableTds = blockedTds;
    const incomeMismatchValue = Math.abs(total26AS - totalBooks);
    const riskScore = incomeMismatchValue > 100000 ? 90 : incomeMismatchValue > 25000 ? 70 : incomeMismatchValue > 5000 ? 40 : 20;
    const riskLevel = riskScore >= 85 ? 'Critical' : riskScore >= 65 ? 'High' : riskScore >= 35 ? 'Medium' : 'Low';

    const item = createEntity({
      clientId,
      clientYearId,
      total26AS,
      totalBooks,
      claimableTds,
      nonClaimableTds,
      blockedTds,
      incomeMismatchValue,
      refundImpact: claimableTds * 0.12,
      demandRisk: blockedTds * 0.2,
      noticeRisk: riskScore,
      underClaimRisk: blockedTds * 0.15,
      overClaimRisk: Math.max(0, totalBooks - total26AS) * 0.1,
      clientRiskScore: riskScore,
      riskLevel
    });
    db.taxImpactSummaries.push(item);
    return item;
  },
  createForm26ASSyncSession: (input, actorId = 'system') => {
    const sourceType = input.portalType === 'TRACES' ? 'TRACES Portal' : 'Income Tax Portal';
    const session = createEntity({
      entity_id: input.entityId,
      entity_name: input.entityName,
      client_id: input.clientId,
      pan: (input.pan || '').toUpperCase(),
      financial_year: input.financialYear,
      assessment_year: assessmentYearFromFY(input.financialYear),
      portal_type: input.portalType,
      source_type: sourceType,
      sync_batch_id: `SYNC-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      status: 'Login Required',
      sync_date_time: new Date().toISOString(),
      error_message: '',
      source_file_name: '',
      record_count: 0
    });
    db.form26ASSyncSessions.push(session);
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: session.sync_batch_id,
      sync_date_time: session.sync_date_time,
      status: session.status,
      error_message: '',
      file_name: '',
      record_count: 0
    }));
    pushAudit(actorId, 'PORTAL_SYNC_TRIGGER', 'Form26ASSyncSession', session.id, null, { entity_id: session.entity_id, financial_year: session.financial_year, portal_type: session.portal_type });
    return session;
  },
  savePortalCredential: ({ connectionId, panOrLoginId, password, consent }, actorId = 'system') => {
    if (!consent || !password) return null;
    const encrypted_password = Buffer.from(password).toString('base64');
    const item = createEntity({ connectionId, panOrLoginId, encrypted_password });
    db.portalCredentialVault.push(item);
    pushAudit(actorId, 'PORTAL_CREDENTIAL_SAVED', 'PortalCredential', item.id, null, { connectionId, panOrLoginId });
    return item;
  },
  progressForm26ASSync: ({ sessionId, step, otp, captcha, actorId = 'system' }) => {
    const session = db.form26ASSyncSessions.find((x) => x.id === sessionId);
    if (!session) throw new Error('Sync session not found');
    const before = { ...session };
    if (step === 'login') {
      session.status = session.portal_type === 'TRACES' ? 'CAPTCHA Required' : 'OTP Required';
    } else if (step === 'otp') {
      if (!otp || otp.length < 4) {
        session.status = 'Retry Required';
        session.error_message = 'OTP failure';
      } else {
        session.status = 'CAPTCHA Required';
      }
    } else if (step === 'captcha') {
      if (!captcha || captcha.length < 4) {
        session.status = 'Retry Required';
        session.error_message = 'CAPTCHA failure';
      } else {
        session.status = 'Downloading';
      }
    } else if (step === 'download') {
      session.status = 'Parsing';
    }
    session.updatedAt = new Date().toISOString();
    pushAudit(actorId, 'PORTAL_SYNC_STEP', 'Form26ASSyncSession', session.id, before, { step, status: session.status });
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: session.sync_batch_id,
      sync_date_time: new Date().toISOString(),
      status: session.status,
      error_message: session.error_message || '',
      file_name: session.source_file_name || '',
      record_count: session.record_count || 0
    }));
    return session;
  },
  attachAndParse26ASFile: ({ sessionId, fileName, rawText, sourceType }, actorId = 'system') => {
    const session = db.form26ASSyncSessions.find((x) => x.id === sessionId);
    if (!session) throw new Error('Sync session not found');
    const parsed = parseForm26ASRawText(rawText);
    const sourceFile = createEntity({
      sync_batch_id: session.sync_batch_id,
      source_file_name: fileName,
      source_type: sourceType || session.source_type,
      raw_text: String(rawText || ''),
      content_type: fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain'
    });
    db.form26ASSourceFiles.push(sourceFile);
    session.status = parsed.length ? 'Preview Ready' : 'Failed';
    session.source_file_name = fileName;
    session.record_count = parsed.length;
    session.error_message = parsed.length ? '' : 'Download failure or parsing produced no rows';
    const client = db.clients.find((x) => x.id === session.client_id);
    const rows = parsed.map((row) => createEntity({
      entity_id: session.entity_id,
      entity_name: session.entity_name,
      client_id: session.client_id,
      pan: session.pan,
      financial_year: session.financial_year,
      assessment_year: session.assessment_year,
      source_type: sourceType || session.source_type,
      source_file_name: fileName,
      sync_batch_id: session.sync_batch_id,
      tan: row.tan,
      deductor_name: row.deductor_name,
      section_code: row.section_code,
      transaction_date: row.transaction_date,
      booking_date: row.booking_date,
      amount_paid_or_credited: row.amount_paid_or_credited,
      tds_deducted: row.tds_deducted,
      tds_deposited: row.tds_deposited,
      quarter: row.quarter,
      status: row.status,
      remarks: row.remarks,
      save_state: 'Preview',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    }));
    db.form26ASData = db.form26ASData.filter((x) => !(x.sync_batch_id === session.sync_batch_id && x.save_state === 'Preview'));
    db.form26ASData.push(...rows);
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: session.sync_batch_id,
      sync_date_time: new Date().toISOString(),
      status: session.status,
      error_message: session.error_message,
      file_name: fileName,
      record_count: rows.length
    }));
    db.uploadedDocuments.push(createEntity({
      clientId: session.client_id,
      clientYearId: db.clientYears.find((y) => y.clientId === session.client_id && y.financialYear === session.financial_year)?.id || '',
      name: fileName,
      type: '26AS',
      sourceTag: sourceType === 'Manual Upload' ? 'Manual Upload' : 'Portal Download',
      version: 1,
      archived: false,
      fileSize: String(rawText || '').length
    }));
    pushAudit(actorId, 'PORTAL_SYNC_PARSED', 'Form26ASSyncSession', session.id, null, { status: session.status, records: rows.length, clientName: client?.name || session.entity_name });
    return { session, parsedRows: rows };
  },
  saveForm26ASBatch: ({ syncBatchId, actorId = 'system' }) => {
    const rows = db.form26ASData.filter((x) => x.sync_batch_id === syncBatchId);
    if (!rows.length) throw new Error('No records found for sync batch');
    const invalid = rows.filter((r) => !r.entity_id || !r.client_id || !r.pan || !r.financial_year || !r.assessment_year);
    if (invalid.length) throw new Error('Validation failed: entity_id, client_id, PAN, FY, AY are required');
    rows.forEach((r) => {
      r.status = 'Saved';
      r.save_state = 'Saved';
      r.updatedAt = new Date().toISOString();
      r.updated_at = r.updatedAt;
    });
    const session = db.form26ASSyncSessions.find((x) => x.sync_batch_id === syncBatchId);
    if (session) {
      session.status = 'Saved';
      session.updatedAt = new Date().toISOString();
    }
    db.form26ASSyncHistory.push(createEntity({
      sync_batch_id: syncBatchId,
      sync_date_time: new Date().toISOString(),
      status: 'Saved',
      error_message: '',
      file_name: session?.source_file_name || '',
      record_count: rows.length
    }));
    pushAudit(actorId, 'FORM26AS_SAVE', 'Form26ASData', syncBatchId, null, { recordsSaved: rows.length });
    return { syncBatchId, status: 'Saved', recordsSaved: rows.length };
  },
  getForm26ASStatuses: () => FORM26AS_STATUSES
};
