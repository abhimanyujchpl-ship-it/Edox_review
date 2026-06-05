import { apiGet, apiPatch, apiPost } from '../../lib/api';

type ReconciliationRun = {
  id: string;
  clientId?: string;
  clientYearId?: string;
  createdAt?: string;
};

type MatchResult = {
  id: string;
  status?: string;
  confidence?: number;
  tdsDelta?: number;
  amountDelta?: number;
  dateDeltaDays?: number;
  matchType?: string;
  scoreBreakdown?: {
    panA?: string;
    panB?: string;
    tanA?: string;
    tanB?: string;
    sectionA?: string;
    sectionB?: string;
  };
};

type GapRow = {
  id: string;
  gapType?: string;
  type?: string;
  rootCause?: string;
  status?: string;
  workflowStatus?: string;
  riskLevel?: string;
  priority?: string;
  financialImpact?: number;
  tdsImpact?: number;
  sectionGroup?: string;
  deductorGroup?: string;
  assignedTo?: string | null;
  reviewerComments?: string[];
  reviewedAt?: string | null;
  reviewedBy?: string | null;
  scoreBreakdown?: {
    panA?: string;
    panB?: string;
    tanA?: string;
    tanB?: string;
    sectionA?: string;
    sectionB?: string;
  };
};

type ReconciliationResults = {
  run: ReconciliationRun;
  matches: MatchResult[];
  mismatches: GapRow[];
};

type ReconciliationMetrics = {
  total26Rows?: number;
  totalBooksRows?: number;
  matchedCount?: number;
  partialCount?: number;
  needsReviewCount?: number;
  totalMismatchValue?: number;
};

type DataPreviewRow = {
  pan?: string;
  tan?: string;
  deductorName?: string;
  section?: string;
  tdsDeducted?: number;
  quarter?: string;
};

type DataPreviewResponse = {
  form26as: DataPreviewRow[];
  books: DataPreviewRow[];
};

type YearsRow = {
  financialYear?: string;
};

type TxRecoRow = {
  transaction: string;
  vendor: string;
  pan: string;
  section: string;
  challan: string;
  books_tds: number;
  applicable_tds: number;
  traces_tds: number;
  books_vs_applicable: number;
  books_vs_traces: number;
  traces_vs_applicable: number;
  status: 'matched' | 'unmatched' | 'partially_matched';
  variance_type: string;
  variance_amount: number;
  flagged: boolean;
  workflow_status?: string;
  assignee?: string;
  comments?: Array<{ id: string; timestamp: string; author: string; text: string }>;
  audit_trail?: Array<{
    id: string;
    timestamp: string;
    actor: string;
    action: string;
    to_status: string;
    comment: string;
  }>;
  last_action_at?: string;
  last_action_by?: string;
};

type PanRecoRow = {
  pan: string;
  deductee_name: string;
  books_total_amount: number;
  books_total_tds: number;
  traces_total_amount: number;
  traces_total_tds: number;
  difference_total_amount: number;
  difference_total_tds: number;
  status: 'matched' | 'unmatched' | 'partially_matched';
};

const ACTIVE_CLIENT_YEAR_KEY = 'taxlens_26as_active_client_year_id';

function toNumber(value: unknown): number {
  const num = Number(value || 0);
  return Number.isFinite(num) ? num : 0;
}

function safeText(value: unknown, fallback = ''): string {
  const text = String(value || '').trim();
  return text || fallback;
}

function realSectionText(value: unknown): string {
  const text = safeText(value).toUpperCase();
  if (!text || text === '-' || text === 'ALL SECTIONS') return '';
  return text;
}

function resolveResultSection(
  breakdown: { sectionA?: string; sectionB?: string } | null | undefined,
  fallback: unknown = '',
  prefer26AS = false,
): string {
  const form26asSection = realSectionText(breakdown?.sectionA);
  const booksSection = realSectionText(breakdown?.sectionB);
  const fallbackSection = realSectionText(fallback);

  if (prefer26AS) return form26asSection || booksSection || fallbackSection || '-';
  return booksSection || fallbackSection || form26asSection || '-';
}

function normalizeWorkflowStatus(value: unknown): string {
  const text = String(value || '').trim().toLowerCase();
  if (!text) return 'Pending Review';
  if (text === 'open' || text === 'in review' || text === 'review') return 'In Progress';
  if (text === 'ignored') return 'Closed';
  if (text === 'resolved') return 'Resolved';
  if (text === 'approved') return 'Approved';
  if (text === 'closed') return 'Closed';
  if (text.includes('pending')) return 'Pending Review';
  if (text.includes('progress')) return 'In Progress';
  return 'Pending Review';
}

function normalizeMatchStatus(value: unknown): 'matched' | 'unmatched' | 'partially_matched' {
  const text = String(value || '').trim().toLowerCase();
  if (text === 'matched') return 'matched';
  if (text === 'partial' || text === 'partially_matched' || text === 'partially matched') return 'partially_matched';
  return 'unmatched';
}

function normalizePanStatus(diffTds: number): 'matched' | 'unmatched' | 'partially_matched' {
  const absDiff = Math.abs(toNumber(diffTds));
  if (absDiff <= 1) return 'matched';
  if (absDiff <= 1000) return 'partially_matched';
  return 'unmatched';
}

function pickLatestRun(runs: ReconciliationRun[]): ReconciliationRun | null {
  const activeClientYearId = safeText(globalThis.localStorage?.getItem(ACTIVE_CLIENT_YEAR_KEY));
  if (activeClientYearId) {
    const scoped = runs.filter((run) => String(run.clientYearId || '') === activeClientYearId);
    if (scoped.length) return scoped[0];
  }
  return runs[0] || null;
}

async function resolveRun(): Promise<ReconciliationRun | null> {
  const runs = await apiGet<ReconciliationRun[]>('/reconciliation/runs');
  return pickLatestRun(Array.isArray(runs) ? runs : []);
}

function buildGapTxRow(gap: GapRow, index: number): TxRecoRow {
  const gapType = safeText(gap.gapType || gap.type, 'Mismatch');
  const pan = safeText(gap.scoreBreakdown?.panA || gap.scoreBreakdown?.panB, 'UNKNOWN');
  const challan = safeText(gap.scoreBreakdown?.tanA || gap.scoreBreakdown?.tanB, 'UNASSIGNED');
  const vendor = safeText(gap.deductorGroup, 'Unknown Deductor');
  const tdsImpact = toNumber(gap.tdsImpact);
  const financialImpact = toNumber(gap.financialImpact);

  let tracesTds = 0;
  let booksTds = 0;
  const typeLower = gapType.toLowerCase();
  const section = resolveResultSection(gap.scoreBreakdown, gap.sectionGroup, typeLower.includes('missing books'));
  if (typeLower.includes('missing books')) {
    tracesTds = tdsImpact;
    booksTds = 0;
  } else if (typeLower.includes('missing 26as')) {
    tracesTds = 0;
    booksTds = tdsImpact;
  } else {
    tracesTds = Math.max(0, financialImpact / 2);
    booksTds = Math.max(0, tracesTds - tdsImpact);
  }

  const applicable = tracesTds;
  const workflowStatus = normalizeWorkflowStatus(gap.workflowStatus || gap.status);
  const commentRows = Array.isArray(gap.reviewerComments)
    ? gap.reviewerComments
      .filter((row) => safeText(row))
      .map((row, commentIndex) => ({
        id: `gap-comment-${gap.id}-${commentIndex + 1}`,
        timestamp: safeText(gap.reviewedAt, new Date().toISOString()),
        author: safeText(gap.reviewedBy, 'reviewer'),
        text: safeText(row),
      }))
    : [];

  return {
    transaction: `GAP:${gap.id}`,
    vendor,
    pan,
    section,
    challan,
    books_tds: Number(booksTds.toFixed(2)),
    applicable_tds: Number(applicable.toFixed(2)),
    traces_tds: Number(tracesTds.toFixed(2)),
    books_vs_applicable: Number((booksTds - applicable).toFixed(2)),
    books_vs_traces: Number((booksTds - tracesTds).toFixed(2)),
    traces_vs_applicable: Number((tracesTds - applicable).toFixed(2)),
    status: 'unmatched',
    variance_type: gapType,
    variance_amount: Number(Math.abs(tdsImpact || financialImpact).toFixed(2)),
    flagged: true,
    workflow_status: workflowStatus,
    assignee: safeText(gap.assignedTo, ''),
    comments: commentRows,
    audit_trail: [
      {
        id: `gap-audit-${gap.id}-${index + 1}`,
        timestamp: safeText(gap.reviewedAt, new Date().toISOString()),
        actor: safeText(gap.reviewedBy, 'system'),
        action: 'Gap updated',
        to_status: workflowStatus,
        comment: safeText(gap.rootCause || gapType),
      },
    ],
    last_action_at: safeText(gap.reviewedAt),
    last_action_by: safeText(gap.reviewedBy),
  };
}

function buildMatchTxRow(match: MatchResult): TxRecoRow {
  const pan = safeText(match.scoreBreakdown?.panA || match.scoreBreakdown?.panB, 'UNKNOWN');
  const challan = safeText(match.scoreBreakdown?.tanA || match.scoreBreakdown?.tanB, 'UNASSIGNED');
  const section = resolveResultSection(match.scoreBreakdown);
  const status = normalizeMatchStatus(match.status);
  const tracesTds = Math.max(toNumber(match.tdsDelta), 0);
  const booksTds = Math.max(toNumber(match.tdsDelta), 0);
  const workflowStatus = status === 'matched' ? 'Closed' : status === 'partially_matched' ? 'In Progress' : 'Pending Review';

  return {
    transaction: `MATCH:${match.id}`,
    vendor: safeText(match.matchType, '26AS vs Books Match'),
    pan,
    section,
    challan,
    books_tds: booksTds,
    applicable_tds: tracesTds,
    traces_tds: tracesTds,
    books_vs_applicable: 0,
    books_vs_traces: 0,
    traces_vs_applicable: 0,
    status,
    variance_type: status === 'matched' ? 'Aligned' : status === 'partially_matched' ? 'Partial Match' : 'Needs Review',
    variance_amount: Number(Math.abs(toNumber(match.tdsDelta) || toNumber(match.amountDelta)).toFixed(2)),
    flagged: status !== 'matched',
    workflow_status: workflowStatus,
    assignee: '',
    comments: [],
    audit_trail: [],
    last_action_at: '',
    last_action_by: '',
  };
}

function buildPanRowsFromPreview(preview: DataPreviewResponse, panFilter = ''): PanRecoRow[] {
  const rows26 = Array.isArray(preview?.form26as) ? preview.form26as : [];
  const rowsBooks = Array.isArray(preview?.books) ? preview.books : [];
  const byPan = new Map<string, PanRecoRow>();

  rows26.forEach((row) => {
    const pan = safeText(row.pan, 'UNKNOWN');
    if (!byPan.has(pan)) {
      byPan.set(pan, {
        pan,
        deductee_name: safeText(row.deductorName, 'UNKNOWN'),
        books_total_amount: 0,
        books_total_tds: 0,
        traces_total_amount: 0,
        traces_total_tds: 0,
        difference_total_amount: 0,
        difference_total_tds: 0,
        status: 'matched',
      });
    }
    const target = byPan.get(pan)!;
    const tds = toNumber(row.tdsDeducted);
    target.traces_total_amount = Number((target.traces_total_amount + tds).toFixed(2));
    target.traces_total_tds = Number((target.traces_total_tds + tds).toFixed(2));
    if (!target.deductee_name || target.deductee_name === 'UNKNOWN') {
      target.deductee_name = safeText(row.deductorName, target.deductee_name);
    }
  });

  rowsBooks.forEach((row) => {
    const pan = safeText(row.pan, 'UNKNOWN');
    if (!byPan.has(pan)) {
      byPan.set(pan, {
        pan,
        deductee_name: safeText(row.deductorName, 'UNKNOWN'),
        books_total_amount: 0,
        books_total_tds: 0,
        traces_total_amount: 0,
        traces_total_tds: 0,
        difference_total_amount: 0,
        difference_total_tds: 0,
        status: 'matched',
      });
    }
    const target = byPan.get(pan)!;
    const tds = toNumber(row.tdsDeducted);
    target.books_total_amount = Number((target.books_total_amount + tds).toFixed(2));
    target.books_total_tds = Number((target.books_total_tds + tds).toFixed(2));
    if (!target.deductee_name || target.deductee_name === 'UNKNOWN') {
      target.deductee_name = safeText(row.deductorName, target.deductee_name);
    }
  });

  const normalizedPanFilter = safeText(panFilter).toLowerCase();
  return Array.from(byPan.values())
    .map((row) => {
      const diffAmount = Number((row.books_total_amount - row.traces_total_amount).toFixed(2));
      const diffTds = Number((row.books_total_tds - row.traces_total_tds).toFixed(2));
      const status = normalizePanStatus(diffTds);
      return {
        ...row,
        difference_total_amount: diffAmount,
        difference_total_tds: diffTds,
        status,
      };
    })
    .filter((row) => {
      if (!normalizedPanFilter) return true;
      return row.pan.toLowerCase().includes(normalizedPanFilter) || row.deductee_name.toLowerCase().includes(normalizedPanFilter);
    })
    .sort((left, right) => Math.abs(right.difference_total_tds) - Math.abs(left.difference_total_tds));
}

function buildPanSummary(rows: PanRecoRow[]) {
  return rows.reduce(
    (acc, row) => {
      acc.total_pans += 1;
      acc.books_total_amount += toNumber(row.books_total_amount);
      acc.books_total_tds += toNumber(row.books_total_tds);
      acc.traces_total_amount += toNumber(row.traces_total_amount);
      acc.traces_total_tds += toNumber(row.traces_total_tds);
      acc.difference_total_amount += toNumber(row.difference_total_amount);
      acc.difference_total_tds += toNumber(row.difference_total_tds);
      return acc;
    },
    {
      total_pans: 0,
      books_total_amount: 0,
      books_total_tds: 0,
      traces_total_amount: 0,
      traces_total_tds: 0,
      difference_total_amount: 0,
      difference_total_tds: 0,
      accounted_total_tds: 0,
      computed_total_tds: 0,
    },
  );
}

function buildChallanRows(rows: TxRecoRow[]) {
  const byChallan = new Map<string, { challan: string; amount_paid: number; utilized: number; mapped_deductions: number }>();
  rows.forEach((row) => {
    const key = safeText(row.challan, 'UNASSIGNED');
    if (!byChallan.has(key)) {
      byChallan.set(key, {
        challan: key,
        amount_paid: 0,
        utilized: 0,
        mapped_deductions: 0,
      });
    }
    const target = byChallan.get(key)!;
    target.amount_paid += toNumber(row.traces_tds);
    target.utilized += toNumber(row.books_tds);
    target.mapped_deductions += 1;
  });

  return Array.from(byChallan.values()).map((row) => {
    const amountPaid = Number(row.amount_paid.toFixed(2));
    const utilized = Number(row.utilized.toFixed(2));
    const balance = Number((amountPaid - utilized).toFixed(2));
    return {
      ...row,
      amount_paid: amountPaid,
      utilized,
      balance,
      utilization_status: Math.abs(balance) <= 1 ? 'matched' : 'unmatched',
    };
  });
}

function buildPanRowsFromTxRows(rows: TxRecoRow[]): Array<{
  pan: string;
  vendor: string;
  records: number;
  books_tds: number;
  traces_tds: number;
  variance_tds: number;
  status: 'matched' | 'unmatched' | 'partially_matched';
}> {
  const byPan = new Map<string, {
    pan: string;
    vendor: string;
    records: number;
    books_tds: number;
    traces_tds: number;
  }>();

  rows.forEach((row) => {
    const pan = safeText(row.pan, 'UNKNOWN');
    if (!byPan.has(pan)) {
      byPan.set(pan, {
        pan,
        vendor: safeText(row.vendor, 'Unknown Deductor'),
        records: 0,
        books_tds: 0,
        traces_tds: 0,
      });
    }
    const target = byPan.get(pan)!;
    target.records += 1;
    target.books_tds += toNumber(row.books_tds);
    target.traces_tds += toNumber(row.traces_tds);
    if (!target.vendor || target.vendor === 'Unknown Deductor') {
      target.vendor = safeText(row.vendor, target.vendor);
    }
  });

  return Array.from(byPan.values())
    .map((row) => {
      const variance = Number((row.books_tds - row.traces_tds).toFixed(2));
      return {
        ...row,
        books_tds: Number(row.books_tds.toFixed(2)),
        traces_tds: Number(row.traces_tds.toFixed(2)),
        variance_tds: variance,
        status: normalizePanStatus(variance),
      };
    })
    .sort((left, right) => Math.abs(right.variance_tds) - Math.abs(left.variance_tds));
}

export const reconciliationApi = {
  async reconciliation(params?: {
    pan?: string;
    vendor?: string;
    section?: string;
    challan?: string;
    reconciliation_status?: string;
    variance_type?: string;
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
  }) {
    const run = await resolveRun();
    if (!run?.id) {
      return {
        summary_cards: {
          total_records: 0,
          matched_records: 0,
          unmatched_records: 0,
          variance_amount: 0,
        },
        rows: [],
        pan_level: { rows: [] },
        challan_level: { rows: [] },
      };
    }

    const [results, metrics] = await Promise.all([
      apiGet<ReconciliationResults>(`/reconciliation/results/${encodeURIComponent(run.id)}`),
      apiGet<ReconciliationMetrics>(`/reconciliation/metrics/${encodeURIComponent(run.id)}`).catch(() => ({} as ReconciliationMetrics)),
    ]);

    const matchRows = (Array.isArray(results?.matches) ? results.matches : []).map((row) => buildMatchTxRow(row));
    const gapRows = (Array.isArray(results?.mismatches) ? results.mismatches : []).map((row, index) => buildGapTxRow(row, index));

    const allRows = [...matchRows, ...gapRows]
      .filter((row) => {
        if (params?.pan && !safeText(row.pan).toLowerCase().includes(safeText(params.pan).toLowerCase())) return false;
        if (params?.vendor && !safeText(row.vendor).toLowerCase().includes(safeText(params.vendor).toLowerCase())) return false;
        if (params?.section && !safeText(row.section).toLowerCase().includes(safeText(params.section).toLowerCase())) return false;
        if (params?.challan && !safeText(row.challan).toLowerCase().includes(safeText(params.challan).toLowerCase())) return false;
        if (params?.variance_type && !safeText(row.variance_type).toLowerCase().includes(safeText(params.variance_type).toLowerCase())) return false;
        if (params?.reconciliation_status) {
          const expected = safeText(params.reconciliation_status).toLowerCase();
          if (safeText(row.status).toLowerCase() !== expected) return false;
        }
        return true;
      })
      .sort((left, right) => Math.abs(toNumber(right.variance_amount)) - Math.abs(toNumber(left.variance_amount)));

    const matchedRows = allRows.filter((row) => row.status === 'matched').length;
    const unmatchedRows = allRows.filter((row) => row.status === 'unmatched').length;

    return {
      summary_cards: {
        total_records: Number(metrics?.total26Rows || allRows.length || 0),
        matched_records: Number(metrics?.matchedCount || matchedRows || 0),
        unmatched_records: Number(metrics?.needsReviewCount || unmatchedRows || 0),
        variance_amount: Number(metrics?.totalMismatchValue || allRows.reduce((sum, row) => sum + Math.abs(toNumber(row.variance_amount)), 0)),
      },
      rows: allRows,
      pan_level: {
        rows: buildPanRowsFromTxRows(allRows),
      },
      challan_level: {
        rows: buildChallanRows(allRows),
      },
    };
  },

  async panBooksVsTracesReconciliation(params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) {
    const [preview, years] = await Promise.all([
      apiGet<DataPreviewResponse>('/data/preview').catch(() => ({ form26as: [], books: [] } as DataPreviewResponse)),
      apiGet<YearsRow[]>('/years').catch(() => [] as YearsRow[]),
    ]);

    const rows = buildPanRowsFromPreview(preview, params?.pan || '');
    const summary = buildPanSummary(rows);
    summary.accounted_total_tds = summary.books_total_tds;
    summary.computed_total_tds = summary.books_total_tds;

    const financialYears = Array.from(
      new Set(
        (Array.isArray(years) ? years : [])
          .map((row) => safeText(row.financialYear))
          .filter(Boolean),
      ),
    ).sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: 'base' }));

    return {
      rows,
      summary,
      options: {
        financial_year: financialYears,
        quarter: ['Q1', 'Q2', 'Q3', 'Q4'],
        return_type: ['26AS vs Books'],
      },
    };
  },

  async panAccountedVsTracesReconciliation(params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) {
    return this.panBooksVsTracesReconciliation(params);
  },

  async panComputedVsTracesReconciliation(params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) {
    return this.panBooksVsTracesReconciliation(params);
  },

  async panAccountedVsComputedReconciliation(params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) {
    return this.panBooksVsTracesReconciliation(params);
  },

  async reconciliationWorkflowAction(payload: {
    transaction_key: string;
    action: 'mark_reviewed' | 'resolve_variance' | 'approve' | 'close' | 'status_update' | 'assign' | 'comment';
    workflow_status?: 'Pending Review' | 'In Progress' | 'Resolved' | 'Approved' | 'Closed';
    assignee?: string;
    comment?: string;
    actor?: string;
  }) {
    const key = safeText(payload.transaction_key);
    if (!key) return { ok: false };

    if (key.startsWith('GAP:')) {
      const gapId = key.slice(4);
      if (!gapId) return { ok: false };
      if (payload.action === 'mark_reviewed') {
        return apiPatch(`/gaps/${encodeURIComponent(gapId)}/review`, { comment: payload.comment || 'Marked reviewed from Reconciliation Center' });
      }
      if (payload.action === 'resolve_variance' || payload.action === 'approve' || payload.action === 'close') {
        return apiPatch(`/gaps/${encodeURIComponent(gapId)}/resolve`, { reason: payload.comment || 'Resolved from Reconciliation Center' });
      }
      if (payload.action === 'assign' || payload.action === 'status_update') {
        return apiPatch(`/gaps/${encodeURIComponent(gapId)}/assign`, { assignedTo: payload.assignee || null });
      }
      if (payload.action === 'comment') {
        return apiPost(`/gaps/${encodeURIComponent(gapId)}/comment`, { comment: payload.comment || 'Comment from Reconciliation Center' });
      }
      return { ok: true };
    }

    if (key.startsWith('MATCH:')) {
      const matchId = key.slice(6);
      if (!matchId) return { ok: false };
      if (payload.action === 'resolve_variance' || payload.action === 'approve' || payload.action === 'close') {
        return apiPatch(`/reconciliation/match/${encodeURIComponent(matchId)}/confirm`, {});
      }
      if (payload.action === 'mark_reviewed') {
        return apiPatch(`/reconciliation/match/${encodeURIComponent(matchId)}/reject`, {
          reason: payload.comment || 'Reviewed from Reconciliation Center',
        });
      }
      return { ok: true };
    }

    return { ok: true };
  },

  async auditLogs(_params?: {
    event_type?: string;
    module?: string;
    actor?: string;
    status?: string;
    page?: number;
    page_size?: number;
  }) {
    return {
      total: 0,
      rows: [] as any[],
    };
  },

  async performanceStatus() {
    return {
      module: '26AS',
      status: 'healthy',
      sync_source: 'Data Dock',
      updated_at: new Date().toISOString(),
    };
  },
};
