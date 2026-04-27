import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatCurrency } from '../lib/utils';
import { Search } from 'lucide-react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

export default function PurchaseSummaryPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ company_id: '', from_date: '', to_date: '' });
  const [companies, setCompanies] = useState<any[]>([]);

  useEffect(() => { api.get('/companies').then(r => setCompanies(r.data)); }, []);

  const load = () => {
    setLoading(true);
    const params: any = {};
    if (filters.company_id) params.company_id = filters.company_id;
    if (filters.from_date) params.from_date = filters.from_date;
    if (filters.to_date) params.to_date = filters.to_date;
    api.get('/reports/purchase-summary', { params }).then(r => setData(r.data)).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const total = data.reduce((s, r) => s + (r.total_amount || 0), 0);
  const exportBase = `purchase_summary_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Supplier Name', value: (r) => r.party_name || '' },
    { header: 'Voucher Count', value: (r) => r.count ?? 0 },
    { header: 'Total Amount', value: (r) => r.total_amount ?? 0 },
  ];

  const exportAsCsv = () => exportCsv(exportBase, exportColumns, data);
  const exportAsExcel = () => exportExcel(exportBase, exportColumns, data);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Purchase Summary</h1>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={filters.company_id}
              onChange={e => setFilters({ ...filters, company_id: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[160px]"
            >
              <option value="">All Companies</option>
              {companies.map(c => <option key={c.id} value={c.id}>{c.display_name || c.tally_company_name || `Company #${c.id}`}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={filters.from_date}
              onChange={e => setFilters({ ...filters, from_date: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={filters.to_date}
              onChange={e => setFilters({ ...filters, to_date: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <button
            onClick={load}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
          >
            <Search className="w-3.5 h-3.5" /> Apply
          </button>
          <ExportButtons onExportCsv={exportAsCsv} onExportExcel={exportAsExcel} disabled={loading || data.length === 0} />
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-xs font-semibold text-slate-600 mb-1">Total Purchases</h3>
          <p className="text-2xl font-bold text-slate-900">{formatCurrency(total)}</p>
          <p className="text-[10px] text-slate-400 mt-0.5">{data.length} supplier(s)</p>
        </div>
        {data.length > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h3 className="text-xs font-semibold text-slate-600 mb-2">Top Suppliers</h3>
            <ResponsiveContainer width="100%" height={120}>
              <BarChart data={data.slice(0, 8)} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                <XAxis type="number" tickFormatter={v => `Rs ${(v / 1000).toFixed(0)}k`} className="text-[9px]" />
                <YAxis type="category" dataKey="party_name" width={80} className="text-[9px]" tick={{ fontSize: 9 }} />
                <Tooltip formatter={(v) => formatCurrency(Number(v))} />
                <Bar dataKey="total_amount" fill="#059669" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Supplier Name</th>
                <th className="px-3 py-2.5 text-right font-semibold">Voucher Count</th>
                <th className="px-3 py-2.5 text-right font-semibold">Total Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={3} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : data.length === 0 ? (
                <tr><td colSpan={3} className="px-3 py-6 text-center text-slate-400">No purchase data found</td></tr>
              ) : data.map((r, i) => (
                <tr key={i} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{r.party_name}</td>
                  <td className="px-3 py-2.5 text-right">{r.count}</td>
                  <td className="px-3 py-2.5 text-right font-semibold">{formatCurrency(r.total_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
