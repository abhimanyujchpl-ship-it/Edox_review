import { useEffect, useState } from 'react';
import api from '../lib/api';
import { formatDate } from '../lib/utils';
import { Search } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

export default function EInvoiceReportPage() {
  const [data, setData] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({ company_id: '', from_date: '', to_date: '', status: '' });
  const [companies, setCompanies] = useState<any[]>([]);

  useEffect(() => { api.get('/companies').then(r => setCompanies(r.data)); }, []);

  const buildParams = () => {
    const params: any = {};
    if (filters.company_id) params.company_id = filters.company_id;
    if (filters.from_date) params.from_date = filters.from_date;
    if (filters.to_date) params.to_date = filters.to_date;
    if (filters.status) params.status = filters.status;
    return params;
  };

  const load = () => {
    setLoading(true);
    api.get('/reports/einvoice-status', { params: buildParams() })
      .then(r => setData(r.data.items || r.data))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const counts = data.reduce((acc: Record<string, number>, v) => {
    const s = v.irn ? 'has_irn' : 'no_irn';
    acc[s] = (acc[s] || 0) + 1;
    return acc;
  }, {});

  const exportBase = `einvoice_status_${new Date().toISOString().slice(0, 10)}`;
  const exportColumns: ExportColumn<any>[] = [
    { header: 'Voucher No', value: (v) => v.voucher_number || '' },
    { header: 'Date', value: (v) => v.voucher_date || '' },
    { header: 'Party', value: (v) => v.party_name || '' },
    { header: 'Type', value: (v) => v.voucher_type || '' },
    { header: 'IRN', value: (v) => v.irn || '' },
    { header: 'Status', value: (v) => (v.irn ? 'Generated' : 'Pending') },
    { header: 'Ack No', value: (v) => v.irn_ack_number || '' },
  ];

  const fetchAllForExport = async () => {
    const params: any = { page: 1, page_size: 100000, ...buildParams() };
    const r = await api.get('/reports/einvoice-status', { params });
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
      <h1 className="text-xl font-bold text-slate-900">e-Invoice Status Report</h1>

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
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Status</label>
            <select
              value={filters.status}
              onChange={e => setFilters({ ...filters, status: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[120px]"
            >
              <option value="">All</option>
              <option value="generated">Generated</option>
              <option value="pending">Pending</option>
              <option value="cancelled">Cancelled</option>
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

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {[
          { label: 'Total', count: data.length, cls: 'bg-primary-50 text-primary-700' },
          { label: 'With IRN', count: counts['has_irn'] || 0, cls: 'bg-green-50 text-green-700' },
          { label: 'Without IRN', count: counts['no_irn'] || 0, cls: 'bg-amber-50 text-amber-700' },
        ].map(c => (
          <div key={c.label} className={`rounded-xl border border-slate-200 p-3 text-center ${c.cls}`}>
            <p className="text-2xl font-bold">{c.count}</p>
            <p className="text-[10px] font-medium mt-0.5">{c.label}</p>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Party</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">IRN</th>
                <th className="px-3 py-2.5 text-left font-semibold">Status</th>
                <th className="px-3 py-2.5 text-left font-semibold">Ack No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Ack Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : data.length === 0 ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-400">No e-Invoice data found</td></tr>
              ) : data.map((v) => {
                const hasIrn = !!v.irn;
                return (
                  <tr key={v.id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 py-2.5 font-medium text-primary-600">{v.voucher_number}</td>
                    <td className="px-3 py-2.5">{formatDate(v.voucher_date)}</td>
                    <td className="px-3 py-2.5 max-w-[180px] truncate">{v.party_name || '-'}</td>
                    <td className="px-3 py-2.5">{v.voucher_type}</td>
                    <td className="px-3 py-2.5 max-w-[200px] truncate font-mono text-[10px]">{v.irn || '-'}</td>
                    <td className="px-3 py-2.5">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${hasIrn ? 'bg-green-50 text-green-700' : 'bg-slate-100 text-slate-500'}`}>
                        {hasIrn ? 'Generated' : 'Pending'}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 font-mono text-[10px]">{v.irn_ack_number || '-'}</td>
                    <td className="px-3 py-2.5">-</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
