import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  CalendarDays,
  Columns3,
  Database,
  Download,
  RefreshCw,
  Search,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { formatInr, getShowAmountDecimals, onAmountDecimalPreferenceChange, setShowAmountDecimals } from "../lib/currency";
import { tdsApi } from "../lib/api";
import type { TdsAccountedDeductedRow, TdsAccountedPaidRow, TdsAccountedReconciliationRow, TdsAccountedResponse } from "../lib/types";

type ViewType = "deducted" | "paid" | "reconciliation";

type DeductedColumnKey =
  | "branch"
  | "accounting_date"
  | "voucher_type"
  | "voucher_no"
  | "ref_type"
  | "ref_no"
  | "narration"
  | "party_name"
  | "nature_of_transaction_ledger_name"
  | "taxable_value"
  | "gst_total"
  | "invoice_value"
  | "tds_deducted"
  | "tds_ledger_name"
  | "party_amount_calculated"
  | "party_amount_actual"
  | "match_status"
  | "gst_rcm"
  | "remarks";

type PaidColumnKey =
  | "branch"
  | "accounting_date"
  | "voucher_type"
  | "voucher_no"
  | "ref_type"
  | "ref_no"
  | "narration"
  | "tds_ledger_name"
  | "amount_paid"
  | "bank_cash_ledger_name"
  | "remarks";

type RecoColumnKey =
  | "branch"
  | "financial_year"
  | "month_label"
  | "tds_ledger_name"
  | "opening_balance"
  | "total_tds_deducted"
  | "total_tds_paid"
  | "calculated_closing_balance"
  | "uploaded_closing_balance"
  | "difference"
  | "reconciliation_status";

type ColumnDef<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  compact?: boolean;
};

const DEDUCTED_COLUMNS: Array<ColumnDef<TdsAccountedDeductedRow> & { key: DeductedColumnKey }> = [
  { key: "branch", label: "Branch", render: (row) => row.branch || "-" },
  { key: "accounting_date", label: "Accounting Date", render: (row) => row.accounting_date || "-" },
  { key: "voucher_type", label: "Voucher Type", render: (row) => row.voucher_type || "-" },
  { key: "voucher_no", label: "Voucher Number", render: (row) => row.voucher_no || "-" },
  { key: "ref_type", label: "Reference Type", render: (row) => row.ref_type || "-" },
  { key: "ref_no", label: "Reference Number", render: (row) => row.ref_no || "-" },
  { key: "narration", label: "Narration", render: (row) => row.narration || "-", compact: true },
  { key: "party_name", label: "Party Name", render: (row) => row.party_name || "-" },
  { key: "nature_of_transaction_ledger_name", label: "Nature / Ledger Name", render: (row) => row.nature_of_transaction_ledger_name || "-", compact: true },
  { key: "taxable_value", label: "Taxable Value", render: (row) => <AmountCell value={row.taxable_value} /> },
  { key: "gst_total", label: "GST Total", render: (row) => <AmountCell value={row.gst_total} /> },
  { key: "invoice_value", label: "Invoice Value", render: (row) => <AmountCell value={row.invoice_value} /> },
  { key: "tds_deducted", label: "TDS Deducted", render: (row) => <AmountCell value={row.tds_deducted} /> },
  { key: "tds_ledger_name", label: "TDS Ledger Name", render: (row) => row.tds_ledger_name || "-", compact: true },
  { key: "party_amount_calculated", label: "Party Amount (Calculated)", render: (row) => <AmountCell value={row.party_amount_calculated} /> },
  { key: "party_amount_actual", label: "Party Amount (Actual)", render: (row) => <AmountCell value={row.party_amount_actual} /> },
  {
    key: "match_status",
    label: "Match Status",
    render: (row) => <StatusBadge status={row.match_status || "Mismatch"} />,
  },
  { key: "gst_rcm", label: "GST RCM", render: (row) => row.gst_rcm || "No" },
  { key: "remarks", label: "Remarks", render: (row) => row.remarks || "-", compact: true },
];

const PAID_COLUMNS: Array<ColumnDef<TdsAccountedPaidRow> & { key: PaidColumnKey }> = [
  { key: "branch", label: "Branch", render: (row) => row.branch || "-" },
  { key: "accounting_date", label: "Accounting Date", render: (row) => row.accounting_date || "-" },
  { key: "voucher_type", label: "Voucher Type", render: (row) => row.voucher_type || "-" },
  { key: "voucher_no", label: "Voucher Number", render: (row) => row.voucher_no || "-" },
  { key: "ref_type", label: "Reference Type", render: (row) => row.ref_type || "-" },
  { key: "ref_no", label: "Reference Number", render: (row) => row.ref_no || "-" },
  { key: "narration", label: "Narration", render: (row) => row.narration || "-", compact: true },
  { key: "tds_ledger_name", label: "TDS Ledger Name", render: (row) => row.tds_ledger_name || "-" },
  { key: "amount_paid", label: "Amount Paid", render: (row) => <AmountCell value={row.amount_paid ?? row.tds_paid_amount} /> },
  { key: "bank_cash_ledger_name", label: "Bank/Cash Ledger", render: (row) => row.bank_cash_ledger_name || "-" },
  { key: "remarks", label: "Remarks", render: (row) => row.remarks || "-", compact: true },
];

const RECO_COLUMNS: Array<ColumnDef<TdsAccountedReconciliationRow> & { key: RecoColumnKey }> = [
  { key: "branch", label: "Branch", render: (row) => row.branch || "-" },
  { key: "financial_year", label: "Financial Year", render: (row) => row.financial_year || "-" },
  { key: "month_label", label: "Month", render: (row) => row.month_label || "-" },
  { key: "tds_ledger_name", label: "TDS Ledger Name", render: (row) => row.tds_ledger_name || "-", compact: true },
  { key: "opening_balance", label: "Opening Balance", render: (row) => <AmountCell value={row.opening_balance} /> },
  { key: "total_tds_deducted", label: "Total TDS Deducted", render: (row) => <AmountCell value={row.total_tds_deducted} /> },
  { key: "total_tds_paid", label: "Total TDS Paid", render: (row) => <AmountCell value={row.total_tds_paid} /> },
  { key: "calculated_closing_balance", label: "Calculated Closing", render: (row) => <AmountCell value={row.calculated_closing_balance} /> },
  { key: "uploaded_closing_balance", label: "Uploaded Closing", render: (row) => <AmountCell value={row.uploaded_closing_balance} /> },
  { key: "difference", label: "Difference", render: (row) => <AmountCell value={row.difference} /> },
  {
    key: "reconciliation_status",
    label: "Status",
    render: (row) => <StatusBadge status={row.reconciliation_status || "Mismatch"} />,
  },
];

const DEFAULT_VISIBLE_COLUMNS: Record<ViewType, string[]> = {
  deducted: DEDUCTED_COLUMNS.map((col) => col.key),
  paid: PAID_COLUMNS.map((col) => col.key),
  reconciliation: RECO_COLUMNS.map((col) => col.key),
};

const INITIAL_COLUMN_FILTERS: Record<ViewType, Record<string, string>> = {
  deducted: {},
  paid: {},
  reconciliation: {},
};

const DEFAULT_ROWS_PER_PAGE: Record<ViewType, number> = {
  deducted: 25,
  paid: 25,
  reconciliation: 25,
};

const INITIAL_PAGE_BY_VIEW: Record<ViewType, number> = {
  deducted: 1,
  paid: 1,
  reconciliation: 1,
};

const ROWS_PER_PAGE_OPTIONS = [10, 25, 50, 100, 0] as const;

const FIXED_TAX_YEAR_OPTIONS = ["2024-25", "2025-26", "2026-27", "2027-28"] as const;

export default function TdsAccountedPage() {
  const [view, setView] = useState<ViewType>("deducted");
  const [taxYear, setTaxYear] = useState("");
  const [month, setMonth] = useState("all");
  const [branch, setBranch] = useState("");
  const [tdsLedgerName, setTdsLedgerName] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"" | "csv" | "xlsx">("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<TdsAccountedResponse | null>(null);
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [showDecimals, setShowDecimalsState] = useState(getShowAmountDecimals());
  const [visibleColumnsByView, setVisibleColumnsByView] = useState<Record<ViewType, string[]>>(DEFAULT_VISIBLE_COLUMNS);
  const [columnFiltersByView, setColumnFiltersByView] = useState<Record<ViewType, Record<string, string>>>(INITIAL_COLUMN_FILTERS);
  const [rowsPerPageByView, setRowsPerPageByView] = useState<Record<ViewType, number>>(DEFAULT_ROWS_PER_PAGE);
  const [pageByView, setPageByView] = useState<Record<ViewType, number>>(INITIAL_PAGE_BY_VIEW);

  async function load(next?: Partial<{ taxYear: string; month: string; branch: string; tdsLedgerName: string }>) {
    setLoading(true);
    setError("");
    const applyResponse = (response: TdsAccountedResponse) => {
      setData(response);
      const responseTaxYear = String(response.filters.tax_year || response.filters.financial_year || "").trim();
      const normalizedTaxYear = FIXED_TAX_YEAR_OPTIONS.includes(responseTaxYear as (typeof FIXED_TAX_YEAR_OPTIONS)[number])
        ? responseTaxYear
        : "";
      setTaxYear(next?.taxYear ?? normalizedTaxYear);
      setMonth(response.filters.month || "all");
      setBranch(response.filters.branch || "");
      setTdsLedgerName(response.filters.tds_ledger_name || "");
    };
    try {
      const response = await tdsApi.accountedTransactions({
        tax_year: next?.taxYear ?? taxYear,
        month: next?.month ?? month,
        branch: next?.branch ?? branch,
        tds_ledger_name: next?.tdsLedgerName ?? tdsLedgerName,
        table: "all",
        fast: false,
      });
      applyResponse(response);
      return true;
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      const errorText =
        typeof detail === "string"
          ? detail
          : detail
            ? JSON.stringify(detail)
            : (e?.message || "Failed to load TDS Accounted data.");
      setError(errorText);
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void (async () => {
      await load();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => onAmountDecimalPreferenceChange(setShowDecimalsState), []);

  async function applyFilters() {
    setBusy(true);
    setMessage("");
    const ok = await load({ taxYear, month, branch, tdsLedgerName });
    if (ok) {
      setMessage("Filters applied successfully.");
    }
    setBusy(false);
  }

  async function resetFilters() {
    setBusy(true);
    setSearch("");
    setColumnFiltersByView(INITIAL_COLUMN_FILTERS);
    setPageByView(INITIAL_PAGE_BY_VIEW);
    setView("deducted");
    setMessage("");
    const ok = await load({ taxYear: "", month: "all", branch: "", tdsLedgerName: "" });
    if (ok) {
      setMessage("Filters reset.");
    }
    setBusy(false);
  }

  async function exportRows(format: "xlsx" | "csv") {
    try {
      setExporting(format);
      const blob = await tdsApi.exportAccounted(view, format, {
        tax_year: taxYear,
        month,
        branch,
        tds_ledger_name: tdsLedgerName,
      });
      downloadBlob(blob, `tds_accounted_${view}.${format}`);
      setMessage(`Exported ${view} data as ${format.toUpperCase()}.`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to export data.");
    } finally {
      setExporting("");
    }
  }

  const summary = data?.summary;
  const deductedRows = data?.deducted_rows || [];
  const paidRows = data?.paid_rows || [];
  const reconciliationRows = data?.reconciliation_rows || [];

  const columns = useMemo(() => {
    if (view === "paid") return PAID_COLUMNS;
    if (view === "reconciliation") return RECO_COLUMNS;
    return DEDUCTED_COLUMNS;
  }, [view]);

  const visibleColumnKeys = visibleColumnsByView[view] || [];
  const visibleColumns = columns.filter((col) => visibleColumnKeys.includes(col.key));
  const activeColumnFilters = columnFiltersByView[view] || {};
  const rowsPerPage = rowsPerPageByView[view] ?? 25;
  const page = pageByView[view] ?? 1;

  const baseRows = useMemo(() => {
    if (view === "paid") return paidRows;
    if (view === "reconciliation") return reconciliationRows;
    return deductedRows;
  }, [view, deductedRows, paidRows, reconciliationRows]);

  const columnFilterOptions = useMemo(() => {
    const byColumn: Record<string, string[]> = {};
    columns.forEach((column) => {
      const values = new Set<string>();
      baseRows.forEach((row) => {
        values.add(normalizeCellValue((row as Record<string, unknown>)[column.key]));
      });
      byColumn[column.key] = Array.from(values).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    });
    return byColumn;
  }, [baseRows, columns]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return baseRows.filter((row) => {
      const matchesSearch = !q || columns.some((col) => {
        const raw = (row as Record<string, unknown>)[col.key];
        if (Array.isArray(raw)) return raw.join(" ").toLowerCase().includes(q);
        return String(raw ?? "").toLowerCase().includes(q);
      });
      if (!matchesSearch) return false;
      return visibleColumns.every((col) => {
        const selected = activeColumnFilters[col.key] || "";
        if (!selected) return true;
        const raw = (row as Record<string, unknown>)[col.key];
        return normalizeCellValue(raw) === selected;
      });
    });
  }, [activeColumnFilters, baseRows, columns, search, visibleColumns]);

  const totalPages = rowsPerPage === 0 ? 1 : Math.max(1, Math.ceil(filteredRows.length / rowsPerPage));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const pagedRows = useMemo(() => {
    if (rowsPerPage === 0) return filteredRows;
    const start = (currentPage - 1) * rowsPerPage;
    return filteredRows.slice(start, start + rowsPerPage);
  }, [currentPage, filteredRows, rowsPerPage]);
  const pageStart = filteredRows.length ? (rowsPerPage === 0 ? 1 : (currentPage - 1) * rowsPerPage + 1) : 0;
  const pageEnd = filteredRows.length ? (rowsPerPage === 0 ? filteredRows.length : Math.min(currentPage * rowsPerPage, filteredRows.length)) : 0;

  const isMatched = (summary?.reconciliation_status || "").toLowerCase() === "matched";
  const selectedMonthLabel = data?.options?.months?.find((item) => item.value === month)?.label || "All Months";

  function toggleColumn(columnKey: string) {
    const current = visibleColumnsByView[view] || [];
    const exists = current.includes(columnKey);
    const next = exists ? current.filter((key) => key !== columnKey) : [...current, columnKey];
    if (!next.length) return;
    setVisibleColumnsByView((prev) => ({ ...prev, [view]: next }));
  }

  function setColumnFilter(columnKey: string, value: string) {
    setColumnFiltersByView((prev) => ({
      ...prev,
      [view]: {
        ...(prev[view] || {}),
        [columnKey]: value,
      },
    }));
    setPageByView((prev) => ({ ...prev, [view]: 1 }));
  }

  function setRowsPerPage(value: number) {
    setRowsPerPageByView((prev) => ({ ...prev, [view]: value }));
    setPageByView((prev) => ({ ...prev, [view]: 1 }));
  }

  function goToPage(nextPage: number) {
    const bounded = Math.min(Math.max(nextPage, 1), totalPages);
    setPageByView((prev) => ({ ...prev, [view]: bounded }));
  }

  return (
    <div className="min-h-full rounded-3xl bg-gradient-to-br from-slate-50 via-white to-emerald-50 p-4 sm:p-6">
      <div className="space-y-5 animate-fade-up">
        <section className="rounded-3xl border border-white/40 bg-white/70 p-5 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900">TDS Accounted</h1>
              <p className="mt-2 text-sm text-slate-600">Invoice-level deduction, payment tracking and reconciliation dashboard</p>
              <span className="mt-3 inline-flex items-center gap-2 rounded-full bg-gradient-to-r from-emerald-500 to-teal-500 px-3 py-1 text-xs font-semibold text-white">
                <ShieldCheck className="h-4 w-4" />
                Compliance Ready
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <InlineBadge label={`FY ${taxYear || "-"}`} tone="slate" />
              <InlineBadge label={selectedMonthLabel} tone="indigo" />
              <InlineBadge label={isMatched ? "Matched" : "Mismatch"} tone={isMatched ? "emerald" : "rose"} />
            </div>
          </div>
        </section>

        <section className="rounded-3xl border border-white/40 bg-white/70 p-4 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl">
          {error ? <Alert tone="rose" text={error} /> : null}
          {message ? <Alert tone="emerald" text={message} /> : null}
          <div className="grid gap-3 lg:grid-cols-[1.4fr_1.2fr_1.2fr_1.2fr_1.2fr_auto_auto_auto]">
            <FilterSelect
              label="View Type"
              icon={<Columns3 className="h-4 w-4" />}
              value={view}
              onChange={(value) => setView(value as ViewType)}
              options={[
                { value: "deducted", label: "Transaction - TDS Deducted" },
                { value: "paid", label: "Transaction - TDS Paid" },
                { value: "reconciliation", label: "Reconciliation Summary" },
              ]}
            />
            <FilterSelect
              label="Financial Year"
              icon={<CalendarDays className="h-4 w-4" />}
              value={taxYear}
              onChange={setTaxYear}
              options={[{ value: "", label: "All Financial Year" }, ...FIXED_TAX_YEAR_OPTIONS.map((item) => ({ value: item, label: item }))]}
            />
            <FilterSelect
              label="Month"
              icon={<CalendarDays className="h-4 w-4" />}
              value={month}
              onChange={setMonth}
              options={(data?.options.months || [{ value: "all", label: "All Months" }]).map((item) => ({ value: item.value, label: item.label }))}
            />
            <FilterSelect
              label="Branch"
              icon={<Wallet className="h-4 w-4" />}
              value={branch}
              onChange={setBranch}
              options={[{ value: "", label: "All Branch" }, ...((data?.options.branches || []).map((item) => ({ value: item, label: item })))]}
            />
            <FilterSelect
              label="TDS Ledger"
              icon={<Database className="h-4 w-4" />}
              value={tdsLedgerName}
              onChange={setTdsLedgerName}
              options={[{ value: "", label: "All TDS Ledger" }, ...((data?.options.tds_ledger_names || []).map((item) => ({ value: item, label: item })))]}
            />
            <button
              disabled={busy}
              onClick={applyFilters}
              className="h-12 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-800 to-emerald-700 px-4 text-xs font-semibold text-white shadow transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg disabled:opacity-60"
            >
              Apply
            </button>
            <button
              disabled={busy}
              onClick={resetFilters}
              className="h-12 rounded-2xl border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 transition-all duration-200 hover:-translate-y-0.5 hover:bg-slate-50 disabled:opacity-60"
            >
              Reset
            </button>
            <label className="inline-flex h-12 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={showDecimals}
                onChange={(event) => setShowAmountDecimals(event.target.checked)}
                className="accent-emerald-600"
              />
              Show Decimals
            </label>
          </div>
        </section>

        <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-6">
          <KpiCard title="Opening Balance" value={summary?.opening_balance_calculated ?? 0} icon={<Wallet className="h-5 w-5" />} tone="slate" />
          <KpiCard title="TDS Deducted" value={summary?.tds_deducted_total ?? 0} icon={<ArrowDownCircle className="h-5 w-5" />} tone="emerald" />
          <KpiCard title="TDS Paid" value={summary?.tds_paid_total ?? 0} icon={<ArrowUpCircle className="h-5 w-5" />} tone="amber" />
          <KpiCard title="Calculated Closing" value={summary?.closing_balance_calculated ?? 0} icon={<Calculator className="h-5 w-5" />} tone="indigo" />
          <KpiCard title="Uploaded Closing" value={summary?.uploaded_closing_balance ?? 0} icon={<Database className="h-5 w-5" />} tone="cyan" />
          <KpiCard title="Difference" value={summary?.closing_difference_vs_uploaded ?? 0} icon={<AlertTriangle className="h-5 w-5" />} tone={isMatched ? "emerald" : "rose"} />
        </section>

        <section
          className={`rounded-3xl border p-4 backdrop-blur-xl ${isMatched
            ? "border-emerald-200 bg-gradient-to-r from-emerald-100/80 to-teal-100/80 text-emerald-900"
            : "border-rose-200 bg-gradient-to-r from-rose-100/80 to-amber-100/80 text-rose-900"}`}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            {isMatched ? <ShieldCheck className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
            {isMatched ? "Calculated closing balance matches uploaded balance." : `Closing balance mismatch detected. Difference: ${formatInr(summary?.closing_difference_vs_uploaded ?? 0)}`}
          </div>
        </section>

        <section className="rounded-3xl border border-white/40 bg-white/70 p-2 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl">
          <div className="flex flex-wrap gap-2">
            <TabButton active={view === "deducted"} onClick={() => setView("deducted")} label="Transaction - TDS Deducted" />
            <TabButton active={view === "paid"} onClick={() => setView("paid")} label="Transaction - TDS Paid" />
            <TabButton active={view === "reconciliation"} onClick={() => setView("reconciliation")} label="Reconciliation Summary" />
          </div>
        </section>

        {view === "reconciliation" ? (
          <section className="grid gap-4 xl:grid-cols-2">
            <div className="rounded-3xl border border-white/40 bg-white/70 p-5 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl">
              <h3 className="text-xl font-semibold text-slate-900">Reconciliation Waterfall</h3>
              <div className="mt-4 space-y-3 text-sm">
                <WaterfallLine label="Opening Balance" value={summary?.opening_balance_calculated ?? 0} tone="slate" />
                <WaterfallLine label="+ TDS Deducted" value={summary?.tds_deducted_total ?? 0} tone="emerald" />
                <WaterfallLine label="- TDS Paid" value={-(summary?.tds_paid_total ?? 0)} tone="amber" />
                <WaterfallLine label="= Calculated Closing Balance" value={summary?.closing_balance_calculated ?? 0} tone="indigo" strong />
              </div>
            </div>
            <div className="rounded-3xl border border-white/40 bg-white/70 p-5 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl">
              <h3 className="text-xl font-semibold text-slate-900">Comparison</h3>
              <div className="mt-4 space-y-3 text-sm">
                <WaterfallLine label="Uploaded Closing Balance" value={summary?.uploaded_closing_balance ?? 0} tone="cyan" />
                <WaterfallLine label="Difference" value={summary?.closing_difference_vs_uploaded ?? 0} tone={isMatched ? "emerald" : "rose"} />
                <div className="pt-2">
                  <StatusBadge status={summary?.reconciliation_status || "Mismatch"} />
                </div>
              </div>
            </div>
          </section>
        ) : null}

        <section className="rounded-3xl border border-white/40 bg-white/70 p-4 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xl font-semibold text-slate-900">
              {view === "deducted" ? "Transaction - TDS Deducted" : view === "paid" ? "Transaction - TDS Paid" : "Reconciliation Summary"}
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <label className="relative">
                <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setPageByView((prev) => ({ ...prev, [view]: 1 }));
                  }}
                  placeholder="Search rows"
                  className="h-10 rounded-2xl border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-700 shadow-inner outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
                />
              </label>
              <label className="inline-flex h-10 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700">
                Rows
                <select
                  value={rowsPerPage}
                  onChange={(event) => setRowsPerPage(Number(event.target.value))}
                  className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
                >
                  {ROWS_PER_PAGE_OPTIONS.map((size) => (
                    <option key={`rows-${size}`} value={size}>
                      {size === 0 ? "All" : size}
                    </option>
                  ))}
                </select>
              </label>
              <div className="relative">
                <button
                  onClick={() => setColumnMenuOpen((prev) => !prev)}
                  className="inline-flex h-10 items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50"
                >
                  <Columns3 className="h-4 w-4" />
                  Columns
                </button>
                {columnMenuOpen ? (
                  <div className="absolute right-0 z-10 mt-2 w-56 rounded-2xl border border-slate-200 bg-white p-2 text-xs shadow-xl">
                    {columns.map((col) => {
                      const checked = visibleColumnKeys.includes(col.key);
                      return (
                        <label key={`col-${view}-${col.key}`} className="flex items-center gap-2 rounded-lg px-2 py-1 hover:bg-slate-50">
                          <input type="checkbox" checked={checked} onChange={() => toggleColumn(col.key)} className="accent-emerald-600" />
                          <span className="text-slate-700">{col.label}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : null}
              </div>
              <button
                disabled={Boolean(exporting)}
                onClick={() => exportRows("xlsx")}
                className="inline-flex h-10 items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                {exporting === "xlsx" ? "Exporting..." : "Excel"}
              </button>
              <button
                disabled={Boolean(exporting)}
                onClick={() => exportRows("csv")}
                className="inline-flex h-10 items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                {exporting === "csv" ? "Exporting..." : "CSV"}
              </button>
              <button
                disabled={loading || busy}
                onClick={() => load({ taxYear, month, branch, tdsLedgerName })}
                className="inline-flex h-10 items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${(loading || busy) ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
          </div>

          {loading ? (
            <TableSkeleton />
          ) : filteredRows.length ? (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
                <span>
                  Showing {pageStart}-{pageEnd} of {filteredRows.length} rows
                </span>
                <div className="flex items-center gap-2">
                  <button
                    disabled={currentPage <= 1}
                    onClick={() => goToPage(currentPage - 1)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 disabled:opacity-50"
                  >
                    Prev
                  </button>
                  <span>
                    Page {currentPage} / {totalPages}
                  </span>
                  <button
                    disabled={currentPage >= totalPages}
                    onClick={() => goToPage(currentPage + 1)}
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 disabled:opacity-50"
                  >
                    Next
                  </button>
                </div>
              </div>
              <div className="overflow-auto rounded-3xl border border-slate-200 bg-white/80 shadow-inner">
              <table className="min-w-[1600px] text-xs">
                <thead className="sticky top-0 z-10 bg-gradient-to-r from-slate-100 to-emerald-50 text-slate-700">
                  <tr>
                    {visibleColumns.map((column) => (
                      <th key={`head-${view}-${column.key}`} className="whitespace-nowrap px-3 py-3 text-left font-semibold uppercase tracking-wide">
                        {column.label}
                      </th>
                    ))}
                  </tr>
                  <tr className="border-t border-slate-200 bg-white/95">
                    {visibleColumns.map((column) => (
                      <th key={`filter-${view}-${column.key}`} className="px-2 py-2">
                        <select
                          value={activeColumnFilters[column.key] || ""}
                          onChange={(event) => setColumnFilter(column.key, event.target.value)}
                          className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-normal text-slate-600 outline-none focus:border-emerald-400"
                        >
                          <option value="">All</option>
                          {(columnFilterOptions[column.key] || []).map((option) => (
                            <option key={`option-${view}-${column.key}-${option}`} value={option}>
                              {option}
                            </option>
                          ))}
                        </select>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row, index) => (
                    <tr key={`row-${view}-${index}`} className="border-t border-slate-100 odd:bg-white even:bg-slate-50/60 hover:bg-emerald-50/60">
                      {visibleColumns.map((column) => (
                        <td key={`cell-${view}-${index}-${column.key}`} className={`px-3 py-2.5 text-slate-700 ${column.compact ? "max-w-[280px] truncate" : "whitespace-nowrap"}`}>
                          {(column as ColumnDef<any>).render(row as any)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </div>
          ) : (
            <EmptyIllustration onRetry={() => load({ taxYear, month, branch, tdsLedgerName })} />
          )}
        </section>
      </div>
    </div>
  );
}

function KpiCard({
  title,
  value,
  icon,
  tone,
}: {
  title: string;
  value: number;
  icon: ReactNode;
  tone: "slate" | "emerald" | "amber" | "indigo" | "cyan" | "rose";
}) {
  const toneClass =
    tone === "emerald"
      ? "from-emerald-500 to-teal-500"
      : tone === "amber"
        ? "from-amber-500 to-orange-500"
        : tone === "indigo"
          ? "from-indigo-500 to-violet-500"
          : tone === "cyan"
            ? "from-cyan-500 to-sky-500"
            : tone === "rose"
              ? "from-rose-500 to-red-500"
              : "from-slate-500 to-slate-700";
  return (
    <article className="rounded-3xl border border-white/40 bg-white/70 p-4 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl">
      <div className={`mb-3 h-1 w-full rounded-full bg-gradient-to-r ${toneClass}`} />
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide text-slate-500">{title}</p>
        <span className="text-slate-500">{icon}</span>
      </div>
      <p className="mt-2 text-3xl font-bold text-slate-900">
        <AnimatedAmount value={value} />
      </p>
    </article>
  );
}

function AnimatedAmount({ value }: { value: number }) {
  const [displayValue, setDisplayValue] = useState(0);
  useEffect(() => {
    let frame = 0;
    const start = performance.now();
    const duration = 700;
    const initial = displayValue;
    const target = Number.isFinite(value) ? value : 0;
    const tick = (time: number) => {
      const progress = Math.min((time - start) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayValue(initial + (target - initial) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return <>{formatInr(displayValue)}</>;
}

function AmountCell({ value }: { value: number }) {
  const numeric = Number(value || 0);
  const tone = numeric > 0 ? "text-emerald-700" : numeric < 0 ? "text-rose-700" : "text-slate-600";
  return <span className={`font-medium ${tone}`}>{formatInr(numeric)}</span>;
}

function StatusBadge({ status }: { status: string }) {
  const normalized = String(status || "").toLowerCase();
  const matched = normalized === "matched";
  return (
    <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${matched ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>
      {matched ? "Matched" : "Mismatch"}
    </span>
  );
}

function WaterfallLine({ label, value, tone, strong = false }: { label: string; value: number; tone: "slate" | "emerald" | "amber" | "indigo" | "cyan" | "rose"; strong?: boolean }) {
  const toneClass =
    tone === "emerald"
      ? "text-emerald-700"
      : tone === "amber"
        ? "text-amber-700"
        : tone === "indigo"
          ? "text-indigo-700"
          : tone === "cyan"
            ? "text-cyan-700"
            : tone === "rose"
              ? "text-rose-700"
              : "text-slate-700";
  return (
    <div className="flex items-center justify-between rounded-2xl border border-slate-100 bg-slate-50/70 px-3 py-2">
      <span className={`text-slate-600 ${strong ? "font-semibold" : ""}`}>{label}</span>
      <span className={`${toneClass} ${strong ? "text-base font-bold" : "font-semibold"}`}>{formatInr(value)}</span>
    </div>
  );
}

function InlineBadge({ label, tone }: { label: string; tone: "slate" | "indigo" | "emerald" | "rose" }) {
  const toneClass =
    tone === "indigo"
      ? "bg-indigo-100 text-indigo-700"
      : tone === "emerald"
        ? "bg-emerald-100 text-emerald-700"
        : tone === "rose"
          ? "bg-rose-100 text-rose-700"
          : "bg-slate-100 text-slate-700";
  return <span className={`rounded-full px-3 py-1 text-xs font-medium ${toneClass}`}>{label}</span>;
}

function Alert({ tone, text }: { tone: "rose" | "emerald"; text: string }) {
  return (
    <div className={`mb-3 rounded-2xl border px-3 py-2 text-xs ${tone === "rose" ? "border-rose-200 bg-rose-50 text-rose-700" : "border-emerald-200 bg-emerald-50 text-emerald-700"}`}>
      {text}
    </div>
  );
}

function FilterSelect({
  label,
  icon,
  value,
  onChange,
  options,
}: {
  label: string;
  icon: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {icon}
        {label}
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-12 w-full rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 shadow-inner outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-100"
      >
        {options.map((option) => (
          <option key={`${label}-${option.value}`} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function TabButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full px-4 py-2 text-xs font-semibold transition-all duration-200 ${active
        ? "bg-gradient-to-r from-slate-900 to-emerald-700 text-white shadow"
        : "border border-slate-200 bg-white/70 text-slate-600 hover:bg-white"}`}
    >
      {label}
    </button>
  );
}

function TableSkeleton() {
  return (
    <div className="space-y-2 rounded-3xl border border-slate-200 bg-white p-4">
      <div className="h-8 w-1/3 animate-pulse rounded-xl bg-slate-100" />
      {Array.from({ length: 6 }).map((_, index) => (
        <div key={`skeleton-row-${index}`} className="h-10 animate-pulse rounded-xl bg-slate-100" />
      ))}
    </div>
  );
}

function EmptyIllustration({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="rounded-3xl border border-dashed border-slate-300 bg-white/70 p-8 text-center">
      <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-slate-100 text-slate-500">
        <Database className="h-8 w-8" />
      </div>
      <p className="text-base font-semibold text-slate-800">No TDS transactions found for selected filters</p>
      <p className="mt-1 text-xs text-slate-500">Try changing financial year, month, branch, or ledger filter and refresh.</p>
      <button
        onClick={onRetry}
        className="mt-4 inline-flex items-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        <RefreshCw className="h-4 w-4" />
        Retry
      </button>
    </div>
  );
}

function downloadBlob(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(new Blob([blob]));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.URL.revokeObjectURL(url);
}

function normalizeCellValue(value: unknown) {
  if (Array.isArray(value)) {
    const joined = value.map((entry) => String(entry ?? "").trim()).filter(Boolean).join(", ");
    return joined || "-";
  }
  const text = String(value ?? "").trim();
  return text || "-";
}
