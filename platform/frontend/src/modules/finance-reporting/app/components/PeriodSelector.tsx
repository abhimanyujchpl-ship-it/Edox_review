// @ts-nocheck
import { useEffect, useState } from 'react';
import { CalendarRange, Plus, Trash2, Sparkles, RefreshCw, Calculator, Eye, Pencil } from 'lucide-react';
import { usePeriods, fmtDate, fmt, type ComputeResult, type ComputePreview, type FinancialStandard } from '../hooks/useFinancials';
import { useCompany } from '../contexts/CompanyContext';
import { useFinancialBasisContext, type FinancialBasis } from '../lib/financialBasis';
import FinancialScopeSelector from './FinancialScopeSelector';
import api from '../lib/api';

interface Props {
  periodId: number | null;
  onSelect: (id: number | null) => void;
  onComputed?: () => void;
  standard?: FinancialStandard;
  financialBasis?: FinancialBasis;
  variant?: 'card' | 'compact';
  className?: string;
  allowPeriodManagement?: boolean;
  showComputationControls?: boolean;
}

export default function PeriodSelector({
  periodId,
  onSelect,
  onComputed,
  standard,
  financialBasis,
  variant = 'card',
  className,
  allowPeriodManagement = false,
  showComputationControls = true,
}: Props) {
  const routeFinancialContext = useFinancialBasisContext();
  const resolvedFinancialBasis = financialBasis ?? routeFinancialContext.financialBasis;
  const resolvedStandard = standard ?? routeFinancialContext.standard;
  const { periods, loading, createPeriod, updatePeriod, seedPeriod, deletePeriod, computePeriod, previewComputation, refetch } = usePeriods(resolvedFinancialBasis);
  const { selectedCompanyId } = useCompany();
  const standardLabel = resolvedStandard === 'ind_as' ? 'Ind AS' : 'Schedule III';
  const periodStorageKey = selectedCompanyId
    ? `financials:selected-period:${selectedCompanyId}:${resolvedFinancialBasis}`
    : null;
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [previousStartDate, setPreviousStartDate] = useState('');
  const [previousEndDate, setPreviousEndDate] = useState('');
  const [editingPeriodId, setEditingPeriodId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [seeding, setSeeding] = useState<number | null>(null);
  const [computing, setComputing] = useState<number | null>(null);
  const [computeResult, setComputeResult] = useState<ComputeResult | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [preview, setPreview] = useState<ComputePreview | null>(null);
  const [computeSource, setComputeSource] = useState<'vouchers' | 'trial_balance'>('vouchers');
  const [trialBalanceOptions, setTrialBalanceOptions] = useState<any[]>([]);
  const [trialBalanceId, setTrialBalanceId] = useState<number | null>(null);
  const [loadingTrialBalances, setLoadingTrialBalances] = useState(false);

  const rememberSelection = (id: number | null) => {
    if (id && periodStorageKey) {
      localStorage.setItem(periodStorageKey, String(id));
    }
    onSelect(id);
  };

  useEffect(() => {
    if (periodId && periodStorageKey) {
      localStorage.setItem(periodStorageKey, String(periodId));
    }
  }, [periodId, periodStorageKey]);

  useEffect(() => {
    if (periods.length === 0) return;
    if (periodId && periods.some((p) => p.id === periodId)) return;
    let preferredId: number | null = null;
    if (periodStorageKey) {
      const raw = localStorage.getItem(periodStorageKey);
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed) && periods.some((p) => p.id === parsed)) {
        preferredId = parsed;
      }
    }
    rememberSelection(preferredId ?? periods[0].id);
  }, [periodId, periods, periodStorageKey]);

  useEffect(() => {
    if (!showComputationControls || computeSource !== 'trial_balance' || !selectedCompanyId) {
      setTrialBalanceOptions([]);
      setTrialBalanceId(null);
      setLoadingTrialBalances(false);
      return;
    }

    let cancelled = false;
    const loadTrialBalances = async () => {
      setLoadingTrialBalances(true);
      try {
        const { data } = await api.get('/trial-balance/list', {
          params: { company_id: selectedCompanyId, financial_basis: resolvedFinancialBasis },
        });
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        const selectedPeriod = periods.find((p) => p.id === periodId) ?? null;
        const matching = selectedPeriod
          ? list.filter((tb: any) => tb.from_date === selectedPeriod.start_date && tb.to_date === selectedPeriod.end_date)
          : [];
        const options = matching.length > 0 ? matching : list;
        setTrialBalanceOptions(options);
        setTrialBalanceId((prev) => (options.some((tb: any) => tb.id === prev) ? prev : (options[0]?.id ?? null)));
      } catch {
        if (!cancelled) {
          setTrialBalanceOptions([]);
          setTrialBalanceId(null);
        }
      } finally {
        if (!cancelled) setLoadingTrialBalances(false);
      }
    };

    loadTrialBalances();
    return () => {
      cancelled = true;
    };
  }, [showComputationControls, computeSource, selectedCompanyId, resolvedFinancialBasis, periods, periodId]);

  const resetForm = () => {
    setName('');
    setStart('');
    setEnd('');
    setPreviousStartDate('');
    setPreviousEndDate('');
    setEditingPeriodId(null);
  };

  const openCreateForm = () => {
    resetForm();
    setShowForm(true);
  };

  const openEditForm = (period: {
    id: number;
    name: string;
    start_date: string;
    end_date: string;
    previous_start_date: string | null;
    previous_end_date: string | null;
  }) => {
    setEditingPeriodId(period.id);
    setName(period.name || '');
    setStart(period.start_date || '');
    setEnd(period.end_date || '');
    setPreviousStartDate(period.previous_start_date || '');
    setPreviousEndDate(period.previous_end_date || '');
    setShowForm(true);
  };

  const handleCreate = async () => {
    if (!name.trim() || !start || !end) return;
    if ((previousStartDate && !previousEndDate) || (!previousStartDate && previousEndDate)) {
      alert('Please provide both Previous Start Date and Previous End Date.');
      return;
    }
    setCreating(true);
    try {
      if (editingPeriodId != null) {
        const updated = await updatePeriod(editingPeriodId, {
          name: name.trim(),
          start_date: start,
          end_date: end,
          previous_start_date: previousStartDate || null,
          previous_end_date: previousEndDate || null,
        });
        rememberSelection(updated.id);
      } else {
        const p = await createPeriod(
          name.trim(),
          start,
          end,
          previousStartDate || null,
          previousEndDate || null
        );
        await seedPeriod(p.id, resolvedStandard);
        rememberSelection(p.id);
      }
      onComputed?.();
      setShowForm(false);
      resetForm();
    } catch (err: any) {
      const detail = err?.response?.data?.detail || 'Failed to save period.';
      alert(detail);
    } finally { setCreating(false); }
  };

  const handleSeed = async (id: number) => {
    setSeeding(id);
    try {
      await seedPeriod(id, resolvedStandard);
      onComputed?.();
      await refetch();
    } catch (err: any) {
      const detail: string = err?.response?.data?.detail || '';
      const isAlreadySeeded = detail.toLowerCase().includes('already has line items');
      if (isAlreadySeeded) {
        const shouldReplace = confirm(
          `This period already has statement rows. Replace them with ${resolvedStandard === 'ind_as' ? 'Ind AS' : 'Schedule III'} template?`
        );
        if (shouldReplace) {
          await seedPeriod(id, resolvedStandard, true);
          onComputed?.();
          await refetch();
        }
      } else {
        alert(detail || 'Failed to seed period.');
      }
    }
    finally { setSeeding(null); }
  };

  const handleDelete = async (id: number) => {
    if (!confirm('Delete this period and all its data?')) return;
    await deletePeriod(id);
    if (periodId === id) {
      rememberSelection(periods.find((p) => p.id !== id)?.id ?? null);
    }
  };

  const handleCompute = async (id: number) => {
    if (computeSource === 'trial_balance' && !trialBalanceId) {
      alert('Select a Trial Balance snapshot before computing.');
      return;
    }
    setComputing(id);
    setComputeResult(null);
    try {
      const result = await computePeriod(id, resolvedStandard, undefined, {
        trial_balance_id: computeSource === 'trial_balance' ? trialBalanceId : null,
      });
      setComputeResult(result);
      onComputed?.();
    } catch (err: any) {
      const detail = err?.response?.data?.detail || 'Failed to compute financials. Seed the template first.';
      alert(detail);
    }
    finally { setComputing(null); }
  };

  const handlePreview = async (id: number) => {
    if (computeSource === 'trial_balance' && !trialBalanceId) {
      alert('Select a Trial Balance snapshot before preview.');
      return;
    }
    setPreviewing(true);
    try {
      const data = await previewComputation(id, resolvedStandard, undefined, {
        trial_balance_id: computeSource === 'trial_balance' ? trialBalanceId : null,
      });
      setPreview(data);
    } catch { /* */ }
    finally { setPreviewing(false); }
  };

  const activePeriod = periods.find((p) => p.id === periodId) ?? null;
  const isCompact = variant === 'compact';
  const handleScopeChanged = () => {
    setComputeResult(null);
    setPreview(null);
    onComputed?.();
  };

  if (isCompact) {
    return (
      <div className={`relative ${className ?? ''}`.trim()}>
        <div className="flex items-center gap-2">
          <div className="h-8 min-w-[320px] max-w-[460px] flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5">
            <CalendarRange className="w-3.5 h-3.5 text-teal-600 shrink-0" />
            {loading ? (
              <span className="text-[11px] text-slate-400">Loading periods...</span>
            ) : periods.length === 0 ? (
              <span className="text-[11px] text-slate-400">No period</span>
            ) : (
              <select
                value={periodId ?? ''}
                onChange={(e) => rememberSelection(e.target.value ? Number(e.target.value) : null)}
                className="h-7 bg-transparent text-xs text-slate-700 font-medium outline-none flex-1"
              >
                <option value="" disabled>Select period</option>
                {periods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({fmtDate(p.start_date)} - {fmtDate(p.end_date)})
                  </option>
                ))}
              </select>
            )}
            {activePeriod?.status === 'draft' && (
              <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-100 text-amber-700">Draft</span>
            )}
          </div>

          {allowPeriodManagement && (
            <button
              onClick={() => (showForm ? setShowForm(false) : openCreateForm())}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg bg-teal-50 text-teal-700 border border-teal-100 hover:bg-teal-100 transition"
              title="New period"
              aria-label="New period"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}

          {allowPeriodManagement && (
            <button
              onClick={() => activePeriod && openEditForm(activePeriod)}
              disabled={!activePeriod}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed transition"
              title="Edit selected period"
              aria-label="Edit selected period"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          )}

          {allowPeriodManagement && (
            <button
              onClick={() => activePeriod && handleSeed(activePeriod.id)}
              disabled={!activePeriod || seeding != null}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-teal-600 hover:bg-teal-50 disabled:opacity-50 disabled:cursor-not-allowed transition"
              title={`Seed ${standardLabel} template`}
              aria-label={`Seed ${standardLabel} template`}
            >
              {seeding === activePeriod?.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            </button>
          )}

          {showComputationControls && (
            <select
              value={computeSource}
              onChange={(e) => setComputeSource((e.target.value as 'vouchers' | 'trial_balance') || 'vouchers')}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-700 min-w-[120px]"
              title="Computation source"
            >
              <option value="vouchers">From Vouchers</option>
              <option value="trial_balance">From Trial Balance</option>
            </select>
          )}

          {showComputationControls && computeSource === 'trial_balance' && (
            <select
              value={trialBalanceId ?? ''}
              onChange={(e) => setTrialBalanceId(e.target.value ? Number(e.target.value) : null)}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-700 min-w-[220px]"
              disabled={loadingTrialBalances || trialBalanceOptions.length === 0}
              title="Trial Balance snapshot"
            >
              {trialBalanceOptions.length === 0 ? (
                <option value="">
                  {loadingTrialBalances ? 'Loading snapshots...' : 'No TB snapshot found'}
                </option>
              ) : (
                trialBalanceOptions.map((tb: any) => (
                  <option key={tb.id} value={tb.id}>
                    #{tb.id} · {tb.name} ({tb.from_date} to {tb.to_date})
                  </option>
                ))
              )}
            </select>
          )}

          {showComputationControls && (
            <button
              onClick={() => activePeriod && handleCompute(activePeriod.id)}
              disabled={!activePeriod || computing != null}
              className="h-8 w-8 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-emerald-600 hover:bg-emerald-50 disabled:opacity-50 disabled:cursor-not-allowed transition"
              title={computeSource === 'trial_balance' ? 'Compute from selected Trial Balance snapshot' : 'Compute from Tally data'}
              aria-label={computeSource === 'trial_balance' ? 'Compute from selected Trial Balance snapshot' : 'Compute from Tally data'}
            >
              {computing === activePeriod?.id ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Calculator className="w-3.5 h-3.5" />}
            </button>
          )}

          {showComputationControls && (
            <FinancialScopeSelector variant="compact" onScopeChange={handleScopeChanged} />
          )}
        </div>

        {allowPeriodManagement && showForm && (
          <div className="absolute right-0 mt-2 z-20 w-[380px] rounded-xl border border-slate-200 bg-white shadow-lg p-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="sm:col-span-2">
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Period Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder="FY 2025-26"
                  className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 w-full"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Start Date</label>
                <input
                  type="date"
                  value={start}
                  onChange={e => setStart(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 w-full"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">End Date</label>
                <input
                  type="date"
                  value={end}
                  onChange={e => setEnd(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 w-full"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Previous Start Date</label>
                <input
                  type="date"
                  value={previousStartDate}
                  onChange={e => setPreviousStartDate(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 w-full"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Previous End Date</label>
                <input
                  type="date"
                  value={previousEndDate}
                  onChange={e => setPreviousEndDate(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 w-full"
                />
              </div>
              <div className="flex items-end sm:col-span-2">
                <button
                  onClick={handleCreate}
                  disabled={creating || !name.trim() || !start || !end}
                  className="h-8 px-3 rounded-lg text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50 transition shadow-sm w-full"
                >
                  {creating ? 'Saving...' : editingPeriodId != null ? 'Update' : 'Create'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`bg-white border border-slate-200 rounded-2xl shadow-sm ${className ?? ''}`.trim()}>
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-teal-500 to-teal-600 flex items-center justify-center">
            <CalendarRange className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-800">Financial Period</h3>
            <p className="text-[11px] text-slate-400">Select or create a period. Use Sparkles to apply {standardLabel} template.</p>
          </div>
        </div>
        {allowPeriodManagement && (
          <button
            onClick={() => (showForm ? setShowForm(false) : openCreateForm())}
            className="h-7 px-3 flex items-center gap-1.5 rounded-lg text-[11px] font-medium bg-teal-50 text-teal-700 hover:bg-teal-100 transition"
          >
            <Plus className="w-3 h-3" /> New Period
          </button>
        )}
      </div>

      {showComputationControls && <FinancialScopeSelector onScopeChange={handleScopeChanged} />}

      {showComputationControls && (
        <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/40">
          <div className="flex items-center gap-2 flex-wrap">
            <label className="text-[11px] font-semibold text-slate-500">Compute Source</label>
            <select
              value={computeSource}
              onChange={(e) => setComputeSource((e.target.value as 'vouchers' | 'trial_balance') || 'vouchers')}
              className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 min-w-[150px]"
            >
              <option value="vouchers">From Vouchers</option>
              <option value="trial_balance">From Trial Balance</option>
            </select>
            {computeSource === 'trial_balance' && (
              <select
                value={trialBalanceId ?? ''}
                onChange={(e) => setTrialBalanceId(e.target.value ? Number(e.target.value) : null)}
                className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 min-w-[360px]"
                disabled={loadingTrialBalances || trialBalanceOptions.length === 0}
              >
                {trialBalanceOptions.length === 0 ? (
                  <option value="">{loadingTrialBalances ? 'Loading snapshots...' : 'No TB snapshot found'}</option>
                ) : (
                  trialBalanceOptions.map((tb: any) => (
                    <option key={tb.id} value={tb.id}>
                      #{tb.id} · {tb.name} ({tb.from_date} to {tb.to_date})
                    </option>
                  ))
                )}
              </select>
            )}
            <span className="text-[10px] text-slate-400">
              {computeSource === 'trial_balance'
                ? 'Financial statements will be computed from the selected TB snapshot.'
                : 'Financial statements will be computed from voucher data.'}
            </span>
          </div>
        </div>
      )}

      {/* Period creation form */}
      {allowPeriodManagement && showForm && (
        <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/50">
          <div className="flex items-end gap-3 flex-wrap">
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Period Name</label>
              <input
                type="text" value={name} onChange={e => setName(e.target.value)}
                placeholder="FY 2024-25"
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40 w-40"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Start Date</label>
              <input
                type="date" value={start} onChange={e => setStart(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">End Date</label>
              <input
                type="date" value={end} onChange={e => setEnd(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Previous Start Date</label>
              <input
                type="date"
                value={previousStartDate}
                onChange={e => setPreviousStartDate(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold text-slate-500 mb-1">Previous End Date</label>
              <input
                type="date"
                value={previousEndDate}
                onChange={e => setPreviousEndDate(e.target.value)}
                className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-500/40"
              />
            </div>
            <button
              onClick={handleCreate} disabled={creating || !name.trim() || !start || !end}
              className="h-8 px-4 rounded-lg text-xs font-semibold bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50 transition shadow-sm"
            >
              {creating ? 'Saving...' : editingPeriodId != null ? 'Update Period' : 'Create & Seed'}
            </button>
          </div>
        </div>
      )}

      {/* Period list / selector */}
      <div className="px-5 py-3">
        {loading ? (
          <div className="flex items-center gap-2 text-xs text-slate-400 py-2">
            <RefreshCw className="w-3.5 h-3.5 animate-spin" /> Loading periods{'\u2026'}
          </div>
        ) : periods.length === 0 ? (
          <p className="text-xs text-slate-400 py-2">
            {allowPeriodManagement
              ? 'No financial periods yet. Create one above to get started.'
              : 'No financial periods yet. Create one from Trial Balance tab.'}
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {periods.map(p => (
              <div
                key={p.id}
                onClick={() => rememberSelection(p.id)}
                className={`group flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition ${
                  periodId === p.id
                    ? 'bg-teal-50 border-teal-300 text-teal-800 shadow-sm'
                    : 'bg-white border-slate-200 text-slate-600 hover:border-teal-200 hover:bg-teal-50/50'
                }`}
              >
                <span className="font-medium">{p.name}</span>
                <span className="text-[10px] text-slate-400">{fmtDate(p.start_date)} {'\u2013'} {fmtDate(p.end_date)}</span>
                {p.status === 'draft' && (
                  <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold bg-amber-100 text-amber-700">Draft</span>
                )}
                {allowPeriodManagement && (
                  <button
                    onClick={(e) => { e.stopPropagation(); handleSeed(p.id); }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-teal-200/50 transition"
                    title={`Seed ${standardLabel} template`}
                  >
                    {seeding === p.id ? <RefreshCw className="w-3 h-3 animate-spin text-teal-500" /> : <Sparkles className="w-3 h-3 text-teal-500" />}
                  </button>
                )}
                {showComputationControls && (
                  <button
                    onClick={(e) => { e.stopPropagation(); handleCompute(p.id); }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-emerald-200/50 transition"
                    title={computeSource === 'trial_balance' ? 'Compute from selected Trial Balance snapshot' : 'Compute from Tally data'}
                  >
                    {computing === p.id ? <RefreshCw className="w-3 h-3 animate-spin text-emerald-600" /> : <Calculator className="w-3 h-3 text-emerald-600" />}
                  </button>
                )}
                {allowPeriodManagement && (
                  <button
                    onClick={(e) => { e.stopPropagation(); openEditForm(p); }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-slate-100 transition"
                    title="Edit period"
                  >
                    <Pencil className="w-3 h-3 text-slate-500" />
                  </button>
                )}
                {showComputationControls && (
                  <button
                    onClick={(e) => { e.stopPropagation(); handlePreview(p.id); }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-blue-100 transition"
                    title="Preview mapping"
                  >
                    {previewing ? (
                      <RefreshCw className="w-3 h-3 animate-spin text-blue-500" />
                    ) : (
                      <Eye className="w-3 h-3 text-blue-500" />
                    )}
                  </button>
                )}
                {allowPeriodManagement && (
                  <button
                    onClick={(e) => { e.stopPropagation(); handleDelete(p.id); }}
                    className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-red-100 transition"
                    title="Delete period"
                  >
                    <Trash2 className="w-3 h-3 text-red-400" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Compute Result Banner */}
      {showComputationControls && computeResult && (
        <div className="mx-5 mb-3 px-4 py-3 rounded-xl bg-emerald-50 border border-emerald-200">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold text-emerald-800">Computation Complete</h4>
            <button onClick={() => setComputeResult(null)} className="text-emerald-400 hover:text-emerald-600 text-xs">{'\u2715'}</button>
          </div>
          {(computeResult.source || computeResult.trial_balance_id) && (
            <p className="text-[10px] text-emerald-700 mb-2">
              Source: {computeResult.source === 'trial_balance' ? `Trial Balance #${computeResult.trial_balance_id}` : 'Vouchers'}
            </p>
          )}
          <div className="grid grid-cols-4 gap-3 text-[11px]">
            <div>
              <span className="text-emerald-500 font-medium">Ledgers</span>
              <p className="font-bold text-emerald-800">{computeResult.ledgers_mapped} / {computeResult.ledgers_total} mapped</p>
            </div>
            <div>
              <span className="text-emerald-500 font-medium">Line Items</span>
              <p className="font-bold text-emerald-800">{computeResult.items_updated} updated</p>
            </div>
            <div>
              <span className="text-emerald-500 font-medium">Notes</span>
              <p className="font-bold text-emerald-800">{computeResult.notes_updated} populated</p>
            </div>
            <div>
              <span className="text-emerald-500 font-medium">Unmapped</span>
              <p className="font-bold text-amber-700">{computeResult.unmapped_ledgers.length}</p>
            </div>
          </div>
          {computeResult.unmapped_ledgers.length > 0 && (
            <div className="mt-2 pt-2 border-t border-emerald-200">
              <p className="text-[10px] font-semibold text-amber-600 mb-1">Unmapped ledgers (need manual entry):</p>
              <p className="text-[10px] text-slate-600">{computeResult.unmapped_ledgers.join(', ')}</p>
            </div>
          )}
        </div>
      )}

      {/* Preview Panel */}
      {showComputationControls && preview && (
        <div className="mx-5 mb-3 px-4 py-3 rounded-xl bg-blue-50 border border-blue-200 max-h-80 overflow-y-auto">
          <div className="flex items-center justify-between mb-2">
            <h4 className="text-xs font-bold text-blue-800">
              Mapping Preview {'\u2014'} {preview.period.name} (
              {preview.total_ledgers} ledgers, {preview.total_voucher_lines}{' '}
              {preview.source === 'trial_balance' ? 'trial-balance lines' : 'accounts with transactions'})
            </h4>
            <button onClick={() => setPreview(null)} className="text-blue-400 hover:text-blue-600 text-xs">{'\u2715'}</button>
          </div>
          {preview.mapped.length > 0 && (
            <table className="w-full text-[10px] mb-2">
              <thead>
                <tr className="border-b border-blue-200">
                  <th className="text-left py-1 font-bold text-blue-700">Ledger</th>
                  <th className="text-left py-1 font-bold text-blue-700">Group</th>
                  <th className="text-center py-1 font-bold text-blue-700">Note</th>
                  <th className="text-right py-1 font-bold text-blue-700">Opening</th>
                  <th className="text-right py-1 font-bold text-blue-700">Dr</th>
                  <th className="text-right py-1 font-bold text-blue-700">Cr</th>
                  <th className="text-right py-1 font-bold text-blue-700">Display Amt</th>
                </tr>
              </thead>
              <tbody>
                {preview.mapped.map((m, i) => (
                  <tr key={i} className="border-b border-blue-100">
                    <td className="py-1 text-slate-700">{m.ledger}</td>
                    <td className="py-1 text-slate-500">{m.group}</td>
                    <td className="py-1 text-center text-blue-600 font-medium">{m.note_ref}</td>
                    <td className="py-1 text-right tabular-nums">{fmt(m.opening)}</td>
                    <td className="py-1 text-right tabular-nums text-green-700">{fmt(m.dr)}</td>
                    <td className="py-1 text-right tabular-nums text-red-600">{fmt(m.cr)}</td>
                    <td className="py-1 text-right tabular-nums font-medium">{fmt(m.display_amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {preview.unmapped.length > 0 && (
            <>
              <p className="text-[10px] font-bold text-amber-700 mt-2 mb-1">Unmapped Ledgers:</p>
              <div className="flex flex-wrap gap-1">
                {preview.unmapped.map((u, i) => (
                  <span key={i} className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[9px]">
                    {u.ledger} ({u.group}) = {fmt(u.closing)}
                  </span>
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}


