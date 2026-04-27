import { useEffect, useMemo, useState } from "react";
import { Filter, RefreshCw, Search } from "lucide-react";
import { useNavigate } from "react-router-dom";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatDate, formatNumber } from "../../../lib/utils";

type RegisterType =
  | "sale"
  | "purchase"
  | "debit_note"
  | "credit_note"
  | "payment"
  | "receipt"
  | "contra"
  | "journal"
  | "stock_journal";

type RegisterRow = {
  voucher_id: number;
  voucher_date: string | null;
  voucher_number: string | null;
  voucher_type: string | null;
  party_name: string | null;
  party_gstin: string | null;
  place_of_supply: string | null;
  reference_number: string | null;
  narration: string | null;
  taxable_amount: number;
  cgst_amount: number;
  sgst_amount: number;
  igst_amount: number;
  cess_amount: number;
  total_tax_amount: number;
  debit_amount: number;
  credit_amount: number;
  total_amount: number;
  ledger_accounts: string | null;
  irn: string | null;
  eway_bill_number: string | null;
};

type RegistersResponse = {
  meta: {
    company_id: number;
    register_type: RegisterType;
    register_label: string;
    mapped_voucher_types: string[];
    date_from: string | null;
    date_to: string | null;
  };
  total: number;
  page: number;
  page_size: number;
  totals: {
    taxable_amount: number;
    cgst_amount: number;
    sgst_amount: number;
    igst_amount: number;
    cess_amount: number;
    total_tax_amount: number;
    debit_amount: number;
    credit_amount: number;
    total_amount: number;
  };
  items: RegisterRow[];
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const PAGE_SIZES = [50, 100, 250, 500];
const TAX_REGISTERS = new Set<RegisterType>(["sale", "purchase", "debit_note", "credit_note"]);

const REGISTER_BLOCKS: Array<{ key: RegisterType; title: string; hint: string }> = [
  { key: "sale", title: "Sales Register", hint: "Invoices and sale vouchers" },
  { key: "purchase", title: "Purchase Register", hint: "Vendor bills and purchases" },
  { key: "debit_note", title: "Debit Note Register", hint: "Purchase return / debit notes" },
  { key: "credit_note", title: "Credit Note Register", hint: "Sales return / credit notes" },
  { key: "payment", title: "Payment Register", hint: "Cash and bank payments" },
  { key: "receipt", title: "Receipt Register", hint: "Cash and bank receipts" },
  { key: "contra", title: "Contra Register", hint: "Cash-bank transfer entries" },
  { key: "journal", title: "Journal Register", hint: "Adjustment journal entries" },
  { key: "stock_journal", title: "Stock Journal Register", hint: "Stock transfer/consumption" },
];

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function fyStartIso(): string {
  const now = new Date();
  const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-04-01`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function RegistersPage() {
  const navigate = useNavigate();
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(() => getStoredCompanyId());
  const [registerType, setRegisterType] = useState<RegisterType>("sale");
  const [filters, setFilters] = useState({
    date_from: fyStartIso(),
    date_to: todayIso(),
    search: "",
  });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<RegisterRow[]>([]);
  const [total, setTotal] = useState(0);
  const [meta, setMeta] = useState<RegistersResponse["meta"] | null>(null);
  const [totals, setTotals] = useState<RegistersResponse["totals"]>({
    taxable_amount: 0,
    cgst_amount: 0,
    sgst_amount: 0,
    igst_amount: 0,
    cess_amount: 0,
    total_tax_amount: 0,
    debit_amount: 0,
    credit_amount: 0,
    total_amount: 0,
  });
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const isTaxRegister = TAX_REGISTERS.has(registerType);

  function openVoucher(voucherId: number) {
    const params = new URLSearchParams();
    params.set("open_voucher", String(voucherId));
    if (filters.date_from) params.set("from", filters.date_from);
    if (filters.date_to) params.set("to", filters.date_to);
    const returnTo = "/registers";
    params.set("return_to", returnTo);
    navigate(`/day-book?${params.toString()}`);
  }

  useEffect(() => {
    const syncFromStorage = () => setSelectedCompanyId(getStoredCompanyId());
    const onSelectedCompanyChange = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && typeof payload.companyId === "number") {
        setSelectedCompanyId(payload.companyId);
        return;
      }
      if (payload && payload.companyId === null) {
        setSelectedCompanyId(null);
        return;
      }
      syncFromStorage();
    };

    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
    };
  }, []);

  async function load(nextPage = page, nextPageSize = pageSize) {
    const companyId = selectedCompanyId;
    if (!companyId) {
      setRows([]);
      setMeta(null);
      setTotal(0);
      setTotals({
        taxable_amount: 0,
        cgst_amount: 0,
        sgst_amount: 0,
        igst_amount: 0,
        cess_amount: 0,
        total_tax_amount: 0,
        debit_amount: 0,
        credit_amount: 0,
        total_amount: 0,
      });
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<RegistersResponse>("/reports/registers", {
        params: {
          company_id: companyId,
          register_type: registerType,
          date_from: filters.date_from || undefined,
          date_to: filters.date_to || undefined,
          search: filters.search || undefined,
          page: nextPage,
          page_size: nextPageSize,
        },
      });
      setRows(response.data.items || []);
      setMeta(response.data.meta || null);
      setTotal(response.data.total || 0);
      setTotals(
        response.data.totals || {
          taxable_amount: 0,
          cgst_amount: 0,
          sgst_amount: 0,
          igst_amount: 0,
          cess_amount: 0,
          total_tax_amount: 0,
          debit_amount: 0,
          credit_amount: 0,
          total_amount: 0,
        }
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setPage(1);
    load(1, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [registerType, selectedCompanyId]);

  useEffect(() => {
    load(page, pageSize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize]);

  function runReport() {
    setPage(1);
    load(1, pageSize);
  }

  const exportColumns = useMemo<ExportColumn<RegisterRow>[]>(() => {
    const columns: ExportColumn<RegisterRow>[] = [
      { header: "Date", value: (row) => row.voucher_date || "" },
      { header: "Voucher No", value: (row) => row.voucher_number || "" },
      { header: "Voucher Type", value: (row) => row.voucher_type || "" },
      { header: "Party", value: (row) => row.party_name || "" },
    ];
    if (isTaxRegister) {
      columns.push(
        { header: "GSTIN", value: (row) => row.party_gstin || "" },
        { header: "Place Of Supply", value: (row) => row.place_of_supply || "" },
        { header: "Taxable Amount", value: (row) => row.taxable_amount },
        { header: "CGST", value: (row) => row.cgst_amount },
        { header: "SGST", value: (row) => row.sgst_amount },
        { header: "IGST", value: (row) => row.igst_amount },
        { header: "CESS", value: (row) => row.cess_amount },
        { header: "Total Tax", value: (row) => row.total_tax_amount }
      );
    } else {
      columns.push(
        { header: "Debit", value: (row) => row.debit_amount },
        { header: "Credit", value: (row) => row.credit_amount }
      );
    }
    columns.push(
      { header: "Amount", value: (row) => row.total_amount },
      { header: "Ledger Accounts", value: (row) => row.ledger_accounts || "" },
      { header: "Reference", value: (row) => row.reference_number || "" },
      { header: "Narration", value: (row) => row.narration || "" }
    );
    return columns;
  }, [isTaxRegister]);

  async function fetchAllRows(): Promise<RegisterRow[]> {
    const companyId = selectedCompanyId;
    if (!companyId) return [];
    let nextPage = 1;
    const chunk = 500;
    const out: RegisterRow[] = [];
    while (true) {
      const response = await api.get<RegistersResponse>("/reports/registers", {
        params: {
          company_id: companyId,
          register_type: registerType,
          date_from: filters.date_from || undefined,
          date_to: filters.date_to || undefined,
          search: filters.search || undefined,
          page: nextPage,
          page_size: chunk,
        },
      });
      const batch = response.data.items || [];
      out.push(...batch);
      if (batch.length === 0 || out.length >= (response.data.total || 0)) break;
      nextPage += 1;
      if (nextPage > 10000) break;
    }
    return out;
  }

  const exportBase = useMemo(
    () => `register_${registerType}_${new Date().toISOString().slice(0, 10)}`,
    [registerType]
  );

  async function onExportCsv() {
    const allRows = await fetchAllRows();
    exportCsv(exportBase, exportColumns, allRows);
  }

  async function onExportExcel() {
    const allRows = await fetchAllRows();
    exportExcel(exportBase, exportColumns, allRows);
  }

  return (
    <div className="space-y-4 max-w-[1800px]">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Registers</h1>
        <div className="text-xs text-slate-500">{formatNumber(total)} row(s)</div>
      </div>

      {!selectedCompanyId ? (
        <div className="bg-white rounded-xl border border-slate-200 p-4 text-sm text-amber-700">
          Select a company from the top bar to load registers.
        </div>
      ) : null}

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2">
        {REGISTER_BLOCKS.map((block) => {
          const active = block.key === registerType;
          return (
            <button
              key={block.key}
              onClick={() => setRegisterType(block.key)}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                active
                  ? "border-primary-600 bg-primary-50"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <div className={`text-xs font-semibold ${active ? "text-primary-700" : "text-slate-800"}`}>{block.title}</div>
              <div className="text-[10px] text-slate-500 mt-1">{block.hint}</div>
            </button>
          );
        })}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-3">
        <div className="flex flex-wrap gap-2 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={filters.date_from}
              onChange={(event) => setFilters((prev) => ({ ...prev, date_from: event.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={filters.date_to}
              onChange={(event) => setFilters((prev) => ({ ...prev, date_to: event.target.value }))}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div className="relative min-w-[260px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
            <input
              value={filters.search}
              onChange={(event) => setFilters((prev) => ({ ...prev, search: event.target.value }))}
              placeholder="Voucher no, party, reference, narration"
              className="h-9 w-full pl-8 pr-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <button
            onClick={runReport}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
          >
            <Filter className="w-3.5 h-3.5" />
            Run
          </button>
          <button
            onClick={() => load(page, pageSize)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <ExportButtons onExportCsv={onExportCsv} onExportExcel={onExportExcel} disabled={loading || rows.length === 0} />
        </div>
        {meta?.mapped_voucher_types?.length ? (
          <div className="mt-2 text-[11px] text-slate-500">
            Mapped voucher types: {meta.mapped_voucher_types.join(", ")}
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {isTaxRegister ? (
          <>
            <Metric label="Taxable Value" value={formatCurrency(totals.taxable_amount)} />
            <Metric label="Total Tax" value={formatCurrency(totals.total_tax_amount)} />
            <Metric label="Register Amount" value={formatCurrency(totals.total_amount)} />
            <Metric label="Rows" value={formatNumber(total)} />
          </>
        ) : (
          <>
            <Metric label="Debit" value={formatCurrency(totals.debit_amount)} />
            <Metric label="Credit" value={formatCurrency(totals.credit_amount)} />
            <Metric label="Register Amount" value={formatCurrency(totals.total_amount)} />
            <Metric label="Rows" value={formatNumber(total)} />
          </>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                <th className="px-3 py-2.5 text-left font-semibold">Date</th>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher No</th>
                <th className="px-3 py-2.5 text-left font-semibold">Voucher Type</th>
                <th className="px-3 py-2.5 text-left font-semibold">Party</th>
                {isTaxRegister ? (
                  <>
                    <th className="px-3 py-2.5 text-left font-semibold">GSTIN</th>
                    <th className="px-3 py-2.5 text-left font-semibold">POS</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Taxable</th>
                    <th className="px-3 py-2.5 text-right font-semibold">CGST</th>
                    <th className="px-3 py-2.5 text-right font-semibold">SGST</th>
                    <th className="px-3 py-2.5 text-right font-semibold">IGST</th>
                    <th className="px-3 py-2.5 text-right font-semibold">CESS</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Tax Total</th>
                  </>
                ) : (
                  <>
                    <th className="px-3 py-2.5 text-right font-semibold">Debit</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Credit</th>
                  </>
                )}
                <th className="px-3 py-2.5 text-right font-semibold">Amount</th>
                <th className="px-3 py-2.5 text-left font-semibold">Ledger Accounts</th>
                <th className="px-3 py-2.5 text-left font-semibold">Narration</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={isTaxRegister ? 16 : 12} className="px-3 py-8 text-center text-slate-400">
                    Loading register...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={isTaxRegister ? 16 : 12} className="px-3 py-8 text-center text-slate-400">
                    No rows found for this register and filter.
                  </td>
                </tr>
              ) : (
                rows.map((row) => (
                  <tr key={row.voucher_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2.5">{formatDate(row.voucher_date)}</td>
                    <td className="px-3 py-2.5">
                      {row.voucher_number ? (
                        <button
                          type="button"
                          onClick={() => openVoucher(row.voucher_id)}
                          className="font-medium text-primary-700 underline decoration-dotted underline-offset-2 hover:text-primary-800"
                          title="Open voucher"
                        >
                          {row.voucher_number}
                        </button>
                      ) : (
                        "-"
                      )}
                    </td>
                    <td className="px-3 py-2.5">{row.voucher_type || "-"}</td>
                    <td className="px-3 py-2.5">{row.party_name || "-"}</td>
                    {isTaxRegister ? (
                      <>
                        <td className="px-3 py-2.5">{row.party_gstin || "-"}</td>
                        <td className="px-3 py-2.5">{row.place_of_supply || "-"}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.taxable_amount)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.cgst_amount)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.sgst_amount)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.igst_amount)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.cess_amount)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.total_tax_amount)}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.debit_amount)}</td>
                        <td className="px-3 py-2.5 text-right">{formatCurrency(row.credit_amount)}</td>
                      </>
                    )}
                    <td className="px-3 py-2.5 text-right">{formatCurrency(row.total_amount)}</td>
                    <td className="px-3 py-2.5">{row.ledger_accounts || "-"}</td>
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
                const next = Number(event.target.value);
                setPageSize(next);
                setPage(1);
              }}
              className="h-7 px-2 rounded border border-slate-200 bg-white"
            >
              {PAGE_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={page <= 1}
              onClick={() => setPage((prev) => Math.max(1, prev - 1))}
              className="h-7 px-2 rounded border border-slate-200 bg-white disabled:opacity-40"
            >
              Prev
            </button>
            <span className="text-[11px] text-slate-500">
              Page {page} of {totalPages}
            </span>
            <button
              disabled={page >= totalPages}
              onClick={() => setPage((prev) => Math.min(totalPages, prev + 1))}
              className="h-7 px-2 rounded border border-slate-200 bg-white disabled:opacity-40"
            >
              Next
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

