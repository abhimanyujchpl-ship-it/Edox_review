import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate } from "../../../lib/utils";
import { useSelectedBookId, useSelectedCompanyId } from "../lib/selection";

type DataBookRow = {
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

type DataBookResponse = {
  total: number;
  page: number;
  page_size: number;
  totals: {
    dr_amount: number;
    cr_amount: number;
  };
  items: DataBookRow[];
};

const PAGE_SIZES = [50, 100, 250, 500];
const VOUCHER_TYPES = [
  { value: "", label: "All Types" },
  { value: "sale", label: "Sales" },
  { value: "purchase", label: "Purchase" },
  { value: "payment", label: "Payment" },
  { value: "receipt", label: "Receipt" },
  { value: "journal", label: "Journal" },
  { value: "stock_journal", label: "Stock Journal" },
  { value: "contra", label: "Contra" },
  { value: "debit_note", label: "Debit Note" },
  { value: "credit_note", label: "Credit Note" },
  { value: "delivery_note", label: "Delivery Note" },
  { value: "receipt_note", label: "Receipt Note" },
  { value: "order", label: "Order" },
  { value: "proforma", label: "Proforma" }
];
export default function DataBookPage() {
  const selectedCompanyId = useSelectedCompanyId();
  const selectedBookId = useSelectedBookId();
  const [rows, setRows] = useState<DataBookRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totals, setTotals] = useState({ dr_amount: 0, cr_amount: 0 });
  const [loading, setLoading] = useState(true);
  const [filters, setFilters] = useState({
    search: "",
    account_search: "",
    voucher_type: "",
    date_from: "",
    date_to: ""
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function buildParams(nextPage: number, nextPageSize: number) {
    const params: Record<string, string | number> = {
      page: nextPage,
      page_size: nextPageSize
    };
    if (selectedCompanyId) params.company_id = selectedCompanyId;
    if (selectedBookId) params.entity_book_id = selectedBookId;
    if (filters.search) params.search = filters.search;
    if (filters.account_search) params.account_search = filters.account_search;
    if (filters.voucher_type) params.voucher_type = filters.voucher_type;
    if (filters.date_from) params.date_from = filters.date_from;
    if (filters.date_to) params.date_to = filters.date_to;
    return params;
  }

  async function load(nextPage = page, nextPageSize = pageSize) {
    if (!selectedCompanyId) {
      setRows([]);
      setTotal(0);
      setTotals({ dr_amount: 0, cr_amount: 0 });
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<DataBookResponse>("/reports/book-data", {
        params: buildParams(nextPage, nextPageSize)
      });
      setRows(response.data.items || []);
      setTotal(response.data.total || 0);
      setTotals(response.data.totals || { dr_amount: 0, cr_amount: 0 });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, selectedCompanyId, selectedBookId]);

  function applyFilters() {
    setPage(1);
    load(1, pageSize);
  }

  function clearFilters() {
    setFilters({ search: "", account_search: "", voucher_type: "", date_from: "", date_to: "" });
    setPage(1);
    setTimeout(() => load(1, pageSize), 0);
  }

  const pageDebitTotal = useMemo(
    () => rows.reduce((sum, row) => sum + (row.dr_amount || 0), 0),
    [rows]
  );
  const pageCreditTotal = useMemo(
    () => rows.reduce((sum, row) => sum + (row.cr_amount || 0), 0),
    [rows]
  );

  const exportColumns: ExportColumn<DataBookRow>[] = [
    { header: "Date", value: (row) => row.voucher_date || "" },
    { header: "Voucher No", value: (row) => row.voucher_number || "" },
    { header: "Type", value: (row) => row.voucher_type || "" },
    { header: "Account", value: (row) => row.account_name || "" },
    { header: "Account Group", value: (row) => row.account_group || "" },
    { header: "Dr Amount", value: (row) => row.dr_amount || 0 },
    { header: "Cr Amount", value: (row) => row.cr_amount || 0 },
    { header: "Party", value: (row) => row.party_name || "" },
    { header: "Reference", value: (row) => row.reference_number || "" },
    { header: "Narration", value: (row) => row.narration || "" }
  ];

  async function fetchAllRows(): Promise<DataBookRow[]> {
    const chunk = 500;
    let nextPage = 1;
    let finished = false;
    const allRows: DataBookRow[] = [];

    while (!finished) {
      const response = await api.get<DataBookResponse>("/reports/book-data", {
        params: buildParams(nextPage, chunk)
      });
      const items = response.data.items || [];
      const totalCount = response.data.total || 0;
      allRows.push(...items);
      if (items.length === 0 || allRows.length >= totalCount || nextPage > 10000) {
        finished = true;
      }
      nextPage += 1;
    }

    return allRows;
  }

  const exportBase = `books_data_${new Date().toISOString().slice(0, 10)}`;

  async function onExportCsv() {
    const allRows = await fetchAllRows();
    exportCsv(exportBase, exportColumns, allRows);
  }

  async function onExportExcel() {
    const allRows = await fetchAllRows();
    exportExcel(exportBase, exportColumns, allRows);
  }

  return (
    <div className="space-y-4 max-w-[1600px]">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Books Data</h1>
        <div className="text-right">
          <div className="text-xs text-slate-500">{total} line(s)</div>
          <div className="text-[10px] text-slate-400">
            Scope: Company {selectedCompanyId || "-"} / Book {selectedBookId || "All"}
          </div>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-2 items-end">
          <div className="relative min-w-[230px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
            <input
              value={filters.search}
              onChange={(event) => setFilters((prev) => ({ ...prev, search: event.target.value }))}
              placeholder="Voucher, party, narration, reference"
              className="h-9 w-full pl-8 pr-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Account</label>
            <input
              value={filters.account_search}
              onChange={(event) => setFilters((prev) => ({ ...prev, account_search: event.target.value }))}
              placeholder="Account name"
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500 min-w-[180px]"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Type</label>
            <select
              value={filters.voucher_type}
              onChange={(event) => setFilters((prev) => ({ ...prev, voucher_type: event.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              {VOUCHER_TYPES.map((voucherType) => (
                <option key={voucherType.value || "all"} value={voucherType.value}>
                  {voucherType.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={filters.date_from}
              onChange={(event) => setFilters((prev) => ({ ...prev, date_from: event.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={filters.date_to}
              onChange={(event) => setFilters((prev) => ({ ...prev, date_to: event.target.value }))}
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
          <ExportButtons
            onExportCsv={onExportCsv}
            onExportExcel={onExportExcel}
            disabled={loading || total === 0 || !selectedCompanyId}
          />
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Metric label="Page Dr" value={formatCurrency(pageDebitTotal)} />
        <Metric label="Page Cr" value={formatCurrency(pageCreditTotal)} />
        <Metric label="Filtered Totals (Dr / Cr)" value={`${formatCurrency(totals.dr_amount)} / ${formatCurrency(totals.cr_amount)}`} />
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
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-400">
                    Loading...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-3 py-6 text-center text-slate-400">
                    No ledger lines found
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.line_id} className="hover:bg-slate-50 transition-colors">
                    <td className="px-3 py-2.5">{row.voucher_date ? formatDate(row.voucher_date) : "-"}</td>
                    <td className="px-3 py-2.5 font-medium text-primary-700">{row.voucher_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5 font-medium text-slate-800">{row.account_name}</td>
                    <td className="px-3 py-2.5">{row.account_group || "-"}</td>
                    <td className="px-3 py-2.5 text-right">{row.dr_amount ? formatCurrency(row.dr_amount) : "-"}</td>
                    <td className="px-3 py-2.5 text-right">{row.cr_amount ? formatCurrency(row.cr_amount) : "-"}</td>
                    <td className="px-3 py-2.5">{row.party_name || "-"}</td>
                    <td className="px-3 py-2.5">{row.reference_number || "-"}</td>
                    <td className="px-3 py-2.5">{row.narration || "-"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="px-4 py-2.5 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <span>Page size</span>
            <select
              value={pageSize}
              onChange={(event) => {
                const nextPageSize = Number(event.target.value);
                setPageSize(nextPageSize);
                setPage(1);
              }}
              className="h-7 px-2 rounded border border-slate-200 bg-white"
            >
              {PAGE_SIZES.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500">
              Page {page} of {totalPages}
            </span>
            <button
              disabled={page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              className="p-1.5 rounded-lg border border-slate-200 hover:bg-white disabled:opacity-30 transition"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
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

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-white rounded-xl border border-slate-200 p-3 text-center">
      <p className="text-[10px] text-slate-500 font-medium">{label}</p>
      <p className="text-sm font-bold text-slate-800">{value}</p>
    </div>
  );
}

