import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatCurrency } from '../lib/utils';
import { Search } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

export default function TaxSummaryPage() {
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
    api.get('/reports/tax-summary', { params }).then(r => setData(r.data)).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totals = data.reduce((acc, r) => ({
    taxable: acc.taxable + (r.total_taxable || 0),
    total: acc.total + (r.total_tax || 0),
    count: acc.count + (r.count || 0),
  }), { taxable: 0, total: 0, count: 0 });

  const exportBase = `tax_summary_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Tax Type', value: (r) => r.tax_type || '' },
    { header: 'Tax Rate', value: (r) => r.tax_rate ?? 0 },
    { header: 'Taxable Amount', value: (r) => r.total_taxable ?? 0 },
    { header: 'Tax Amount', value: (r) => r.total_tax ?? 0 },
    { header: 'Count', value: (r) => r.count ?? 0 },
  ];

  const exportRows = [...data, {
    tax_type: 'TOTAL',
    tax_rate: '',
    total_taxable: totals.taxable,
    total_tax: totals.total,
    count: totals.count,
  }];

  const exportAsCsv = () => exportCsv(exportBase, exportColumns, exportRows);
  const exportAsExcel = () => exportExcel(exportBase, exportColumns, exportRows);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">Tax Summary (GST)</h1>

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

      <div className="grid grid-cols-3 gap-3">
        {[
          { label: 'Total Taxable', value: totals.taxable },
          { label: 'Total Tax', value: totals.total },
          { label: 'Entries', value: totals.count },
        ].map(k => (
          <div key={k.label} className="bg-white rounded-xl border border-slate-200 p-3 text-center">
            <p className="text-[10px] text-slate-400 font-medium">{k.label}</p>
            <p className="text-sm font-bold text-slate-800 mt-0.5">{typeof k.value === 'number' && k.label !== 'Entries' ? formatCurrency(k.value) : k.value}</p>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Tax Type</th>
                <th className="px-3 py-2.5 text-right font-semibold">Tax Rate</th>
                <th className="px-3 py-2.5 text-right font-semibold">Taxable Amt</th>
                <th className="px-3 py-2.5 text-right font-semibold">Tax Amt</th>
                <th className="px-3 py-2.5 text-right font-semibold">Count</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : data.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-slate-400">No tax data found</td></tr>
              ) : data.map((r, i) => (
                <tr key={i} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-slate-800">{r.tax_type}</td>
                  <td className="px-3 py-2.5 text-right">{r.tax_rate}%</td>
                  <td className="px-3 py-2.5 text-right">{formatCurrency(r.total_taxable)}</td>
                  <td className="px-3 py-2.5 text-right font-semibold text-slate-800">{formatCurrency(r.total_tax)}</td>
                  <td className="px-3 py-2.5 text-right">{r.count}</td>
                </tr>
              ))}
              {data.length > 0 && (
                <tr className="bg-primary-50 font-bold">
                  <td className="px-3 py-2.5 text-primary-800" colSpan={2}>TOTAL</td>
                  <td className="px-3 py-2.5 text-right text-primary-800">{formatCurrency(totals.taxable)}</td>
                  <td className="px-3 py-2.5 text-right text-primary-800">{formatCurrency(totals.total)}</td>
                  <td className="px-3 py-2.5 text-right text-primary-800">{totals.count}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
