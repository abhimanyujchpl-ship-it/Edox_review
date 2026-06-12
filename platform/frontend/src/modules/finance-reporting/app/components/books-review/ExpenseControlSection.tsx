// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Legend } from 'recharts';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type ExpenseItem = { ledger: string; group: string; amount: number; pct: number };
type MonthRow = { month: string; direct: number; indirect: number };
type SummaryData = { total_expenses: number; direct_expenses: number; indirect_expenses: number; direct_pct: number; indirect_pct: number };

const COLORS = ['#3b82f6', '#6366f1', '#8b5cf6', '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4', '#0ea5e9'];

export default function ExpenseControlSection() {
  const [data, setData] = useState<{ summary: SummaryData; expenses: ExpenseItem[]; monthly_trend: MonthRow[] } | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/books-review/expense-control')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing expenses...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const s = data.summary;

  const exportColumns: ExportColumn<ExpenseItem>[] = [
    { header: 'Ledger', value: r => r.ledger },
    { header: 'Group', value: r => r.group },
    { header: 'Amount', value: r => r.amount },
    { header: '%', value: r => r.pct },
  ];

  const pieData = data.expenses.slice(0, 10).map(e => ({ name: e.ledger, value: Math.abs(e.amount) }));
  const otherAmount = data.expenses.slice(10).reduce((sum, e) => sum + Math.abs(e.amount), 0);
  if (otherAmount > 0) pieData.push({ name: 'Others', value: otherAmount });

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-200 p-4 bg-slate-50">
          <p className="text-xl font-bold text-slate-700">{formatCurrency(s.total_expenses)}</p>
          <p className="text-[10px] font-medium text-slate-500 mt-0.5">Total Expenses</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-blue-50">
          <p className="text-xl font-bold text-blue-700">{formatCurrency(s.direct_expenses)}</p>
          <p className="text-[10px] font-medium text-blue-600 mt-0.5">Direct ({s.direct_pct.toFixed(0)}%)</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-violet-50">
          <p className="text-xl font-bold text-violet-700">{formatCurrency(s.indirect_expenses)}</p>
          <p className="text-[10px] font-medium text-violet-600 mt-0.5">Indirect ({s.indirect_pct.toFixed(0)}%)</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top expenses pie */}
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-bold text-slate-600 mb-3">Expense Composition (Top 10)</h3>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={90} innerRadius={50} label={({ name, percent }) => `${(name ?? '').toString().slice(0, 12)} ${((percent ?? 0) * 100).toFixed(0)}%`} labelLine={false} style={{ fontSize: 9 }}>
                {pieData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Pie>
              <Tooltip formatter={(v) => [formatCurrency(v as number)]} contentStyle={{ fontSize: 11 }} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* Monthly trend */}
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-bold text-slate-600 mb-3">Monthly Expense Trend</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={data.monthly_trend}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="month" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => `\u20B9${(v / 100000).toFixed(0)}L`} />
              <Tooltip contentStyle={{ fontSize: 11 }} formatter={(v) => [formatCurrency(v as number)]} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              <Bar dataKey="direct" stackId="a" fill="#3b82f6" radius={[0, 0, 0, 0]} name="Direct" />
              <Bar dataKey="indirect" stackId="a" fill="#8b5cf6" radius={[4, 4, 0, 0]} name="Indirect" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Expense table */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
          <h3 className="text-xs font-bold text-slate-600">All Expenses</h3>
          <ExportButtons
            onExportCsv={() => exportCsv('expense_breakdown', exportColumns, data.expenses)}
            onExportExcel={() => exportExcel('expense_breakdown', exportColumns, data.expenses)}
          />
        </div>
        <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 sticky top-0">
              <tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">#</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Expense Ledger</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Amount</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">% of Total</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {data.expenses.map((e, i) => (
                <tr key={i}>
                  <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                  <td className="px-3 py-2 truncate max-w-[200px]">{e.ledger}</td>
                  <td className="px-3 py-2 text-slate-500">{e.group}</td>
                  <td className="px-3 py-2 text-right font-medium">{formatCurrency(e.amount)}</td>
                  <td className="px-3 py-2 text-right">{e.pct.toFixed(1)}%</td>
                  <td className="px-3 py-2">
                    <div className="w-24 bg-slate-100 rounded-full h-1.5">
                      <div className="bg-blue-500 h-1.5 rounded-full" style={{ width: `${Math.min(e.pct, 100)}%` }} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

