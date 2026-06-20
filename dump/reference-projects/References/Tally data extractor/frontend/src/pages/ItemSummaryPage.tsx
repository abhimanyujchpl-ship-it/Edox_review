import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatCurrency, formatNumber } from '../lib/utils';
import { Search } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

export default function ItemSummaryPage() {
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
    api.get('/reports/item-summary', { params }).then(r => setData(r.data)).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exportBase = `item_summary_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Item Name', value: (r) => r.item_name || '' },
    { header: 'Qty Sold', value: (r) => r.qty_sold ?? '' },
    { header: 'Sales Amount', value: (r) => r.sales_amount ?? '' },
    { header: 'Qty Purchased', value: (r) => r.qty_purchased ?? '' },
    { header: 'Purchase Amount', value: (r) => r.purchase_amount ?? '' },
  ];

  const exportAsCsv = () => exportCsv(exportBase, exportColumns, data);
  const exportAsExcel = () => exportExcel(exportBase, exportColumns, data);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Item-wise Summary</h1>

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

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Item Name</th>
                <th className="px-3 py-2.5 text-right font-semibold">Qty Sold</th>
                <th className="px-3 py-2.5 text-right font-semibold">Sales Amount</th>
                <th className="px-3 py-2.5 text-right font-semibold">Qty Purchased</th>
                <th className="px-3 py-2.5 text-right font-semibold">Purchase Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : data.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">No item data found</td></tr>
              ) : data.map((r, i) => (
                <tr key={i} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{r.item_name}</td>
                  <td className="px-3 py-2.5 text-right">{r.qty_sold != null ? formatNumber(r.qty_sold) : '-'}</td>
                  <td className="px-3 py-2.5 text-right">{formatCurrency(r.sales_amount)}</td>
                  <td className="px-3 py-2.5 text-right">{r.qty_purchased != null ? formatNumber(r.qty_purchased) : '-'}</td>
                  <td className="px-3 py-2.5 text-right">{formatCurrency(r.purchase_amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
