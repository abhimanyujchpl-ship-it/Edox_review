// @ts-nocheck
import { useState, useEffect, useCallback, useMemo } from 'react';
import { useCompany } from '../contexts/CompanyContext';
import api from '../lib/api';
import { useFinancialBasisContext } from '../lib/financialBasis';
import {
  Download, RefreshCw, Table, Landmark, TrendingDown, Wallet,
  PiggyBank, ShieldCheck, Clock, Receipt, Building2, Users,
  LayoutGrid, ArrowUpDown, Search, X, ChevronLeft, ChevronRight,
} from 'lucide-react';

type DisplayFormat = 'full' | 'thousands' | 'lakhs' | 'millions' | 'crores';

const FORMAT_OPTIONS: { value: DisplayFormat; label: string }[] = [
  { value: 'full', label: 'Full' },
  { value: 'thousands', label: 'Thousands' },
  { value: 'lakhs', label: 'Lakhs' },
  { value: 'millions', label: 'Millions' },
  { value: 'crores', label: 'Crores' },
];

const TAB_META: Record<string, { label: string; shortLabel: string; icon: any; bg: string; border: string; text: string; accent: string; headerBg: string; rowHover: string; badge: string }> = {
  _overview:           { label: 'Overview',                 shortLabel: 'Overview',    icon: LayoutGrid,   bg: 'bg-slate-50',    border: 'border-slate-300',  text: 'text-slate-700',  accent: 'text-slate-600',  headerBg: 'bg-slate-100',    rowHover: 'hover:bg-slate-50',    badge: 'bg-slate-100 text-slate-600'    },
  fixed_assets:        { label: 'Fixed Assets Schedule',    shortLabel: 'Fixed Assets',icon: Landmark,     bg: 'bg-sky-50',      border: 'border-sky-300',    text: 'text-sky-700',    accent: 'text-sky-600',    headerBg: 'bg-sky-50',        rowHover: 'hover:bg-sky-50/50',   badge: 'bg-sky-100 text-sky-700'        },
  depreciation:        { label: 'Depreciation Schedule',    shortLabel: 'Depreciation',icon: TrendingDown, bg: 'bg-violet-50',   border: 'border-violet-300', text: 'text-violet-700', accent: 'text-violet-600', headerBg: 'bg-violet-50',     rowHover: 'hover:bg-violet-50/50',badge: 'bg-violet-100 text-violet-700'  },
  borrowings:          { label: 'Borrowings Schedule',      shortLabel: 'Borrowings',  icon: Wallet,       bg: 'bg-amber-50',    border: 'border-amber-300',  text: 'text-amber-700',  accent: 'text-amber-600',  headerBg: 'bg-amber-50',      rowHover: 'hover:bg-amber-50/50', badge: 'bg-amber-100 text-amber-700'    },
  investments:         { label: 'Investments Schedule',     shortLabel: 'Investments', icon: PiggyBank,    bg: 'bg-emerald-50',  border: 'border-emerald-300',text: 'text-emerald-700',accent: 'text-emerald-600',headerBg: 'bg-emerald-50',    rowHover: 'hover:bg-emerald-50/50',badge: 'bg-emerald-100 text-emerald-700'},
  provisions:          { label: 'Provisions Schedule',      shortLabel: 'Provisions',  icon: ShieldCheck,  bg: 'bg-rose-50',     border: 'border-rose-300',   text: 'text-rose-700',   accent: 'text-rose-600',   headerBg: 'bg-rose-50',       rowHover: 'hover:bg-rose-50/50',  badge: 'bg-rose-100 text-rose-700'      },
  ageing_receivables:  { label: 'Trade Receivables Ageing', shortLabel: 'Receivables', icon: Clock,        bg: 'bg-teal-50',     border: 'border-teal-300',   text: 'text-teal-700',   accent: 'text-teal-600',   headerBg: 'bg-teal-50',       rowHover: 'hover:bg-teal-50/50',  badge: 'bg-teal-100 text-teal-700'      },
  ageing_payables:     { label: 'Trade Payables Ageing',    shortLabel: 'Payables',    icon: Receipt,      bg: 'bg-orange-50',   border: 'border-orange-300', text: 'text-orange-700', accent: 'text-orange-600', headerBg: 'bg-orange-50',     rowHover: 'hover:bg-orange-50/50',badge: 'bg-orange-100 text-orange-700'  },
  msme:                { label: 'MSME Disclosure',          shortLabel: 'MSME',        icon: Building2,    bg: 'bg-cyan-50',     border: 'border-cyan-300',   text: 'text-cyan-700',   accent: 'text-cyan-600',   headerBg: 'bg-cyan-50',       rowHover: 'hover:bg-cyan-50/50',  badge: 'bg-cyan-100 text-cyan-700'      },
  related_party:       { label: 'Related Party Txns',       shortLabel: 'Related Party',icon: Users,       bg: 'bg-fuchsia-50',  border: 'border-fuchsia-300',text: 'text-fuchsia-700',accent: 'text-fuchsia-600',headerBg: 'bg-fuchsia-50',    rowHover: 'hover:bg-fuchsia-50/50',badge: 'bg-fuchsia-100 text-fuchsia-700'},
};

const FALLBACK_META = { label: 'Schedule', shortLabel: 'Schedule', icon: Table, bg: 'bg-slate-50', border: 'border-slate-300', text: 'text-slate-700', accent: 'text-slate-600', headerBg: 'bg-slate-100', rowHover: 'hover:bg-slate-50', badge: 'bg-slate-100 text-slate-600' };

function getMeta(key: string) { return TAB_META[key] || { ...FALLBACK_META, label: key, shortLabel: key }; }

export default function SchedulesPage() {
  const { selectedCompanyId } = useCompany();
  const { financialBasis } = useFinancialBasisContext();
  const [schedules, setSchedules] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [displayFormat, setDisplayFormat] = useState<DisplayFormat>('lakhs');
  const [decimals, setDecimals] = useState(2);
  const [activeTab, setActiveTab] = useState('_overview');
  const [searchText, setSearchText] = useState('');
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  const fetchSchedules = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const { data } = await api.get('/schedules/generate', {
        params: { company_id: selectedCompanyId, financial_basis: financialBasis },
      });
      if (data.error) { setSchedules(null); } else { setSchedules(data); }
    } catch (e) { console.error(e); }
    setLoading(false);
  }, [selectedCompanyId, financialBasis]);

  useEffect(() => { fetchSchedules(); }, [fetchSchedules]);

  const tabKeys = useMemo(() => {
    if (!schedules) return [];
    return ['_overview', ...Object.keys(schedules)];
  }, [schedules]);

  // Reset active tab when schedules change
  useEffect(() => {
    if (tabKeys.length > 0 && !tabKeys.includes(activeTab)) setActiveTab(tabKeys[0]);
  }, [tabKeys, activeTab]);

  const exportExcel = (scheduleType?: string) => {
    let url = `/api/export/schedules/excel?company_id=${selectedCompanyId}&financial_basis=${financialBasis}&display_format=${displayFormat}&decimals=${decimals}`;
    if (scheduleType) url += `&schedule_type=${scheduleType}`;
    window.open(url, '_blank');
  };

  const formatDivisors: Record<DisplayFormat, number> = {
    full: 1, thousands: 1000, lakhs: 100000, millions: 1000000, crores: 10000000,
  };
  const formatVal = (val: any) => {
    if (typeof val !== 'number') return val || '\u2014';
    return new Intl.NumberFormat('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      .format(val / formatDivisors[displayFormat]);
  };
  const formatCompact = (val: number) =>
    new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(val);

  // Navigate tabs with arrows
  const goTab = (dir: -1 | 1) => {
    const idx = tabKeys.indexOf(activeTab);
    const next = idx + dir;
    if (next >= 0 && next < tabKeys.length) setActiveTab(tabKeys[next]);
  };

  // Sorted + filtered rows for current schedule
  const currentSched: any = activeTab !== '_overview' && schedules ? schedules[activeTab] : null;
  const processedRows = useMemo(() => {
    if (!currentSched?.rows) return [];
    let rows = [...currentSched.rows];
    if (searchText) {
      const q = searchText.toLowerCase();
      rows = rows.filter((r: any) => Object.values(r).some((v: any) => String(v).toLowerCase().includes(q)));
    }
    if (sortCol) {
      rows.sort((a: any, b: any) => {
        const va = a[sortCol!]; const vb = b[sortCol!];
        if (typeof va === 'number' && typeof vb === 'number') return sortDir === 'asc' ? va - vb : vb - va;
        return sortDir === 'asc' ? String(va || '').localeCompare(String(vb || '')) : String(vb || '').localeCompare(String(va || ''));
      });
    }
    return rows;
  }, [currentSched, searchText, sortCol, sortDir]);

  const handleSort = (colKey: string) => {
    if (sortCol === colKey) { setSortDir(d => d === 'asc' ? 'desc' : 'asc'); }
    else { setSortCol(colKey); setSortDir('asc'); }
  };

  /* â”€â”€ Overview summary cards â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
  const overviewCards = useMemo(() => {
    if (!schedules) return [];
    return Object.entries(schedules).map(([key, sched]: [string, any]) => {
      const meta = getMeta(key);
      const rows = sched.rows || [];
      // Find a total row or compute from numeric columns
      let total = 0;
      const numCols = (sched.columns || []).filter((c: any) => (typeof c === 'object' ? c.type === 'number' : false));
      if (numCols.length > 0) {
        const lastNumKey = numCols[numCols.length - 1].key;
        total = rows.reduce((s: number, r: any) => s + (typeof r[lastNumKey] === 'number' ? r[lastNumKey] : 0), 0);
      }
      return { key, meta, rowCount: rows.length, colCount: (sched.columns || []).length, total, title: sched.title || meta.label };
    });
  }, [schedules]);

  return (
    <div className="space-y-4 max-w-[90rem] mx-auto">
      {/* â”€â”€ Header â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Schedules & Annexures</h1>
          <p className="text-xs text-slate-500">Auto-generated financial schedules from Tally data</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={fetchSchedules} disabled={loading} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-gradient-to-r from-teal-500 to-emerald-500 text-white shadow-sm shadow-teal-200 hover:shadow-md hover:shadow-teal-200 transition-all disabled:opacity-50">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Generate
          </button>
          <button onClick={() => exportExcel()} className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:shadow-sm transition-all">
            <Download className="w-3.5 h-3.5" /> Export All
          </button>
        </div>
      </div>

      {/* â”€â”€ Loading â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {loading ? (
        <div className="flex flex-col items-center justify-center h-64 gap-3">
          <div className="relative">
            <div className="w-12 h-12 rounded-full border-4 border-teal-100 border-t-teal-500 animate-spin" />
          </div>
          <p className="text-xs text-slate-400 animate-pulse">Generating schedules{'\u2026'}</p>
        </div>
      ) : !schedules || Object.keys(schedules).length === 0 ? (
        <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-dashed border-slate-200">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-slate-100 to-slate-200 flex items-center justify-center mb-4">
            <Table className="w-7 h-7 text-slate-400" />
          </div>
          <p className="text-sm font-medium text-slate-600">No schedules yet</p>
          <p className="text-xs text-slate-400 mt-1">Click <span className="font-medium text-teal-600">Generate</span> to create schedules from your Tally data</p>
        </div>
      ) : (
        <>
          {/* â”€â”€ Tab Bar â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
          <div className="relative">
            {/* Scroll arrows */}
            <button onClick={() => goTab(-1)} className="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-slate-400 hover:text-slate-600 hover:shadow transition-all -ml-1">
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button onClick={() => goTab(1)} className="absolute right-0 top-1/2 -translate-y-1/2 z-10 w-7 h-7 rounded-full bg-white border border-slate-200 shadow-sm flex items-center justify-center text-slate-400 hover:text-slate-600 hover:shadow transition-all -mr-1">
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <div className="overflow-x-auto scrollbar-hide mx-8">
              <div className="flex gap-1.5 p-1.5 bg-white rounded-2xl border border-slate-200 shadow-sm min-w-max">
                {tabKeys.map(key => {
                  const meta = getMeta(key);
                  const Icon = meta.icon;
                  const isActive = activeTab === key;
                  const rowCount = key === '_overview' ? Object.keys(schedules).length : (schedules[key]?.rows?.length || 0);
                  return (
                    <button
                      key={key}
                      onClick={() => { setActiveTab(key); setSearchText(''); setSortCol(null); }}
                      className={`
                        group flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-medium transition-all duration-200 whitespace-nowrap
                        ${isActive
                          ? `${meta.bg} ${meta.text} ${meta.border} border shadow-sm scale-[1.02]`
                          : 'text-slate-500 hover:text-slate-700 hover:bg-slate-50 border border-transparent'}
                      `}
                    >
                      <Icon className={`w-3.5 h-3.5 transition-transform duration-200 ${isActive ? 'scale-110' : 'group-hover:scale-105'}`} />
                      <span>{meta.shortLabel}</span>
                      <span className={`
                        ml-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-bold transition-all
                        ${isActive ? meta.badge : 'bg-slate-100 text-slate-400'}
                      `}>{rowCount}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* â”€â”€ Tab Content â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
          {activeTab === '_overview' ? (
            /* â”€â”€ Overview Grid â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {overviewCards.map(card => {
                const Icon = card.meta.icon;
                return (
                  <button
                    key={card.key}
                    onClick={() => setActiveTab(card.key)}
                    className={`group relative ${card.meta.bg} rounded-2xl border ${card.meta.border.replace('border-', 'border-').replace('300', '200')} p-4 text-left transition-all duration-200 hover:shadow-md hover:scale-[1.01] active:scale-[0.99]`}
                  >
                    {/* Decorative corner circle */}
                    <div className="absolute -top-3 -right-3 w-14 h-14 rounded-full opacity-[0.07]" style={{ background: 'currentColor' }} />
                    <div className="flex items-start justify-between mb-3">
                      <div className={`w-10 h-10 rounded-xl ${card.meta.bg} border ${card.meta.border.replace('300', '200')} flex items-center justify-center shadow-sm`}>
                        <Icon className={`w-5 h-5 ${card.meta.accent}`} />
                      </div>
                      <span className={`${card.meta.badge} px-2 py-0.5 rounded-full text-[10px] font-bold`}>
                        {card.rowCount} rows
                      </span>
                    </div>
                    <h3 className={`text-sm font-semibold ${card.meta.text} mb-1`}>{card.title}</h3>
                    <div className="flex items-baseline gap-1">
                      {card.total !== 0 && (
                        <>
                          <span className="text-lg font-bold text-slate-800">{'\u20B9'}{formatCompact(Math.abs(card.total))}</span>
                          <span className="text-[10px] text-slate-400">total</span>
                        </>
                      )}
                      {card.total === 0 && <span className="text-xs text-slate-400">{card.colCount} columns</span>}
                    </div>
                    {/* Hover arrow */}
                    <ChevronRight className={`absolute bottom-4 right-4 w-4 h-4 text-slate-300 transition-all group-hover:translate-x-0.5 group-hover:${card.meta.accent}`} />
                  </button>
                );
              })}
            </div>
          ) : currentSched ? (
            /* â”€â”€ Schedule Detail â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
            <div className={`bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm`}>
              {/* Schedule header bar */}
              {(() => {
                const meta = getMeta(activeTab);
                const Icon = meta.icon;
                return (
                  <div className={`${meta.bg} border-b ${meta.border.replace('300','200')} px-5 py-3.5 flex items-center justify-between`}>
                    <div className="flex items-center gap-3">
                      <div className={`w-9 h-9 rounded-xl bg-white/70 border ${meta.border.replace('300','200')} flex items-center justify-center`}>
                        <Icon className={`w-4.5 h-4.5 ${meta.accent}`} />
                      </div>
                      <div>
                        <h2 className={`text-sm font-bold ${meta.text}`}>{currentSched.title || meta.label}</h2>
                        <p className="text-[10px] text-slate-400">{processedRows.length} of {currentSched.rows?.length || 0} rows</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      {/* Search */}
                      <div className="relative">
                        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-slate-400" />
                        <input
                          type="text" placeholder={'Search rows\u2026'} value={searchText}
                          onChange={e => setSearchText(e.target.value)}
                          className="pl-7 pr-7 py-1.5 text-xs border border-slate-200 rounded-lg bg-white/80 focus:outline-none focus:ring-2 focus:ring-teal-300 w-44 transition-all"
                        />
                        {searchText && (
                          <button onClick={() => setSearchText('')} className="absolute right-2 top-1/2 -translate-y-1/2">
                            <X className="w-3 h-3 text-slate-400 hover:text-slate-600" />
                          </button>
                        )}
                      </div>
                      {/* Format controls */}
                      <select value={displayFormat} onChange={e => setDisplayFormat(e.target.value as DisplayFormat)} className="text-[11px] border border-slate-200 rounded-lg px-2 py-1.5 bg-white/80">
                        {FORMAT_OPTIONS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                      </select>
                      <select value={decimals} onChange={e => setDecimals(Number(e.target.value))} className="text-[11px] border border-slate-200 rounded-lg px-2 py-1.5 bg-white/80">
                        <option value={0}>0 dec</option><option value={2}>2 dec</option>
                      </select>
                      {/* Export */}
                      <button onClick={() => exportExcel(activeTab)} className={`flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-lg border ${meta.border.replace('300','200')} ${meta.bg} ${meta.text} hover:shadow-sm transition-all`}>
                        <Download className="w-3 h-3" /> Export
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Table */}
              {currentSched.columns && (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className={getMeta(activeTab).headerBg}>
                        {currentSched.columns.map((col: any, i: number) => {
                          const colKey = typeof col === 'string' ? col : col.key;
                          const label = typeof col === 'string' ? col : col.label || col.key;
                          const isNum = typeof col === 'object' && col.type === 'number';
                          const isSorted = sortCol === colKey;
                          return (
                            <th
                              key={i}
                              onClick={() => handleSort(colKey)}
                              className={`px-4 py-2.5 font-semibold text-slate-600 select-none cursor-pointer transition-colors hover:bg-black/[0.03] ${i === 0 && !isNum ? 'text-left' : 'text-right'}`}
                            >
                              <span className="inline-flex items-center gap-1">
                                {label}
                                <ArrowUpDown className={`w-3 h-3 transition-opacity ${isSorted ? 'opacity-100 text-teal-500' : 'opacity-0 group-hover:opacity-40'}`} />
                              </span>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {processedRows.length === 0 ? (
                        <tr><td colSpan={currentSched.columns.length} className="text-center py-8 text-slate-400">
                          {searchText ? 'No rows match your search' : 'No data'}
                        </td></tr>
                      ) : processedRows.map((row: any, ri: number) => (
                        <tr key={ri} className={`${getMeta(activeTab).rowHover} transition-colors`}>
                          {currentSched.columns.map((col: any, ci: number) => {
                            const colKey = typeof col === 'string' ? col : col.key;
                            const isNum = typeof col === 'object' && col.type === 'number';
                            const val = row[colKey];
                            const isNeg = typeof val === 'number' && val < 0;
                            return (
                              <td
                                key={ci}
                                className={`px-4 py-2 ${ci === 0 && !isNum ? 'text-left font-medium text-slate-700' : 'text-right tabular-nums'} ${isNeg ? 'text-red-500' : ci === 0 ? '' : 'text-slate-600'}`}
                              >
                                {typeof val === 'number' ? formatVal(val) : val || '\u2014'}
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                    {/* Totals row */}
                    {processedRows.length > 1 && currentSched.columns.some((c: any) => typeof c === 'object' && c.type === 'number') && (
                      <tfoot>
                        <tr className={`${getMeta(activeTab).bg} font-bold border-t-2 ${getMeta(activeTab).border.replace('300','200')}`}>
                          {currentSched.columns.map((col: any, ci: number) => {
                            const colKey = typeof col === 'string' ? col : col.key;
                            const isNum = typeof col === 'object' && col.type === 'number';
                            if (ci === 0) return <td key={ci} className={`px-4 py-2.5 ${getMeta(activeTab).text}`}>Total</td>;
                            if (!isNum) return <td key={ci} />;
                            const sum = processedRows.reduce((s: number, r: any) => s + (typeof r[colKey] === 'number' ? r[colKey] : 0), 0);
                            return <td key={ci} className={`px-4 py-2.5 text-right tabular-nums ${getMeta(activeTab).text}`}>{formatVal(sum)}</td>;
                          })}
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              )}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

