import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, RefreshCw, ExternalLink } from 'lucide-react';
import api from '../lib/api';
import { formatDate } from '../lib/utils';

interface LedgerRegisterItem {
  line_id: number;
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  party_name: string | null;
  narration: string | null;
  particulars: string;
  dr_amount: number;
  cr_amount: number;
  running_balance: number;
  running_side: 'Dr' | 'Cr';
}

interface LedgerRegisterResponse {
  ledger: {
    id: number;
    name: string;
    parent: string | null;
    primary_group: string | null;
    opening_balance: number;
    closing_balance_master: number;
  };
  filters: {
    company_id: number;
    date_from: string | null;
    date_to: string | null;
    page: number;
    page_size: number;
  };
  total_entries: number;
  totals: {
    dr_amount: number;
    cr_amount: number;
    net_movement: number;
    opening_for_range: number;
    closing_for_range: number;
  };
  items: LedgerRegisterItem[];
}

const fmt = (n: number) =>
  new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0);

export default function LedgerRegisterPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const [searchParams] = useSearchParams();

  const [data, setData] = useState<LedgerRegisterResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize] = useState(200);
  const [dateFrom, setDateFrom] = useState(searchParams.get('date_from') || '');
  const [dateTo, setDateTo] = useState(searchParams.get('date_to') || '');

  const ledgerId = Number(id || 0);
  const companyId = Number(searchParams.get('company_id') || 0);

  const totalEntries = data?.total_entries || 0;
  const totalPages = Math.max(1, Math.ceil(totalEntries / pageSize));
  const canLoad = Number.isInteger(ledgerId) && ledgerId > 0 && Number.isInteger(companyId) && companyId > 0;

  const title = useMemo(() => {
    if (!data?.ledger) return 'Ledger Register';
    return `Ledger Register - ${data.ledger.name}`;
  }, [data]);

  const load = async (nextPage = page) => {
    if (!canLoad) {
      setError('Invalid ledger or company context. Please open this page from Financial Mapping.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const params: Record<string, unknown> = {
        company_id: companyId,
        page: nextPage,
        page_size: pageSize,
      };
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
      const r = await api.get(`/reports/ledgers/${ledgerId}/register`, { params });
      setData(r.data as LedgerRegisterResponse);
      setPage(nextPage);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || 'Failed to load ledger register.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledgerId, companyId]);

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-4 md:px-6 md:py-6">
      <div className="max-w-[1400px] mx-auto space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button
              onClick={() => navigate(-1)}
              className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 flex items-center gap-1 text-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back
            </button>
            <h1 className="text-lg md:text-xl font-bold text-slate-900">{title}</h1>
          </div>
          <div className="text-xs text-slate-500">
            {data?.ledger?.primary_group ? `Group: ${data.ledger.primary_group}` : ''}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-end gap-3">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
            />
          </div>
          <button
            onClick={() => load(1)}
            disabled={loading}
            className="h-9 px-4 rounded-lg bg-teal-600 text-white text-xs font-medium hover:bg-teal-700 disabled:opacity-50"
          >
            Apply
          </button>
          <button
            onClick={() => { setDateFrom(''); setDateTo(''); setTimeout(() => load(1), 0); }}
            disabled={loading}
            className="h-9 px-4 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Clear
          </button>
          <button
            onClick={() => load(page)}
            disabled={loading}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {data && (
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-[10px] font-semibold text-slate-500 uppercase">Opening</p>
              <p className="text-sm font-bold text-slate-800">{fmt(data.totals.opening_for_range)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-[10px] font-semibold text-slate-500 uppercase">Total Dr</p>
              <p className="text-sm font-bold text-emerald-700">{fmt(data.totals.dr_amount)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-[10px] font-semibold text-slate-500 uppercase">Total Cr</p>
              <p className="text-sm font-bold text-rose-700">{fmt(data.totals.cr_amount)}</p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3">
              <p className="text-[10px] font-semibold text-slate-500 uppercase">Closing</p>
              <p className="text-sm font-bold text-slate-800">
                {fmt(Math.abs(data.totals.closing_for_range))} {data.totals.closing_for_range >= 0 ? 'Dr' : 'Cr'}
              </p>
            </div>
          </div>
        )}

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="py-16 flex items-center justify-center text-sm text-slate-500 gap-2">
              <RefreshCw className="w-4 h-4 animate-spin" />
              Loading register...
            </div>
          ) : error ? (
            <div className="py-16 text-center text-sm text-red-600">{error}</div>
          ) : !data || data.items.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">No ledger entries found.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
                  <tr>
                    <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Voucher</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Type</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Particulars</th>
                    <th className="px-3 py-2.5 text-left font-semibold">Narration</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Dr</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Cr</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((item) => (
                    <tr key={item.line_id} className="hover:bg-slate-50/80">
                      <td className="px-3 py-2.5 whitespace-nowrap">{formatDate(item.voucher_date)}</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <a
                          href={`/vouchers/${item.voucher_id}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-indigo-700 font-medium hover:underline"
                        >
                          {item.voucher_number || `#${item.voucher_id}`}
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">{item.voucher_type || '-'}</td>
                      <td className="px-3 py-2.5 min-w-[220px]">{item.particulars || item.party_name || '-'}</td>
                      <td className="px-3 py-2.5 max-w-[320px] truncate text-slate-500">{item.narration || '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{item.dr_amount ? fmt(item.dr_amount) : '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums text-rose-700">{item.cr_amount ? fmt(item.cr_amount) : '-'}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums font-semibold text-slate-800 whitespace-nowrap">
                        {fmt(Math.abs(item.running_balance))} {item.running_side}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between">
            <span className="text-[11px] text-slate-500">Entries: {totalEntries} | Page {page} of {totalPages}</span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => load(page - 1)}
                disabled={loading || page <= 1}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-white disabled:opacity-40"
              >
                Prev
              </button>
              <button
                onClick={() => load(page + 1)}
                disabled={loading || page >= totalPages}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-white disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

