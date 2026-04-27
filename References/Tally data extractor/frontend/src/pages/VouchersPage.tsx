import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import api from '../lib/api';
import { formatCurrency, formatDate } from '../lib/utils';
import { Search, ChevronLeft, ChevronRight, FileText } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

interface Voucher {
  id: number;
  voucher_number: string | null;
  voucher_type: string;
  voucher_date: string;
  party_name: string | null;
  amount: number | null;
  irn: string | null;
  eway_bill_number: string | null;
  narration: string | null;
}

const VOUCHER_TYPES = ['Sales', 'Purchase', 'Payment', 'Receipt', 'Journal', 'Contra', 'Debit Note', 'Credit Note'];

export default function VouchersPage() {
  const [sp, setSp] = useSearchParams();
  const navigate = useNavigate();
  const [data, setData] = useState<{ items: Voucher[]; total: number }>({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);

  const page = parseInt(sp.get('page') || '1');
  const type = sp.get('type') || '';
  const search = sp.get('search') || '';
  const dateFrom = sp.get('from') || '';
  const dateTo = sp.get('to') || '';

  const buildFilters = () => {
    const params: any = {};
    if (type) params.voucher_type = type;
    if (search) params.search = search;
    if (dateFrom) params.date_from = dateFrom;
    if (dateTo) params.date_to = dateTo;
    return params;
  };

  useEffect(() => {
    const fetchData = () => {
      setLoading(true);
      const params: any = { page, page_size: 30, ...buildFilters() };
      api.get('/reports/vouchers', { params }).then(r => setData(r.data)).finally(() => setLoading(false));
    };
    fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, type, search, dateFrom, dateTo]);

  const updateParam = (key: string, val: string) => {
    const next = new URLSearchParams(sp);
    if (val) next.set(key, val); else next.delete(key);
    if (key !== 'page') next.set('page', '1');
    setSp(next);
  };

  const totalPages = Math.ceil(data.total / 30);
  const title = type ? `${type} Register` : 'Day Book - All Vouchers';
  const exportBase = `${type ? `${type.toLowerCase().replace(/\s+/g, '_')}_register` : 'day_book'}_${new Date().toISOString().slice(0, 10)}`;

  const exportColumns: ExportColumn<Voucher>[] = [
    { header: 'Voucher ID', value: (v) => v.id },
    { header: 'Date', value: (v) => v.voucher_date || '' },
    { header: 'Voucher No', value: (v) => v.voucher_number || '' },
    { header: 'Type', value: (v) => v.voucher_type || '' },
    { header: 'Party', value: (v) => v.party_name || '' },
    { header: 'Amount', value: (v) => v.amount ?? '' },
    { header: 'IRN', value: (v) => v.irn || '' },
    { header: 'E-Way Bill', value: (v) => v.eway_bill_number || '' },
    { header: 'Narration', value: (v) => v.narration || '' },
  ];

  const fetchAllForExport = async (): Promise<Voucher[]> => {
    const params: any = { page: 1, page_size: 100000, ...buildFilters() };
    const r = await api.get('/reports/vouchers', { params });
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

  const typeColor: Record<string, string> = {
    Sales: 'bg-emerald-50 text-emerald-700', Purchase: 'bg-violet-50 text-violet-700',
    Payment: 'bg-red-50 text-red-700', Receipt: 'bg-blue-50 text-blue-700',
    Journal: 'bg-amber-50 text-amber-700', Contra: 'bg-slate-100 text-slate-600',
    'Debit Note': 'bg-orange-50 text-orange-700', 'Credit Note': 'bg-pink-50 text-pink-700',
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">{title}</h1>
        <span className="text-xs text-slate-500">{data.total} records</span>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => updateParam('search', e.target.value)}
              placeholder="Search party, number, narration..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <select
            value={type}
            onChange={e => updateParam('type', e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
          >
            <option value="">All Types</option>
            {VOUCHER_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={e => updateParam('from', e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <input
            type="date"
            value={dateTo}
            onChange={e => updateParam('to', e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
          <ExportButtons onExportCsv={exportAsCsv} onExportExcel={exportAsExcel} disabled={loading} />
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200">
                <th className="text-left py-2.5 px-3 font-semibold text-slate-600">Date</th>
                <th className="text-left py-2.5 px-3 font-semibold text-slate-600">Voucher No.</th>
                <th className="text-left py-2.5 px-3 font-semibold text-slate-600">Type</th>
                <th className="text-left py-2.5 px-3 font-semibold text-slate-600">Party</th>
                <th className="text-right py-2.5 px-3 font-semibold text-slate-600">Amount</th>
                <th className="text-center py-2.5 px-3 font-semibold text-slate-600">IRN</th>
                <th className="text-center py-2.5 px-3 font-semibold text-slate-600">e-Way</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="text-center py-12 text-slate-400">Loading...</td></tr>
              ) : data.items.length === 0 ? (
                <tr><td colSpan={8} className="text-center py-12 text-slate-400">No vouchers found</td></tr>
              ) : data.items.map((v) => (
                <tr
                  key={v.id}
                  className="border-b border-slate-50 hover:bg-slate-50/60 cursor-pointer transition-colors"
                  onClick={() => navigate(`/vouchers/${v.id}`)}
                >
                  <td className="py-2.5 px-3 text-slate-600 whitespace-nowrap">{formatDate(v.voucher_date)}</td>
                  <td className="py-2.5 px-3 font-medium text-slate-800">{v.voucher_number || '-'}</td>
                  <td className="py-2.5 px-3">
                    <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${typeColor[v.voucher_type] || 'bg-slate-100 text-slate-600'}`}>
                      {v.voucher_type}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-slate-700 max-w-[200px] truncate">{v.party_name || '-'}</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-slate-800">{formatCurrency(v.amount)}</td>
                  <td className="py-2.5 px-3 text-center">
                    {v.irn ? <span className="text-success text-[10px] font-bold">YES</span> : <span className="text-slate-300">-</span>}
                  </td>
                  <td className="py-2.5 px-3 text-center">
                    {v.eway_bill_number ? <span className="text-success text-[10px] font-bold">YES</span> : <span className="text-slate-300">-</span>}
                  </td>
                  <td className="py-1 px-2"><FileText className="w-3 h-3 text-slate-300" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-100 bg-slate-50/50">
            <span className="text-[11px] text-slate-500">Page {page} of {totalPages}</span>
            <div className="flex gap-1">
              <button
                disabled={page <= 1}
                onClick={() => updateParam('page', String(page - 1))}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-white disabled:opacity-30 transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button
                disabled={page >= totalPages}
                onClick={() => updateParam('page', String(page + 1))}
                className="p-1.5 rounded-lg border border-slate-200 hover:bg-white disabled:opacity-30 transition"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
