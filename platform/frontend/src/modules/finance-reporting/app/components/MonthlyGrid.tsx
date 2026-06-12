// @ts-nocheck
/**
 * MonthlyGrid â€” Month-by-month breakdown of financial statements.
 *
 * Features:
 *  - Statement selector: P&L (default), Balance Sheet, Cash Flow, Notes
 *  - View toggle: Monthly / Quarterly
 *  - Sticky first column (Particulars), sticky header row
 *  - Color-coded rows: headings, totals, revenue, expenses
 *  - Revenue/Expense sparkline totals in last column
 *  - Loading / empty states
 */

import { useState, useMemo, useEffect } from 'react';
import { BarChart3, RefreshCw, TrendingUp, TrendingDown, CalendarDays, Columns3, StickyNote, Scale, ChevronDown, ChevronRight } from 'lucide-react';
import { useMonthlyData, fmt, type FinancialStandard, type MonthlyRow, type NoteMonthlyGroup } from '../hooks/useFinancials';

/* â”€â”€ helpers â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */

/** Collapse month labels into quarters: Q1 Apr-Jun, Q2 Jul-Sep, etc. */
function buildQuarters(months: string[]): { label: string; indices: number[] }[] {
  const quarters: Record<string, number[]> = {};
  const QUARTER_MAP: Record<string, string> = {
    'Apr': 'Q1 (Apr-Jun)', 'May': 'Q1 (Apr-Jun)', 'Jun': 'Q1 (Apr-Jun)',
    'Jul': 'Q2 (Jul-Sep)', 'Aug': 'Q2 (Jul-Sep)', 'Sep': 'Q2 (Jul-Sep)',
    'Oct': 'Q3 (Oct-Dec)', 'Nov': 'Q3 (Oct-Dec)', 'Dec': 'Q3 (Oct-Dec)',
    'Jan': 'Q4 (Jan-Mar)', 'Feb': 'Q4 (Jan-Mar)', 'Mar': 'Q4 (Jan-Mar)',
  };
  /*
   * Detect if the months span calendar year (Jan-Mar) or FY (Apr-Mar).
   * If first month is not Apr, use calendar quarters.
   */
  const firstMon = months[0]?.split(' ')[0] || 'Apr';
  const calMap: Record<string, string> = {
    'Jan': 'Q1', 'Feb': 'Q1', 'Mar': 'Q1',
    'Apr': 'Q2', 'May': 'Q2', 'Jun': 'Q2',
    'Jul': 'Q3', 'Aug': 'Q3', 'Sep': 'Q3',
    'Oct': 'Q4', 'Nov': 'Q4', 'Dec': 'Q4',
  };
  const useFY = ['Apr', 'May', 'Jun'].includes(firstMon);
  const labelMap = useFY ? QUARTER_MAP : calMap;

  months.forEach((m, idx) => {
    const mon = m.split(' ')[0];
    const q = labelMap[mon] || 'Other';
    if (!quarters[q]) quarters[q] = [];
    quarters[q].push(idx);
  });

  return Object.entries(quarters).map(([label, indices]) => ({ label, indices }));
}

function quarterAmounts(
  row: MonthlyRow,
  quarters: { label: string; indices: number[] }[],
  isBS = false
): number[] {
  return quarters.map(q => {
    if (isBS) {
      // Balance Sheet: use closing balance at end of quarter (last month in quarter)
      const lastIdx = q.indices[q.indices.length - 1];
      return row.monthly[lastIdx] ?? 0;
    }
    return q.indices.reduce((sum, i) => sum + (row.monthly[i] ?? 0), 0);
  });
}

/* â”€â”€ row styles â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
function rowClass(row: MonthlyRow) {
  if (row.is_heading) return 'bg-slate-100 font-bold text-slate-700 uppercase text-[10px] tracking-wider';
  if (row.is_total)   return 'bg-teal-50 font-bold text-slate-800 border-t border-teal-200';
  return 'hover:bg-slate-50/70 text-slate-700';
}

function amtClass(val: number, row: MonthlyRow) {
  if (row.is_heading) return 'text-transparent select-none';
  if (row.is_total)   return 'font-bold tabular-nums ' + (val < 0 ? 'text-red-700' : 'text-slate-800');
  if (val === 0)      return 'text-slate-300 tabular-nums';
  return 'tabular-nums ' + (val < 0 ? 'text-red-600' : 'text-slate-700');
}

const STMT_OPTIONS = [
  { value: 'profit_loss',   label: 'Profit & Loss',  icon: TrendingUp  },
  { value: 'balance_sheet', label: 'Balance Sheet',  icon: BarChart3   },
  { value: 'cash_flow',     label: 'Cash Flow',      icon: TrendingDown },
  { value: 'changes_in_equity', label: 'Changes in Equity', icon: Scale },
  { value: 'notes',         label: 'Notes',          icon: StickyNote  },
];

type StatementType = 'profit_loss' | 'balance_sheet' | 'cash_flow' | 'changes_in_equity' | 'notes';

interface Props {
  periodId: number | null;
  standard?: FinancialStandard;
  statement?: StatementType;
  showStatementTabs?: boolean;
}

export default function MonthlyGrid({
  periodId,
  standard = 'schedule_iii',
  statement: fixedStatement,
  showStatementTabs,
}: Props) {
  const { data, loading, refetch } = useMonthlyData(periodId, standard);
  const [statement, setStatement] = useState<StatementType>(fixedStatement ?? 'profit_loss');
  const [viewMode, setViewMode] = useState<'monthly' | 'quarterly'>('monthly');
  const [periodMode, setPeriodMode] = useState<'current' | 'previous'>('current');
  const [expandedNotes, setExpandedNotes] = useState<Set<string>>(new Set());

  const activeStatement: StatementType = fixedStatement ?? statement;
  const shouldShowStatementTabs = showStatementTabs ?? !fixedStatement;
  const isNotesView = activeStatement === 'notes';
  const hasPreviousPeriodData = Boolean(data?.previous_period);
  const activeData = (periodMode === 'previous' && data?.previous_period) ? data.previous_period : data;

  useEffect(() => {
    if (periodMode === 'previous' && !hasPreviousPeriodData) {
      setPeriodMode('current');
    }
  }, [hasPreviousPeriodData, periodMode]);

  const rows: MonthlyRow[] = (!isNotesView && activeData)
    ? activeData[activeStatement as 'profit_loss' | 'balance_sheet' | 'cash_flow' | 'changes_in_equity']
    : [];
  const noteGroups: NoteMonthlyGroup[] = (isNotesView && activeData) ? (activeData.notes ?? []) : [];
  const months = useMemo(() => activeData?.months ?? [], [activeData]);

  const quarters = useMemo(() => buildQuarters(months), [months]);
  const colLabels = viewMode === 'quarterly' ? quarters.map(q => q.label) : months;
  const colCount = colLabels.length;

  const isBS = activeStatement === 'balance_sheet' || activeStatement === 'changes_in_equity';

  const getAmounts = (row: MonthlyRow): number[] =>
    viewMode === 'quarterly' ? quarterAmounts(row, quarters, isBS) : row.monthly;

  /* running total for last column in PL */
  const grandTotalRow = useMemo(() => {
    if (activeStatement !== 'profit_loss') return null;
    const revenueRow = rows.find(r => r.is_total && r.section === 'revenue');
    const expenseRow = rows.find(r => r.is_total && r.section === 'expenses');
    if (!revenueRow || !expenseRow) return null;
    const rev = getAmounts(revenueRow);
    const exp = getAmounts(expenseRow);
    return rev.map((v, i) => v - exp[i]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, viewMode, quarters, activeStatement]);

  if (!periodId) {
    return (
      <div className="flex items-center justify-center py-20 text-slate-400 text-sm">
        Select a financial period to view the monthly breakdown.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3">
        {/* Statement tabs */}
        {shouldShowStatementTabs && (
          <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1 gap-1">
            {STMT_OPTIONS.map(opt => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.value}
                  onClick={() => setStatement(opt.value as StatementType)}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                    activeStatement === opt.value
                      ? 'bg-white text-teal-700 shadow-sm border border-slate-200'
                      : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        )}

        {/* View mode toggle */}
        <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1 gap-1">
          <button
            onClick={() => setViewMode('monthly')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${viewMode === 'monthly' ? 'bg-white text-slate-800 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
          >
            <CalendarDays className="w-3.5 h-3.5" /> Monthly
          </button>
          <button
            onClick={() => setViewMode('quarterly')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${viewMode === 'quarterly' ? 'bg-white text-slate-800 shadow-sm border border-slate-200' : 'text-slate-500 hover:text-slate-700'}`}
          >
            <Columns3 className="w-3.5 h-3.5" /> Quarterly
          </button>
        </div>

        <div className="flex rounded-xl border border-slate-200 bg-slate-50 p-1 gap-1">
          <button
            onClick={() => setPeriodMode('current')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              periodMode === 'current'
                ? 'bg-white text-slate-800 shadow-sm border border-slate-200'
                : 'text-slate-500 hover:text-slate-700'
            }`}
          >
            Current
          </button>
          <button
            onClick={() => setPeriodMode('previous')}
            disabled={!hasPreviousPeriodData}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              periodMode === 'previous'
                ? 'bg-white text-slate-800 shadow-sm border border-slate-200'
                : 'text-slate-500 hover:text-slate-700'
            } disabled:opacity-50 disabled:cursor-not-allowed`}
          >
            Previous
          </button>
        </div>

        <button
          onClick={refetch}
          className="flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>

        {activeData && (
          <span className="text-[10px] text-slate-400 ml-auto">
            {activeData.period.name} ({periodMode === 'previous' ? 'Previous' : 'Current'}) · {colCount} {viewMode === 'quarterly' ? 'quarters' : 'months'}
          </span>
        )}
      </div>

      {/* Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-20 gap-2 text-sm text-slate-400">
          <RefreshCw className="w-4 h-4 animate-spin" /> Computing monthly data{'\u2026'}
        </div>
      ) : isNotesView ? (
        /* â”€â”€ Notes accordion view â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */
        noteGroups.length === 0 ? (
          <div className="text-center py-20">
            <StickyNote className="w-10 h-10 text-slate-200 mx-auto mb-3" />
            <p className="text-sm text-slate-400">No notes data for this period.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {noteGroups.map(group => {
              const isOpen = expandedNotes.has(group.note_ref);
              const toggleNote = (nr: string) =>
                setExpandedNotes(prev => {
                  const s = new Set(prev);
                  if (s.has(nr)) { s.delete(nr); } else { s.add(nr); }
                  return s;
                });

              const getNoteAmounts = (row: { monthly: number[] }): number[] => {
                if (viewMode === 'quarterly') {
                  return quarters.map(q => {
                    if (group.is_bs) {
                      const lastIdx = q.indices[q.indices.length - 1];
                      return row.monthly[lastIdx] ?? 0;
                    }
                    return q.indices.reduce((sum, i) => sum + (row.monthly[i] ?? 0), 0);
                  });
                }
                return row.monthly;
              };

              const totalRow = group.rows.find(r => r.is_total);
              const totalAmounts = totalRow ? getNoteAmounts(totalRow) : [];
              const totalVal = group.is_bs
                ? (totalAmounts[totalAmounts.length - 1] ?? 0)
                : totalAmounts.reduce((s, v) => s + v, 0);

              return (
                <div key={group.note_ref} className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
                  {/* Note header */}
                  <button
                    onClick={() => toggleNote(group.note_ref)}
                    className="w-full flex items-center gap-3 px-5 py-3.5 bg-slate-50 hover:bg-slate-100 transition text-left border-b border-slate-200"
                  >
                    <span className="px-2 py-0.5 rounded-md bg-teal-100 text-teal-700 font-bold text-[11px] shrink-0">
                      Note {group.note_ref}
                    </span>
                    <span className="text-sm font-semibold text-slate-700 flex-1">{group.title}</span>
                    <span className={`text-xs font-semibold tabular-nums ${totalVal < 0 ? 'text-red-600' : 'text-slate-600'}`}>
                      {fmt(totalVal)}
                    </span>
                    {isOpen
                      ? <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                      : <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />}
                  </button>

                  {/* Expanded ledger table */}
                  {isOpen && (
                    <div className="overflow-x-auto">
                      <table className="text-xs w-full" style={{ minWidth: `${Math.max(700, 200 + colCount * 110)}px` }}>
                        <thead>
                          <tr className="bg-slate-50/60 border-b border-slate-100">
                            <th className="sticky left-0 z-20 bg-slate-50 px-4 py-2 text-left text-[10px] font-bold text-slate-400 uppercase tracking-wider min-w-[200px] border-r border-slate-100">
                              Ledger
                            </th>
                            {colLabels.map(lbl => (
                              <th key={lbl} className="px-3 py-2 text-right text-[10px] font-bold text-slate-500 uppercase tracking-wider min-w-[100px]">
                                {lbl}
                              </th>
                            ))}
                            <th className="px-3 py-2 text-right text-[10px] font-bold text-teal-600 uppercase tracking-wider min-w-[110px] border-l border-slate-100 bg-teal-50/40">
                              {group.is_bs ? 'Balance (\u20B9)' : 'Total (\u20B9)'}
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.rows.map((row, ri) => {
                            const amounts = getNoteAmounts(row);
                            const rowTotal = group.is_bs
                              ? (amounts[amounts.length - 1] ?? 0)
                              : amounts.reduce((s, v) => s + v, 0);
                            return (
                              <tr key={ri} className={`border-b border-slate-100 ${row.is_total ? 'bg-teal-50 font-bold' : 'hover:bg-slate-50/70'}`}>
                                <td className={`sticky left-0 z-10 px-4 py-2 border-r border-slate-100 ${row.is_total ? 'bg-teal-50' : 'bg-white'}`}>
                                  <span className={row.is_total ? 'text-slate-800' : 'pl-2 text-slate-600'}>{row.label}</span>
                                </td>
                                {amounts.map((val, mi) => (
                                  <td key={mi} className={`px-3 py-2 text-right tabular-nums ${
                                    row.is_total ? 'font-bold ' + (val < 0 ? 'text-red-700' : 'text-slate-800')
                                      : val === 0 ? 'text-slate-300'
                                      : val < 0 ? 'text-red-600' : 'text-slate-700'
                                  }`}>
                                    {fmt(val)}
                                  </td>
                                ))}
                                <td className={`px-3 py-2 text-right border-l border-slate-100 tabular-nums ${
                                  row.is_total ? 'bg-teal-50 font-bold text-teal-800' : 'bg-teal-50/20 font-medium text-slate-700'
                                }`}>
                                  {fmt(rowTotal)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
            <div className="text-[10px] text-slate-400 px-1">
              All amounts in {'\u20B9'}. Computed from voucher transactions{viewMode === 'quarterly' ? ' (quarterly aggregations)' : ''}.
            </div>
          </div>
        )
      ) : !activeData || rows.length === 0 ? (
        <div className="text-center py-20">
          <BarChart3 className="w-10 h-10 text-slate-200 mx-auto mb-3" />
          <p className="text-sm text-slate-400">No data for this period.</p>
          <p className="text-xs text-slate-300 mt-1">
            Seed the period and run Compute first, then the monthly view will display.
          </p>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="text-xs" style={{ minWidth: `${Math.max(900, 200 + colCount * 110)}px` }}>
              <thead>
                <tr className="bg-slate-50 border-b-2 border-slate-200">
                  {/* Sticky label column */}
                  <th className="sticky left-0 z-20 bg-slate-50 px-4 py-3 text-left text-[11px] font-bold text-slate-500 uppercase tracking-wider min-w-[220px] border-r border-slate-200">
                    Particulars
                  </th>
                  <th className="px-3 py-3 text-center text-[11px] font-bold text-slate-500 uppercase tracking-wider w-[60px] border-r border-slate-100">
                    Note
                  </th>
                  {colLabels.map((lbl) => (
                    <th
                      key={lbl}
                      className="px-3 py-3 text-right text-[11px] font-bold text-slate-600 uppercase tracking-wider min-w-[100px]"
                    >
                      {lbl}
                    </th>
                  ))}
                  <th className="px-3 py-3 text-right text-[11px] font-bold text-teal-600 uppercase tracking-wider min-w-[110px] border-l border-slate-200 bg-teal-50/50">
                    {isBS ? 'Balance (\u20B9)' : 'Total (\u20B9)'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => {
                  const amounts = getAmounts(row);
                  // BS: end-of-period closing balance (last column); P&L/CF: sum of flows
                  const total = isBS
                    ? (amounts[amounts.length - 1] ?? 0)
                    : amounts.reduce((s, v) => s + v, 0);

                  return (
                    <tr
                      key={idx}
                      className={`border-b border-slate-100 ${rowClass(row)}`}
                    >
                      {/* Label â€” sticky */}
                      <td className={`sticky left-0 z-10 px-4 py-2.5 border-r border-slate-100 ${
                        row.is_heading ? 'bg-slate-100' : row.is_total ? 'bg-teal-50' : 'bg-white'
                      }`}>
                        <span className={`${!row.is_heading && !row.is_total ? 'pl-3' : ''}`}>
                          {row.label}
                        </span>
                      </td>

                      {/* Note ref */}
                      <td className={`px-3 py-2.5 text-center border-r border-slate-100 ${
                        row.is_heading ? 'bg-slate-100' : row.is_total ? 'bg-teal-50' : 'bg-white'
                      }`}>
                        {row.note_ref && !row.is_heading && (
                          <span className="px-1.5 py-0.5 rounded-md bg-teal-50 text-teal-700 font-bold text-[10px]">
                            {row.note_ref}
                          </span>
                        )}
                      </td>

                      {/* Monthly columns */}
                      {amounts.map((val, mi) => (
                        <td key={mi} className={`px-3 py-2.5 text-right ${amtClass(val, row)}`}>
                          {row.is_heading ? '' : fmt(val)}
                        </td>
                      ))}

                      {/* Total / Balance column */}
                      <td className={`px-3 py-2.5 text-right border-l border-slate-200 ${
                        row.is_heading ? 'bg-teal-50/30 text-transparent' : row.is_total ? 'bg-teal-50 font-bold text-teal-800' : 'bg-teal-50/20 font-medium text-slate-700'
                      } tabular-nums`}>
                        {row.is_heading ? '' : fmt(total)}
                      </td>
                    </tr>
                  );
                })}

                {/* Profit / Net row for P&L */}
                {activeStatement === 'profit_loss' && grandTotalRow && (
                  <tr className="border-t-2 border-teal-300 bg-gradient-to-r from-teal-50 to-white font-bold text-slate-800">
                    <td className="sticky left-0 z-10 px-4 py-3 bg-teal-50 border-r border-teal-200">
                      Net Profit / (Loss) Before Tax
                    </td>
                    <td className="px-3 py-3 border-r border-slate-100 bg-teal-50" />
                    {grandTotalRow.map((val, i) => (
                      <td key={i} className={`px-3 py-3 text-right tabular-nums ${val < 0 ? 'text-red-700' : 'text-teal-700'}`}>
                        {fmt(val)}
                      </td>
                    ))}
                    <td className={`px-3 py-3 text-right border-l border-teal-200 bg-teal-50 tabular-nums text-lg ${
                      grandTotalRow.reduce((s, v) => s + v, 0) < 0 ? 'text-red-700' : 'text-teal-700'
                    }`}>
                      {fmt(grandTotalRow.reduce((s, v) => s + v, 0))}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="px-4 py-2 border-t border-slate-100 bg-slate-50 text-[10px] text-slate-400">
            All amounts in {'\u20B9'}. Computed from voucher transactions
            {viewMode === 'quarterly' ? ' (quarterly aggregations)' : ''}.
          </div>
        </div>
      )}
    </div>
  );
}



