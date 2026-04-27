// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type Summary = {
  net_working_capital: number;
  debtor_days: number;
  creditor_days: number;
  inventory_days: number;
  cash_conversion_cycle: number;
};

type Component = { label: string; amount: number };
type Party = { name: string; amount: number; days_outstanding?: number };

export default function WorkingCapitalSection() {
  const [data, setData] = useState<{ summary: Summary; components: Component[]; top_debtors: Party[]; top_creditors: Party[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/books-review/working-capital')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing working capital...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const s = data.summary;

  const debtorExportCols: ExportColumn<Party>[] = [
    { header: 'Party', value: r => r.name },
    { header: 'Amount', value: r => r.amount },
  ];
  const creditorExportCols: ExportColumn<Party>[] = [
    { header: 'Party', value: r => r.name },
    { header: 'Amount', value: r => r.amount },
  ];

  const cccData = [
    { name: 'Debtor Days', days: s.debtor_days, fill: '#3b82f6' },
    { name: 'Inventory Days', days: s.inventory_days, fill: '#8b5cf6' },
    { name: 'Creditor Days', days: s.creditor_days, fill: '#10b981' },
    { name: 'CCC', days: s.cash_conversion_cycle, fill: s.cash_conversion_cycle > 90 ? '#ef4444' : '#f59e0b' },
  ];

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Net Working Capital', value: formatCurrency(s.net_working_capital), cls: s.net_working_capital >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700' },
          { label: 'Debtor Days', value: `${s.debtor_days} days`, cls: s.debtor_days > 90 ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700' },
          { label: 'Creditor Days', value: `${s.creditor_days} days`, cls: 'bg-violet-50 text-violet-700' },
          { label: 'Inventory Days', value: `${s.inventory_days} days`, cls: 'bg-amber-50 text-amber-700' },
          { label: 'Cash Conversion', value: `${s.cash_conversion_cycle} days`, cls: s.cash_conversion_cycle > 90 ? 'bg-red-50 text-red-700' : 'bg-slate-50 text-slate-700' },
        ].map(k => (
          <div key={k.label} className={`rounded-xl border border-slate-200 p-4 ${k.cls}`}>
            <p className="text-lg font-bold">{k.value}</p>
            <p className="text-[10px] font-medium mt-0.5">{k.label}</p>
          </div>
        ))}
      </div>

      {/* CCC bar chart */}
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <h3 className="text-xs font-bold text-slate-600 mb-3">Cash Conversion Cycle Breakdown</h3>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={cccData} layout="vertical">
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis type="number" tick={{ fontSize: 10 }} />
            <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 10 }} />
            <Tooltip formatter={(v) => [`${v} days`]} contentStyle={{ fontSize: 11 }} />
            <Bar dataKey="days" radius={[0, 4, 4, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Top debtors & creditors */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Debtors */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <h3 className="text-xs font-bold text-slate-600">Top Debtors (Receivables)</h3>
            <ExportButtons
              onExportCsv={() => exportCsv('top_debtors', debtorExportCols, data.top_debtors)}
              onExportExcel={() => exportExcel('top_debtors', debtorExportCols, data.top_debtors)}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Party</th>
                  <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.top_debtors.map((p, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-3 py-2 truncate max-w-[180px]">{p.name}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatCurrency(p.amount)}</td>
                  </tr>
                ))}
                {data.top_debtors.length === 0 && (
                  <tr><td colSpan={3} className="px-3 py-4 text-center text-slate-400">No data</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Creditors */}
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <h3 className="text-xs font-bold text-slate-600">Top Creditors (Payables)</h3>
            <ExportButtons
              onExportCsv={() => exportCsv('top_creditors', creditorExportCols, data.top_creditors)}
              onExportExcel={() => exportExcel('top_creditors', creditorExportCols, data.top_creditors)}
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                  <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Party</th>
                  <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.top_creditors.map((p, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                    <td className="px-3 py-2 truncate max-w-[180px]">{p.name}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatCurrency(p.amount)}</td>
                  </tr>
                ))}
                {data.top_creditors.length === 0 && (
                  <tr><td colSpan={3} className="px-3 py-4 text-center text-slate-400">No data</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}

