import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatDate, formatCurrency } from '../lib/utils';
import { Search } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

export default function EWayBillReportPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ company_id: '', from_date: '', to_date: '' });
  const [companies, setCompanies] = useState<any[]>([]);

  useEffect(() => { api.get('/companies').then(r => setCompanies(r.data)); }, []);

  const buildParams = () => {
    const params: any = {};
    if (filters.company_id) params.company_id = filters.company_id;
    if (filters.from_date) params.from_date = filters.from_date;
    if (filters.to_date) params.to_date = filters.to_date;
    return params;
  };

  const load = () => {
    setLoading(true);
    api.get('/reports/ewaybill-status', { params: buildParams() })
      .then(r => setData(r.data.items || r.data))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const exportBase = `ewaybill_report_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Voucher No', value: (v) => v.voucher_number || '' },
    { header: 'Date', value: (v) => v.voucher_date || '' },
    { header: 'Party', value: (v) => v.party_name || '' },
    { header: 'Amount', value: (v) => v.amount ?? '' },
    { header: 'E-Way Bill No', value: (v) => v.eway_bill_number || '' },
    { header: 'Vehicle No', value: (v) => v.vehicle_number || '' },
    { header: 'Voucher Type', value: (v) => v.voucher_type || '' },
  ];

  const fetchAllForExport = async () => {
    const params: any = { page: 1, page_size: 100000, ...buildParams() };
    const r = await api.get('/reports/ewaybill-status', { params });
    return r.data?.items || [];
  };

  const exportAsCsv = async () => {
    const rows = await fetchAllForExport();
    exportCsv(exportBase, exportColumns, rows);
  };

  const exportAsExcel = async () => {
    const rows = await fetchAllForExport();
    exportExcel(exportBase, exportColumns, rows);
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-bold text-slate-900">e-Way Bill Report</h1>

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
                <th className="px-3 py-2.5 text-left font-semibold">Voucher No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Party</th>
                <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-3 py-2.5 text-left font-semibold">E-Way Bill No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Valid Till</th>
                <th className="px-3 py-2.5 text-left font-semibold">Mode</th>
                <th className="px-3 py-2.5 text-left font-semibold">Vehicle No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Distance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : data.length === 0 ? (
                <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-400">No e-Way Bill data found</td></tr>
              ) : data.map((v) => (
                <tr key={v.id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5 font-medium text-primary-600">{v.voucher_number}</td>
                  <td className="px-3 py-2.5">{formatDate(v.voucher_date)}</td>
                  <td className="px-3 py-2.5 max-w-[180px] truncate">{v.party_name || '-'}</td>
                  <td className="px-3 py-2.5 text-right font-medium">{formatCurrency(v.amount)}</td>
                  <td className="px-3 py-2.5 font-mono">{v.eway_bill_number || '-'}</td>
                  <td className="px-3 py-2.5">-</td>
                  <td className="px-3 py-2.5">-</td>
                  <td className="px-3 py-2.5">{v.vehicle_number || '-'}</td>
                  <td className="px-3 py-2.5">-</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
