import { db, createEntity, pushAudit } from '../store/db.js';
import {
  blockCandidates,
  buildGapRecord,
  buildMatchExplanation,
  classifyStatus,
  compareCandidates,
  createRuleConfig,
  normalize26ASForMatch,
  normalizeBooksForMatch,
  riskFromStatus,
  scoreGroupedRecords,
  scoreMatch,
  summarizeRun
} from '../utils/matching.js';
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

function normalizeFinancialYear(value) {
  const text = String(value || '').trim();
  const fullMatch = text.match(/^(\d{4})-(\d{4})$/);
  if (fullMatch) return `${fullMatch[1]}-${fullMatch[2].slice(-2)}`;
  const shortMatch = text.match(/^(\d{4})-(\d{2})$/);
  if (shortMatch) return `${shortMatch[1]}-${shortMatch[2]}`;
  return '';
}

function resolveClientYearScope(clientId, clientYearId) {
  const selectedYear = db.clientYears.find((row) => String(row.id || '') === String(clientYearId || ''));
  const scopedClientId = String(clientId || selectedYear?.clientId || '');
  const scopedFinancialYear = normalizeFinancialYear(selectedYear?.financialYear || '');
  const yearIds = new Set();
  if (clientYearId) yearIds.add(String(clientYearId));
  if (scopedClientId && scopedFinancialYear) {
    db.clientYears.forEach((row) => {
      if (String(row.clientId || '') !== scopedClientId) return;
      if (normalizeFinancialYear(row.financialYear) !== scopedFinancialYear) return;
      yearIds.add(String(row.id || ''));
    });
  }
  return {
    scopedClientId,
    scopedFinancialYear,
    yearIds,
    hasClientYearFilter: Boolean(clientYearId)
  };
}

function inClientYearScope(scope, row) {
  const rowClientId = String(row.clientId || row.client_id || '');
  if (scope.scopedClientId && rowClientId !== scope.scopedClientId) return false;
  if (!scope.hasClientYearFilter) return true;

  const rowClientYearId = String(row.clientYearId || row.client_year_id || '');
  if (rowClientYearId && scope.yearIds.has(rowClientYearId)) return true;

  const rowFinancialYear = normalizeFinancialYear(row.financialYear || row.financial_year || '');
  if (scope.scopedFinancialYear && rowFinancialYear && rowFinancialYear === scope.scopedFinancialYear) return true;
  return false;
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

function getReconciliationSets(clientId, clientYearId, config) {
  const scope = resolveClientYearScope(clientId, clientYearId);

  const set26Modern = db.form26ASData.filter((x) => {
    return inClientYearScope(scope, {
      clientId: x.client_id || x.clientId,
      clientYearId: x.client_year_id || x.clientYearId,
      financialYear: x.financial_year || x.financialYear
    });
  }).map((row) => normalize26ASForMatch(row, config));

  const setBooksModern = db.booksDataEntries
    .filter((x) => inClientYearScope(scope, {
      clientId: x.clientId,
      clientYearId: x.clientYearId,
      financialYear: x.financial_year || x.financialYear
    }))
    .map((row) => normalizeBooksForMatch(row, config));

  const set26Legacy = db.form26asRecords
    .filter((x) => inClientYearScope(scope, {
      clientId: x.clientId,
      clientYearId: x.clientYearId,
      financialYear: x.financialYear || x.financial_year
    }))
    .map((row) => normalize26ASForMatch(row, config));
  const setBooksLegacy = db.booksRecords
    .filter((x) => inClientYearScope(scope, {
      clientId: x.clientId,
      clientYearId: x.clientYearId,
      financialYear: x.financialYear || x.financial_year
    }))
    .map((row) => normalizeBooksForMatch(row, config));

  const set26 = set26Modern.length ? set26Modern : set26Legacy;
  const setBooks = setBooksModern.length ? setBooksModern : setBooksLegacy;
  return { set26, setBooks };
}

function resolveRuleConfig(clientId, clientYearId, inputConfig) {
  const explicitPreset = inputConfig?.preset && ['Strict', 'Balanced', 'Flexible'].includes(inputConfig.preset) ? inputConfig.preset : null;
  const scoped = db.reconciliationRuleConfigs.find((item) =>
    String(item.clientId || '') === String(clientId || '')
      && String(item.clientYearId || '') === String(clientYearId || '')
      && item.active !== false
  );
  const base = scoped?.config || {};
  const merged = createRuleConfig({
    ...(explicitPreset ? { preset: explicitPreset } : {}),
    ...base,
    ...(inputConfig || {})
  });
  return merged;
}

function tieBreakReason(best, secondBest) {
  if (!best || !secondBest) return 'Single best candidate';
  const delta = Number((best.scoreResult.confidence - secondBest.scoreResult.confidence).toFixed(2));
  if (delta > 0.5) return `Higher confidence by ${delta}%`;
  if (best.breakdown.tanScore > secondBest.breakdown.tanScore) return 'Exact TAN match preferred';
  if (best.breakdown.panScore > secondBest.breakdown.panScore) return 'Exact PAN match preferred';
  if (best.breakdown.tdsDelta < secondBest.breakdown.tdsDelta) return 'Closer TDS amount preferred';
  if (best.breakdown.amountDelta < secondBest.breakdown.amountDelta) return 'Closer gross amount preferred';
  return 'Deterministic tie-break applied';
}

function detectPossibleDuplicate(rows) {
  const seen = new Set();
  const duplicates = new Set();
  rows.forEach((row) => {
    const key = `${row.pan}|${row.tan}|${row.section}|${row.date}|${row.grossAmount}|${row.tdsAmount}`;
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  });
  return duplicates;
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
    const clientId = String(input.clientId || '');
    const financialYear = normalizeFinancialYear(input.financialYear || input.financial_year) || String(input.financialYear || input.financial_year || '');
    const assessmentYear = String(input.assessmentYear || input.assessment_year || assessmentYearFromFY(financialYear) || '');
    const existing = db.clientYears.find((row) =>
      String(row.clientId || '') === clientId
        && normalizeFinancialYear(row.financialYear) === normalizeFinancialYear(financialYear)
    );
    if (existing) {
      return existing;
    }
    const year = createEntity({
      locked: false,
      ...input,
      clientId,
      financialYear,
      assessmentYear
    });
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
  runReconciliation: ({ clientId, clientYearId, initiatedBy, config = {}, preset }) => {
    const ruleConfig = resolveRuleConfig(clientId, clientYearId, { ...(config || {}), ...(preset ? { preset } : {}) });
    const run = createEntity({
      clientId,
      clientYearId,
      initiatedBy,
      status: 'Running',
      stage: 'Normalizing',
      progress: 5,
      matchedCount: 0,
      mismatchCount: 0,
      partialCount: 0,
      needsReviewCount: 0,
      ruleConfig
    });
    db.reconciliationRuns.push(run);
    pushAudit(initiatedBy, 'RECONCILIATION_RUN_CREATED', 'ReconciliationRun', run.id, null, run, {
      reconciliationRunId: run.id, clientId, clientYearId
    });

    const { set26, setBooks } = getReconciliationSets(clientId, clientYearId, ruleConfig);
    run.total26Rows = set26.length;
    run.totalBooksRows = setBooks.length;
    run.stage = 'Blocking';
    run.progress = 20;

    const used26 = new Set();
    const usedBooks = new Set();
    const matches = [];
    const gaps = [];

    const duplicates26 = detectPossibleDuplicate(set26);
    const duplicatesBooks = detectPossibleDuplicate(setBooks);

    run.stage = 'Scoring';
    run.progress = 35;

    function makeCombination(rows, size) {
      const out = [];
      function walk(start, path) {
        if (path.length === size) {
          out.push([...path]);
          return;
        }
        for (let i = start; i < rows.length; i += 1) {
          path.push(rows[i]);
          walk(i + 1, path);
          path.pop();
        }
      }
      walk(0, []);
      return out;
    }

    for (const a of set26) {
      if (used26.has(a.id)) continue;
      const candidateRows = blockCandidates(a, setBooks.filter((b) => !usedBooks.has(b.id)), ruleConfig);
      const scored = candidateRows.map((b) => {
        const scoreResult = scoreMatch(a, b, ruleConfig);
        return {
          book: b,
          scoreResult,
          breakdown: scoreResult.breakdown,
          ambiguity: candidateRows.length
        };
      });
      scored.sort((left, right) => {
        if (right.scoreResult.confidence !== left.scoreResult.confidence) return right.scoreResult.confidence - left.scoreResult.confidence;
        return compareCandidates(left, right);
      });

      let best = scored[0] || null;
      let groupedSelection = null;

      if (ruleConfig.enableGroupedMatching && (!best || best.scoreResult.confidence < ruleConfig.partialThreshold)) {
        const groupedCandidates = candidateRows.slice(0, 6);
        const comboSizes = [2, 3];
        for (const size of comboSizes) {
          if (groupedCandidates.length < size) continue;
          const combos = makeCombination(groupedCandidates, size);
          for (const combo of combos) {
            const grouped = scoreGroupedRecords([a], combo, ruleConfig);
            if (!groupedSelection || grouped.score.confidence > groupedSelection.score.score.confidence) {
              groupedSelection = { combo, score: grouped };
            }
          }
        }
      }

      const useGrouped = !!(groupedSelection && groupedSelection.score.score.confidence >= ruleConfig.partialThreshold && (!best || groupedSelection.score.score.confidence > best.scoreResult.confidence));
      if (useGrouped) {
        const groupedStatus = groupedSelection.score.score.confidence >= ruleConfig.matchThreshold ? 'Matched' : 'Partial';
        groupedSelection.combo.forEach((book) => usedBooks.add(book.id));
        used26.add(a.id);
        const tieReason = 'Grouped amount/TDS alignment';
        const match = createEntity({
          runId: run.id,
          form26asRecordId: a.id,
          booksRecordId: groupedSelection.combo[0].id,
          form26asRecordIds: [a.id],
          booksRecordIds: groupedSelection.combo.map((x) => x.id),
          matchType: 'One-to-Many',
          status: groupedStatus,
          confidence: groupedSelection.score.score.confidence,
          finalScore: groupedSelection.score.score.finalScore,
          scoreBreakdown: groupedSelection.score.score.breakdown,
          matchReasonCodes: groupedSelection.score.score.reasonCodes,
          explanation: buildMatchExplanation('One-to-Many', groupedSelection.score.score, tieReason),
          tieBreakReason: tieReason,
          amountDelta: Number(Math.abs(groupedSelection.score.sum26Gross - groupedSelection.score.sumBooksGross).toFixed(2)),
          tdsDelta: Number(Math.abs(groupedSelection.score.sum26Tds - groupedSelection.score.sumBooksTds).toFixed(2)),
          dateDeltaDays: groupedSelection.score.score.breakdown.dateDeltaDays
        });
        matches.push(match);
        db.matchResults.push(match);
        pushAudit(initiatedBy, 'MATCH_CREATED', 'MatchResult', match.id, null, match, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        pushAudit(initiatedBy, 'MATCH_SCORE_CALCULATED', 'MatchResult', match.id, null, match.scoreBreakdown, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        continue;
      }

      if (best) {
        const status = classifyStatus(best.scoreResult, a, best.book, ruleConfig);
        const secondBest = scored[1] || null;
        const tieReason = tieBreakReason(best, secondBest);
        const match = createEntity({
          runId: run.id,
          form26asRecordId: a.id,
          booksRecordId: best.book.id,
          form26asRecordIds: [a.id],
          booksRecordIds: [best.book.id],
          matchType: 'One-to-One',
          status,
          confidence: best.scoreResult.confidence,
          finalScore: best.scoreResult.finalScore,
          scoreBreakdown: best.scoreResult.breakdown,
          matchReasonCodes: best.scoreResult.reasonCodes,
          explanation: buildMatchExplanation('One-to-One', best.scoreResult, tieReason),
          tieBreakReason: tieReason,
          amountDelta: best.scoreResult.breakdown.amountDelta,
          tdsDelta: best.scoreResult.breakdown.tdsDelta,
          dateDeltaDays: best.scoreResult.breakdown.dateDeltaDays
        });
        matches.push(match);
        db.matchResults.push(match);
        if (status === 'Matched' || status === 'Partial') {
          used26.add(a.id);
          usedBooks.add(best.book.id);
        }
        pushAudit(initiatedBy, 'MATCH_CREATED', 'MatchResult', match.id, null, match, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        pushAudit(initiatedBy, 'MATCH_SCORE_CALCULATED', 'MatchResult', match.id, null, match.scoreBreakdown, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
      }
    }

    run.stage = 'Group Matching';
    run.progress = 55;

    if (ruleConfig.enableGroupedMatching) {
      const remainingBooks = setBooks.filter((b) => !usedBooks.has(b.id));
      for (const book of remainingBooks) {
        const remaining26 = set26.filter((row) => !used26.has(row.id));
        const compatible = remaining26
          .map((row) => ({ row, score: scoreMatch(row, book, ruleConfig) }))
          .filter((item) => item.score.confidence >= ruleConfig.partialThreshold * 0.6)
          .sort((a, b) => b.score.confidence - a.score.confidence)
          .slice(0, 5)
          .map((x) => x.row);
        if (compatible.length < 2) continue;
        const combos = [...makeCombination(compatible, 2), ...makeCombination(compatible, 3)];
        let bestGroup = null;
        for (const combo of combos) {
          const grouped = scoreGroupedRecords(combo, [book], ruleConfig);
          if (!bestGroup || grouped.score.confidence > bestGroup.score.score.confidence) {
            bestGroup = { combo, score: grouped };
          }
        }
        if (!bestGroup || bestGroup.score.score.confidence < ruleConfig.partialThreshold) continue;
        const status = bestGroup.score.score.confidence >= ruleConfig.matchThreshold ? 'Matched' : 'Partial';
        bestGroup.combo.forEach((row) => used26.add(row.id));
        usedBooks.add(book.id);
        const match = createEntity({
          runId: run.id,
          form26asRecordId: bestGroup.combo[0].id,
          booksRecordId: book.id,
          form26asRecordIds: bestGroup.combo.map((x) => x.id),
          booksRecordIds: [book.id],
          matchType: 'Many-to-One',
          status,
          confidence: bestGroup.score.score.confidence,
          finalScore: bestGroup.score.score.finalScore,
          scoreBreakdown: bestGroup.score.score.breakdown,
          matchReasonCodes: bestGroup.score.score.reasonCodes,
          explanation: buildMatchExplanation('Many-to-One', bestGroup.score.score, 'Grouped amount/TDS alignment'),
          tieBreakReason: 'Grouped amount/TDS alignment',
          amountDelta: Number(Math.abs(bestGroup.score.sum26Gross - bestGroup.score.sumBooksGross).toFixed(2)),
          tdsDelta: Number(Math.abs(bestGroup.score.sum26Tds - bestGroup.score.sumBooksTds).toFixed(2)),
          dateDeltaDays: bestGroup.score.score.breakdown.dateDeltaDays
        });
        matches.push(match);
        db.matchResults.push(match);
        pushAudit(initiatedBy, 'MATCH_CREATED', 'MatchResult', match.id, null, match, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
        pushAudit(initiatedBy, 'MATCH_SCORE_CALCULATED', 'MatchResult', match.id, null, match.scoreBreakdown, {
          reconciliationRunId: run.id, clientId, clientYearId
        });
      }
    }

    run.stage = 'Gap Classification';
    run.progress = 75;

    const unmatched26 = set26.filter((a) => !used26.has(a.id));
    const unmatchedBooks = setBooks.filter((b) => !usedBooks.has(b.id));
    const matchesNeedingReview = matches.filter((m) => !['Matched', 'Partial'].includes(m.status));

    for (const match of matchesNeedingReview) {
      const aRows = set26.filter((row) => (match.form26asRecordIds || []).includes(row.id));
      const bRows = setBooks.filter((row) => (match.booksRecordIds || []).includes(row.id));
      const risk = riskFromStatus(match.status, Math.abs(match.tdsDelta || 0));
      gaps.push(createEntity(buildGapRecord({
        runId: run.id,
        status: match.status === 'Needs Review' && match.confidence < 35 ? 'Low Confidence Match' : match.status,
        riskLevel: risk,
        description: match.explanation,
        aRows,
        bRows,
        scoreResult: {
          breakdown: match.scoreBreakdown,
          confidence: match.confidence,
          reasonCodes: match.matchReasonCodes
        },
        suggestedAction: 'Review score breakdown and either confirm or override match'
      })));
    }

    unmatched26.forEach((row) => {
      const gapType = duplicates26.has(`${row.pan}|${row.tan}|${row.section}|${row.date}|${row.grossAmount}|${row.tdsAmount}`) ? 'Duplicate Entry' : 'Missing Books';
      gaps.push(createEntity(buildGapRecord({
        runId: run.id,
        status: gapType,
        riskLevel: riskFromStatus(gapType, Math.abs(row.tdsAmount || 0)),
        description: `${gapType} for ${row.name || row.id}`,
        aRows: [row],
        bRows: [],
        scoreResult: null,
        suggestedAction: gapType === 'Duplicate Entry' ? 'Verify duplicate and keep only valid entry' : 'Upload or map missing Books entry'
      })));
    });

    unmatchedBooks.forEach((row) => {
      const gapType = duplicatesBooks.has(`${row.pan}|${row.tan}|${row.section}|${row.date}|${row.grossAmount}|${row.tdsAmount}`) ? 'Duplicate Entry' : 'Missing 26AS';
      gaps.push(createEntity(buildGapRecord({
        runId: run.id,
        status: gapType,
        riskLevel: riskFromStatus(gapType, Math.abs(row.tdsAmount || 0)),
        description: `${gapType} for ${row.name || row.id}`,
        aRows: [],
        bRows: [row],
        scoreResult: null,
        suggestedAction: gapType === 'Duplicate Entry' ? 'Verify duplicate and keep only valid entry' : 'Validate 26AS import/source sync for missing counterpart'
      })));
    });

    db.mismatches.push(...gaps);
    gaps.forEach((gap) => {
      pushAudit(initiatedBy, 'MISMATCH_CREATED', 'Mismatch', gap.id, null, gap, {
        reconciliationRunId: run.id, clientId, clientYearId
      });
    });

    const summary = summarizeRun({
      matches,
      mismatches: gaps,
      total26: set26.length,
      totalBooks: setBooks.length
    });
    run.matchedCount = summary.matchedCount;
    run.partialCount = summary.partialCount;
    run.needsReviewCount = summary.needsReviewCount;
    run.mismatchCount = gaps.length;
    run.missingBooksCount = summary.missingBooksCount;
    run.missing26ASCount = summary.missing26ASCount;
    run.groupedMatchCount = summary.groupedMatchCount;
    run.totalMismatchValue = summary.totalMismatchValue;
    run.matchPercentage = summary.matchPercentage;

    run.stage = 'Tax Impact';
    run.progress = 90;
    const taxImpact = service.computeTaxImpact({ clientId, clientYearId, runId: run.id, initiatedBy });
    run.taxImpactSummaryId = taxImpact.id;

    run.stage = 'Report Ready';
    run.progress = 100;
    run.status = 'Completed';
    run.updatedAt = new Date().toISOString();
    pushAudit(initiatedBy, 'RUN_RECON', 'ReconciliationRun', run.id, null, run, {
      reconciliationRunId: run.id, clientId, clientYearId
    });
    return run;
  },
  computeTaxImpact: ({ clientId, clientYearId, runId, initiatedBy = 'system' }) => {
    const ruleConfig = resolveRuleConfig(clientId, clientYearId, {});
    const { set26, setBooks } = getReconciliationSets(clientId, clientYearId, ruleConfig);
    const run = runId
      ? db.reconciliationRuns.find((item) => item.id === runId)
      : [...db.reconciliationRuns].reverse().find((item) =>
        String(item.clientId || '') === String(clientId || '')
          && String(item.clientYearId || '') === String(clientYearId || '')
      );
    const scopedMatches = run ? db.matchResults.filter((item) => item.runId === run.id) : [];
    const scopedGaps = run ? db.mismatches.filter((item) => item.runId === run.id) : [];
    const by26Id = new Map(set26.map((row) => [row.id, row]));
    const byBooksId = new Map(setBooks.map((row) => [row.id, row]));

    const total26AS = set26.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
    const totalBooks = setBooks.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);

    const rowLevel = [];
    let claimableTds = 0;
    let blockedTds = 0;

    scopedMatches.forEach((match) => {
      const aRows = (match.form26asRecordIds || (match.form26asRecordId ? [match.form26asRecordId] : [])).map((id) => by26Id.get(id)).filter(Boolean);
      const bRows = (match.booksRecordIds || (match.booksRecordId ? [match.booksRecordId] : [])).map((id) => byBooksId.get(id)).filter(Boolean);
      const aTds = aRows.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
      const bTds = bRows.reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
      const claimable = ['Matched', 'Partial'].includes(match.status) ? Math.min(aTds, bTds) : 0;
      const blocked = Math.max(0, aTds - claimable);
      claimableTds += claimable;
      blockedTds += blocked;
      rowLevel.push({
        runId: run?.id || null,
        matchId: match.id,
        status: match.status,
        gapType: ['Matched', 'Partial'].includes(match.status) ? 'Aligned' : match.status,
        linked26ASRows: aRows.map((row) => row.id),
        linkedBooksRows: bRows.map((row) => row.id),
        row26Tds: Number(aTds.toFixed(2)),
        rowBooksTds: Number(bTds.toFixed(2)),
        claimableTds: Number(claimable.toFixed(2)),
        blockedTds: Number(blocked.toFixed(2)),
        blockedReason: blocked > 0 ? `Unmatched/under-matched TDS for status ${match.status}` : 'Fully claimable'
      });
    });

    scopedGaps.forEach((gap) => {
      if (!gap.linked26ASRows?.length) return;
      const aTds = (gap.linked26ASRows || []).map((id) => by26Id.get(id)).filter(Boolean).reduce((sum, row) => sum + (row.tdsAmount || 0), 0);
      if (!aTds) return;
      blockedTds += aTds;
      rowLevel.push({
        runId: run?.id || null,
        matchId: null,
        status: 'Gap',
        gapType: gap.gapType || gap.type || 'Needs Review',
        linked26ASRows: gap.linked26ASRows || [],
        linkedBooksRows: gap.linkedBooksRows || [],
        row26Tds: Number(aTds.toFixed(2)),
        rowBooksTds: 0,
        claimableTds: 0,
        blockedTds: Number(aTds.toFixed(2)),
        blockedReason: gap.rootCause || 'Gap unresolved'
      });
    });

    const gapTypeImpact = {};
    scopedGaps.forEach((gap) => {
      const key = gap.gapType || gap.type || 'Needs Review';
      if (!gapTypeImpact[key]) gapTypeImpact[key] = { gapType: key, financialImpact: 0, tdsImpact: 0, count: 0 };
      gapTypeImpact[key].financialImpact += Number(gap.financialImpact || 0);
      gapTypeImpact[key].tdsImpact += Number(gap.tdsImpact || 0);
      gapTypeImpact[key].count += 1;
    });

    const deductorWise = {};
    const sectionWise = {};
    rowLevel.forEach((item) => {
      if (!item.blockedTds) return;
      const sourceRows = (item.linked26ASRows || []).map((id) => by26Id.get(id)).filter(Boolean);
      sourceRows.forEach((row) => {
        const name = row.name || '-';
        const sec = row.section || '-';
        deductorWise[name] = Number((Number(deductorWise[name] || 0) + (item.blockedTds / Math.max(sourceRows.length, 1))).toFixed(2));
        sectionWise[sec] = Number((Number(sectionWise[sec] || 0) + (item.blockedTds / Math.max(sourceRows.length, 1))).toFixed(2));
      });
    });

    const mismatchValue = Math.abs(total26AS - totalBooks);
    const blockedRatio = total26AS > 0 ? (blockedTds / total26AS) : 0;
    const riskScore = Math.min(100, Number((blockedRatio * 100 * 0.55 + (mismatchValue > 0 ? Math.min(45, mismatchValue / 2500) : 0)).toFixed(2)));
    const riskLevel = riskScore >= 85 ? 'Critical' : riskScore >= 65 ? 'High' : riskScore >= 35 ? 'Medium' : 'Low';
    const riskDrivers = [
      { driver: 'Blocked TDS Ratio', value: Number((blockedRatio * 100).toFixed(2)), weight: 0.55 },
      { driver: 'Mismatch Value', value: Number(mismatchValue.toFixed(2)), weight: 0.45 },
      { driver: 'Open Gap Count', value: scopedGaps.filter((gap) => (gap.workflowStatus || gap.status) !== 'Resolved').length, weight: 0.25 }
    ];

    const item = createEntity({
      clientId,
      clientYearId,
      reconciliationRunId: run?.id || null,
      total26AS: Number(total26AS.toFixed(2)),
      totalBooks: Number(totalBooks.toFixed(2)),
      claimableTds: Number(claimableTds.toFixed(2)),
      blockedTds: Number(blockedTds.toFixed(2)),
      nonClaimableTds: Number(blockedTds.toFixed(2)),
      incomeMismatchValue: Number(mismatchValue.toFixed(2)),
      rowLevelClaimableTDS: rowLevel.map((row) => ({
        matchId: row.matchId,
        claimableTds: row.claimableTds
      })),
      rowLevelBlockedTDS: rowLevel.map((row) => ({
        matchId: row.matchId,
        blockedTds: row.blockedTds,
        blockedReason: row.blockedReason
      })),
      gapTypeImpact: Object.values(gapTypeImpact),
      deductorWiseBlockedTDS: Object.entries(deductorWise).map(([name, value]) => ({ deductor: name, blockedTds: value })),
      sectionWiseBlockedTDS: Object.entries(sectionWise).map(([section, value]) => ({ section, blockedTds: value })),
      riskDrivers,
      riskScoreExplanation: `Risk score ${riskScore} derived from blocked ratio and mismatch value`,
      clientRiskScore: riskScore,
      riskLevel,
      traceRows: rowLevel
    });
    db.taxImpactSummaries.push(item);
    pushAudit(initiatedBy, 'TAX_IMPACT_CALCULATED', 'TaxImpactSummary', item.id, null, item, {
      reconciliationRunId: run?.id || null, clientId, clientYearId
    });
    return item;
  },
  listReconciliationRuns: ({ clientId, clientYearId } = {}) => {
    const scope = resolveClientYearScope(clientId, clientYearId);
    const hasYearFilter = Boolean(clientYearId);
    const runYearIdToFinancialYear = new Map();
    if (hasYearFilter) {
      db.clientYears.forEach((row) => {
        runYearIdToFinancialYear.set(String(row.id || ''), normalizeFinancialYear(row.financialYear));
      });
    }
    return [...db.reconciliationRuns]
      .filter((run) => !scope.scopedClientId || String(run.clientId || '') === scope.scopedClientId)
      .filter((run) => {
        if (!hasYearFilter) return true;
        const runClientYearId = String(run.clientYearId || '');
        if (scope.yearIds.has(runClientYearId)) return true;
        const runFinancialYear = runYearIdToFinancialYear.get(runClientYearId) || '';
        return Boolean(scope.scopedFinancialYear && runFinancialYear === scope.scopedFinancialYear);
      })
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  },
  getReconciliationResults: (runId) => {
    const run = db.reconciliationRuns.find((item) => item.id === runId);
    if (!run) throw new Error('Reconciliation run not found');
    const matches = db.matchResults.filter((item) => item.runId === runId);
    const mismatches = db.mismatches.filter((item) => item.runId === runId);
    return { run, matches, mismatches };
  },
  getReconciliationMetrics: (runId) => {
    const run = db.reconciliationRuns.find((item) => item.id === runId);
    if (!run) throw new Error('Reconciliation run not found');
    const matches = db.matchResults.filter((item) => item.runId === runId);
    const mismatches = db.mismatches.filter((item) => item.runId === runId);
    const summary = summarizeRun({
      matches,
      mismatches,
      total26: Number(run.total26Rows || 0),
      totalBooks: Number(run.totalBooksRows || 0)
    });
    const taxImpact = run.taxImpactSummaryId ? db.taxImpactSummaries.find((item) => item.id === run.taxImpactSummaryId) : null;
    return { ...summary, run, taxImpact };
  },
  saveRuleConfig: ({ clientId, clientYearId, config, active = true, actorId = 'system' }) => {
    const normalized = createRuleConfig(config || {});
    const existing = db.reconciliationRuleConfigs.find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    if (existing) {
      const before = { ...existing };
      existing.config = normalized;
      existing.active = active;
      existing.updatedAt = new Date().toISOString();
      pushAudit(actorId, 'RULE_CONFIG_UPDATED', 'ReconciliationRuleConfig', existing.id, before, existing, {
        clientId, clientYearId
      });
      return existing;
    }
    const created = createEntity({ clientId, clientYearId, config: normalized, active });
    db.reconciliationRuleConfigs.push(created);
    pushAudit(actorId, 'RULE_CONFIG_CREATED', 'ReconciliationRuleConfig', created.id, null, created, {
      clientId, clientYearId
    });
    return created;
  },
  listRuleConfigs: () => db.reconciliationRuleConfigs,
  getRuleConfig: ({ clientId, clientYearId }) => {
    return resolveRuleConfig(clientId, clientYearId, {});
  },
  saveFieldMapping: ({ clientId, clientYearId, mapping, actorId = 'system' }) => {
    const defaultMapping = {
      panToPartyPan: 'pan -> party_pan',
      tanToPartyTan: 'tan -> party_tan',
      sectionToBooksSection: 'section_code -> section/classification',
      deductorToParty: 'deductor_name -> party_name',
      grossToInvoiceAmount: 'amount_paid_or_credited -> total_invoice_amount',
      tdsToPayableReceivable: 'tds_deducted -> tds_payable_amount/tds_receivable_amount',
      dateToAccountingInvoiceDate: 'transaction_date -> accounting_date/invoice_date'
    };
    const payload = { ...defaultMapping, ...(mapping || {}) };
    const existing = db.fieldMappings.find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    if (existing) {
      const before = { ...existing };
      existing.mapping = payload;
      existing.updatedAt = new Date().toISOString();
      pushAudit(actorId, 'FIELD_MAPPING_UPDATED', 'FieldMapping', existing.id, before, existing, { clientId, clientYearId });
      return existing;
    }
    const created = createEntity({ clientId, clientYearId, mapping: payload });
    db.fieldMappings.push(created);
    pushAudit(actorId, 'FIELD_MAPPING_CREATED', 'FieldMapping', created.id, null, created, { clientId, clientYearId });
    return created;
  },
  getFieldMapping: ({ clientId, clientYearId }) => {
    const existing = db.fieldMappings.find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    if (existing) return existing.mapping;
    return {
      panToPartyPan: 'pan -> party_pan',
      tanToPartyTan: 'tan -> party_tan',
      sectionToBooksSection: 'section_code -> section/classification',
      deductorToParty: 'deductor_name -> party_name',
      grossToInvoiceAmount: 'amount_paid_or_credited -> total_invoice_amount',
      tdsToPayableReceivable: 'tds_deducted -> tds_payable_amount/tds_receivable_amount',
      dateToAccountingInvoiceDate: 'transaction_date -> accounting_date/invoice_date'
    };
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
