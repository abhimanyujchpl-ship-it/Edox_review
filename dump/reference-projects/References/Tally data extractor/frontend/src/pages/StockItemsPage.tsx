import { useEffect, useState } from 'react';
import api from '../lib/api';
import { Search } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

export default function StockItemsPage() {
  const [items, setItems] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [companies, setCompanies] = useState<any[]>([]);
  const [companyId, setCompanyId] = useState('');

  useEffect(() => { api.get('/companies').then(r => setCompanies(r.data)); }, []);

  const load = () => {
    setLoading(true);
    const params: any = { page: 1, page_size: 10000 };
    if (companyId) params.company_id = companyId;
    api.get('/reports/stock-items', { params }).then(r => setItems(r.data.items || r.data)).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = items.filter(i => !search || i.name.toLowerCase().includes(search.toLowerCase()));

  const exportBase = `stock_items_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Name', value: (i) => i.name || '' },
    { header: 'Parent', value: (i) => i.parent || '' },
    { header: 'Category', value: (i) => i.category || '' },
    { header: 'Unit', value: (i) => i.base_unit || '' },
    { header: 'HSN/SAC', value: (i) => i.hsn_code || '' },
    { header: 'GST Rate', value: (i) => i.gst_rate ?? '' },
  ];

  const exportAsCsv = () => exportCsv(exportBase, exportColumns, filtered);
  const exportAsExcel = () => exportExcel(exportBase, exportColumns, filtered);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Stock Items</h1>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={companyId}
              onChange={e => setCompanyId(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[160px]"
            >
              <option value="">All Companies</option>
              {companies.map(c => <option key={c.id} value={c.id}>{c.display_name || c.tally_company_name || `Company #${c.id}`}</option>)}
            </select>
          </div>
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search item name..."
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
              />
            </div>
          </div>
          <button
            onClick={load}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
          >
            Refresh
          </button>
          <ExportButtons onExportCsv={exportAsCsv} onExportExcel={exportAsExcel} disabled={loading || filtered.length === 0} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-3 py-2 border-b border-slate-100">
          <span className="text-[10px] text-slate-500 font-medium">{filtered.length} item(s)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Name</th>
                <th className="px-3 py-2.5 text-left font-semibold">Parent</th>
                <th className="px-3 py-2.5 text-left font-semibold">Category</th>
                <th className="px-3 py-2.5 text-left font-semibold">Unit</th>
                <th className="px-3 py-2.5 text-left font-semibold">HSN/SAC</th>
                <th className="px-3 py-2.5 text-right font-semibold">GST Rate</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : filtered.length === 0 ? (
                <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-400">No stock items found</td></tr>
              ) : filtered.map(i => (
                <tr key={i.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{i.name}</td>
                  <td className="px-3 py-2.5">{i.parent || '-'}</td>
                  <td className="px-3 py-2.5">{i.category || '-'}</td>
                  <td className="px-3 py-2.5">{i.base_unit || '-'}</td>
                  <td className="px-3 py-2.5 font-mono text-[10px]">{i.hsn_code || '-'}</td>
                  <td className="px-3 py-2.5 text-right">{i.gst_rate != null ? `${i.gst_rate}%` : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
