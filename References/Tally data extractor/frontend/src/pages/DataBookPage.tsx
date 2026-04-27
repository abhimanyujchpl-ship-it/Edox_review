import { useEffect, useMemo, useState } from 'react';
import api from '../lib/api';
import { formatCurrency, formatDate } from '../lib/utils';
import { Search, ChevronLeft, ChevronRight } from 'lucide-react';
import ExportButtons from '../components/ExportButtons';
import { exportCsv, exportExcel, type ExportColumn } from '../lib/export';

type Row = {
  line_id: number;
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  party_name: string | null;
  narration: string | null;
  reference_number: string | null;
  account_name: string;
  account_group: string | null;
  dr_amount: number;
  cr_amount: number;
};

const PAGE_SIZES = [50, 100, 250, 500];
const VOUCHER_TYPES = ['', 'Sales', 'Purchase', 'Payment', 'Receipt', 'Journal', 'Contra', 'Debit Note', 'Credit Note'];

export default function DataBookPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [totals, setTotals] = useState({ dr_amount: 0, cr_amount: 0 });
  const [loading, setLoading] = useState(true);

  const [filters, setFilters] = useState({
    search: '',
    account_search: '',
    voucher_type: '',
    date_from: '',
    date_to: '',
  });

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const buildParams = (p: number, ps: number) => {
    const params: any = { page: p, page_size: ps };
    if (filters.search) params.search = filters.search;
    if (filters.account_search) params.account_search = filters.account_search;
    if (filters.voucher_type) params.voucher_type = filters.voucher_type;
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    return params;
  };

  const load = async (p = page, ps = pageSize) => {
    setLoading(true);
    try {
      const r = await api.get('/reports/book-data', { params: buildParams(p, ps) });
      setRows(r.data?.items || []);
      setTotal(r.data?.total || 0);
      setTotals(r.data?.totals || { dr_amount: 0, cr_amount: 0 });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize]);

  const applyFilters = () => {
    setPage(1);
    load(1, pageSize);
  };

  const clearFilters = () => {
    setFilters({ search: '', account_search: '', voucher_type: '', date_from: '', date_to: '' });
    setPage(1);
    setTimeout(() => load(1, pageSize), 0);
  };

  const pageDr = useMemo(() => rows.reduce((s, r) => s + (r.dr_amount || 0), 0), [rows]);
  const pageCr = useMemo(() => rows.reduce((s, r) => s + (r.cr_amount || 0), 0), [rows]);

  const exportColumns: ExportColumn<Row>[] = [
    { header: 'Date', value: (r) => r.voucher_date || '' },
    { header: 'Voucher No', value: (r) => r.voucher_number || '' },
    { header: 'Type', value: (r) => r.voucher_type || '' },
    { header: 'Account', value: (r) => r.account_name || '' },
    { header: 'Account Group', value: (r) => r.account_group || '' },
    { header: 'Dr Amount', value: (r) => r.dr_amount || 0 },
    { header: 'Cr Amount', value: (r) => r.cr_amount || 0 },
    { header: 'Party', value: (r) => r.party_name || '' },
    { header: 'Reference', value: (r) => r.reference_number || '' },
    { header: 'Narration', value: (r) => r.narration || '' },
  ];

  const fetchAllRows = async (): Promise<Row[]> => {
    const chunk = 500;
    let p = 1;
    let done = false;
    const all: Row[] = [];
    while (!done) {
      const r = await api.get('/reports/book-data', { params: buildParams(p, chunk) });
      const items: Row[] = r.data?.items || [];
      const totalCount: number = r.data?.total || 0;
      all.push(...items);
      if (all.length >= totalCount || items.length === 0) done = true;
      p += 1;
      if (p > 10000) done = true;
    }
    return all;
  };

  const exportBase = `books_data_${new Date().toISOString().slice(0, 10)}`;

  const onExportCsv = async () => {
    const all = await fetchAllRows();
    exportCsv(exportBase, exportColumns, all);
  };

  const onExportExcel = async () => {
    const all = await fetchAllRows();
    exportExcel(exportBase, exportColumns, all);
  };

  return (
    <div className="space-y-4 max-w-[1600px]">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Books Data</h1>
        <div className="text-xs text-slate-500">{total} line(s)</div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-2 items-end">
          <div className="relative min-w-[230px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
            <input
              value={filters.search}
              onChange={(e) => setFilters((f) => ({ ...f, search: e.target.value }))}
              placeholder="Voucher/party/narration/reference"
              className="h-9 w-full pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Account</label>
            <input
              value={filters.account_search}
              onChange={(e) => setFilters((f) => ({ ...f, account_search: e.target.value }))}
              placeholder="Account name"
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500 min-w-[180px]"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Type</label>
            <select
              value={filters.voucher_type}
              onChange={(e) => setFilters((f) => ({ ...f, voucher_type: e.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {VOUCHER_TYPES.map((v) => (
                <option key={v || 'all'} value={v}>{v || 'All Types'}</option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={filters.date_from}
              onChange={(e) => setFilters((f) => ({ ...f, date_from: e.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={filters.date_to}
              onChange={(e) => setFilters((f) => ({ ...f, date_to: e.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <button
            onClick={applyFilters}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition"
          >
            Apply
          </button>

          <button
            onClick={clearFilters}
            className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition"
          >
            Clear
          </button>

          <ExportButtons onExportCsv={onExportCsv} onExportExcel={onExportExcel} disabled={loading || total === 0} />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
          <p className="text-[10px] text-slate-500 font-medium">Page Dr</p>
          <p className="text-sm font-bold text-slate-800">{formatCurrency(pageDr)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
          <p className="text-[10px] text-slate-500 font-medium">Page Cr</p>
          <p className="text-sm font-bold text-slate-800">{formatCurrency(pageCr)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
          <p className="text-[10px] text-slate-500 font-medium">Filtered Totals (Dr / Cr)</p>
          <p className="text-sm font-bold text-slate-800">{formatCurrency(totals.dr_amount)} / {formatCurrency(totals.cr_amount)}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Account</th>
                <th className="px-3 py-2.5 text-left font-semibold">Account Group</th>
                <th className="px-3 py-2.5 text-right font-semibold">Dr Amount</th>
                <th className="px-3 py-2.5 text-right font-semibold">Cr Amount</th>
                <th className="px-3 py-2.5 text-left font-semibold">Party</th>
                <th className="px-3 py-2.5 text-left font-semibold">Reference</th>
                <th className="px-3 py-2.5 text-left font-semibold">Narration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-400">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={10} className="px-3 py-6 text-center text-slate-400">No ledger lines found</td></tr>
              ) : rows.map((r) => (
                <tr key={r.line_id} className="hover:bg-slate-50 transition-colors">
                  <td className="px-3 py-2.5">{r.voucher_date ? formatDate(r.voucher_date) : '-'}</td>
                  <td className="px-3 py-2.5 font-medium text-primary-700">{r.voucher_number || '-'}</td>
                  <td className="px-3 py-2.5">{r.voucher_type || '-'}</td>
                  <td className="px-3 py-2.5 font-medium text-slate-800">{r.account_name}</td>
                  <td className="px-3 py-2.5">{r.account_group || '-'}</td>
                  <td className="px-3 py-2.5 text-right">{r.dr_amount ? formatCurrency(r.dr_amount) : '-'}</td>
                  <td className="px-3 py-2.5 text-right">{r.cr_amount ? formatCurrency(r.cr_amount) : '-'}</td>
                  <td className="px-3 py-2.5">{r.party_name || '-'}</td>
                  <td className="px-3 py-2.5">{r.reference_number || '-'}</td>
                  <td className="px-3 py-2.5">{r.narration || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Page size</span>
            <select
              value={pageSize}
              onChange={(e) => { const next = Number(e.target.value); setPageSize(next); setPage(1); }}
              className="h-7 px-2 rounded border border-slate-200 bg-white"
            >
              {PAGE_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">Page {page} of {totalPages}</span>
            <button
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-lg border border-slate-200 hover:bg-white disabled:opacity-30 transition"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-lg border border-slate-200 hover:bg-white disabled:opacity-30 transition"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
