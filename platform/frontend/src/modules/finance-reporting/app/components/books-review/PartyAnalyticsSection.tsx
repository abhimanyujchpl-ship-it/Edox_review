// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, LineChart, Line, AreaChart, Area } from 'recharts';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type Party = { name: string; amount: number; pct: number; cumulative_pct: number };
type MonthlyTrend = { month: string; [party: string]: string | number };

export default function PartyAnalyticsSection() {
  const [data, setData] = useState<{ top_customers: Party[]; top_suppliers: Party[]; concentration: { customers_80: number; suppliers_80: number }; monthly_trend: MonthlyTrend[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'customers' | 'suppliers'>('customers');

  useEffect(() => {
    api.get('/books-review/party-analytics')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing parties...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const parties = view === 'customers' ? data.top_customers : data.top_suppliers;
  const label = view === 'customers' ? 'Customer' : 'Supplier';

  const exportColumns: ExportColumn<Party>[] = [
    { header: label, value: r => r.name },
    { header: 'Amount', value: r => r.amount },
    { header: '% Share', value: r => r.pct },
    { header: 'Cumulative %', value: r => r.cumulative_pct },
  ];

  const COLORS = ['#3b82f6', '#6366f1', '#8b5cf6', '#ec4899', '#f59e0b'];

  // Get unique party names from monthly trend for chart lines
  const trendParties = new Set<string>();
  for (const row of data.monthly_trend) {
    for (const key of Object.keys(row)) {
      if (key !== 'month') trendParties.add(key);
    }
  }

  return (
    <div className="space-y-4">
      {/* Concentration KPIs */}
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-xl border border-slate-200 p-4 bg-blue-50">
          <p className="text-2xl font-bold text-blue-700">{data.concentration.customers_80}</p>
          <p className="text-[10px] font-medium text-blue-600 mt-0.5">Customers for 80% Revenue</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-violet-50">
          <p className="text-2xl font-bold text-violet-700">{data.concentration.suppliers_80}</p>
          <p className="text-[10px] font-medium text-violet-600 mt-0.5">Suppliers for 80% Procurement</p>
        </div>
      </div>

      {/* Toggle */}
      <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1 w-fit">
        {(['customers', 'suppliers'] as const).map(v => (
          <button
            key={v}
            onClick={() => setView(v)}
            className={`px-4 py-1.5 rounded-md text-xs font-medium transition ${view === v ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {v === 'customers' ? 'Customers' : 'Suppliers'}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Bar chart */}
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-bold text-slate-600 mb-3">Top {label}s by Value</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={parties.slice(0, 10)} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis type="number" tick={{ fontSize: 10 }} tickFormatter={(v: number) => `\u20B9${(v / 100000).toFixed(0)}L`} />
              <YAxis type="category" dataKey="name" width={120} tick={{ fontSize: 9 }} tickFormatter={(v: string) => v.length > 18 ? v.slice(0, 18) + '\u2026' : v} />
              <Tooltip formatter={(v) => [formatCurrency(v as number)]} contentStyle={{ fontSize: 11 }} />
              <Bar dataKey="amount" fill={view === 'customers' ? '#3b82f6' : '#8b5cf6'} radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Concentration curve */}
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-bold text-slate-600 mb-3">Concentration Curve</h3>
          <ResponsiveContainer width="100%" height={300}>
            <AreaChart data={parties.map((p, i) => ({ rank: i + 1, cumulative: p.cumulative_pct }))}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="rank" tick={{ fontSize: 10 }} label={{ value: `${label} Rank`, position: 'bottom', fontSize: 10, offset: -5 }} />
              <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => `${v}%`} domain={[0, 100]} />
              <Tooltip formatter={(v) => [`${Number(v).toFixed(1)}%`]} contentStyle={{ fontSize: 11 }} />
              <Area type="monotone" dataKey="cumulative" stroke={view === 'customers' ? '#3b82f6' : '#8b5cf6'} fill={view === 'customers' ? '#dbeafe' : '#ede9fe'} />
              {/* 80% line */}
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Monthly trend for top parties */}
      {data.monthly_trend.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-bold text-slate-600 mb-3">Monthly Trend (Top 5)</h3>
          <ResponsiveContainer width="100%" height={250}>
            <LineChart data={data.monthly_trend}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="month" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => `\u20B9${(v / 100000).toFixed(0)}L`} />
              <Tooltip contentStyle={{ fontSize: 11 }} formatter={(v) => [formatCurrency(v as number)]} />
              <Legend wrapperStyle={{ fontSize: 9 }} />
              {Array.from(trendParties).slice(0, 5).map((party, i) => (
                <Line key={party} type="monotone" dataKey={party} stroke={COLORS[i % COLORS.length]} strokeWidth={2} dot={false} />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
          <h3 className="text-xs font-bold text-slate-600">All {label}s</h3>
          <ExportButtons
            onExportCsv={() => exportCsv(`top_${view}`, exportColumns, parties)}
            onExportExcel={() => exportExcel(`top_${view}`, exportColumns, parties)}
          />
        </div>
        <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">{label}</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Amount</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Share</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Cumulative</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Bar</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {parties.map((p, i) => (
                <tr key={i} className={p.cumulative_pct <= 80 ? 'bg-blue-50/30' : ''}>
                  <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                  <td className="px-3 py-2 truncate max-w-[200px]">{p.name}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatCurrency(p.amount)}</td>
                  <td className="px-3 py-2 text-right">{p.pct.toFixed(1)}%</td>
                  <td className="px-3 py-2 text-right">{p.cumulative_pct.toFixed(1)}%</td>
                  <td className="px-3 py-2">
                    <div className="w-20 bg-slate-100 rounded-full h-1.5">
                      <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${Math.min(p.pct, 100)}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
              {parties.length === 0 && <tr><td colSpan={6} className="px-3 py-4 text-center text-slate-400">No data</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

