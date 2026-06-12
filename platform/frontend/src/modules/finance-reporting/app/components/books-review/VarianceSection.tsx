// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import { TrendingUp, TrendingDown } from 'lucide-react';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type MonthRow = { month: string; sales: number; purchases: number; payments: number; receipts: number; journals: number; others: number };
type Mover = { ledger: string; group: string; current_month: number; prev_month: number; change: number; pct_change: number | null };

export default function VarianceSection() {
  const [data, setData] = useState<{ monthly: MonthRow[]; top_movers: Mover[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/books-review/variance')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing monthly variance...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const moverExportCols: ExportColumn<Mover>[] = [
    { header: 'Ledger', value: r => r.ledger },
    { header: 'Group', value: r => r.group },
    { header: 'Current Month', value: r => r.current_month },
    { header: 'Previous Month', value: r => r.prev_month },
    { header: 'Change', value: r => r.change },
    { header: 'Change %', value: r => r.pct_change ?? '' },
  ];

  const monthlyExportCols: ExportColumn<MonthRow>[] = [
    { header: 'Month', value: r => r.month },
    { header: 'Sales', value: r => r.sales },
    { header: 'Purchases', value: r => r.purchases },
    { header: 'Payments', value: r => r.payments },
    { header: 'Receipts', value: r => r.receipts },
    { header: 'Journals', value: r => r.journals },
    { header: 'Others', value: r => r.others },
  ];

  const colors = { sales: '#3b82f6', purchases: '#ef4444', payments: '#f59e0b', receipts: '#10b981', journals: '#8b5cf6', others: '#94a3b8' };

  return (
    <div className="space-y-4">
      {/* Monthly trend */}
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex justify-between items-center mb-3">
          <h3 className="text-xs font-bold text-slate-600">Monthly Voucher Trend</h3>
          <ExportButtons
            onExportCsv={() => exportCsv('monthly_variance', monthlyExportCols, data.monthly)}
            onExportExcel={() => exportExcel('monthly_variance', monthlyExportCols, data.monthly)}
          />
        </div>
        <ResponsiveContainer width="100%" height={280}>
          <LineChart data={data.monthly}>
            <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
            <XAxis dataKey="month" tick={{ fontSize: 10 }} />
            <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => `\u20B9${(v / 100000).toFixed(0)}L`} />
            <Tooltip contentStyle={{ fontSize: 11 }} formatter={(v) => [formatCurrency(v as number)]} />
            <Legend wrapperStyle={{ fontSize: 10 }} />
            {Object.entries(colors).map(([key, color]) => (
              <Line key={key} type="monotone" dataKey={key} stroke={color} strokeWidth={2} dot={false} />
            ))}
          </LineChart>
        </ResponsiveContainer>
      </div>

      {/* Top movers */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
          <h3 className="text-xs font-bold text-slate-600">Top Month-on-Month Movers</h3>
          <ExportButtons
            onExportCsv={() => exportCsv('top_movers', moverExportCols, data.top_movers)}
            onExportExcel={() => exportExcel('top_movers', moverExportCols, data.top_movers)}
          />
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Ledger</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Current</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Previous</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Change</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">%</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.top_movers.map((m, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 truncate max-w-[180px]">{m.ledger}</td>
                  <td className="px-3 py-2 text-slate-500">{m.group}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatCurrency(m.current_month)}</td>
                  <td className="px-3 py-2 text-right text-slate-500">{formatCurrency(m.prev_month)}</td>
                  <td className="px-3 py-2 text-right">
                    <span className={`inline-flex items-center gap-0.5 ${m.change > 0 ? 'text-red-600' : 'text-emerald-600'}`}>
                      {m.change > 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                      {formatCurrency(Math.abs(m.change))}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-right">{m.pct_change != null ? `${m.pct_change.toFixed(0)}%` : '\u2014'}</td>
                </tr>
              ))}
              {data.top_movers.length === 0 && (
                <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-400">No variance data</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

