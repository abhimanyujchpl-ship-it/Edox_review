import { useEffect, useMemo, useState } from "react";
import { Filter, RefreshCw, Search } from "lucide-react";
import api from "../../../lib/api";
import ExportButtons from "../../../components/ExportButtons";
import { exportCsv, exportExcel, type ExportColumn } from "../../../lib/export";
import { formatCurrency, formatNumber } from "../../../lib/utils";
import { useToast } from "../../../contexts/ToastContext";
import { useSelectedBookId, useSelectedCompanyId } from "../lib/selection";
import VoucherDetailDrawer from "../components/VoucherDetailDrawer";

type Mode = "gst" | "tds";
type GstReportType = "combined" | "outward" | "inward" | "rcm" | "summary" | "exceptions";
type TdsReportType = "vouchers" | "party_summary" | "ledger_summary" | "section_summary" | "exceptions";
type ReportType = GstReportType | TdsReportType;
type ReportRow = Record<string, string | number | boolean | null | undefined>;

type ReportResponse = {
  total: number;
  page: number;
  page_size: number;
  summary?: Record<string, string | number | null>;
  items: ReportRow[];
};

type ReportFilters = {
  date_from: string;
  date_to: string;
  search: string;
  tds_section: string;
};

type LatestVoucherItem = {
  voucher_date?: string | null;
};

type LatestVoucherResponse = {
  items?: LatestVoucherItem[];
};

type TableColumn = {
  key: string;
  header: string;
  align?: "left" | "right";
};

const PAGE_SIZES = [50, 100, 250, 500];

const GST_REPORTS: Array<{ key: GstReportType; title: string; hint: string }> = [
  { key: "combined", title: "GST Combined Report", hint: "Outward, inward and RCM in one categorized report" },
  { key: "outward", title: "GST Outward Report", hint: "Sales-side GST with taxable and output tax" },
  { key: "inward", title: "GST Inward / ITC Report", hint: "Purchase-side GST, ITC and RCM flags" },
  { key: "rcm", title: "GST RCM Report", hint: "Reverse charge liability and ITC tracking" },
  { key: "summary", title: "GST Ledger Summary", hint: "Output, ITC, RCM and payment summary" },
  { key: "exceptions", title: "GST Exceptions", hint: "Missing GSTIN, mapping and tax logic checks" },
];

const TDS_REPORTS: Array<{ key: TdsReportType; title: string; hint: string }> = [
  { key: "vouchers", title: "TDS Voucher Report", hint: "Voucher-level TDS deduction movement" },
  { key: "party_summary", title: "TDS Party Summary", hint: "Deductee-wise gross and TDS totals" },
  { key: "ledger_summary", title: "TDS Ledger Summary", hint: "TDS ledger-wise totals" },
  { key: "section_summary", title: "TDS Section Summary", hint: "Section-wise deduction totals" },
  { key: "exceptions", title: "TDS Exceptions", hint: "PAN, mapping, deduction and reversal checks" },
];

const GST_COLUMNS: Record<GstReportType, TableColumn[]> = {
  combined: [
    { key: "gst_category", header: "Category" },
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "voucher_type", header: "Voucher Type" },
    { key: "party_name", header: "Party Name" },
    { key: "gstin", header: "GSTIN" },
    { key: "supplier_gstin", header: "Supplier GSTIN" },
    { key: "bill_to", header: "Bill To" },
    { key: "ship_to", header: "Ship To" },
    { key: "place_of_supply", header: "Place of Supply" },
    { key: "base_ledger_names", header: "Base Ledgers" },
    { key: "base_dr_cr", header: "Base Dr/Cr" },
    { key: "taxable_value", header: "Taxable Value", align: "right" },
    { key: "gst_dr_cr", header: "GST Dr/Cr" },
    { key: "cgst_amount", header: "CGST", align: "right" },
    { key: "sgst_amount", header: "SGST", align: "right" },
    { key: "igst_amount", header: "IGST", align: "right" },
    { key: "cess_amount", header: "CESS", align: "right" },
    { key: "total_tax", header: "Output Tax", align: "right" },
    { key: "cgst_itc", header: "CGST ITC", align: "right" },
    { key: "sgst_itc", header: "SGST ITC", align: "right" },
    { key: "igst_itc", header: "IGST ITC", align: "right" },
    { key: "cess_itc", header: "CESS ITC", align: "right" },
    { key: "total_itc", header: "Total ITC", align: "right" },
    { key: "cgst_rcm", header: "CGST RCM", align: "right" },
    { key: "sgst_rcm", header: "SGST RCM", align: "right" },
    { key: "igst_rcm", header: "IGST RCM", align: "right" },
    { key: "cess_rcm", header: "CESS RCM", align: "right" },
    { key: "total_rcm_tax", header: "RCM Tax", align: "right" },
    { key: "invoice_total", header: "Invoice Total", align: "right" },
    { key: "gst_rate", header: "GST Rate" },
    { key: "hsn_sac", header: "HSN/SAC" },
    { key: "reverse_charge_flag", header: "Reverse Charge" },
    { key: "itc_eligibility", header: "ITC Eligibility" },
  ],
  outward: [
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "voucher_type", header: "Voucher Type" },
    { key: "party_name", header: "Party Name" },
    { key: "gstin", header: "GSTIN" },
    { key: "bill_to", header: "Bill To" },
    { key: "ship_to", header: "Ship To" },
    { key: "place_of_supply", header: "Place of Supply" },
    { key: "base_ledger_names", header: "Base Ledgers" },
    { key: "base_dr_cr", header: "Base Dr/Cr" },
    { key: "taxable_value", header: "Taxable Value", align: "right" },
    { key: "gst_dr_cr", header: "GST Dr/Cr" },
    { key: "cgst_amount", header: "CGST", align: "right" },
    { key: "sgst_amount", header: "SGST", align: "right" },
    { key: "igst_amount", header: "IGST", align: "right" },
    { key: "cess_amount", header: "CESS", align: "right" },
    { key: "total_tax", header: "Total Tax", align: "right" },
    { key: "invoice_total", header: "Invoice Total", align: "right" },
    { key: "gst_rate", header: "GST Rate" },
    { key: "hsn_sac", header: "HSN/SAC" },
    { key: "reverse_charge_flag", header: "Reverse Charge" },
    { key: "export_sez_flag", header: "Export / SEZ" },
  ],
  inward: [
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "voucher_type", header: "Voucher Type" },
    { key: "party_name", header: "Party Name" },
    { key: "supplier_gstin", header: "Supplier GSTIN" },
    { key: "bill_to", header: "Bill To" },
    { key: "ship_to", header: "Ship To" },
    { key: "base_ledger_names", header: "Base Ledgers" },
    { key: "base_dr_cr", header: "Base Dr/Cr" },
    { key: "taxable_value", header: "Taxable Value", align: "right" },
    { key: "gst_dr_cr", header: "GST Dr/Cr" },
    { key: "cgst_itc", header: "CGST ITC", align: "right" },
    { key: "sgst_itc", header: "SGST ITC", align: "right" },
    { key: "igst_itc", header: "IGST ITC", align: "right" },
    { key: "cess_itc", header: "CESS ITC", align: "right" },
    { key: "total_itc", header: "Total ITC", align: "right" },
    { key: "invoice_total", header: "Invoice Total", align: "right" },
    { key: "gst_rate", header: "GST Rate" },
    { key: "hsn_sac", header: "HSN/SAC" },
    { key: "rcm_applicable", header: "RCM Applicable" },
    { key: "itc_eligibility", header: "ITC Eligibility" },
    { key: "ledger_category", header: "Ledger Category" },
  ],
  rcm: [
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "party_name", header: "Party Name" },
    { key: "expense_ledger", header: "Expense Ledger" },
    { key: "base_ledger_names", header: "Base Ledgers" },
    { key: "base_dr_cr", header: "Base Dr/Cr" },
    { key: "taxable_value", header: "Taxable Value", align: "right" },
    { key: "gst_dr_cr", header: "GST Dr/Cr" },
    { key: "cgst_rcm", header: "CGST RCM", align: "right" },
    { key: "sgst_rcm", header: "SGST RCM", align: "right" },
    { key: "igst_rcm", header: "IGST RCM", align: "right" },
    { key: "cess_rcm", header: "CESS RCM", align: "right" },
    { key: "total_rcm_tax", header: "Total RCM Tax", align: "right" },
    { key: "payment_status", header: "Payment Status" },
    { key: "itc_claimed_status", header: "ITC Claimed Status" },
  ],
  summary: [
    { key: "section", header: "Section" },
    { key: "metric", header: "Metric" },
    { key: "amount", header: "Amount", align: "right" },
  ],
  exceptions: [
    { key: "severity", header: "Severity" },
    { key: "issue", header: "Issue" },
    { key: "why", header: "Why Important" },
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "voucher_type", header: "Voucher Type" },
    { key: "party_name", header: "Party Name" },
    { key: "gstin", header: "GSTIN" },
    { key: "amount", header: "Amount", align: "right" },
    { key: "details", header: "Details" },
  ],
};

const TDS_COLUMNS: Record<TdsReportType, TableColumn[]> = {
  vouchers: [
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "voucher_type", header: "Voucher Type" },
    { key: "party_name", header: "Party Name" },
    { key: "gstn", header: "GSTN" },
    { key: "expense_ledger_name", header: "Expense Ledger Name" },
    { key: "group", header: "Group" },
    { key: "pan", header: "PAN" },
    { key: "expense_dr_cr", header: "Expenses Dr/Cr" },
    { key: "gross_amount", header: "Gross Amount", align: "right" },
    { key: "tds_ledger_name", header: "TDS Ledger Name" },
    { key: "tds_dr_cr", header: "TDS Amount Dr/Cr" },
    { key: "tds_amount", header: "TDS Amount", align: "right" },
    { key: "net_payable", header: "Net Payable", align: "right" },
    { key: "tds_section", header: "TDS Section" },
    { key: "tds_rate", header: "TDS Rate", align: "right" },
    { key: "deduction_date", header: "Deduction Date" },
    { key: "payment_date", header: "Payment Date" },
    { key: "challan_reference", header: "Challan Reference" },
    { key: "narration", header: "Narration" },
    { key: "remarks", header: "Remarks / Exception" },
  ],
  party_summary: [
    { key: "party_name", header: "Party Name" },
    { key: "pan", header: "PAN" },
    { key: "voucher_count", header: "Voucher Count", align: "right" },
    { key: "expense_dr_amount", header: "Expenses Dr", align: "right" },
    { key: "expense_cr_amount", header: "Expenses Cr", align: "right" },
    { key: "gross_amount", header: "Gross Amount", align: "right" },
    { key: "tds_dr_amount", header: "TDS Amount Dr", align: "right" },
    { key: "tds_cr_amount", header: "TDS Amount Cr", align: "right" },
    { key: "tds_amount", header: "TDS Amount", align: "right" },
    { key: "net_payable", header: "Net Payable", align: "right" },
  ],
  ledger_summary: [
    { key: "tds_ledger_name", header: "TDS Ledger Name" },
    { key: "voucher_count", header: "Voucher Count", align: "right" },
    { key: "expense_dr_amount", header: "Expenses Dr", align: "right" },
    { key: "expense_cr_amount", header: "Expenses Cr", align: "right" },
    { key: "gross_amount", header: "Gross Amount", align: "right" },
    { key: "tds_dr_amount", header: "TDS Amount Dr", align: "right" },
    { key: "tds_cr_amount", header: "TDS Amount Cr", align: "right" },
    { key: "tds_amount", header: "TDS Amount", align: "right" },
    { key: "net_payable", header: "Net Payable", align: "right" },
  ],
  section_summary: [
    { key: "tds_section", header: "TDS Section" },
    { key: "voucher_count", header: "Voucher Count", align: "right" },
    { key: "expense_dr_amount", header: "Expenses Dr", align: "right" },
    { key: "expense_cr_amount", header: "Expenses Cr", align: "right" },
    { key: "gross_amount", header: "Gross Amount", align: "right" },
    { key: "tds_dr_amount", header: "TDS Amount Dr", align: "right" },
    { key: "tds_cr_amount", header: "TDS Amount Cr", align: "right" },
    { key: "tds_amount", header: "TDS Amount", align: "right" },
    { key: "net_payable", header: "Net Payable", align: "right" },
  ],
  exceptions: [
    { key: "severity", header: "Severity" },
    { key: "issue", header: "Issue" },
    { key: "why", header: "Why Important" },
    { key: "voucher_date", header: "Voucher Date" },
    { key: "voucher_reference", header: "Voucher Reference" },
    { key: "voucher_type", header: "Voucher Type" },
    { key: "party_name", header: "Party Name" },
    { key: "amount", header: "Amount", align: "right" },
    { key: "details", header: "Details" },
  ],
};

function fyStartIso(): string {
  const now = new Date();
  const year = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return `${year}-04-01`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function financialYearRangeFor(dateIso: string): Pick<ReportFilters, "date_from" | "date_to"> {
  const datePart = dateIso.slice(0, 10);
  const parsed = new Date(`${datePart}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return { date_from: fyStartIso(), date_to: todayIso() };
  }
  const year = parsed.getMonth() >= 3 ? parsed.getFullYear() : parsed.getFullYear() - 1;
  return { date_from: `${year}-04-01`, date_to: `${year + 1}-03-31` };
}

function isAmountColumn(column: TableColumn): boolean {
  return column.align === "right" && !column.key.includes("count") && !column.key.includes("rate");
}

function cellValue(row: ReportRow, column: TableColumn): string | number {
  const value = row[column.key];
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

function displayValue(row: ReportRow, column: TableColumn): string {
  const value = cellValue(row, column);
  if (value === "") return "";
  if (typeof value === "number" && isAmountColumn(column)) return formatCurrency(value);
  if (typeof value === "number") return formatNumber(value);
  return String(value);
}

function summaryLabel(key: string): string {
  return key.replace(/_/g, " ").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export default function TaxComplianceReportsPage({ mode }: { mode: Mode }) {
  const toast = useToast();
  const selectedCompanyId = useSelectedCompanyId();
  const selectedBookId = useSelectedBookId();
  const defaultReport = mode === "gst" ? "combined" : "vouchers";
  const [activeReport, setActiveReport] = useState<ReportType>(defaultReport);
  const [filters, setFilters] = useState<ReportFilters>({
    date_from: fyStartIso(),
    date_to: todayIso(),
    search: "",
    tds_section: "",
  });
  const [autoDateRange, setAutoDateRange] = useState(false);
  const [dateScopeKey, setDateScopeKey] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [summary, setSummary] = useState<Record<string, string | number | null>>({});
  const [total, setTotal] = useState(0);
  const [selectedVoucherId, setSelectedVoucherId] = useState<number | null>(null);

  const reportBlocks = mode === "gst" ? GST_REPORTS : TDS_REPORTS;
  const endpoint = mode === "gst" ? "/reports/gst-compliance" : "/reports/tds-compliance";
  const reportScopeKey = `${mode}:${selectedCompanyId || ""}:${selectedBookId || ""}`;
  const effectiveReport = reportBlocks.some((report) => report.key === activeReport) ? activeReport : defaultReport;
  const columns = useMemo<TableColumn[]>(() => {
    if (mode === "gst") return GST_COLUMNS[effectiveReport as GstReportType] || GST_COLUMNS.combined;
    return TDS_COLUMNS[effectiveReport as TdsReportType] || TDS_COLUMNS.vouchers;
  }, [effectiveReport, mode]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function openVoucher(row: ReportRow) {
    const voucherId = Number(row.voucher_id || 0);
    if (!voucherId) return;
    setSelectedVoucherId(voucherId);
  }

  function reportParams(queryFilters: ReportFilters, nextPage: number, nextPageSize: number) {
    return {
      company_id: selectedCompanyId,
      entity_book_id: selectedBookId || undefined,
      report_type: effectiveReport,
      date_from: queryFilters.date_from || undefined,
      date_to: queryFilters.date_to || undefined,
      search: queryFilters.search || undefined,
      tds_section: mode === "tds" && queryFilters.tds_section ? queryFilters.tds_section : undefined,
      page: nextPage,
      page_size: nextPageSize,
    };
  }

  async function load(
    nextPage = page,
    nextPageSize = pageSize,
    filterOverride: ReportFilters = filters,
    allowDateFallback = autoDateRange
  ) {
    if (!selectedCompanyId) {
      setRows([]);
      setSummary({});
      setTotal(0);
      return;
    }
    setLoading(true);
    try {
      const response = await api.get<ReportResponse>(endpoint, {
        params: reportParams(filterOverride, nextPage, nextPageSize),
      });
      let data = response.data;
      const hasAutoDateFilter = allowDateFallback && (filterOverride.date_from || filterOverride.date_to);
      if ((data.total || 0) === 0 && hasAutoDateFilter) {
        const retryFilters = { ...filterOverride, date_from: "", date_to: "" };
        const retry = await api.get<ReportResponse>(endpoint, {
          params: reportParams(retryFilters, nextPage, nextPageSize),
        });
        if ((retry.data.total || 0) > 0) {
          data = retry.data;
          setFilters(retryFilters);
          setAutoDateRange(false);
        }
      }
      setRows(data.items || []);
      setSummary(data.summary || {});
      setTotal(data.total || 0);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setActiveReport(defaultReport);
    setPage(1);
  }, [defaultReport]);

  useEffect(() => {
    let cancelled = false;
    setDateScopeKey("");
    if (!selectedCompanyId) {
      setRows([]);
      setSummary({});
      setTotal(0);
      setAutoDateRange(false);
      setFilters((prev) => ({ ...prev, date_from: fyStartIso(), date_to: todayIso() }));
      return () => {
        cancelled = true;
      };
    }

    async function initialiseDateRange() {
      let nextRange: Pick<ReportFilters, "date_from" | "date_to"> = { date_from: fyStartIso(), date_to: todayIso() };
      const loadLatestVoucher = async (companyId?: number | null, bookId?: number | null) => {
        const response = await api.get<LatestVoucherResponse>("/reports/vouchers", {
          params: {
            company_id: companyId || 0,
            entity_book_id: bookId || undefined,
            page: 1,
            page_size: 1,
          },
        });
        return response.data.items?.find((item) => item.voucher_date) || null;
      };

      try {
        let latestVoucherDate = "";
        try {
          latestVoucherDate = (await loadLatestVoucher(selectedCompanyId, selectedBookId))?.voucher_date || "";
        } catch {
          latestVoucherDate = "";
        }
        if (!latestVoucherDate && selectedBookId) {
          try {
            latestVoucherDate = (await loadLatestVoucher(selectedCompanyId, null))?.voucher_date || "";
          } catch {
            latestVoucherDate = "";
          }
        }
        if (latestVoucherDate) {
          nextRange = financialYearRangeFor(latestVoucherDate);
        }
      } catch {
        nextRange = { date_from: fyStartIso(), date_to: todayIso() };
      } finally {
        if (!cancelled) {
          setFilters((prev) => ({ ...prev, ...nextRange }));
          setAutoDateRange(true);
          setPage(1);
          setDateScopeKey(reportScopeKey);
        }
      }
    }

    initialiseDateRange();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, selectedCompanyId, selectedBookId]);

  useEffect(() => {
    if (!selectedCompanyId || dateScopeKey !== reportScopeKey) return;
    setPage(1);
    load(1, pageSize, filters, autoDateRange);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeReport, selectedCompanyId, selectedBookId, dateScopeKey]);

  function runReport() {
    if (!selectedCompanyId) {
      toast.warning("Select a company from the top bar first.");
      return;
    }
    setPage(1);
    load(1, pageSize);
  }

  async function fetchAllRows(): Promise<ReportRow[]> {
    if (!selectedCompanyId) return [];
    const out: ReportRow[] = [];
    const chunk = 500;
    let nextPage = 1;
    while (true) {
      const response = await api.get<ReportResponse>(endpoint, {
        params: {
          company_id: selectedCompanyId,
          entity_book_id: selectedBookId || undefined,
          report_type: effectiveReport,
          date_from: filters.date_from || undefined,
          date_to: filters.date_to || undefined,
          search: filters.search || undefined,
          tds_section: mode === "tds" && filters.tds_section ? filters.tds_section : undefined,
          page: nextPage,
          page_size: chunk,
        },
      });
      const batch = response.data.items || [];
      out.push(...batch);
      if (batch.length === 0 || out.length >= (response.data.total || 0)) break;
      nextPage += 1;
    }
    return out;
  }

  const exportColumns = useMemo<ExportColumn<ReportRow>[]>(
    () => columns.map((column) => ({ header: column.header, value: (row) => cellValue(row, column) })),
    [columns]
  );

  async function onExportCsv() {
    const data = await fetchAllRows();
    exportCsv(`${mode}_${String(effectiveReport)}_${new Date().toISOString().slice(0, 10)}`, exportColumns, data);
  }

  async function onExportExcel() {
    const data = await fetchAllRows();
    exportExcel(`${mode}_${String(effectiveReport)}_${new Date().toISOString().slice(0, 10)}`, exportColumns, data);
  }

  const summaryEntries = (Object.entries(summary) as Array<[string, string | number | null]>).slice(0, mode === "gst" ? 6 : 7);

  return (
    <div className="space-y-4 max-w-[1800px]">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{mode === "gst" ? "GST Reports" : "TDS Reports"}</h1>
          <div className="text-xs text-slate-500 mt-1">
            Scope: Company {selectedCompanyId || "-"} / Book {selectedBookId || "All"}
          </div>
        </div>
        <div className="text-right">
          <div className="text-xs text-slate-500">{formatNumber(total)} row(s)</div>
          <button
            onClick={() => load(page, pageSize)}
            disabled={loading || !selectedCompanyId}
            className="mt-1 h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Reload
          </button>
        </div>
      </div>

      <div className={`grid grid-cols-1 md:grid-cols-3 ${mode === "gst" ? "xl:grid-cols-6" : "xl:grid-cols-5"} gap-2`}>
        {reportBlocks.map((block) => {
          const active = effectiveReport === block.key;
          return (
            <button
              key={block.key}
              onClick={() => setActiveReport(block.key)}
              className={`rounded-xl border px-3 py-2 text-left transition ${
                active ? "border-primary-600 bg-primary-50" : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <div className={`text-xs font-semibold ${active ? "text-primary-700" : "text-slate-800"}`}>{block.title}</div>
              <div className="text-[10px] text-slate-500 mt-1 leading-snug">{block.hint}</div>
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
              onChange={(event) => {
                setAutoDateRange(false);
                setFilters((prev) => ({ ...prev, date_from: event.target.value }));
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={filters.date_to}
              onChange={(event) => {
                setAutoDateRange(false);
                setFilters((prev) => ({ ...prev, date_to: event.target.value }));
              }}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>

          <div className="relative min-w-[260px]">
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Search</label>
            <Search className="w-3.5 h-3.5 absolute left-3 bottom-2.5 text-slate-400" />
            <input
              value={filters.search}
              onChange={(event) => setFilters((prev) => ({ ...prev, search: event.target.value }))}
              placeholder="Voucher, party, GSTIN, narration"
              className="h-9 w-full pl-8 pr-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>

          {mode === "tds" ? (
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">TDS Section</label>
              <input
                value={filters.tds_section}
                onChange={(event) => setFilters((prev) => ({ ...prev, tds_section: event.target.value.toUpperCase() }))}
                placeholder="194C"
                className="h-9 w-28 px-3 rounded-lg border border-slate-200 text-xs uppercase"
              />
            </div>
          ) : null}

          <button
            onClick={runReport}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
          >
            <Filter className="w-3.5 h-3.5" />
            Run
          </button>

          <ExportButtons
            onExportCsv={onExportCsv}
            onExportExcel={onExportExcel}
            disabled={loading || total === 0 || !selectedCompanyId}
          />
        </div>
      </div>

      {summaryEntries.length ? (
        <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-6 gap-2">
          {summaryEntries.map(([key, value]) => (
            <div key={key} className="bg-white rounded-xl border border-slate-200 p-3">
              <div className="text-[10px] uppercase tracking-wide text-slate-500">{summaryLabel(key)}</div>
              <div className="mt-1 text-sm font-semibold text-slate-900">
                {typeof value === "number" ? formatCurrency(value) : value || "-"}
              </div>
            </div>
          ))}
        </div>
      ) : null}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-500 text-[10px] uppercase tracking-wider">
              <tr>
                {columns.map((column) => (
                  <th
                    key={column.key}
                    className={`px-3 py-2.5 font-semibold ${column.align === "right" ? "text-right" : "text-left"}`}
                  >
                    {column.header}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={columns.length} className="px-3 py-8 text-center text-slate-400">
                    Loading report...
                  </td>
                </tr>
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={columns.length} className="px-3 py-8 text-center text-slate-400">
                    No rows found for the selected filters.
                  </td>
                </tr>
              ) : (
                rows.map((row, index) => {
                  const clickable = Number(row.voucher_id || 0) > 0;
                  return (
                    <tr
                      key={`${row.voucher_id || "row"}_${index}`}
                      onClick={() => clickable && openVoucher(row)}
                      className={clickable ? "hover:bg-slate-50 cursor-pointer" : "hover:bg-slate-50"}
                    >
                      {columns.map((column) => (
                        <td
                          key={column.key}
                          className={`px-3 py-2.5 ${column.align === "right" ? "text-right tabular-nums" : ""}`}
                        >
                          {displayValue(row, column)}
                        </td>
                      ))}
                    </tr>
                  );
                })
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
                const nextSize = Number(event.target.value);
                setPageSize(nextSize);
                setPage(1);
                load(1, nextSize);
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

          <div className="flex items-center gap-2 text-xs">
            <button
              className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
              disabled={page <= 1 || loading}
              onClick={() => {
                const next = Math.max(1, page - 1);
                setPage(next);
                load(next, pageSize);
              }}
            >
              Prev
            </button>
            <span>
              Page {page} / {totalPages}
            </span>
            <button
              className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
              disabled={page >= totalPages || loading}
              onClick={() => {
                const next = Math.min(totalPages, page + 1);
                setPage(next);
                load(next, pageSize);
              }}
            >
              Next
            </button>
          </div>
        </div>
      </div>
      <VoucherDetailDrawer
        open={selectedVoucherId !== null}
        voucherId={selectedVoucherId}
        companyId={selectedCompanyId}
        bookId={selectedBookId}
        onClose={() => setSelectedVoucherId(null)}
      />
    </div>
  );
}
