import fs from 'fs';
import path from 'path';
import * as XLSX from 'xlsx';
import { db, createEntity, pushAudit } from '../store/db.js';

const REPORT_SECTIONS = [
  'Executive Summary',
  'Match Detail',
  'Gap Detail',
  'Missing Books',
  'Missing 26AS',
  'Deductor-wise Summary',
  'Section-wise Summary',
  'Tax Impact Summary',
  'Risk Summary',
  'Run Audit Trail'
];

function ensureReportDir() {
  const dir = path.join(process.cwd(), 'storage', 'reports');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function safeSectionRows(rows) {
  return Array.isArray(rows) ? rows : [];
}

function dedupeSections(sections) {
  const requested = (sections || []).filter((name) => REPORT_SECTIONS.includes(name));
  return requested.length ? Array.from(new Set(requested)) : REPORT_SECTIONS;
}

function toCsv(rows) {
  const safe = safeSectionRows(rows);
  if (!safe.length) return 'No rows\n';
  const columns = Array.from(new Set(safe.flatMap((row) => Object.keys(row || {}))));
  const lines = [
    columns.join(','),
    ...safe.map((row) => columns.map((column) => `"${String(row?.[column] ?? '').replace(/"/g, '""')}"`).join(','))
  ];
  return `${lines.join('\n')}\n`;
}

function buildSections({ run, taxImpact }) {
  const matches = run ? db.matchResults.filter((item) => item.runId === run.id) : [];
  const gaps = run ? db.mismatches.filter((item) => item.runId === run.id) : [];
  const audit = run ? db.auditLogs.filter((item) => item.reconciliationRunId === run.id) : [];
  const executive = run ? [{
    run_id: run.id,
    client_id: run.clientId,
    client_year_id: run.clientYearId,
    run_date: run.createdAt,
    status: run.status,
    stage: run.stage,
    total_26as_rows: run.total26Rows || 0,
    total_books_rows: run.totalBooksRows || 0,
    matched_count: run.matchedCount || 0,
    partial_count: run.partialCount || 0,
    mismatch_count: run.mismatchCount || 0,
    match_percentage: run.matchPercentage || 0,
    blocked_tds: taxImpact?.blockedTds || 0,
    risk_level: taxImpact?.riskLevel || run.riskLevel || '-'
  }] : [];

  const deductorWise = Object.values(gaps.reduce((acc, gap) => {
    const key = String(gap.deductorGroup || '-');
    if (!acc[key]) acc[key] = { deductor: key, gap_count: 0, financial_impact: 0, tds_impact: 0 };
    acc[key].gap_count += 1;
    acc[key].financial_impact += Number(gap.financialImpact || 0);
    acc[key].tds_impact += Number(gap.tdsImpact || 0);
    return acc;
  }, {}));

  const sectionWise = Object.values(gaps.reduce((acc, gap) => {
    const key = String(gap.sectionGroup || '-');
    if (!acc[key]) acc[key] = { section: key, gap_count: 0, financial_impact: 0, tds_impact: 0 };
    acc[key].gap_count += 1;
    acc[key].financial_impact += Number(gap.financialImpact || 0);
    acc[key].tds_impact += Number(gap.tdsImpact || 0);
    return acc;
  }, {}));

  return {
    'Executive Summary': executive,
    'Match Detail': matches.map((item) => ({
      match_id: item.id,
      status: item.status,
      match_type: item.matchType || item.matchingType || 'One-to-One',
      confidence: item.confidence,
      final_score: item.finalScore,
      amount_delta: item.amountDelta,
      tds_delta: item.tdsDelta,
      date_delta_days: item.dateDeltaDays,
      reason_codes: (item.matchReasonCodes || []).join('|'),
      explanation: item.explanation
    })),
    'Gap Detail': gaps.map((item) => ({
      gap_id: item.id,
      gap_type: item.gapType || item.type,
      status: item.workflowStatus || item.status,
      risk: item.riskLevel,
      priority: item.priority,
      financial_impact: item.financialImpact,
      tds_impact: item.tdsImpact,
      root_cause: item.rootCause,
      suggested_action: item.suggestedAction,
      assigned_to: item.assignedTo || '',
      reviewed_by: item.reviewedBy || ''
    })),
    'Missing Books': gaps.filter((item) => (item.gapType || item.type) === 'Missing Books').map((item) => ({
      gap_id: item.id,
      linked_26as_rows: (item.linked26ASRows || []).join('|'),
      deductor: item.deductorGroup,
      section: item.sectionGroup,
      blocked_tds: item.tdsImpact,
      financial_impact: item.financialImpact,
      status: item.workflowStatus || item.status
    })),
    'Missing 26AS': gaps.filter((item) => (item.gapType || item.type) === 'Missing 26AS').map((item) => ({
      gap_id: item.id,
      linked_books_rows: (item.linkedBooksRows || []).join('|'),
      deductor: item.deductorGroup,
      section: item.sectionGroup,
      tds_impact: item.tdsImpact,
      financial_impact: item.financialImpact,
      status: item.workflowStatus || item.status
    })),
    'Deductor-wise Summary': deductorWise,
    'Section-wise Summary': sectionWise,
    'Tax Impact Summary': taxImpact ? [{
      tax_impact_id: taxImpact.id,
      total_26as_tds: taxImpact.total26AS,
      total_books_tds: taxImpact.totalBooks,
      claimable_tds: taxImpact.claimableTds,
      blocked_tds: taxImpact.blockedTds,
      mismatch_value: taxImpact.incomeMismatchValue,
      risk_score: taxImpact.clientRiskScore,
      risk_level: taxImpact.riskLevel,
      risk_explanation: taxImpact.riskScoreExplanation
    }] : [],
    'Risk Summary': taxImpact ? [
      ...(taxImpact.riskDrivers || []).map((driver) => ({
        driver: driver.driver,
        value: driver.value,
        weight: driver.weight
      })),
      ...((taxImpact.gapTypeImpact || []).map((item) => ({
        driver: `Gap Type: ${item.gapType}`,
        value: item.tdsImpact,
        weight: item.count
      })))
    ] : [],
    'Run Audit Trail': audit.map((item) => ({
      audit_id: item.id,
      timestamp: item.timestamp || item.createdAt,
      action: item.action,
      entity_type: item.entityType || item.entityName,
      entity_id: item.entityId,
      user_id: item.userId || item.actorId
    }))
  };
}

function writeCsvArtifact(filePath, generatedSections) {
  const payload = [];
  generatedSections.forEach(({ section, rows }) => {
    payload.push(`# ${section}`);
    payload.push(toCsv(rows));
  });
  fs.writeFileSync(filePath, payload.join('\n'), 'utf8');
}

function writeXlsxArtifact(filePath, generatedSections) {
  const wb = XLSX.utils.book_new();
  generatedSections.forEach(({ section, rows }) => {
    const list = safeSectionRows(rows);
    const sheetData = list.length ? list : [{ message: 'No rows' }];
    const ws = XLSX.utils.json_to_sheet(sheetData);
    XLSX.utils.book_append_sheet(wb, ws, section.slice(0, 31));
  });
  XLSX.writeFile(wb, filePath);
}

export const reportService = {
  listSections: () => REPORT_SECTIONS,
  generate: ({ reportType, format, generatedBy = 'system', sections, reconciliationRunId, taxImpactSummaryId, clientId, clientYearId, actorId = 'system' }) => {
    const run = reconciliationRunId ? db.reconciliationRuns.find((item) => item.id === reconciliationRunId) : [...db.reconciliationRuns].reverse().find((item) =>
      String(item.clientId || '') === String(clientId || '')
        && String(item.clientYearId || '') === String(clientYearId || '')
    );
    const taxImpact = taxImpactSummaryId
      ? db.taxImpactSummaries.find((item) => item.id === taxImpactSummaryId)
      : (run?.taxImpactSummaryId ? db.taxImpactSummaries.find((item) => item.id === run.taxImpactSummaryId) : null);

    const allSections = buildSections({ run, taxImpact });
    const sectionNames = dedupeSections(sections);
    const generatedSections = sectionNames.map((section) => ({ section, rows: allSections[section] || [] }));
    const normalizedFormat = String(format || 'CSV').toUpperCase();
    const ext = normalizedFormat === 'XLSX' ? 'xlsx' : normalizedFormat === 'PDF' ? 'txt' : 'csv';
    const dir = ensureReportDir();
    const fileBase = `recon_${run?.id || 'adhoc'}_${Date.now()}`;
    const filePath = path.join(dir, `${fileBase}.${ext}`);

    const report = createEntity({
      reportType: reportType || 'Reconciliation Report',
      format: normalizedFormat,
      generatedBy,
      status: 'Generating',
      fileUrl: '',
      filePath,
      fileSize: 0,
      generatedSections: sectionNames,
      sourceReconciliationRunId: run?.id || null,
      sourceTaxImpactSummaryId: taxImpact?.id || null,
      clientId: clientId || run?.clientId || null,
      clientYearId: clientYearId || run?.clientYearId || null,
      payload: { generatedAt: new Date().toISOString() }
    });
    db.reports.push(report);

    if (normalizedFormat === 'XLSX') writeXlsxArtifact(filePath, generatedSections);
    else writeCsvArtifact(filePath, generatedSections);

    const stat = fs.statSync(filePath);
    report.status = 'Completed';
    report.fileSize = stat.size;
    report.fileUrl = `/api/compliance_26as/reports/${report.id}/download`;
    report.updatedAt = new Date().toISOString();

    db.reportArtifacts.push(createEntity({
      reportId: report.id,
      filePath,
      format: normalizedFormat,
      fileSize: stat.size
    }));

    pushAudit(actorId, 'REPORT_GENERATED', 'Report', report.id, null, report, {
      reconciliationRunId: run?.id || null,
      clientId: report.clientId,
      clientYearId: report.clientYearId
    });
    return report;
  },
  download: (reportId, actorId = 'system') => {
    const report = db.reports.find((item) => item.id === reportId);
    if (!report) throw new Error('Report not found');
    if (!report.filePath || !fs.existsSync(report.filePath)) throw new Error('Report artifact missing');
    pushAudit(actorId, 'REPORT_DOWNLOADED', 'Report', report.id, null, { filePath: report.filePath }, {
      reconciliationRunId: report.sourceReconciliationRunId || null,
      clientId: report.clientId,
      clientYearId: report.clientYearId
    });
    return report;
  }
};
