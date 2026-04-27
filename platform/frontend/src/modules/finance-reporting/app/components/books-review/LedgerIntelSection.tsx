// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency, formatNumber } from '../../lib/utils';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import { AlertTriangle } from 'lucide-react';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type LedgerActivity = { name: string; group: string; txn_count: number; total_debit: number; total_credit: number };
type DormantLedger = { name: string; group: string; closing_balance: number };
type JournalHeavy = { name: string; group: string; journal_count: number; total_count: number; pct: number };
type GroupDist = { group: string; count: number; total_balance: number };

const COLORS = ['#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#ec4899', '#f43f5e', '#ef4444', '#f97316', '#f59e0b', '#22c55e', '#14b8a6', '#06b6d4'];

export default function LedgerIntelSection() {
  const [data, setData] = useState<{ top_activity: LedgerActivity[]; dormant: DormantLedger[]; journal_heavy: JournalHeavy[]; group_distribution: GroupDist[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'activity' | 'dormant' | 'journal' | 'groups'>('activity');

  useEffect(() => {
    api.get('/books-review/ledger-intel')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing ledgers...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const tabs = [
    { key: 'activity' as const, label: 'Top Activity', count: data.top_activity.length },
    { key: 'dormant' as const, label: 'Dormant', count: data.dormant.length },
    { key: 'journal' as const, label: 'Journal-Heavy', count: data.journal_heavy.length },
    { key: 'groups' as const, label: 'Group Distribution', count: data.group_distribution.length },
  ];

  const actCols: ExportColumn<LedgerActivity>[] = [
    { header: 'Ledger', value: r => r.name },
    { header: 'Group', value: r => r.group },
    { header: 'Txn Count', value: r => r.txn_count },
    { header: 'Total Debit', value: r => r.total_debit },
    { header: 'Total Credit', value: r => r.total_credit },
  ];

  const dormCols: ExportColumn<DormantLedger>[] = [
    { header: 'Ledger', value: r => r.name },
    { header: 'Group', value: r => r.group },
    { header: 'Closing Balance', value: r => r.closing_balance },
  ];

  const journalCols: ExportColumn<JournalHeavy>[] = [
    { header: 'Ledger', value: r => r.name },
    { header: 'Group', value: r => r.group },
    { header: 'Journal Count', value: r => r.journal_count },
    { header: 'Total Count', value: r => r.total_count },
    { header: '% Journals', value: r => r.pct },
  ];

  const groupPieData = data.group_distribution.slice(0, 10).map(g => ({ name: g.group, value: g.count }));

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 p-4 bg-blue-50">
          <p className="text-2xl font-bold text-blue-700">{formatNumber(data.top_activity.length)}</p>
          <p className="text-[10px] font-medium text-blue-600 mt-0.5">Active Ledgers</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-amber-50">
          <p className="text-2xl font-bold text-amber-700">{formatNumber(data.dormant.length)}</p>
          <p className="text-[10px] font-medium text-amber-600 mt-0.5">Dormant Ledgers</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-red-50">
          <p className="text-2xl font-bold text-red-700">{formatNumber(data.journal_heavy.length)}</p>
          <p className="text-[10px] font-medium text-red-600 mt-0.5">Journal-Heavy</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-slate-50">
          <p className="text-2xl font-bold text-slate-700">{formatNumber(data.group_distribution.length)}</p>
          <p className="text-[10px] font-medium text-slate-500 mt-0.5">Groups</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1">
        {tabs.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${tab === t.key ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {t.label} <span className="text-[9px] ml-0.5 text-slate-400">({t.count})</span>
          </button>
        ))}
      </div>

      {/* Tab content */}
      {tab === 'activity' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <span className="text-xs font-bold text-slate-600">Top {data.top_activity.length} by Transaction Count</span>
            <ExportButtons onExportCsv={() => exportCsv('ledger_activity', actCols, data.top_activity)} onExportExcel={() => exportExcel('ledger_activity', actCols, data.top_activity)} />
          </div>
          <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Ledger</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Txns</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Debit</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Credit</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.top_activity.map((l, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-3 py-2 truncate max-w-[200px]">{l.name}</td>
                    <td className="px-3 py-2 text-slate-500">{l.group}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatNumber(l.txn_count)}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(l.total_debit)}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(l.total_credit)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'dormant' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
              <span className="text-xs font-bold text-slate-600">Dormant Ledgers (zero transactions, non-zero balance)</span>
            </div>
            <ExportButtons onExportCsv={() => exportCsv('dormant_ledgers', dormCols, data.dormant)} onExportExcel={() => exportExcel('dormant_ledgers', dormCols, data.dormant)} />
          </div>
          <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Ledger</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Closing Balance</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.dormant.map((l, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-3 py-2 truncate max-w-[200px]">{l.name}</td>
                    <td className="px-3 py-2 text-slate-500">{l.group}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatCurrency(l.closing_balance)}</td>
                  </tr>
                ))}
                {data.dormant.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-400">No dormant ledgers</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'journal' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <span className="text-xs font-bold text-slate-600">Journal-Heavy Ledgers (&gt;50% journal entries)</span>
            <ExportButtons onExportCsv={() => exportCsv('journal_heavy', journalCols, data.journal_heavy)} onExportExcel={() => exportExcel('journal_heavy', journalCols, data.journal_heavy)} />
          </div>
          <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Ledger</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Journal Txns</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Total Txns</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">% Journals</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.journal_heavy.map((l, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-3 py-2 truncate max-w-[200px]">{l.name}</td>
                    <td className="px-3 py-2 text-slate-500">{l.group}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatNumber(l.journal_count)}</td>
                    <td className="px-3 py-2 text-right">{formatNumber(l.total_count)}</td>
                    <td className="px-3 py-2 text-right">
                      <span className={`font-medium ${l.pct > 80 ? 'text-red-600' : l.pct > 60 ? 'text-amber-600' : 'text-slate-700'}`}>{l.pct.toFixed(0)}%</span>
                    </td>
                  </tr>
                ))}
                {data.journal_heavy.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-400">No journal-heavy ledgers</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'groups' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-bold text-slate-600 mb-3">Ledger Count by Group (Top 10)</h3>
            <ResponsiveContainer width="100%" height={280}>
              <PieChart>
                <Pie data={groupPieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} innerRadius={50} label={({ name, percent }) => `${(name ?? '').toString().slice(0, 15)} ${((percent ?? 0) * 100).toFixed(0)}%`} labelLine={false} style={{ fontSize: 9 }}>
                  {groupPieData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                </Pie>
                <Tooltip contentStyle={{ fontSize: 11 }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100">
              <span className="text-xs font-bold text-slate-600">Group-wise Summary</span>
            </div>
            <div className="overflow-x-auto max-h-[300px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 sticky top-0"><tr>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                  <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Ledgers</th>
                  <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Total Balance</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {data.group_distribution.map((g, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2">{g.group}</td>
                      <td className="px-3 py-2 text-right font-medium">{g.count}</td>
                      <td className="px-3 py-2 text-right">{formatCurrency(g.total_balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

