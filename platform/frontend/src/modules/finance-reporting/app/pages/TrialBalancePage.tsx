// @ts-nocheck
import { useState, useEffect, useCallback } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { RefreshCw, Download, Lock, Unlock, ChevronDown, ChevronRight, Filter } from 'lucide-react';
import { useFinancialBasisContext } from '../lib/financialBasis';
import PeriodSelector from '../components/PeriodSelector';
import { usePeriods } from '../hooks/useFinancials';

type DisplayFormat = 'full' | 'thousands' | 'lakhs' | 'millions' | 'crores';

const FORMAT_OPTIONS: { value: DisplayFormat; label: string; divisor: number }[] = [
  { value: 'full', label: 'Full Amount', divisor: 1 },
  { value: 'thousands', label: 'Thousands', divisor: 1_000 },
  { value: 'lakhs', label: 'Lakhs', divisor: 1_00_000 },
  { value: 'millions', label: 'Millions', divisor: 1_000_000 },
  { value: 'crores', label: 'Crores', divisor: 1_00_00_000 },
];

function formatAmount(amount: number, format: DisplayFormat, decimals: number): string {
  const opt = FORMAT_OPTIONS.find(f => f.value === format) || FORMAT_OPTIONS[0];
  const value = amount / opt.divisor;
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals }).format(value);
}

export default function TrialBalancePage() {
  const { selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const standard = financialBasis === 'ind_as_fin' ? 'ind_as' : 'schedule_iii';
  const { periods } = usePeriods(financialBasis);
  const [loading, setLoading] = useState(false);
  const [tbData, setTbData] = useState<any>(null);
  const [displayFormat, setDisplayFormat] = useState<DisplayFormat>('lakhs');
  const [decimals, setDecimals] = useState(2);
  const [periodStart, setPeriodStart] = useState('2025-04-01');
  const [periodEnd, setPeriodEnd] = useState('2026-03-31');
  const [asOfDate, setAsOfDate] = useState('2026-03-31');
  const [expandedGroups, setExpandedGroups] = useState<Set<string>>(new Set());
  const [filterText, setFilterText] = useState('');
  const [versions, setVersions] = useState<any[]>([]);
  const [locks, setLocks] = useState<any[]>([]);
  const [showVersions, setShowVersions] = useState(false);
  const [showLocks, setShowLocks] = useState(false);
  const [saving, setSaving] = useState(false);
  const [periodId, setPeriodId] = useState<number | null>(null);

  useEffect(() => {
    if (periods.length === 0) {
      setPeriodId(null);
      return;
    }
    if (periodId && periods.some((p) => Number(p.id) === Number(periodId))) return;
    setPeriodId(Number(periods[0].id));
  }, [periods, periodId]);

  useEffect(() => {
    if (!periodId) return;
    const selectedPeriod = periods.find((p) => Number(p.id) === Number(periodId));
    if (!selectedPeriod) return;
    setPeriodStart(selectedPeriod.start_date);
    setPeriodEnd(selectedPeriod.end_date);
    setAsOfDate(selectedPeriod.end_date);
  }, [periodId, periods]);

  const loadExistingTB = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const { data: list } = await api.get('/trial-balance/list', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      if (list.length > 0) {
        const latestTb = list[0];
        const { data: fullTb } = await api.get(`/trial-balance/${latestTb.id}`);
        const ledgers = (fullTb.lines || []).map((l: any) => ({
          ledger_name: l.ledger_name,
          group: l.group_name,
          opening_balance: l.opening_debit - l.opening_credit,
          total_debit: l.period_debit,
          total_credit: l.period_credit,
          closing_balance: l.closing_debit - l.closing_credit,
        }));
        setTbData({
          ledgers,
          ledger_count: ledgers.length,
          totals: {
            opening: ledgers.reduce((a: number, l: any) => a + (l.opening_balance || 0), 0),
            debit: fullTb.total_debit || 0,
            credit: fullTb.total_credit || 0,
            closing: ledgers.reduce((a: number, l: any) => a + (l.closing_balance || 0), 0),
          },
        });
      }
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId, financialBasis]);

  const fetchTB = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      // POST to generate, which creates a TB record and returns its ID
      const { data: result } = await api.post('/trial-balance/generate', {
        company_id: selectedCompanyId,
        financial_basis: financialBasis,
        from_date: periodStart,
        to_date: periodEnd,
        name: `TB ${periodStart} to ${periodEnd}`,
      });
      // Now fetch the full TB with lines by its ID
      const { data: fullTb } = await api.get(`/trial-balance/${result.trial_balance_id}`);
      // Transform the response to our expected format
      const ledgers = (fullTb.lines || []).map((l: any) => ({
        ledger_name: l.ledger_name,
        group: l.group_name,
        opening_balance: l.opening_debit - l.opening_credit,
        total_debit: l.period_debit,
        total_credit: l.period_credit,
        closing_balance: l.closing_debit - l.closing_credit,
      }));
      setTbData({
        ledgers,
        ledger_count: ledgers.length,
        totals: {
          opening: ledgers.reduce((a: number, l: any) => a + (l.opening_balance || 0), 0),
          debit: fullTb.total_debit || 0,
          credit: fullTb.total_credit || 0,
          closing: ledgers.reduce((a: number, l: any) => a + (l.closing_balance || 0), 0),
        },
      });
    } catch (e: any) {
      console.error('Failed to generate TB', e);
      // If generation fails (e.g. period locked), try loading the latest existing TB
      try {
        const { data: list } = await api.get('/trial-balance/list', {
          params: { company_id: selectedCompanyId, financial_basis: financialBasis },
        });
        if (list.length > 0) {
          const latestTb = list[0];
          const { data: fullTb } = await api.get(`/trial-balance/${latestTb.id}`);
          const ledgers = (fullTb.lines || []).map((l: any) => ({
            ledger_name: l.ledger_name,
            group: l.group_name,
            opening_balance: l.opening_debit - l.opening_credit,
            total_debit: l.period_debit,
            total_credit: l.period_credit,
            closing_balance: l.closing_debit - l.closing_credit,
          }));
          setTbData({
            ledgers,
            ledger_count: ledgers.length,
            totals: {
              opening: ledgers.reduce((a: number, l: any) => a + (l.opening_balance || 0), 0),
              debit: fullTb.total_debit || 0,
              credit: fullTb.total_credit || 0,
              closing: ledgers.reduce((a: number, l: any) => a + (l.closing_balance || 0), 0),
            },
          });
        }
      } catch (e2) { console.error('Failed to load existing TB', e2); }
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId, periodStart, periodEnd, financialBasis]);

  const fetchVersions = useCallback(async () => {
    if (!selectedCompanyId) return;
    try {
      const { data: list } = await api.get('/trial-balance/list', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      setVersions(list);
    } catch (e) { console.error(e); }
  }, [selectedCompanyId, financialBasis]);

  const fetchLocks = useCallback(async () => {
    if (!selectedCompanyId) return;
    try {
      const { data } = await api.get('/trial-balance/period-locks/list', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      setLocks(data);
    } catch (e) { console.error(e); }
  }, [selectedCompanyId, financialBasis]);

  useEffect(() => { loadExistingTB(); }, [loadExistingTB]);
  useEffect(() => { fetchVersions(); fetchLocks(); }, [fetchVersions, fetchLocks]);

  const saveTB = async () => {
    if (!selectedCompanyId || !tbData) return;
    setSaving(true);
    try {
      await api.post('/trial-balance/generate', {
        company_id: selectedCompanyId,
        financial_basis: financialBasis,
        from_date: periodStart,
        to_date: periodEnd,
        name: `TB Snapshot ${new Date().toISOString().slice(0,10)}`,
      });
      fetchVersions();
    } catch (e) { console.error(e); }
    setSaving(false);
  };

  const lockPeriod = async (year: number, month: number) => {
    if (!selectedCompanyId) return;
    try {
      await api.post('/trial-balance/period-locks', {
        company_id: selectedCompanyId,
        financial_basis: financialBasis,
        period_year: year,
        period_month: month,
      });
      fetchLocks();
    } catch (e) { console.error(e); }
  };

  const exportExcel = () => {
    if (!selectedCompanyId) return;
    window.open(
      `/api/export/trial-balance/excel?company_id=${selectedCompanyId}&financial_basis=${financialBasis}&as_of_date=${asOfDate}&period_start=${periodStart}&period_end=${periodEnd}&display_format=${displayFormat}&decimals=${decimals}`,
      '_blank'
    );
  };

  const toggleGroup = (group: string) => {
    setExpandedGroups(prev => {
      const next = new Set(prev);
      next.has(group) ? next.delete(group) : next.add(group);
      return next;
    });
  };

  const ledgers = tbData?.ledgers || [];
  const totals = tbData?.totals || {};
  const filtered = filterText
    ? ledgers.filter((l: any) => l.ledger_name?.toLowerCase().includes(filterText.toLowerCase()) || l.group?.toLowerCase().includes(filterText.toLowerCase()))
    : ledgers;

  // Group by parent group
  const grouped: Record<string, any[]> = {};
  for (const l of filtered) {
    const g = l.group || 'Ungrouped';
    if (!grouped[g]) grouped[g] = [];
    grouped[g].push(l);
  }

  return (
    <div className="space-y-5 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Trial Balance</h1>
          <p className="text-xs text-slate-500">Generated from synced Tally data</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={fetchTB} disabled={loading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Generate
          </button>
          <button onClick={saveTB} disabled={saving} className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
            {saving ? 'Saving...' : 'Save Version'}
          </button>
          <button onClick={exportExcel} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">
            <Download className="w-3.5 h-3.5" /> Excel
          </button>
        </div>
      </div>

      <PeriodSelector
        periodId={periodId}
        onSelect={setPeriodId}
        standard={standard}
        financialBasis={financialBasis}
        allowPeriodManagement
        showComputationControls={false}
      />

      {/* Controls */}
      <div className="flex flex-wrap items-end gap-3 bg-white rounded-xl border border-slate-200 p-4">
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Period Start</label>
          <input type="date" value={periodStart} onChange={e => setPeriodStart(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Period End</label>
          <input type="date" value={periodEnd} onChange={e => setPeriodEnd(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">As Of Date</label>
          <input type="date" value={asOfDate} onChange={e => setAsOfDate(e.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5" />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Display Format</label>
          <select value={displayFormat} onChange={e => setDisplayFormat(e.target.value as DisplayFormat)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5">
            {FORMAT_OPTIONS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600 block mb-1">Decimals</label>
          <select value={decimals} onChange={e => setDecimals(Number(e.target.value))} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5">
            <option value={0}>0</option>
            <option value={2}>2</option>
          </select>
        </div>
        <div className="flex-1 min-w-[200px]">
          <label className="text-xs font-medium text-slate-600 block mb-1">Filter</label>
          <div className="relative">
            <Filter className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
            <input type="text" value={filterText} onChange={e => setFilterText(e.target.value)} placeholder="Search ledgers..." className="text-xs border border-slate-200 rounded-lg pl-8 pr-3 py-1.5 w-full" />
          </div>
        </div>
      </div>

      {/* Summary Cards */}
      {tbData && (
        <div className="grid grid-cols-4 gap-3">
          {[
            { label: 'Total Debit', value: totals.debit, color: 'text-blue-700 bg-blue-50' },
            { label: 'Total Credit', value: totals.credit, color: 'text-green-700 bg-green-50' },
            { label: 'Difference', value: Math.abs((totals.debit || 0) - (totals.credit || 0)), color: (totals.debit || 0) === (totals.credit || 0) ? 'text-emerald-700 bg-emerald-50' : 'text-red-700 bg-red-50' },
            { label: 'Ledger Count', value: tbData.ledger_count, color: 'text-violet-700 bg-violet-50', raw: true },
          ].map((c, i) => (
            <div key={i} className={`rounded-xl border border-slate-200 p-3 ${c.color}`}>
              <p className="text-xs font-medium opacity-70">{c.label}</p>
              <p className="text-lg font-bold mt-1">
                {c.raw ? c.value : `\u20B9${formatAmount(c.value || 0, displayFormat, decimals)}`}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* TB Table */}
      {loading ? (
        <div className="flex items-center justify-center h-40"><RefreshCw className="w-5 h-5 animate-spin text-teal-500" /></div>
      ) : tbData && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left px-3 py-2 font-semibold text-slate-700">Ledger / Group</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-700">Opening</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-700">Debit</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-700">Credit</th>
                <th className="text-right px-3 py-2 font-semibold text-slate-700">Closing</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(grouped).map(([group, items]) => (
                <GroupRows
                  key={group}
                  group={group}
                  items={items}
                  expanded={expandedGroups.has(group)}
                  onToggle={() => toggleGroup(group)}
                  displayFormat={displayFormat}
                  decimals={decimals}
                />
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold">
                <td className="px-3 py-2 text-slate-800">TOTAL</td>
                <td className="text-right px-3 py-2 text-slate-800">{formatAmount(totals.opening || 0, displayFormat, decimals)}</td>
                <td className="text-right px-3 py-2 text-blue-700">{formatAmount(totals.debit || 0, displayFormat, decimals)}</td>
                <td className="text-right px-3 py-2 text-green-700">{formatAmount(totals.credit || 0, displayFormat, decimals)}</td>
                <td className="text-right px-3 py-2 text-slate-800">{formatAmount(totals.closing || 0, displayFormat, decimals)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Versions Panel */}
      <div className="bg-white rounded-xl border border-slate-200">
        <button onClick={() => setShowVersions(!showVersions)} className="flex items-center justify-between w-full px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
          <span>Saved Versions ({versions.length})</span>
          {showVersions ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        {showVersions && versions.length > 0 && (
          <div className="border-t border-slate-200 divide-y divide-slate-100">
            {versions.map((v: any) => (
              <div key={v.id} className="flex items-center justify-between px-4 py-2 text-xs">
                <div>
                  <span className="font-medium text-slate-700">v{v.version}</span>
                  <span className="ml-2 text-slate-500">{v.from_date} {'\u2192'} {v.to_date}</span>
                  <span className={`ml-2 px-1.5 py-0.5 rounded text-[10px] font-medium ${v.status === 'final' ? 'bg-green-100 text-green-700' : v.status === 'reviewed' ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600'}`}>
                    {v.status}
                  </span>
                  {v.is_balanced && <span className="ml-1 text-[10px] text-green-600">{'\u2713'} Balanced</span>}
                </div>
                <span className="text-slate-400">Dr: {'\u20B9'}{Number(v.total_debit || 0).toLocaleString('en-IN')}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Period Locks */}
      <div className="bg-white rounded-xl border border-slate-200">
        <button onClick={() => setShowLocks(!showLocks)} className="flex items-center justify-between w-full px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50">
          <span>Period Locks ({locks.filter((l: any) => l.is_locked).length} locked)</span>
          {showLocks ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </button>
        {showLocks && (
          <div className="border-t border-slate-200 p-4">
            <div className="grid grid-cols-4 gap-2">
              {Array.from({ length: 12 }, (_, i) => {
                const month = i + 1;
                const year = Number(periodStart.split('-')[0]) + (month < 4 ? 1 : 0);
                const lock = locks.find((l: any) => l.period_year === year && l.period_month === month);
                const isLocked = lock?.is_locked;
                const monthName = new Date(2000, i, 1).toLocaleString('en', { month: 'short' });
                return (
                  <button
                    key={i}
                    onClick={() => lockPeriod(year, month)}
                    className={`flex items-center gap-2 px-3 py-2 text-xs rounded-lg border ${isLocked ? 'border-red-200 bg-red-50 text-red-700' : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    {isLocked ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                    {monthName} {year}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function GroupRows({ group, items, expanded, onToggle, displayFormat, decimals }: {
  group: string; items: any[]; expanded: boolean; onToggle: () => void;
  displayFormat: DisplayFormat; decimals: number;
}) {
  const groupTotal = items.reduce((acc: any, l: any) => ({
    opening: (acc.opening || 0) + (l.opening_balance || 0),
    debit: (acc.debit || 0) + (l.total_debit || 0),
    credit: (acc.credit || 0) + (l.total_credit || 0),
    closing: (acc.closing || 0) + (l.closing_balance || 0),
  }), {});

  return (
    <>
      <tr onClick={onToggle} className="bg-slate-50/50 border-b border-slate-100 cursor-pointer hover:bg-slate-100/50">
        <td className="px-3 py-2 font-semibold text-slate-700 flex items-center gap-1">
          {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          {group} <span className="text-slate-400 font-normal">({items.length})</span>
        </td>
        <td className="text-right px-3 py-2 font-medium text-slate-600">{formatAmount(groupTotal.opening, displayFormat, decimals)}</td>
        <td className="text-right px-3 py-2 font-medium text-blue-600">{formatAmount(groupTotal.debit, displayFormat, decimals)}</td>
        <td className="text-right px-3 py-2 font-medium text-green-600">{formatAmount(groupTotal.credit, displayFormat, decimals)}</td>
        <td className="text-right px-3 py-2 font-medium text-slate-600">{formatAmount(groupTotal.closing, displayFormat, decimals)}</td>
      </tr>
      {expanded && items.map((l: any, i: number) => (
        <tr key={i} className="border-b border-slate-50 hover:bg-blue-50/30">
          <td className="pl-8 pr-3 py-1.5 text-slate-600">{l.ledger_name}</td>
          <td className="text-right px-3 py-1.5 text-slate-500">{formatAmount(l.opening_balance || 0, displayFormat, decimals)}</td>
          <td className="text-right px-3 py-1.5 text-blue-600">{formatAmount(l.total_debit || 0, displayFormat, decimals)}</td>
          <td className="text-right px-3 py-1.5 text-green-600">{formatAmount(l.total_credit || 0, displayFormat, decimals)}</td>
          <td className="text-right px-3 py-1.5 text-slate-600">{formatAmount(l.closing_balance || 0, displayFormat, decimals)}</td>
        </tr>
      ))}
    </>
  );
}

