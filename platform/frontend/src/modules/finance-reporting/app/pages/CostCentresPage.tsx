// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, RefreshCw, Table2 } from 'lucide-react';

import api from '../lib/api';
import { useCompany } from '../contexts/CompanyContext';
import FinancialScopeSelector from '../components/FinancialScopeSelector';
import { FINANCIAL_SCOPE_CHANGED_EVENT, readFinancialScope } from '../hooks/useFinancials';
import { useFinancialBasisContext } from '../lib/financialBasis';

type FinancialPeriod = {
  id: number;
  name: string;
  start_date: string;
  end_date: string;
};

type CostCentreSummaryRow = {
  cost_centre_name: string;
  dr_amount: number;
  cr_amount: number;
  net_amount: number;
  line_count: number;
  voucher_count: number;
};

type AllocationRow = {
  id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  ledger_name: string | null;
  cost_centre_name: string;
  category_name: string | null;
  amount: number;
  is_debit: boolean;
  source_path: string | null;
};

type ReconciliationRow = {
  line_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  ledger_name: string | null;
  is_debit: boolean;
  line_amount: number;
  allocated_amount: number;
  allocation_gap: number;
  cost_centre_status: string;
  issues: string[];
};

const PAGE_SIZE = 50;

function fmtNumber(value: number): string {
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(value || 0));
}

function fmtDate(value?: string | null): string {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function CostCentresPage() {
  const { selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const [periods, setPeriods] = useState<FinancialPeriod[]>([]);
  const [periodId, setPeriodId] = useState<number | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [scopeVersion, setScopeVersion] = useState(0);

  const [allocationsPage, setAllocationsPage] = useState(1);
  const [reconciliationPage, setReconciliationPage] = useState(1);

  const [summaryRows, setSummaryRows] = useState<CostCentreSummaryRow[]>([]);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  const [allocations, setAllocations] = useState<{
    total: number;
    page: number;
    page_size: number;
    totals: { dr_amount: number; cr_amount: number; net_amount: number };
    status_summary: { maintained: number; partial_allocation: number; not_maintained: number; total_status_lines: number };
    items: AllocationRow[];
  } | null>(null);

  const [reconciliation, setReconciliation] = useState<{
    summary: {
      total_ledger_lines: number;
      maintained_lines: number;
      partial_lines: number;
      not_maintained_lines: number;
      classified_lines: number;
      completeness_score: number;
      missing_or_partial_lines: number;
      unmatched_cost_centre_names_count: number;
    };
    unmatched_cost_centre_names: string[];
    total_items?: number;
    page: number;
    page_size: number;
    items: ReconciliationRow[];
  } | null>(null);

  const [completeness, setCompleteness] = useState<{
    metrics: {
      maintained_lines: number;
      partial_lines: number;
      not_maintained_lines: number;
      classified_lines: number;
      completeness_score: number;
    };
  } | null>(null);

  const [loadingAll, setLoadingAll] = useState(false);
  const [errorAll, setErrorAll] = useState('');

  const loadPeriods = useCallback(async () => {
    if (!selectedCompanyId) {
      setPeriods([]);
      setPeriodId(null);
      return;
    }
    try {
      const response = await api.get<FinancialPeriod[]>('/financials/periods', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      const list = Array.isArray(response.data) ? response.data : [];
      setPeriods(list);
      if (list.length > 0 && !list.some((item) => item.id === periodId)) {
        setPeriodId(list[0].id);
      }
      if (list.length === 0) {
        setPeriodId(null);
      }
    } catch {
      setPeriods([]);
      setPeriodId(null);
    }
  }, [selectedCompanyId, periodId, financialBasis]);

  useEffect(() => {
    void loadPeriods();
  }, [loadPeriods]);

  useEffect(() => {
    const onScopeChanged = (event: Event) => {
      const custom = event as CustomEvent<{ companyId?: number }>;
      const changedCompanyId = Number(custom.detail?.companyId || 0);
      if (!selectedCompanyId || changedCompanyId !== selectedCompanyId) return;
      setScopeVersion((prev) => prev + 1);
      setAllocationsPage(1);
      setReconciliationPage(1);
    };
    window.addEventListener(FINANCIAL_SCOPE_CHANGED_EVENT, onScopeChanged as EventListener);
    return () => {
      window.removeEventListener(FINANCIAL_SCOPE_CHANGED_EVENT, onScopeChanged as EventListener);
    };
  }, [selectedCompanyId]);

  const buildScopeParams = useCallback((): Record<string, unknown> => {
    const params: Record<string, unknown> = {};
    if (!selectedCompanyId) return params;
    params.company_id = selectedCompanyId;

    if (periodId) {
      params.period_id = periodId;
    } else {
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
    }

    const scope = readFinancialScope(selectedCompanyId);
    if (scope.branch_id) params.branch_id = scope.branch_id;
    if (scope.entity_gstin_id) params.entity_gstin_id = scope.entity_gstin_id;
    if (scope.entity_book_id) params.entity_book_id = scope.entity_book_id;
    return params;
  }, [selectedCompanyId, periodId, dateFrom, dateTo]);

  const fetchSummaryAndMetrics = useCallback(async () => {
    if (!selectedCompanyId) {
      setSummaryRows([]);
      setReconciliation(null);
      setCompleteness(null);
      setAllocations(null);
      return;
    }
    setLoadingAll(true);
    setSummaryLoading(true);
    setErrorAll('');
    setSummaryError('');
    try {
      const baseParams = buildScopeParams();
      const [summaryRes, completenessRes] = await Promise.all([
        api.get('/cost-centres/summary', { params: baseParams }),
        api.get('/cost-centres/completeness', { params: baseParams }),
      ]);

      setSummaryRows(Array.isArray(summaryRes.data?.items) ? summaryRes.data.items : []);
      setCompleteness(completenessRes.data || null);
    } catch (err: any) {
      const msg = String(err?.response?.data?.detail || err?.message || 'Failed to load cost centre data.');
      setErrorAll(msg);
      setSummaryError(msg);
      setSummaryRows([]);
      setCompleteness(null);
    } finally {
      setSummaryLoading(false);
      setLoadingAll(false);
    }
  }, [selectedCompanyId, buildScopeParams]);

  const fetchAllocations = useCallback(async () => {
    if (!selectedCompanyId) {
      setAllocations(null);
      return;
    }
    try {
      const params = {
        ...buildScopeParams(),
        page: allocationsPage,
        page_size: PAGE_SIZE,
      };
      const response = await api.get('/cost-centres/allocations', { params });
      setAllocations(response.data || null);
    } catch {
      setAllocations(null);
    }
  }, [selectedCompanyId, allocationsPage, buildScopeParams]);

  const fetchReconciliation = useCallback(async () => {
    if (!selectedCompanyId) {
      setReconciliation(null);
      return;
    }
    try {
      const params = {
        ...buildScopeParams(),
        page: reconciliationPage,
        page_size: PAGE_SIZE,
      };
      const response = await api.get('/cost-centres/reconciliation', { params });
      setReconciliation(response.data || null);
    } catch {
      setReconciliation(null);
    }
  }, [selectedCompanyId, reconciliationPage, buildScopeParams]);

  useEffect(() => {
    void fetchSummaryAndMetrics();
  }, [fetchSummaryAndMetrics, scopeVersion]);

  useEffect(() => {
    void fetchAllocations();
  }, [fetchAllocations, scopeVersion]);

  useEffect(() => {
    void fetchReconciliation();
  }, [fetchReconciliation, scopeVersion]);

  const handleRefresh = () => {
    void fetchSummaryAndMetrics();
    void fetchAllocations();
    void fetchReconciliation();
  };

  const summaryTopRows = useMemo(() => {
    return [...summaryRows].sort((a, b) => Math.abs(Number(b.net_amount || 0)) - Math.abs(Number(a.net_amount || 0))).slice(0, 10);
  }, [summaryRows]);

  const completenessScore = Number(completeness?.metrics?.completeness_score || reconciliation?.summary?.completeness_score || 0);
  const maintained = Number(completeness?.metrics?.maintained_lines || reconciliation?.summary?.maintained_lines || 0);
  const partial = Number(completeness?.metrics?.partial_lines || reconciliation?.summary?.partial_lines || 0);
  const missing = Number(completeness?.metrics?.not_maintained_lines || reconciliation?.summary?.not_maintained_lines || 0);
  const unmatchedNames = Number(reconciliation?.summary?.unmatched_cost_centre_names_count || 0);
  const totals = allocations?.totals || { dr_amount: 0, cr_amount: 0, net_amount: 0 };

  const hasNoEntity = !selectedCompanyId;

  return (
    <div className="space-y-4 max-w-[96rem] mx-auto">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Cost Centre Analytics</h1>
          <p className="text-xs text-slate-500">Scope-aware allocations, reconciliation, and completeness metrics.</p>
        </div>
        <button
          onClick={handleRefresh}
          disabled={loadingAll || hasNoEntity}
          className="h-8 px-3 rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 disabled:opacity-50 inline-flex items-center gap-1.5"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loadingAll ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      <FinancialScopeSelector />

      <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-end gap-3 flex-wrap">
        <div>
          <label className="block text-[10px] font-semibold text-slate-500 mb-1">Financial Period</label>
          <select
            value={periodId ?? ''}
            onChange={(event) => {
              const next = event.target.value ? Number(event.target.value) : null;
              setPeriodId(next);
              setAllocationsPage(1);
              setReconciliationPage(1);
            }}
            className="h-8 min-w-[260px] px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
          >
            <option value="">Custom date range</option>
            {periods.map((period) => (
              <option key={period.id} value={period.id}>
                {period.name} ({period.start_date} to {period.end_date})
              </option>
            ))}
          </select>
        </div>
        {!periodId && (
          <>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Date From</label>
              <input
                type="date"
                value={dateFrom}
                onChange={(event) => setDateFrom(event.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Date To</label>
              <input
                type="date"
                value={dateTo}
                onChange={(event) => setDateTo(event.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
              />
            </div>
          </>
        )}
      </div>

      {hasNoEntity ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5 text-sm text-slate-500">
          Select an entity to view cost centre analytics.
        </div>
      ) : (
        <>
          {errorAll && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 text-xs text-rose-700 inline-flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5" />
              {errorAll}
            </div>
          )}

          <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="text-[10px] text-slate-500">Completeness %</p>
              <p className="text-base font-bold text-teal-700">{fmtNumber(completenessScore)}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="text-[10px] text-slate-500">Maintained</p>
              <p className="text-base font-bold text-emerald-700">{maintained.toLocaleString('en-IN')}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="text-[10px] text-slate-500">Partial</p>
              <p className="text-base font-bold text-amber-700">{partial.toLocaleString('en-IN')}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="text-[10px] text-slate-500">Not Maintained</p>
              <p className="text-base font-bold text-rose-700">{missing.toLocaleString('en-IN')}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="text-[10px] text-slate-500">Unmatched Names</p>
              <p className="text-base font-bold text-slate-700">{unmatchedNames.toLocaleString('en-IN')}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <p className="text-[10px] text-slate-500">Allocations</p>
              <p className="text-base font-bold text-indigo-700">{Number(allocations?.total || 0).toLocaleString('en-IN')}</p>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-700">Top Cost Centres (By Net)</h3>
                {summaryLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-400" />}
              </div>
              {summaryError ? (
                <div className="p-3 text-xs text-rose-600">{summaryError}</div>
              ) : summaryTopRows.length === 0 ? (
                <div className="p-3 text-xs text-slate-400">No summary rows for selected filters.</div>
              ) : (
                <div className="overflow-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                        <th className="text-right px-3 py-2 font-semibold">Dr</th>
                        <th className="text-right px-3 py-2 font-semibold">Cr</th>
                        <th className="text-right px-3 py-2 font-semibold">Net</th>
                      </tr>
                    </thead>
                    <tbody>
                      {summaryTopRows.map((row) => (
                        <tr key={row.cost_centre_name} className="border-t border-slate-100">
                          <td className="px-3 py-2 text-slate-700">{row.cost_centre_name}</td>
                          <td className="px-3 py-2 text-right text-emerald-700">{fmtNumber(row.dr_amount)}</td>
                          <td className="px-3 py-2 text-right text-rose-700">{fmtNumber(row.cr_amount)}</td>
                          <td className="px-3 py-2 text-right font-semibold text-slate-800">{fmtNumber(row.net_amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-50 border-t border-slate-200">
                        <td className="px-3 py-2 font-semibold text-slate-700">Totals (current page)</td>
                        <td className="px-3 py-2 text-right font-semibold text-emerald-700">{fmtNumber(totals.dr_amount)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-rose-700">{fmtNumber(totals.cr_amount)}</td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-800">{fmtNumber(totals.net_amount)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              )}
            </section>

            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-700">Reconciliation Exceptions</h3>
                <div className="inline-flex items-center gap-1">
                  <button
                    onClick={() => setReconciliationPage((prev) => Math.max(1, prev - 1))}
                    disabled={(reconciliation?.page || 1) <= 1}
                    className="h-7 px-2 rounded border border-slate-200 text-[11px] disabled:opacity-40"
                  >
                    Prev
                  </button>
                  <button
                    onClick={() => setReconciliationPage((prev) => prev + 1)}
                    disabled={(reconciliation?.items || []).length < PAGE_SIZE}
                    className="h-7 px-2 rounded border border-slate-200 text-[11px] disabled:opacity-40"
                  >
                    Next
                  </button>
                </div>
              </div>
              {reconciliation?.items?.length ? (
                <div className="overflow-auto max-h-[360px]">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-slate-500 sticky top-0">
                      <tr>
                        <th className="text-left px-3 py-2 font-semibold">Date</th>
                        <th className="text-left px-3 py-2 font-semibold">Voucher</th>
                        <th className="text-left px-3 py-2 font-semibold">Ledger</th>
                        <th className="text-right px-3 py-2 font-semibold">Gap</th>
                        <th className="text-left px-3 py-2 font-semibold">Issues</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reconciliation.items.map((row) => (
                        <tr key={row.line_id} className="border-t border-slate-100">
                          <td className="px-3 py-2 text-slate-600">{fmtDate(row.voucher_date)}</td>
                          <td className="px-3 py-2 text-slate-700">{row.voucher_number || '-'}</td>
                          <td className="px-3 py-2 text-slate-700">{row.ledger_name || '-'}</td>
                          <td className="px-3 py-2 text-right font-semibold text-rose-700">{fmtNumber(row.allocation_gap)}</td>
                          <td className="px-3 py-2 text-[11px] text-slate-600">{(row.issues || []).join(', ') || '-'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-3 text-xs text-slate-400">No reconciliation rows for selected filters.</div>
              )}
            </section>
          </div>

          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-3 py-2 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-700 inline-flex items-center gap-1.5">
                <Table2 className="w-4 h-4 text-slate-500" />
                Cost Centre Allocations
              </h3>
              <div className="inline-flex items-center gap-1">
                <button
                  onClick={() => setAllocationsPage((prev) => Math.max(1, prev - 1))}
                  disabled={(allocations?.page || 1) <= 1}
                  className="h-7 px-2 rounded border border-slate-200 text-[11px] disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  onClick={() => setAllocationsPage((prev) => prev + 1)}
                  disabled={(allocations?.items || []).length < PAGE_SIZE}
                  className="h-7 px-2 rounded border border-slate-200 text-[11px] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
            {allocations?.items?.length ? (
              <div className="overflow-auto max-h-[420px]">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500 sticky top-0">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Date</th>
                      <th className="text-left px-3 py-2 font-semibold">Voucher</th>
                      <th className="text-left px-3 py-2 font-semibold">Ledger</th>
                      <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                      <th className="text-right px-3 py-2 font-semibold">Debit</th>
                      <th className="text-right px-3 py-2 font-semibold">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {allocations.items.map((row) => (
                      <tr key={row.id} className="border-t border-slate-100">
                        <td className="px-3 py-2 text-slate-600">{fmtDate(row.voucher_date)}</td>
                        <td className="px-3 py-2 text-slate-700">{row.voucher_number || '-'}</td>
                        <td className="px-3 py-2 text-slate-700">{row.ledger_name || '-'}</td>
                        <td className="px-3 py-2 text-slate-700">{row.cost_centre_name}</td>
                        <td className="px-3 py-2 text-right text-emerald-700">{row.is_debit ? fmtNumber(row.amount) : '-'}</td>
                        <td className="px-3 py-2 text-right text-rose-700">{!row.is_debit ? fmtNumber(row.amount) : '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-3 text-xs text-slate-400">No allocations for selected filters.</div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
