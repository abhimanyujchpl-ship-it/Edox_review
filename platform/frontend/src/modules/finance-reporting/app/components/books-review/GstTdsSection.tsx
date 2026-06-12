// @ts-nocheck
import { useState, useEffect } from 'react';
import api from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend } from 'recharts';
import ExportButtons from '../ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../../lib/export';

type GSTMonth = { month: string; cgst: number; sgst: number; igst: number; cess: number; total: number };
type TaxLedger = { name: string; group: string; opening: number; closing: number; movement: number };
type TaxJournal = { date: string; voucher_number: string; narration: string; amount: number };

export default function GstTdsSection() {
  const [data, setData] = useState<{ monthly_gst: GSTMonth[]; tax_ledgers: TaxLedger[]; tax_journals: TaxJournal[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'gst' | 'ledgers' | 'journals'>('gst');

  useEffect(() => {
    api.get('/books-review/gst-tds')
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="flex items-center justify-center py-12 text-slate-400 text-sm">Analyzing GST/TDS data...</div>;
  if (!data) return <div className="text-center py-12 text-slate-400 text-sm">Failed to load.</div>;

  const gstTotal = data.monthly_gst.reduce((s, m) => s + m.total, 0);
  const cgstTotal = data.monthly_gst.reduce((s, m) => s + m.cgst, 0);
  const sgstTotal = data.monthly_gst.reduce((s, m) => s + m.sgst, 0);
  const igstTotal = data.monthly_gst.reduce((s, m) => s + m.igst, 0);

  const gstExportCols: ExportColumn<GSTMonth>[] = [
    { header: 'Month', value: r => r.month },
    { header: 'CGST', value: r => r.cgst },
    { header: 'SGST', value: r => r.sgst },
    { header: 'IGST', value: r => r.igst },
    { header: 'Cess', value: r => r.cess },
    { header: 'Total', value: r => r.total },
  ];
  const ledgerExportCols: ExportColumn<TaxLedger>[] = [
    { header: 'Ledger', value: r => r.name },
    { header: 'Group', value: r => r.group },
    { header: 'Opening', value: r => r.opening },
    { header: 'Closing', value: r => r.closing },
    { header: 'Movement', value: r => r.movement },
  ];
  const journalExportCols: ExportColumn<TaxJournal>[] = [
    { header: 'Date', value: r => r.date },
    { header: 'Voucher No', value: r => r.voucher_number },
    { header: 'Narration', value: r => r.narration },
    { header: 'Amount', value: r => r.amount },
  ];

  return (
    <div className="space-y-4">
      {/* KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 p-4 bg-slate-50">
          <p className="text-xl font-bold text-slate-700">{formatCurrency(gstTotal)}</p>
          <p className="text-[10px] font-medium text-slate-500 mt-0.5">Total GST</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-blue-50">
          <p className="text-xl font-bold text-blue-700">{formatCurrency(cgstTotal)}</p>
          <p className="text-[10px] font-medium text-blue-600 mt-0.5">CGST</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-emerald-50">
          <p className="text-xl font-bold text-emerald-700">{formatCurrency(sgstTotal)}</p>
          <p className="text-[10px] font-medium text-emerald-600 mt-0.5">SGST</p>
        </div>
        <div className="rounded-xl border border-slate-200 p-4 bg-violet-50">
          <p className="text-xl font-bold text-violet-700">{formatCurrency(igstTotal)}</p>
          <p className="text-[10px] font-medium text-violet-600 mt-0.5">IGST</p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1 w-fit">
        {[
          { key: 'gst' as const, label: 'Monthly GST' },
          { key: 'ledgers' as const, label: `Tax Ledgers (${data.tax_ledgers.length})` },
          { key: 'journals' as const, label: `Tax Journals (${data.tax_journals.length})` },
        ].map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-3 py-1.5 rounded-md text-xs font-medium transition ${tab === t.key ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Monthly GST stacked bar */}
      {tab === 'gst' && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex justify-between items-center mb-3">
            <h3 className="text-xs font-bold text-slate-600">Monthly GST Breakdown</h3>
            <ExportButtons
              onExportCsv={() => exportCsv('monthly_gst', gstExportCols, data.monthly_gst)}
              onExportExcel={() => exportExcel('monthly_gst', gstExportCols, data.monthly_gst)}
            />
          </div>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data.monthly_gst}>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="month" tick={{ fontSize: 10 }} />
              <YAxis tick={{ fontSize: 10 }} tickFormatter={(v: number) => `\u20B9${(v / 100000).toFixed(0)}L`} />
              <Tooltip contentStyle={{ fontSize: 11 }} formatter={(v) => [formatCurrency(v as number)]} />
              <Legend wrapperStyle={{ fontSize: 10 }} />
              <Bar dataKey="cgst" stackId="a" fill="#3b82f6" name="CGST" />
              <Bar dataKey="sgst" stackId="a" fill="#10b981" name="SGST" />
              <Bar dataKey="igst" stackId="a" fill="#8b5cf6" name="IGST" />
              <Bar dataKey="cess" stackId="a" fill="#f59e0b" radius={[4, 4, 0, 0]} name="Cess" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Tax ledgers */}
      {tab === 'ledgers' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <h3 className="text-xs font-bold text-slate-600">Tax Ledger Balances</h3>
            <ExportButtons
              onExportCsv={() => exportCsv('tax_ledgers', ledgerExportCols, data.tax_ledgers)}
              onExportExcel={() => exportExcel('tax_ledgers', ledgerExportCols, data.tax_ledgers)}
            />
          </div>
          <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Ledger</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Group</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Opening</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Closing</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Movement</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.tax_ledgers.map((l, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 truncate max-w-[200px]">{l.name}</td>
                    <td className="px-3 py-2 text-slate-500">{l.group}</td>
                    <td className="px-3 py-2 text-right">{formatCurrency(l.opening)}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatCurrency(l.closing)}</td>
                    <td className="px-3 py-2 text-right">
                      <span className={l.movement > 0 ? 'text-red-600' : l.movement < 0 ? 'text-emerald-600' : ''}>{formatCurrency(l.movement)}</span>
                    </td>
                  </tr>
                ))}
                {data.tax_ledgers.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-center text-slate-400">No tax ledgers</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tax journals */}
      {tab === 'journals' && (
        <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex justify-between items-center">
            <h3 className="text-xs font-bold text-slate-600">Tax-Related Journal Entries</h3>
            <ExportButtons
              onExportCsv={() => exportCsv('tax_journals', journalExportCols, data.tax_journals)}
              onExportExcel={() => exportExcel('tax_journals', journalExportCols, data.tax_journals)}
            />
          </div>
          <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 sticky top-0"><tr>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Date</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Voucher No</th>
                <th className="px-3 py-2 text-left text-[10px] font-semibold text-slate-500">Narration</th>
                <th className="px-3 py-2 text-right text-[10px] font-semibold text-slate-500">Amount</th>
              </tr></thead>
              <tbody className="divide-y divide-slate-100">
                {data.tax_journals.map((j, i) => (
                  <tr key={i}>
                    <td className="px-3 py-2 whitespace-nowrap">{j.date}</td>
                    <td className="px-3 py-2">{j.voucher_number}</td>
                    <td className="px-3 py-2 truncate max-w-[250px] text-slate-500">{j.narration || '\u2014'}</td>
                    <td className="px-3 py-2 text-right font-medium">{formatCurrency(j.amount)}</td>
                  </tr>
                ))}
                {data.tax_journals.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-400">No tax journals</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

