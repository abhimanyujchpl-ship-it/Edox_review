import { startTransition, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import {
  AlertTriangle,
  ArrowDownCircle,
  ArrowUpCircle,
  Calculator,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronUp,
  Columns3,
  Database,
  Download,
  Eye,
  PencilLine,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  TimerReset,
  Wallet,
  X,
} from "lucide-react";
import { formatInr, getShowAmountDecimals, onAmountDecimalPreferenceChange, setShowAmountDecimals } from "../lib/currency";
import { TDS_INGESTION_MUTATION_EVENT, tdsApi } from "../lib/api";
import { formatDisplayDate, parseDisplayDate } from "../../lib/dateFormat";
import type {
  TdsAccountedDeductedRow,
  TdsAccountedPaidRow,
  TdsAccountedReconciliationRow,
  TdsAccountedResponse,
  TdsAccountedWithoutExpenseRow,
} from "../lib/types";

type ViewType = "deducted" | "paid" | "reconciliation";
type DeductedSubviewType = "with_expense_party" | "with_expense_without_party" | "without_expense" | "final";
type ReceivableTransactionSection = "final" | "pending_required_details";
const FINAL_DEDUCTED_SUBVIEW: DeductedSubviewType = "final";

const RECEIVABLE_TRANSACTION_SECTIONS: Array<{ key: ReceivableTransactionSection; label: string }> = [
  { key: "final", label: "Final TDS Receivable Transactions" },
  { key: "pending_required_details", label: "Transactions Pending Required Details" },
];

type DeductedColumnKey =
  | "branch"
  | "edox_id"
  | "accounting_date"
  | "voucher_type"
  | "voucher_no"
  | "ref_type"
  | "ref_no"
  | "narration"
  | "party_name"
  | "party_pan"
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
  | "manual_voucher_type"
  | "manual_voucher_no"
  | "transaction_map"
  | "section_map"
  | "section_map_status"
  | "remarks"
  | "source"
  | "action"
  | "expense_tag"
  | "invoice_no"
  | "without_expense_action";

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
  { key: "edox_id", label: "EDOX ID", render: (row) => String((row as Record<string, unknown>).edox_id || "-") },
  { key: "accounting_date", label: "Accounting Date", render: (row) => formatDisplayDate(row.accounting_date) },
  { key: "voucher_type", label: "Voucher Type", render: (row) => row.voucher_type || "-" },
  { key: "voucher_no", label: "Voucher Number", render: (row) => row.voucher_no || "-" },
  { key: "ref_type", label: "Reference Type", render: (row) => row.ref_type || "-" },
  { key: "ref_no", label: "Reference Number", render: (row) => row.ref_no || "-" },
  { key: "narration", label: "Narration", render: (row) => row.narration || "-", compact: true },
  { key: "party_name", label: "Party Name", render: (row) => row.party_name || "-" },
  { key: "party_pan", label: "TAN", render: (row) => String((row as Record<string, unknown>).party_tan || "-") },
  { key: "nature_of_transaction_ledger_name", label: "Nature / Ledger Name", render: (row) => row.nature_of_transaction_ledger_name || "-", compact: true },
  { key: "taxable_value", label: "Taxable Value", render: (row) => <AmountCell value={row.taxable_value} /> },
  { key: "gst_total", label: "GST Total", render: (row) => <AmountCell value={row.gst_total} /> },
  { key: "invoice_value", label: "Invoice Value", render: (row) => <AmountCell value={row.invoice_value} /> },
  { key: "tds_deducted", label: "TDS/TCS Accounted", render: (row) => <AmountCell value={row.tds_deducted} /> },
  { key: "tds_ledger_name", label: "TDS/TCS Ledger Name", render: (row) => row.tds_ledger_name || "-", compact: true },
  { key: "party_amount_calculated", label: "Party Amount (Calculated)", render: (row) => <AmountCell value={row.party_amount_calculated} /> },
  { key: "party_amount_actual", label: "Party Amount (Actual)", render: (row) => <AmountCell value={row.party_amount_actual} /> },
  {
    key: "match_status",
    label: "Match Status",
    render: (row) => <StatusBadge status={row.match_status || "Mismatch"} />,
  },
  { key: "section_map", label: "Section Map", render: (row) => String((row as Record<string, unknown>).section_map || "-") },
  { key: "section_map_status", label: "Status", render: (row) => String((row as Record<string, unknown>).section_map_status || "Auto") },
  { key: "remarks", label: "Remarks", render: (row) => row.remarks || "-", compact: true },
  { key: "source", label: "Source", render: (row) => resolveReceivableSource(row as Record<string, unknown>) || "-" },
  { key: "action", label: "Action", render: () => "" },
];

const WITHOUT_EXPENSE_COLUMNS: Array<ColumnDef<TdsAccountedWithoutExpenseRow> & { key: DeductedColumnKey }> = [
  { key: "branch", label: "Branch", render: (row) => row.branch || "-" },
  { key: "accounting_date", label: "Accounting Date", render: (row) => formatDisplayDate(row.accounting_date) },
  { key: "voucher_type", label: "Vch Type", render: (row) => row.voucher_type || "-" },
  { key: "voucher_no", label: "Vch No", render: (row) => row.voucher_no || "-" },
  { key: "ref_type", label: "Reference Type", render: (row) => row.ref_type || "-" },
  { key: "ref_no", label: "Reference Number", render: (row) => row.ref_no || "-" },
  { key: "narration", label: "Narration", render: (row) => row.narration || "-", compact: true },
  { key: "party_name", label: "Party Name", render: (row) => row.party_name || "-" },
  { key: "party_pan", label: "TAN", render: (row) => String((row as Record<string, unknown>).party_tan || "-") },
  { key: "tds_ledger_name", label: "TDS/TCS Ledger Name", render: (row) => row.tds_ledger_name || "-", compact: true },
  { key: "tds_deducted", label: "TDS/TCS Accounted", render: (row) => <AmountCell value={row.tds_deducted} /> },
  { key: "party_amount_calculated", label: "Party Amount (Calculated)", render: (row) => <AmountCell value={row.party_amount_calculated} /> },
  { key: "party_amount_actual", label: "Party Amount (Actual)", render: (row) => <AmountCell value={row.party_amount_actual} /> },
  { key: "match_status", label: "Match Status", render: (row) => <StatusBadge status={row.match_status || "Mismatch"} /> },
  { key: "manual_voucher_type", label: "Vch typ", render: (row) => row.manual_voucher_type || row.voucher_type || "-" },
  { key: "manual_voucher_no", label: "Vch no", render: (row) => row.manual_voucher_no || row.voucher_no || "-" },
  { key: "transaction_map", label: "Transaction Map", render: (row) => row.transaction_map || "-" },
  { key: "expense_tag", label: "Expense Tag", render: (row) => row.expense_tag || "-" },
  { key: "invoice_no", label: "Invoice No", render: (row) => row.invoice_no || "-" },
  { key: "remarks", label: "Remarks", render: (row) => row.remarks || "-", compact: true },
  { key: "source", label: "Source", render: (row) => resolveReceivableSource(row as Record<string, unknown>) || "-" },
  { key: "without_expense_action", label: "Action", render: (row) => row.without_expense_action || "pending" },
];

const PAID_COLUMNS: Array<ColumnDef<TdsAccountedPaidRow> & { key: PaidColumnKey }> = [
  { key: "branch", label: "Branch", render: (row) => row.branch || "-" },
  { key: "accounting_date", label: "Accounting Date", render: (row) => formatDisplayDate(row.accounting_date) },
  { key: "voucher_type", label: "Voucher Type", render: (row) => row.voucher_type || "-" },
  { key: "voucher_no", label: "Voucher Number", render: (row) => row.voucher_no || "-" },
  { key: "ref_type", label: "Reference Type", render: (row) => row.ref_type || "-" },
  { key: "ref_no", label: "Reference Number", render: (row) => row.ref_no || "-" },
  { key: "narration", label: "Narration", render: (row) => row.narration || "-", compact: true },
  { key: "tds_ledger_name", label: "TDS/TCS Ledger Name", render: (row) => row.tds_ledger_name || "-" },
  { key: "amount_paid", label: "Amount Paid", render: (row) => <AmountCell value={row.amount_paid ?? row.tds_paid_amount} /> },
  { key: "bank_cash_ledger_name", label: "Bank/Cash Ledger", render: (row) => row.bank_cash_ledger_name || "-" },
  { key: "remarks", label: "Remarks", render: (row) => row.remarks || "-", compact: true },
];

const RECO_COLUMNS: Array<ColumnDef<TdsAccountedReconciliationRow> & { key: RecoColumnKey }> = [
  { key: "branch", label: "Branch", render: (row) => row.branch || "-" },
  { key: "financial_year", label: "Financial Year", render: (row) => row.financial_year || "-" },
  { key: "month_label", label: "Month", render: (row) => row.month_label || "-" },
  { key: "tds_ledger_name", label: "TDS/TCS Ledger Name", render: (row) => row.tds_ledger_name || "-", compact: true },
  { key: "opening_balance", label: "Uploaded Opening Balance", render: (row) => <AmountCell value={row.opening_balance} /> },
  { key: "total_tds_deducted", label: "Total TDS/TCS Accounted", render: (row) => <AmountCell value={row.total_tds_deducted} /> },
  { key: "total_tds_paid", label: "Total TDS Paid", render: (row) => <AmountCell value={row.total_tds_paid} /> },
  { key: "calculated_closing_balance", label: "Calculated Closing Balance", render: (row) => <AmountCell value={row.calculated_closing_balance} /> },
  { key: "uploaded_closing_balance", label: "Uploaded Closing Balance", render: (row) => <AmountCell value={row.uploaded_closing_balance} /> },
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

function ensureSourceBeforeDeductedAction(columnKeys: string[]): string[] {
  const sourceIndex = columnKeys.indexOf("source");
  const actionIndex = columnKeys.indexOf("action");
  if (sourceIndex >= 0 && (actionIndex < 0 || sourceIndex < actionIndex)) return columnKeys;
  const next: string[] = [];
  let inserted = false;
  columnKeys.filter((key) => key !== "source").forEach((key) => {
    if (!inserted && key === "action") {
      next.push("source");
      inserted = true;
    }
    next.push(key);
  });
  if (!inserted) next.push("source");
  return next;
}

const INITIAL_COLUMN_FILTERS: Record<ViewType, Record<string, string[]>> = {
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
const WITHOUT_EXPENSE_ACTION_OPTIONS = ["pending", "tagged", "hold", "skip"] as const;
const MAX_COLUMN_FILTER_OPTIONS = 250;
const DEFAULT_ACCOUNTED_LOAD_ESTIMATE_MS = 24_000;
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
const SECTION_MAP_OPTIONS = [
  "192",
  "192A",
  "193",
  "194",
  "194A",
  "194B",
  "194BB",
  "194C",
  "194D",
  "194DA",
  "194E",
  "194G",
  "194H",
  "194I",
  "194IA",
  "194IB",
  "194IC",
  "194J",
  "194JA",
  "194JB",
  "194K",
  "194LA",
  "194M",
  "194N",
  "194O",
  "194P",
  "194Q",
  "194R",
  "194S",
  "195",
  "196A",
  "196B",
  "196C",
  "196D",
  "206C",
  "206CA",
  "206CB",
  "206CC",
  "206CD",
  "206CE",
  "206CF",
  "206CG",
  "206CH",
  "206CI",
  "206CJ",
  "206CK",
] as const;

const DEFAULT_FILTER_POPUP_STATE: ReceivableFilterPopupState = {
  open: false,
  columnKey: "",
  top: 0,
  left: 0,
  width: 360,
  maxHeight: 420,
};

type CoaPanLookup = {
  byBranchLedger: Map<string, CoaLedgerIdentity>;
  byLedger: Map<string, CoaLedgerIdentity>;
  byBranchPartyName: Map<string, CoaLedgerIdentity>;
  byPartyName: Map<string, CoaLedgerIdentity>;
};

type CoaLedgerIdentity = {
  pan: string;
  tan: string;
};

type CoaSectionMappingLookup = {
  byBranchLedger: Map<string, string>;
  byLedger: Map<string, string>;
};

type WithoutExpenseSaveSummary = {
  received: number;
  inserted: number;
  updated: number;
  skipped: number;
  skipped_missing_key?: number;
  skipped_duplicate_in_request?: number;
  skipped_locked?: number;
  skipped_unchanged?: number;
};

type ReceivableSectionMapDraft = {
  section_map: string;
  remarks: string;
  section_map_status: "Auto" | "Manual";
};

type ReceivableSectionMapSaveSummary = {
  received: number;
  inserted: number;
  updated: number;
  skipped: number;
};

type ReceivableFilterPopupState = {
  open: boolean;
  columnKey: string;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};

type ReceivableSortState = {
  view: ViewType;
  columnKey: string;
  dir: "asc" | "desc";
} | null;

type AccountedPageCacheEntry = {
  response: TdsAccountedResponse;
  cachedAt: number;
};

type AccountedPageInFlightEntry = {
  startedAt: number;
  estimateMs: number;
  controller: AbortController;
  promise: Promise<TdsAccountedResponse>;
};

type AccountedLoadOptions = {
  force?: boolean;
};

const ACCOUNTED_PAGE_CACHE = new Map<string, AccountedPageCacheEntry>();
const ACCOUNTED_PAGE_IN_FLIGHT = new Map<string, AccountedPageInFlightEntry>();
const ACCOUNTED_PAGE_CACHE_MAX_AGE_MS = 10 * 60 * 1000;
const ACCOUNTED_PAGE_CACHE_REVALIDATE_AFTER_MS = 45 * 1000;
const DEFAULT_BOOKS_SOURCE_OPTIONS = [
  "Edox Connector",
  "Edox Books",
  "Tally-Ledger",
  "Tally-Transaction",
  "Zoho-Ledger",
  "Zoho-Transaction",
];

function getAccountedCacheScope() {
  try {
    const scopedCompanyId = getSelectedEntityContext();
    return [
      scopedCompanyId ? String(scopedCompanyId) : localStorage.getItem("selected_company_id") || "",
      localStorage.getItem("selected_license_id") || "",
    ].join("|");
  } catch {
    return "";
  }
}

function makeAccountedPageCacheKey(params: {
  view: ViewType;
  deductedSubview: DeductedSubviewType;
  taxYear: string;
  month: string;
  branch: string;
  tdsLedgerName: string;
  booksSource: string;
}) {
  return JSON.stringify({
    scope: getAccountedCacheScope(),
    view: params.view,
    deductedSubview: params.view === "deducted" ? params.deductedSubview : "",
    taxYear: String(params.taxYear || "").trim(),
    month: String(params.month || "all").trim().toLowerCase(),
    branch: String(params.branch || "").trim().toLowerCase(),
    tdsLedgerName: String(params.tdsLedgerName || "").trim().toLowerCase(),
    booksSource: String(params.booksSource || "").trim().toLowerCase(),
  });
}

function pruneAccountedPageCache() {
  if (ACCOUNTED_PAGE_CACHE.size <= 24) return;
  const oldest = Array.from(ACCOUNTED_PAGE_CACHE.entries()).sort((a, b) => a[1].cachedAt - b[1].cachedAt)[0];
  if (oldest) ACCOUNTED_PAGE_CACHE.delete(oldest[0]);
}

function clearAccountedPageCache() {
  ACCOUNTED_PAGE_CACHE.clear();
  ACCOUNTED_PAGE_IN_FLIGHT.clear();
}

function toReceivablesCopy(value: string) {
  return String(value || "")
    .replace(/TDS\s+Payable/g, "TDS/TCS Ledger")
    .replace(/TDS\s+payable/g, "TDS/TCS Ledger")
    .replace(/tds\s+payable/g, "TDS/TCS Ledger")
    .replace(/tds_payable/g, "tds_receivable");
}

export default function TdsReceivablesPage() {
  const [view, setView] = useState<ViewType>("deducted");
  const [taxYear, setTaxYear] = useState("");
  const [month, setMonth] = useState("all");
  const [branch, setBranch] = useState("");
  const [tdsLedgerName, setTdsLedgerName] = useState("");
  const [booksSource, setBooksSource] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"" | "csv" | "xlsx">("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<TdsAccountedResponse | null>(null);
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [loadingStartedAt, setLoadingStartedAt] = useState<number | null>(null);
  const [loadingEstimateMs, setLoadingEstimateMs] = useState(DEFAULT_ACCOUNTED_LOAD_ESTIMATE_MS);
  const [columnMenuOpen, setColumnMenuOpen] = useState(false);
  const [showDecimals, setShowDecimalsState] = useState(getShowAmountDecimals());
  const [summaryExpanded, setSummaryExpanded] = useState(true);
  const [visibleColumnsByView, setVisibleColumnsByView] = useState<Record<ViewType, string[]>>(DEFAULT_VISIBLE_COLUMNS);
  const [columnFiltersByView, setColumnFiltersByView] = useState<Record<ViewType, Record<string, string[]>>>(INITIAL_COLUMN_FILTERS);
  const [rowsPerPageByView, setRowsPerPageByView] = useState<Record<ViewType, number>>(DEFAULT_ROWS_PER_PAGE);
  const [pageByView, setPageByView] = useState<Record<ViewType, number>>(INITIAL_PAGE_BY_VIEW);
  const deductedSubview = FINAL_DEDUCTED_SUBVIEW;
  const [receivableTransactionSection, setReceivableTransactionSection] = useState<ReceivableTransactionSection>("final");
  const [deductedMissingPanOnly, setDeductedMissingPanOnly] = useState(false);
  const [coaPanRows, setCoaPanRows] = useState<Record<string, unknown>[]>([]);
  const [coaSectionMappingRows, setCoaSectionMappingRows] = useState<Record<string, unknown>[]>([]);
  const [receivableSavedSectionMaps, setReceivableSavedSectionMaps] = useState<Record<string, ReceivableSectionMapDraft>>({});
  const [receivableSectionDrafts, setReceivableSectionDrafts] = useState<Record<string, ReceivableSectionMapDraft>>({});
  const [receivableEditingRows, setReceivableEditingRows] = useState<Record<string, boolean>>({});
  const [receivableSectionSaving, setReceivableSectionSaving] = useState(false);
  const [receivableSectionSaveSummary, setReceivableSectionSaveSummary] = useState<ReceivableSectionMapSaveSummary | null>(null);
  const [sortState, setSortState] = useState<ReceivableSortState>(null);
  const [filterPopup, setFilterPopup] = useState<ReceivableFilterPopupState>(DEFAULT_FILTER_POPUP_STATE);
  const [filterSearch, setFilterSearch] = useState("");
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const [withoutExpenseDrafts, setWithoutExpenseDrafts] = useState<
    Record<
      string,
      {
        expense_tag: string;
        invoice_no: string;
        without_expense_action: string;
        manual_voucher_type: string;
        manual_voucher_no: string;
        transaction_map: string;
      }
    >
  >({});
  useEffect(() => {
    setVisibleColumnsByView((prev) => {
      const current = prev.deducted || [];
      const nextDeducted = ensureSourceBeforeDeductedAction(current);
      if (nextDeducted === current) return prev;
      return { ...prev, deducted: nextDeducted };
    });
  }, []);
  const [withoutExpenseSaving, setWithoutExpenseSaving] = useState(false);
  const [withoutExpenseSaveSummary, setWithoutExpenseSaveSummary] = useState<WithoutExpenseSaveSummary | null>(null);
  const [balanceDetailsModal, setBalanceDetailsModal] = useState<null | "opening" | "closing">(null);
  const latestLoadRequestRef = useRef(0);
  const skipNextViewLoadRef = useRef(false);
  const isMountedRef = useRef(true);
  const accountedRequestAbortRef = useRef<AbortController | null>(null);
  const scheduledViewLoadTimerRef = useRef<number | null>(null);
  const filterSearchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      // Invalidate any in-flight response handlers after unmount.
      latestLoadRequestRef.current += 1;
      if (scheduledViewLoadTimerRef.current !== null) {
        window.clearTimeout(scheduledViewLoadTimerRef.current);
        scheduledViewLoadTimerRef.current = null;
      }
      accountedRequestAbortRef.current = null;
    };
  }, []);

  async function loadCoaPanLookup() {
    const companyId = getSelectedEntityContext();
    if (!companyId) {
      setCoaPanRows([]);
      setCoaSectionMappingRows([]);
      return;
    }
    try {
      const [coaResponse, mappingResponse] = await Promise.all([
        tdsApi.loadTdsReceivablesChartOfAccounts({ company_id: companyId, view: "preview" }),
        tdsApi.listTdsPayableLedgerMappings({ company_id: companyId }),
      ]);
      setCoaPanRows(Array.isArray(coaResponse?.rows) ? coaResponse.rows : []);
      setCoaSectionMappingRows(Array.isArray(mappingResponse?.rows) ? mappingResponse.rows : []);
    } catch {
      setCoaPanRows([]);
      setCoaSectionMappingRows([]);
    }
  }

  useEffect(() => {
    void loadCoaPanLookup();
    const onSelectedCompanyChange = () => {
      void loadCoaPanLookup();
    };
    const onIngestionMutation = (event: Event) => {
      const detail = (event as CustomEvent<{ ingestion_type?: string }>).detail || {};
      if (String(detail.ingestion_type || "") !== "chart_of_accounts") return;
      void loadCoaPanLookup();
    };
    window.addEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    window.addEventListener(TDS_INGESTION_MUTATION_EVENT, onIngestionMutation as EventListener);
    return () => {
      window.removeEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
      window.removeEventListener(TDS_INGESTION_MUTATION_EVENT, onIngestionMutation as EventListener);
    };
  }, []);

  async function loadReceivableSectionMaps() {
    const companyId = getSelectedProfileEntityContext() || getSelectedEntityContext();
    if (!companyId) {
      setReceivableSavedSectionMaps({});
      setReceivableSectionDrafts({});
      setReceivableEditingRows({});
      return;
    }
    try {
      const response = await tdsApi.loadTdsReceivablesSectionMaps({ company_id: companyId });
      const rows = Array.isArray(response?.rows) ? response.rows : [];
      const next: Record<string, ReceivableSectionMapDraft> = {};
      rows.forEach((row: Record<string, unknown>) => {
        const rowKey = String(row?.record_key || "").trim();
        if (!rowKey) return;
        next[rowKey] = {
          section_map: String(row?.section_map || "").trim(),
          remarks: String(row?.remarks || "").trim(),
          section_map_status: String(row?.section_map_status || row?.status || "").trim().toLowerCase() === "manual" ? "Manual" : "Auto",
        };
      });
      setReceivableSavedSectionMaps(next);
      setReceivableSectionDrafts({});
      setReceivableEditingRows({});
    } catch {
      setReceivableSavedSectionMaps({});
    }
  }

  useEffect(() => {
    void loadReceivableSectionMaps();
    const onSelectedCompanyChange = () => {
      void loadReceivableSectionMaps();
    };
    window.addEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    return () => {
      window.removeEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    };
  }, []);

  async function load(
    next?: Partial<{ taxYear: string; month: string; branch: string; tdsLedgerName: string; booksSource: string }>,
    requestedView?: ViewType,
    requestedDeductedSubview?: DeductedSubviewType,
    options: AccountedLoadOptions = {},
  ) {
    if (!isMountedRef.current) return false;
    const effectiveView = requestedView ?? view;
    const effectiveDeductedSubview = FINAL_DEDUCTED_SUBVIEW;
    const queryTaxYear = next?.taxYear ?? taxYear;
    const queryMonth = next?.month ?? month;
    const queryBranch = next?.branch ?? branch;
    const queryTdsLedgerName = next?.tdsLedgerName ?? tdsLedgerName;
    const queryBooksSource = next?.booksSource ?? booksSource;
    const cacheKey = makeAccountedPageCacheKey({
      view: effectiveView,
      deductedSubview: effectiveDeductedSubview,
      taxYear: queryTaxYear,
      month: queryMonth,
      branch: queryBranch,
      tdsLedgerName: queryTdsLedgerName,
      booksSource: queryBooksSource,
    });
    const cachedEntry = ACCOUNTED_PAGE_CACHE.get(cacheKey);
    const cachedAgeMs = cachedEntry ? Date.now() - cachedEntry.cachedAt : Number.POSITIVE_INFINITY;
    const hasUsableCache = Boolean(cachedEntry && cachedAgeMs <= ACCOUNTED_PAGE_CACHE_MAX_AGE_MS);
    const sharedInFlightEntry = options.force ? undefined : ACCOUNTED_PAGE_IN_FLIGHT.get(cacheKey);
    const requestId = latestLoadRequestRef.current + 1;
    latestLoadRequestRef.current = requestId;
    const shouldReuseInFlight = Boolean(sharedInFlightEntry);
    const requestAbortController = shouldReuseInFlight ? sharedInFlightEntry!.controller : new AbortController();
    if (!shouldReuseInFlight) {
      if (accountedRequestAbortRef.current) {
        accountedRequestAbortRef.current.abort();
      }
      accountedRequestAbortRef.current = requestAbortController;
    }
    const shouldShowLoader = !cachedEntry;
    const requestStartedAt = shouldReuseInFlight ? sharedInFlightEntry!.startedAt : Date.now();
    const requestEstimateMs = shouldReuseInFlight
      ? sharedInFlightEntry!.estimateMs
      : resolveAccountedLoadEstimateMs(effectiveView, effectiveDeductedSubview);
    if (shouldShowLoader) {
      const elapsedMs = Math.max(0, Date.now() - requestStartedAt);
      const resumedProgress = Math.min(94, Math.max(6, Math.round(6 + (elapsedMs / requestEstimateMs) * 88)));
      setLoadingStartedAt(requestStartedAt);
      setLoadingEstimateMs(requestEstimateMs);
      setLoadingProgress(resumedProgress);
      setLoading(true);
    }
    setError("");
    let didScheduleResponse = false;
    const applyResponse = (response: TdsAccountedResponse) => {
      didScheduleResponse = true;
      // Defer large table state updates so navigation clicks stay responsive.
      startTransition(() => {
        if (!isMountedRef.current || requestId !== latestLoadRequestRef.current) return;
        setData(response);
        const responseTaxYear = String(response.filters.tax_year || response.filters.financial_year || "").trim();
        const normalizedTaxYear = FIXED_TAX_YEAR_OPTIONS.includes(responseTaxYear as (typeof FIXED_TAX_YEAR_OPTIONS)[number])
          ? responseTaxYear
          : "";
        setTaxYear(next?.taxYear ?? normalizedTaxYear);
        setMonth(response.filters.month || "all");
        setBranch(response.filters.branch || "");
        setTdsLedgerName(response.filters.tds_ledger_name || "");
        setBooksSource(response.filters.books_source || "");
        setLoadingProgress(100);
        setLoading(false);
      });
    };
    if (cachedEntry) {
      applyResponse(cachedEntry.response);
      if (!options.force && hasUsableCache && cachedAgeMs <= ACCOUNTED_PAGE_CACHE_REVALIDATE_AFTER_MS) {
        if (!shouldReuseInFlight && accountedRequestAbortRef.current === requestAbortController) {
          accountedRequestAbortRef.current = null;
        }
        return true;
      }
    }

    let requestPromise: Promise<TdsAccountedResponse>;
    if (shouldReuseInFlight && sharedInFlightEntry) {
      requestPromise = sharedInFlightEntry.promise;
    } else {
      requestPromise = tdsApi.tdsReceivablesTransactions({
        company_id: getSelectedEntityContext() || undefined,
        tax_year: queryTaxYear,
        month: queryMonth,
        branch: queryBranch,
        tds_ledger_name: queryTdsLedgerName,
        books_source: queryBooksSource,
        table: effectiveView,
        deducted_subview: effectiveView === "deducted" ? effectiveDeductedSubview : undefined,
        fast: false,
        include_rows: false,
        signal: requestAbortController.signal,
      }).then((response) => {
        ACCOUNTED_PAGE_CACHE.set(cacheKey, { response, cachedAt: Date.now() });
        pruneAccountedPageCache();
        return response;
      });
      ACCOUNTED_PAGE_IN_FLIGHT.set(cacheKey, {
        startedAt: requestStartedAt,
        estimateMs: requestEstimateMs,
        controller: requestAbortController,
        promise: requestPromise,
      });
      void requestPromise.finally(() => {
        const existing = ACCOUNTED_PAGE_IN_FLIGHT.get(cacheKey);
        if (existing?.promise === requestPromise) {
          ACCOUNTED_PAGE_IN_FLIGHT.delete(cacheKey);
        }
      });
    }
    try {
      const response = await requestPromise;
      if (!isMountedRef.current || requestId !== latestLoadRequestRef.current) return false;
      applyResponse(response);
      return true;
    } catch (e: any) {
      if (!isMountedRef.current || requestId !== latestLoadRequestRef.current) return Boolean(cachedEntry);
      if (e?.code === "ERR_CANCELED" || e?.name === "CanceledError") {
        return Boolean(cachedEntry);
      }
      if (cachedEntry) {
        return true;
      }
      const detail = e?.response?.data?.detail;
      const errorText =
        typeof detail === "string"
          ? detail
          : detail
            ? JSON.stringify(detail)
            : (e?.message || "Failed to load TDS Receivables data.");
      setError(errorText);
      return false;
    } finally {
      if (!shouldReuseInFlight && accountedRequestAbortRef.current === requestAbortController) {
        accountedRequestAbortRef.current = null;
      }
      if (shouldShowLoader && !didScheduleResponse && isMountedRef.current && requestId === latestLoadRequestRef.current) {
        setLoadingProgress(0);
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    let refreshTimer: number | null = null;
    const onIngestionMutation = () => {
      clearAccountedPageCache();
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      refreshTimer = window.setTimeout(() => {
        refreshTimer = null;
        void load(
          { taxYear, month, branch, tdsLedgerName, booksSource },
          view,
          view === "deducted" ? deductedSubview : undefined,
          { force: true },
        );
      }, 0);
    };
    window.addEventListener(TDS_INGESTION_MUTATION_EVENT, onIngestionMutation as EventListener);
    return () => {
      if (refreshTimer !== null) {
        window.clearTimeout(refreshTimer);
      }
      window.removeEventListener(TDS_INGESTION_MUTATION_EVENT, onIngestionMutation as EventListener);
    };
  }, [booksSource, branch, deductedSubview, month, taxYear, tdsLedgerName, view]);

  useEffect(() => {
    if (!loading || !loadingStartedAt) return;
    const timer = window.setInterval(() => {
      const elapsed = Date.now() - loadingStartedAt;
      const nextProgress = Math.min(94, Math.max(6, Math.round(6 + (elapsed / loadingEstimateMs) * 88)));
      setLoadingProgress((current) => Math.max(current, nextProgress));
    }, 300);
    return () => window.clearInterval(timer);
  }, [loading, loadingEstimateMs, loadingStartedAt]);

  useEffect(() => {
    if (skipNextViewLoadRef.current) {
      skipNextViewLoadRef.current = false;
      return;
    }
    if (scheduledViewLoadTimerRef.current !== null) {
      window.clearTimeout(scheduledViewLoadTimerRef.current);
      scheduledViewLoadTimerRef.current = null;
    }
    // Schedule load on next tick so StrictMode's mount/unmount probe can cancel duplicate startup requests.
    scheduledViewLoadTimerRef.current = window.setTimeout(() => {
      scheduledViewLoadTimerRef.current = null;
      void load(undefined, view, view === "deducted" ? "final" : undefined);
    }, 0);
    return () => {
      if (scheduledViewLoadTimerRef.current !== null) {
        window.clearTimeout(scheduledViewLoadTimerRef.current);
        scheduledViewLoadTimerRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view]);
  useEffect(() => {
    if (view === "deducted") return;
    setDeductedMissingPanOnly(false);
  }, [view]);

  useEffect(() => onAmountDecimalPreferenceChange(setShowDecimalsState), []);

  async function applyFilters() {
    setBusy(true);
    setMessage("");
    const ok = await load({ taxYear, month, branch, tdsLedgerName, booksSource }, view, view === "deducted" ? "final" : deductedSubview);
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
    setDeductedMissingPanOnly(false);
    setReceivableTransactionSection("final");
    if (view !== "deducted") {
      skipNextViewLoadRef.current = true;
      setView("deducted");
    }
    setMessage("");
    const ok = await load({ taxYear: "", month: "all", branch: "", tdsLedgerName: "", booksSource: "" }, "deducted", "final");
    if (ok) {
      setMessage("Filters reset.");
    }
    setBusy(false);
  }

  async function exportRows(format: "xlsx" | "csv") {
    try {
      setExporting(format);
      const blob = await tdsApi.exportTdsReceivables(view, format, {
        company_id: getSelectedEntityContext() || undefined,
        tax_year: taxYear,
        month,
        branch,
        tds_ledger_name: tdsLedgerName,
        books_source: booksSource,
      });
      downloadBlob(blob, `tds_receivables_${view}.${format}`);
      setMessage(`Exported ${view} data as ${format.toUpperCase()}.`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to export data.");
    } finally {
      setExporting("");
    }
  }

  const summary = data?.summary;
  const mappingWarning = toReceivablesCopy(
    String(data?.meta?.tds_receivable_mapping_message || data?.meta?.tds_payable_mapping_message || "").trim()
  );
  const mappingMissing = Boolean(data?.meta?.tds_receivable_mapping_missing ?? data?.meta?.tds_payable_mapping_missing);
  const coaPanLookup = useMemo<CoaPanLookup>(() => {
    const byBranchLedger = new Map<string, CoaLedgerIdentity>();
    const byLedger = new Map<string, CoaLedgerIdentity>();
    const byBranchPartyName = new Map<string, CoaLedgerIdentity>();
    const byPartyName = new Map<string, CoaLedgerIdentity>();
    coaPanRows.forEach((raw) => {
      const ledgerNames = uniqueNonEmptyText(
        raw?.ledger_name,
        raw?.["Ledger name"],
        raw?.["Ledger Name"],
        raw?.books_ledger_name,
        raw?.["Books Ledger Name"],
      );
      const partyNames = uniqueNonEmptyText(
        raw?.party_name,
        raw?.["Party Name"],
        raw?.customer_name,
        raw?.["Customer Name"],
        ...ledgerNames,
      );
      const branchName = String(raw?.branch ?? raw?.Branch ?? raw?.["Branch Name"] ?? "").trim();
      const pan = pickPreferredPan(raw?.pan, raw?.PAN, raw?.["Party PAN"]);
      const tan = pickPreferredTan(raw?.tan, raw?.TAN, raw?.party_tan, raw?.["Party TAN"]);
      if ((!ledgerNames.length && !partyNames.length) || (!pan && !tan)) return;
      const identity = { pan, tan };
      ledgerNames.forEach((ledgerName) => {
        const branchLedgerKey = buildBranchLedgerKey(branchName, ledgerName);
        if (branchLedgerKey && !byBranchLedger.has(branchLedgerKey)) {
          byBranchLedger.set(branchLedgerKey, identity);
        }
        const ledgerKey = normalizeTextKey(ledgerName);
        if (ledgerKey && !byLedger.has(ledgerKey)) {
          byLedger.set(ledgerKey, identity);
        }
      });
      partyNames.forEach((partyName) => {
        const branchPartyKey = buildBranchLedgerKey(branchName, partyName);
        if (branchPartyKey && !byBranchPartyName.has(branchPartyKey)) {
          byBranchPartyName.set(branchPartyKey, identity);
        }
        const partyKey = normalizeTextKey(partyName);
        if (partyKey && !byPartyName.has(partyKey)) {
          byPartyName.set(partyKey, identity);
        }
        const branchMatchKey = buildBranchPartyMatchKey(branchName, partyName);
        if (branchMatchKey && !byBranchPartyName.has(branchMatchKey)) {
          byBranchPartyName.set(branchMatchKey, identity);
        }
        const matchKey = normalizePartyMatchKey(partyName);
        if (matchKey && !byPartyName.has(matchKey)) {
          byPartyName.set(matchKey, identity);
        }
      });
    });
    return { byBranchLedger, byLedger, byBranchPartyName, byPartyName };
  }, [coaPanRows]);
  const coaSectionMappingLookup = useMemo<CoaSectionMappingLookup>(() => {
    const byBranchLedger = new Map<string, string>();
    const byLedger = new Map<string, string>();
    const priorityByKey = new Map<string, number>();
    const assign = (target: Map<string, string>, key: string, section: string, priority: number) => {
      if (!key || !section) return;
      const currentPriority = priorityByKey.get(key) ?? -1;
      if (target.has(key) && currentPriority > priority) return;
      target.set(key, section);
      priorityByKey.set(key, priority);
    };
    coaSectionMappingRows.forEach((raw) => {
      const section = normalizeReceivableSectionValue(
        raw?.section,
        raw?.manual_section,
        raw?.section_no,
        raw?.sectionNo,
        raw?.section_number,
        raw?.section_code,
        raw?.mapped_section,
        raw?.applicable_section,
        raw?.applicability_rule_section_no,
        raw?.rule_section_no,
        raw?.tds_rule_section_no,
        raw?.applicable_rule_section_no,
        raw?.tds_section,
        raw?.tds_section_code,
        raw?.tds_tcs_section,
      );
      if (!section) return;
      const ledgerNames = uniqueNonEmptyText(
        raw?.ledger_name,
        raw?.["Ledger name"],
        raw?.["Ledger Name"],
        raw?.books_ledger_name,
        raw?.["Books Ledger Name"],
      );
      if (!ledgerNames.length) return;
      const branchName = String(raw?.branch ?? raw?.Branch ?? raw?.["Branch Name"] ?? "").trim();
      const priority = String(raw?.mapping_update || "").trim().toLowerCase() === "manual" ? 2 : 1;
      ledgerNames.forEach((ledgerName) => {
        assign(byBranchLedger, buildBranchLedgerKey(branchName, ledgerName), section, priority);
        assign(byLedger, normalizeTextKey(ledgerName), section, priority);
      });
    });
    return { byBranchLedger, byLedger };
  }, [coaSectionMappingRows]);
  const responseDeductedSubview = data?.meta?.deducted_subview;
  const activeDeductedRows = useMemo(
    () => applyCoaIdentityToDeductedRows(data?.deducted_rows || [], coaPanLookup),
    [data?.deducted_rows, coaPanLookup],
  );
  const serverDeductedWithExpenseRows = useMemo(
    () => applyCoaIdentityToDeductedRows(data?.deducted_with_expense_rows || [], coaPanLookup),
    [data?.deducted_with_expense_rows, coaPanLookup],
  );
  const serverDeductedWithExpenseWithoutPartyRows = useMemo(
    () => applyCoaIdentityToDeductedRows(data?.deducted_with_expense_without_party_rows || [], coaPanLookup),
    [data?.deducted_with_expense_without_party_rows, coaPanLookup],
  );
  const serverDeductedWithoutExpenseRows = useMemo(
    () => applyCoaIdentityToDeductedRows(data?.deducted_without_expense_rows || [], coaPanLookup),
    [data?.deducted_without_expense_rows, coaPanLookup],
  );
  const serverDeductedFinalRows = useMemo(
    () => applyCoaIdentityToDeductedRows(data?.deducted_final_rows || [], coaPanLookup),
    [data?.deducted_final_rows, coaPanLookup],
  );
  const deductedWithExpenseRows =
    responseDeductedSubview === "with_expense_party"
      ? activeDeductedRows
      : (serverDeductedWithExpenseRows.length
        ? serverDeductedWithExpenseRows
        : activeDeductedRows.filter((row) => hasDeductedExpenseMapping(row) && hasDeductedPartyMapping(row)));
  const deductedWithExpenseWithoutPartyRows =
    responseDeductedSubview === "with_expense_without_party"
      ? activeDeductedRows
      : (serverDeductedWithExpenseWithoutPartyRows.length
        ? serverDeductedWithExpenseWithoutPartyRows
        : activeDeductedRows.filter((row) => hasDeductedExpenseMapping(row) && !hasDeductedPartyMapping(row)));
  const deductedWithoutExpenseRowsRaw =
    responseDeductedSubview === "without_expense"
      ? activeDeductedRows.filter(isDeductedMismatchRow) as TdsAccountedWithoutExpenseRow[]
      : (serverDeductedWithoutExpenseRows.length
        ? serverDeductedWithoutExpenseRows.filter(isDeductedMismatchRow)
        : activeDeductedRows.filter((row) => !hasDeductedExpenseMapping(row) && isDeductedMismatchRow(row)) as TdsAccountedWithoutExpenseRow[]);
  const deductedFinalRows =
    !responseDeductedSubview || responseDeductedSubview === "final" || responseDeductedSubview === "all"
      ? activeDeductedRows
      : (serverDeductedFinalRows.length ? serverDeductedFinalRows : []);
  const receivableAllRows = useMemo<Array<Record<string, unknown>>>(() => {
    if (loading) return [];
    return (deductedFinalRows as Array<Record<string, unknown>>).map((row, index) =>
      materializeReceivableSectionRow(
        row,
        index,
        receivableSavedSectionMaps,
        receivableSectionDrafts,
        coaSectionMappingLookup,
      ),
    );
  }, [coaSectionMappingLookup, deductedFinalRows, loading, receivableSavedSectionMaps, receivableSectionDrafts]);
  const receivableFinalRows = useMemo(
    () => receivableAllRows.filter(isReceivableFinalReadyRow),
    [receivableAllRows],
  );
  const receivablePendingRequiredRows = useMemo(
    () => receivableAllRows.filter((row) => !isReceivableFinalReadyRow(row)),
    [receivableAllRows],
  );
  const paidRows = data?.paid_rows || [];
  const reconciliationRows = data?.reconciliation_rows || [];
  const openingBalanceDetailRows = (data?.opening_balance_details || []).map((row) => ({
    branch: String(row.branch || "").trim(),
    tds_ledger_name: String(row.tds_ledger_name || "").trim(),
    financial_year: String(row.financial_year || "").trim(),
    amount: Number(row.opening_balance || 0),
  }));
  const uploadedClosingBalanceDetailRows = (data?.uploaded_closing_balance_details || []).map((row) => ({
    branch: String(row.branch || "").trim(),
    tds_ledger_name: String(row.tds_ledger_name || "").trim(),
    financial_year: String(row.financial_year || "").trim(),
    amount: Number(row.uploaded_closing_balance || 0),
  }));
  const openingBalanceDetailsResolved = openingBalanceDetailRows.length
    ? openingBalanceDetailRows
    : reconciliationRows.map((row) => ({
      branch: String(row.branch || "").trim(),
      tds_ledger_name: String(row.tds_ledger_name || "").trim(),
      financial_year: String(row.financial_year || "").trim(),
      amount: Number(row.opening_balance || 0),
    }));
  const uploadedClosingBalanceDetailsResolved = uploadedClosingBalanceDetailRows.length
    ? uploadedClosingBalanceDetailRows
    : reconciliationRows.map((row) => ({
      branch: String(row.branch || "").trim(),
      tds_ledger_name: String(row.tds_ledger_name || "").trim(),
      financial_year: String(row.financial_year || "").trim(),
      amount: Number(row.uploaded_closing_balance || 0),
    }));
  const shouldMaterializeWithoutExpenseRows = view === "deducted" && deductedSubview === "without_expense";

  const deductedWithoutExpenseRows = useMemo<TdsAccountedWithoutExpenseRow[]>(
    () => {
      if (!shouldMaterializeWithoutExpenseRows) return [];
      return deductedWithoutExpenseRowsRaw.map((row, index) => {
        const fallbackInvoice = String(row.invoice_no || row.ref_no || row.voucher_no || "").trim();
        const fallbackAction = String(row.without_expense_action || "pending").trim().toLowerCase();
        const normalizedAction = WITHOUT_EXPENSE_ACTION_OPTIONS.includes(fallbackAction as (typeof WITHOUT_EXPENSE_ACTION_OPTIONS)[number])
          ? fallbackAction
          : "pending";
        const recordKey = resolveWithoutExpenseRecordKey(row, index);
        return {
          ...row,
          expense_tag: String(row.expense_tag || "").trim(),
          invoice_no: fallbackInvoice,
          manual_voucher_type: String(row.manual_voucher_type || row.voucher_type || "").trim(),
          manual_voucher_no: String(row.manual_voucher_no || row.voucher_no || "").trim(),
          transaction_map: String(row.transaction_map || "").trim(),
          without_expense_record_key: recordKey,
          without_expense_action: normalizedAction,
        };
      });
    },
    [deductedWithoutExpenseRowsRaw, shouldMaterializeWithoutExpenseRows],
  );

  useEffect(() => {
    if (!shouldMaterializeWithoutExpenseRows) return;
    setWithoutExpenseDrafts({});
    setWithoutExpenseSaveSummary(null);
  }, [deductedWithoutExpenseRowsRaw, shouldMaterializeWithoutExpenseRows]);

  const withoutExpenseDisplayRows = useMemo<TdsAccountedWithoutExpenseRow[]>(
    () => {
      if (!shouldMaterializeWithoutExpenseRows) return [];
      return deductedWithoutExpenseRows.map((row, index) => {
        const rowKey = resolveWithoutExpenseRecordKey(row, index);
        const draft = withoutExpenseDrafts[rowKey];
        const materializedRow = draft
          ? {
            ...row,
            expense_tag: draft.expense_tag,
            invoice_no: draft.invoice_no,
            manual_voucher_type: draft.manual_voucher_type,
            manual_voucher_no: draft.manual_voucher_no,
            transaction_map: draft.transaction_map,
            without_expense_action: draft.without_expense_action,
          }
          : row;
        return applyWithoutExpenseSelection(materializedRow);
      });
    },
    [deductedWithoutExpenseRows, withoutExpenseDrafts, shouldMaterializeWithoutExpenseRows],
  );

  const withoutExpenseChangedRows = useMemo(() => {
    if (!shouldMaterializeWithoutExpenseRows) return [];
    const changed: TdsAccountedWithoutExpenseRow[] = [];
    withoutExpenseDisplayRows.forEach((row, index) => {
      const base = deductedWithoutExpenseRows[index];
      if (!base) return;
      const expenseChanged = normalizeCellValue(base.expense_tag) !== normalizeCellValue(row.expense_tag);
      const invoiceChanged = normalizeCellValue(base.invoice_no) !== normalizeCellValue(row.invoice_no);
      const actionChanged = normalizeCellValue(base.without_expense_action) !== normalizeCellValue(row.without_expense_action);
      const manualVchTypeChanged = normalizeCellValue(base.manual_voucher_type) !== normalizeCellValue(row.manual_voucher_type);
      const manualVchNoChanged = normalizeCellValue(base.manual_voucher_no) !== normalizeCellValue(row.manual_voucher_no);
      const transactionMapChanged = normalizeCellValue(base.transaction_map) !== normalizeCellValue(row.transaction_map);
      if (expenseChanged || invoiceChanged || actionChanged || manualVchTypeChanged || manualVchNoChanged || transactionMapChanged) {
        changed.push(row);
      }
    });
    return changed;
  }, [deductedWithoutExpenseRows, withoutExpenseDisplayRows, shouldMaterializeWithoutExpenseRows]);

  const columns = useMemo<Array<ColumnDef<any> & { key: string }>>(() => {
    if (view === "paid") return PAID_COLUMNS as Array<ColumnDef<any> & { key: string }>;
    if (view === "reconciliation") return RECO_COLUMNS as Array<ColumnDef<any> & { key: string }>;
    if (deductedSubview === "without_expense") return WITHOUT_EXPENSE_COLUMNS as Array<ColumnDef<any> & { key: string }>;
    return DEDUCTED_COLUMNS as Array<ColumnDef<any> & { key: string }>;
  }, [view, deductedSubview]);

  const visibleColumnKeys = view === "deducted"
    ? ensureSourceBeforeDeductedAction(visibleColumnsByView[view] || [])
    : (visibleColumnsByView[view] || []);
  const visibleColumns = useMemo(() => {
    if (view === "deducted" && deductedSubview === "without_expense") {
      return columns;
    }
    return columns.filter((col) => visibleColumnKeys.includes(col.key));
  }, [columns, deductedSubview, view, visibleColumnKeys]);
  const activeColumnFilters = columnFiltersByView[view] || {};
  const rowsPerPage = rowsPerPageByView[view] ?? 25;
  const page = pageByView[view] ?? 1;

  const baseRows = useMemo<Array<Record<string, unknown>>>(() => {
    if (view === "paid") return paidRows as Array<Record<string, unknown>>;
    if (view === "reconciliation") return reconciliationRows as Array<Record<string, unknown>>;
    if (deductedSubview === "with_expense_party") return deductedWithExpenseRows as Array<Record<string, unknown>>;
    if (deductedSubview === "with_expense_without_party") return deductedWithExpenseWithoutPartyRows as Array<Record<string, unknown>>;
    if (deductedSubview === "without_expense") return withoutExpenseDisplayRows as Array<Record<string, unknown>>;
    return receivableTransactionSection === "pending_required_details"
      ? receivablePendingRequiredRows
      : receivableFinalRows;
  }, [
    view,
    paidRows,
    reconciliationRows,
    deductedSubview,
    deductedWithExpenseRows,
    deductedWithExpenseWithoutPartyRows,
    withoutExpenseDisplayRows,
    receivableTransactionSection,
    receivablePendingRequiredRows,
    receivableFinalRows,
  ]);

  const rowsForCompute = useMemo<Array<Record<string, unknown>>>(() => {
    if (loading) return [];
    return baseRows;
  }, [baseRows, loading]);

  const booksSourceOptions = useMemo(() => {
    const seen = new Set<string>();
    const fixedOptions = DEFAULT_BOOKS_SOURCE_OPTIONS.filter((item) => {
      const key = normalizeTextKey(item);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    const dynamicValues: string[] = [];
    const addDynamicValue = (value: unknown) => {
      const text = String(value || "").trim();
      const key = normalizeTextKey(text);
      if (!text || !key || seen.has(key)) return;
      seen.add(key);
      dynamicValues.push(text);
    };
    (data?.options?.books_sources || []).forEach(addDynamicValue);
    rowsForCompute.forEach((row) => {
      addDynamicValue(resolveReceivableSource(row));
    });
    return [
      ...fixedOptions,
      ...dynamicValues.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })),
    ];
  }, [data?.options?.books_sources, rowsForCompute]);

  const receivableSectionChangedRows = useMemo(() => {
    if (view !== "deducted" || deductedSubview !== "final") return [];
    return rowsForCompute.filter((row) => {
      const rowKey = String(row.receivable_record_key || "").trim();
      return rowKey && Boolean(receivableSectionDrafts[rowKey]);
    });
  }, [deductedSubview, receivableSectionDrafts, rowsForCompute, view]);

  const columnFilterOptions = useMemo(() => {
    if (loading || !rowsForCompute.length) return {};
    const activeColumns = visibleColumns.length ? visibleColumns : columns;
    const byColumn: Record<string, string[]> = {};
    const scanRowLimit = Math.min(rowsForCompute.length, 5000);
    activeColumns.forEach((column) => {
      const values = new Set<string>();
      for (let rowIndex = 0; rowIndex < scanRowLimit; rowIndex += 1) {
        const row = rowsForCompute[rowIndex];
        const normalized = normalizeCellValue((row as Record<string, unknown>)[column.key], column.key);
        if (!normalized) continue;
        values.add(normalized);
        if (values.size >= MAX_COLUMN_FILTER_OPTIONS) {
          break;
        }
      }
      byColumn[column.key] = Array.from(values).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    });
    return byColumn;
  }, [columns, loading, rowsForCompute, visibleColumns]);

  const filteredRows = useMemo(() => {
    if (!rowsForCompute.length) return [];
    const q = search.trim().toLowerCase();
    const hasActiveColumnFilters = Object.values(activeColumnFilters).some((value) => Array.isArray(value) && value.length > 0);
    const applyMissingPanFilter = view === "deducted" && deductedMissingPanOnly;
    let nextRows = rowsForCompute.filter((row) => {
      if (applyMissingPanFilter && !isTdsDeductedPanMissingRow(row)) return false;
      const matchesSearch = !q || columns.some((col) => {
        const raw = (row as Record<string, unknown>)[col.key];
        if (Array.isArray(raw)) return raw.join(" ").toLowerCase().includes(q);
        return String(raw ?? "").toLowerCase().includes(q);
      });
      if (!matchesSearch) return false;
      return visibleColumns.every((col) => {
        const selected = activeColumnFilters[col.key] || [];
        if (!selected.length) return true;
        const raw = (row as Record<string, unknown>)[col.key];
        return selected.includes(normalizeCellValue(raw, col.key));
      });
    });
    if (sortState && sortState.view === view && sortState.columnKey) {
      const direction = sortState.dir === "asc" ? 1 : -1;
      nextRows = [...nextRows].sort((a, b) => {
        if (String(sortState.columnKey || "").toLowerCase().includes("date")) {
          const aTime = parseDisplayDate((a as Record<string, unknown>)[sortState.columnKey])?.getTime() || 0;
          const bTime = parseDisplayDate((b as Record<string, unknown>)[sortState.columnKey])?.getTime() || 0;
          return (aTime - bTime) * direction;
        }
        const aValue = normalizeCellValue((a as Record<string, unknown>)[sortState.columnKey], sortState.columnKey);
        const bValue = normalizeCellValue((b as Record<string, unknown>)[sortState.columnKey], sortState.columnKey);
        return aValue.localeCompare(bValue, undefined, { numeric: true, sensitivity: "base" }) * direction;
      });
    }
    return nextRows;
  }, [activeColumnFilters, columns, deductedMissingPanOnly, rowsForCompute, search, sortState, view, visibleColumns]);
  const deductedMissingPanCount = useMemo(
    () => (view === "deducted" ? rowsForCompute.filter((row) => isTdsDeductedPanMissingRow(row)).length : 0),
    [rowsForCompute, view],
  );

  const totalPages = rowsPerPage === 0 ? 1 : Math.max(1, Math.ceil(filteredRows.length / rowsPerPage));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const pagedRows = useMemo(() => {
    if (rowsPerPage === 0) return filteredRows;
    const start = (currentPage - 1) * rowsPerPage;
    return filteredRows.slice(start, start + rowsPerPage);
  }, [currentPage, filteredRows, rowsPerPage]);
  const pageStart = filteredRows.length ? (rowsPerPage === 0 ? 1 : (currentPage - 1) * rowsPerPage + 1) : 0;
  const pageEnd = filteredRows.length ? (rowsPerPage === 0 ? filteredRows.length : Math.min(currentPage * rowsPerPage, filteredRows.length)) : 0;

  const isMatched = !mappingMissing && (summary?.reconciliation_status || "").toLowerCase() === "matched";
  const selectedMonthLabel = data?.options?.months?.find((item) => item.value === month)?.label || "All Months";
  const receivableFinalCount = receivableFinalRows.length;
  const receivablePendingRequiredCount = receivablePendingRequiredRows.length;
  const tableHeading = receivableTransactionSection === "pending_required_details"
    ? "Transactions Pending Required Details"
    : "Final TDS Receivable Transactions";
  const showColumnPicker = !(view === "deducted" && deductedSubview === "without_expense");
  const loadingElapsedMs = loadingStartedAt ? Math.max(0, Date.now() - loadingStartedAt) : 0;
  const loadingLabel = `Loading ${tableHeading}`;

  const receivableSectionChangedCount = receivableSectionChangedRows.length;
  const receivableStorageCompanyId = getSelectedProfileEntityContext() || getSelectedEntityContext();
  const receivableSaveRecordCount = receivableFinalCount || receivableSectionChangedCount;
  const receivableCanSaveRecords = Boolean(receivableStorageCompanyId) && (receivableFinalCount > 0 || receivableSectionChangedCount > 0);
  const withoutExpenseChangedCount = withoutExpenseChangedRows.length;

  const popupOptions = useMemo(() => {
    if (!filterPopup.open) return [];
    const options = columnFilterOptions[filterPopup.columnKey] || [];
    const searchKey = filterSearch.trim().toLowerCase();
    return options.filter((option) => !searchKey || option.toLowerCase().includes(searchKey));
  }, [columnFilterOptions, filterPopup.columnKey, filterPopup.open, filterSearch]);

  useEffect(() => {
    if (!filterPopup.open) return;
    filterSearchInputRef.current?.focus();
  }, [filterPopup.open]);

  useEffect(() => {
    if (!filterPopup.open) return;
    const onResize = () => closeFilterPopup();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [filterPopup.open]);

  useEffect(() => {
    if (!filterPopup.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeFilterPopup();
        return;
      }
      if (event.key === "Enter") {
        applyFilterSelection(filterPopup.columnKey, filterTempSelection);
        closeFilterPopup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [filterPopup.columnKey, filterPopup.open, filterTempSelection]);

  function updateReceivableSectionDraft(row: Record<string, unknown>, patch: Partial<ReceivableSectionMapDraft>) {
    const rowKey = String(row.receivable_record_key || "").trim();
    if (!rowKey) return;
    setReceivableSectionDrafts((prev) => {
      const current = prev[rowKey] || {
        section_map: String(row.section_map || "").trim(),
        remarks: String(row.remarks || "").trim(),
        section_map_status: "Manual" as const,
      };
      return {
        ...prev,
        [rowKey]: {
          ...current,
          ...patch,
          section_map_status: "Manual",
        },
      };
    });
  }

  function startReceivableEdit(row: Record<string, unknown>) {
    const rowKey = String(row.receivable_record_key || "").trim();
    if (!rowKey) return;
    setReceivableSectionDrafts((prev) => ({
      ...prev,
      [rowKey]: prev[rowKey] || {
        section_map: String(row.section_map || "").trim(),
        remarks: String(row.remarks || "").trim(),
        section_map_status: "Manual",
      },
    }));
    setReceivableEditingRows((prev) => ({ ...prev, [rowKey]: true }));
  }

  function finishReceivableEdit(row: Record<string, unknown>) {
    const rowKey = String(row.receivable_record_key || "").trim();
    if (!rowKey) return;
    setReceivableSectionDrafts((prev) => {
      const current = prev[rowKey] || {
        section_map: String(row.section_map || "").trim(),
        remarks: String(row.remarks || "").trim(),
        section_map_status: "Manual" as const,
      };
      return {
        ...prev,
        [rowKey]: {
          ...current,
          section_map_status: "Manual",
        },
      };
    });
    setReceivableEditingRows((prev) => ({ ...prev, [rowKey]: false }));
  }

  async function saveReceivableSectionMaps() {
    const companyId = getSelectedEntityContext() || undefined;
    const storageCompanyId = getSelectedProfileEntityContext() || companyId;
    if (!storageCompanyId) {
      setMessage("Select an entity/company first to save TDS receivable records.");
      return;
    }
    const finalRowsToSave = receivableFinalRows.map((row, index) => {
      const sectionMap = normalizeReceivableSectionValue(
        row.section_map,
        row.manual_section,
        row.section,
        row.section_code,
        row.section_no,
        row.sectionNo,
        row.section_number,
        row.mapped_section,
        row.applicable_section,
        row.applicability_rule_section_no,
        row.rule_section_no,
        row.tds_rule_section_no,
        row.applicable_rule_section_no,
        row.tds_section,
        row.tds_section_code,
        row.tds_tcs_section,
        row["SECTION MAP"],
      );
      return {
        ...row,
        record_key: String(row.receivable_record_key || resolveReceivableRecordKey(row, index)).trim(),
        company_id: storageCompanyId,
        entity_id: storageCompanyId,
        financial_year: String(row.financial_year || taxYear || "").trim(),
        books_source: String(row.source || row.books_source || booksSource || "").trim(),
        section_map: sectionMap,
        section: sectionMap,
        section_code: sectionMap,
        section_map_status: String(row.section_map_status || row.status || "Auto").trim(),
      };
    });

    if (!receivableSectionChangedRows.length && !finalRowsToSave.length) {
      setMessage("No final receivable rows to save.");
      return;
    }
    const targetRows = receivableSectionChangedRows.map((row) => ({
      record_key: String(row.receivable_record_key || "").trim(),
      edox_id: String(row.edox_id || "").trim(),
      branch: String(row.branch || "").trim(),
      accounting_date: String(row.accounting_date || "").trim(),
      voucher_type: String(row.voucher_type || "").trim(),
      voucher_no: String(row.voucher_no || "").trim(),
      ref_type: String(row.ref_type || "").trim(),
      ref_no: String(row.ref_no || "").trim(),
      party_name: String(row.party_name || "").trim(),
      party_tan: String(row.party_tan || "").trim(),
      tds_ledger_name: String(row.tds_ledger_name || "").trim(),
      tds_accounted: Number(row.tds_deducted || 0),
      section_map: String(row.section_map || "").trim(),
      section_map_status: "Manual",
      remarks: String(row.remarks || "").trim(),
      financial_year: String(row.financial_year || taxYear || "").trim(),
      month_bucket: String(row.month_bucket || month || "").trim(),
      month_label: String(row.month_label || selectedMonthLabel || "").trim(),
    }));

    setReceivableSectionSaving(true);
    setMessage("");
    setError("");
    setReceivableSectionSaveSummary(null);
    try {
      const finalResponse = await tdsApi.saveTdsReceivablesFinalRows(finalRowsToSave, {
        company_id: storageCompanyId,
        financial_year: taxYear,
        books_source: booksSource,
      });
      let response: any = { received: 0, inserted: 0, updated: 0, skipped: 0 };
      if (targetRows.length) {
        response = await tdsApi.saveTdsReceivablesSectionMaps(targetRows, {
          company_id: storageCompanyId,
        });
        setReceivableSectionSaveSummary({
          received: Number(response?.received || 0),
          inserted: Number(response?.inserted || 0),
          updated: Number(response?.updated || 0),
          skipped: Number(response?.skipped || 0),
        });
        await loadReceivableSectionMaps();
      }
      clearAccountedPageCache();
      setMessage(
        `Final receivable rows saved entity-wise (${finalResponse?.saved || finalRowsToSave.length}). Section maps inserted ${response?.inserted || 0}, updated ${response?.updated || 0}, skipped ${response?.skipped || 0}.`,
      );
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      setError(typeof detail === "string" ? detail : e?.message || "Failed to save section maps.");
    } finally {
      setReceivableSectionSaving(false);
    }
  }

  function updateWithoutExpenseDraft(
    row: TdsAccountedWithoutExpenseRow,
    rowIndex: number,
    patch: Partial<{
      expense_tag: string;
      invoice_no: string;
      without_expense_action: string;
      manual_voucher_type: string;
      manual_voucher_no: string;
      transaction_map: string;
    }>,
  ) {
    const rowKey = resolveWithoutExpenseRecordKey(row, rowIndex);
    setWithoutExpenseDrafts((prev) => {
      const current = prev[rowKey] || {
        expense_tag: row.expense_tag || "",
        invoice_no: row.invoice_no || "",
        manual_voucher_type: row.manual_voucher_type || row.voucher_type || "",
        manual_voucher_no: row.manual_voucher_no || row.voucher_no || "",
        transaction_map: row.transaction_map || "",
        without_expense_action: row.without_expense_action || "pending",
      };
      return {
        ...prev,
        [rowKey]: {
          ...current,
          ...patch,
        },
      };
    });
  }

  async function loadWithoutExpenseSavedRows() {
    setBusy(true);
    setMessage("");
    const ok = await load({ taxYear, month, branch, tdsLedgerName, booksSource }, view, deductedSubview, { force: true });
    if (ok) {
      setMessage("Final receivable saved tags loaded.");
    }
    setBusy(false);
  }

  async function saveWithoutExpenseTags() {
    const targetRows = withoutExpenseChangedRows.map((row, index) => ({
      record_key: String(row.without_expense_record_key || resolveWithoutExpenseRecordKey(row, index)),
      voucher_key: row.voucher_key,
      branch: row.branch,
      accounting_date: row.accounting_date,
      voucher_type: row.voucher_type,
      voucher_no: row.voucher_no,
      ref_type: row.ref_type,
      ref_no: row.ref_no,
      party_name: row.party_name,
      tds_ledger_name: row.tds_ledger_name,
      invoice_no: row.invoice_no,
      expense_tag: row.expense_tag,
      manual_voucher_type: row.manual_voucher_type,
      manual_voucher_no: row.manual_voucher_no,
      transaction_map: row.transaction_map,
      mapped_nature_of_expense: row.mapped_nature_of_expense || row.nature_of_transaction_ledger_name || "",
      mapped_taxable_value: Number(row.taxable_value || 0),
      mapped_gst_total: Number(row.gst_total || 0),
      mapped_invoice_value: Number(row.invoice_value || 0),
      remarks: row.remarks,
      financial_year: row.financial_year,
      month_bucket: row.month_bucket,
      month_label: row.month_label,
      without_expense_action: row.without_expense_action,
    }));

    if (!targetRows.length) {
      setMessage("No without expenses changes to save.");
      return;
    }

    setWithoutExpenseSaving(true);
    setMessage("");
    setError("");
    setWithoutExpenseSaveSummary(null);
    try {
      const response = await tdsApi.saveTdsReceivablesWithoutExpenseTags(targetRows, {
        company_id: getSelectedEntityContext() || undefined,
      });
      clearAccountedPageCache();
      setWithoutExpenseSaveSummary({
        received: Number(response?.received || 0),
        inserted: Number(response?.inserted || 0),
        updated: Number(response?.updated || 0),
        skipped: Number(response?.skipped || 0),
        skipped_missing_key: Number(response?.skipped_missing_key || 0),
        skipped_duplicate_in_request: Number(response?.skipped_duplicate_in_request || 0),
        skipped_locked: Number(response?.skipped_locked || 0),
        skipped_unchanged: Number(response?.skipped_unchanged || 0),
      });
      const ok = await load({ taxYear, month, branch, tdsLedgerName, booksSource }, view, deductedSubview, { force: true });
      if (ok) {
        setMessage(
          `Final receivable tags saved. Inserted ${response?.inserted || 0}, updated ${response?.updated || 0}, skipped ${response?.skipped || 0}.`,
        );
      }
    } catch (e: any) {
      const detail = e?.response?.data?.detail;
      const errorText =
        typeof detail === "string"
          ? detail
          : detail
            ? JSON.stringify(detail)
            : (e?.message || "Failed to save final receivable tags.");
      setError(errorText);
    } finally {
      setWithoutExpenseSaving(false);
    }
  }

  function changeReceivableTransactionSection(section: ReceivableTransactionSection) {
    setReceivableTransactionSection(section);
    setPageByView((prev) => ({ ...prev, deducted: 1 }));
    setColumnFiltersByView((prev) => ({ ...prev, deducted: {} }));
    closeFilterPopup();
  }

  function toggleColumn(columnKey: string) {
    const current = visibleColumnsByView[view] || [];
    const exists = current.includes(columnKey);
    const next = exists ? current.filter((key) => key !== columnKey) : [...current, columnKey];
    if (!next.length) return;
    setVisibleColumnsByView((prev) => ({ ...prev, [view]: next }));
  }

  function isColumnFiltered(columnKey: string) {
    return Boolean((activeColumnFilters[columnKey] || []).length);
  }

  function sortDirForColumn(columnKey: string): "asc" | "desc" | null {
    return sortState && sortState.view === view && sortState.columnKey === columnKey ? sortState.dir : null;
  }

  function closeFilterPopup() {
    setFilterPopup(DEFAULT_FILTER_POPUP_STATE);
    setFilterSearch("");
    setFilterTempSelection([]);
  }

  function openColumnFilter(columnKey: string, anchorEl?: HTMLElement | null) {
    const current = activeColumnFilters[columnKey] || [];
    const fallbackAll = columnFilterOptions[columnKey] || [];
    const viewportPadding = 12;
    const popupGap = 8;
    const minVisiblePopupHeight = 220;
    const preferredPopupHeight = 460;
    const popupWidth = Math.min(380, Math.max(270, window.innerWidth - viewportPadding * 2));
    let top = Math.max(viewportPadding, Math.round(window.innerHeight * 0.2));
    let left = Math.max(viewportPadding, Math.round((window.innerWidth - popupWidth) / 2));
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom - viewportPadding;
      const spaceAbove = rect.top - viewportPadding;
      if (spaceBelow >= minVisiblePopupHeight || spaceBelow >= spaceAbove) {
        top = Math.round(rect.bottom + popupGap);
      } else {
        top = Math.round(Math.max(viewportPadding, rect.top - Math.min(preferredPopupHeight, spaceAbove) - popupGap));
      }
      left = Math.round(rect.left);
    }
    const maxTop = Math.max(viewportPadding, window.innerHeight - viewportPadding - minVisiblePopupHeight);
    top = Math.min(Math.max(viewportPadding, top), maxTop);
    left = Math.min(Math.max(viewportPadding, left), window.innerWidth - popupWidth - viewportPadding);
    const maxHeight = Math.max(180, window.innerHeight - top - viewportPadding);
    setFilterTempSelection(current.length ? [...current] : [...fallbackAll]);
    setFilterSearch("");
    setFilterPopup({ open: true, columnKey, top, left, width: popupWidth, maxHeight });
  }

  function applyFilterSelection(columnKey: string, values: string[]) {
    const available = columnFilterOptions[columnKey] || [];
    const nextValues = Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
    const shouldClear =
      !nextValues.length ||
      (available.length > 0 && nextValues.length >= available.length && available.every((value) => nextValues.includes(value)));
    setColumnFiltersByView((prev) => ({
      ...prev,
      [view]: shouldClear
        ? Object.fromEntries(Object.entries(prev[view] || {}).filter(([key]) => key !== columnKey))
        : {
          ...(prev[view] || {}),
          [columnKey]: nextValues,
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
    <div className="tds-receivables-shell min-h-full rounded-3xl p-4 sm:p-6">
      <div className="tds-receivables-content space-y-5 animate-fade-up">
        <section className="tds-receivables-hero rounded-3xl p-5 transition-all duration-300 hover:-translate-y-1">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h1 className="text-4xl font-bold tracking-tight text-slate-900">TDS Receivables</h1>
              <p className="mt-2 text-sm text-slate-600">Final receivable view for invoice-level TDS tracking</p>
              <span className="tds-receivables-chip mt-3 inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-semibold text-white">
                <ShieldCheck className="h-4 w-4" />
                Final TDS Receivable
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <InlineBadge label={`FY ${taxYear || "-"}`} tone="slate" />
              <InlineBadge label={selectedMonthLabel} tone="indigo" />
              <InlineBadge label={isMatched ? "Matched" : "Mismatch"} tone={isMatched ? "indigo" : "rose"} />
            </div>
          </div>
        </section>

        <section className="tds-receivables-panel rounded-3xl p-4">
          {error ? <Alert tone="rose" text={error} /> : null}
          {message ? <Alert tone="emerald" text={message} /> : null}
          {mappingMissing && mappingWarning ? <Alert tone="rose" text={mappingWarning} /> : null}
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-cols-5">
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
              label="TDS/TCS Ledger"
              icon={<Database className="h-4 w-4" />}
              value={tdsLedgerName}
              onChange={setTdsLedgerName}
              options={[{ value: "", label: "All TDS/TCS Ledger" }, ...((data?.options.tds_ledger_names || []).map((item) => ({ value: item, label: item })))]}
            />
            <FilterSelect
              label="Books Source"
              icon={<Columns3 className="h-4 w-4" />}
              value={booksSource}
              onChange={setBooksSource}
              options={[{ value: "", label: "All Books Source" }, ...booksSourceOptions.map((item) => ({ value: item, label: item }))]}
            />
            <div className="grid gap-2 sm:col-span-2 sm:grid-cols-3 xl:col-span-3 2xl:col-span-5">
              <button
                disabled={busy}
                onClick={applyFilters}
                className="tds-receivables-primary-action h-10 w-full rounded-xl px-4 text-[11px] font-semibold text-white transition-all duration-200 hover:-translate-y-0.5 disabled:opacity-60 sm:text-xs"
              >
                Apply
              </button>
              <button
                disabled={busy}
                onClick={resetFilters}
                className="h-10 w-full rounded-xl border border-slate-300 bg-white px-4 text-[11px] font-semibold text-slate-700 transition-all duration-200 hover:-translate-y-0.5 hover:bg-slate-50 disabled:opacity-60 sm:text-xs"
              >
                Reset
              </button>
              <label className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-[11px] text-slate-700 sm:text-xs">
                <input
                  type="checkbox"
                  checked={showDecimals}
                  onChange={(event) => setShowAmountDecimals(event.target.checked)}
                  className="accent-cyan-600"
                />
                Show Decimals
              </label>
            </div>
          </div>
        </section>

        <section className="tds-receivables-summary-shell">
          <button
            type="button"
            aria-expanded={summaryExpanded}
            onClick={() => setSummaryExpanded((prev) => !prev)}
            className="tds-receivables-summary-toggle rounded-3xl px-4 py-3"
          >
            <span className="tds-receivables-summary-sheen" aria-hidden="true" />
            <span className="relative flex min-w-0 flex-col text-left">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Balance Snapshot</span>
              <span className="text-base font-bold text-slate-950">TDS Receivable Summary</span>
            </span>
            <span className="relative ml-auto flex flex-wrap items-center justify-end gap-2">
              <InlineBadge label={`${receivableFinalCount} final rows`} tone="indigo" />
              <InlineBadge label={`${receivablePendingRequiredCount} pending details`} tone={receivablePendingRequiredCount ? "rose" : "slate"} />
              <span className="inline-flex h-9 items-center gap-1 rounded-full border border-white/70 bg-white/75 px-3 text-xs font-semibold text-slate-700 shadow-sm">
                {summaryExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
                {summaryExpanded ? "Collapse" : "Expand"}
              </span>
            </span>
          </button>
          {summaryExpanded ? (
            <div className="tds-receivables-summary-body">
              <section className="tds-receivables-kpi-grid grid gap-3 md:grid-cols-2 xl:grid-cols-6">
                <KpiCard
                  title="Uploaded Opening Balance"
                  value={summary?.opening_balance_calculated ?? 0}
                  icon={<Wallet className="h-5 w-5" />}
                  tone="slate"
                  onView={() => setBalanceDetailsModal("opening")}
                />
                <KpiCard title="TDS/TCS Accounted" value={summary?.tds_deducted_total ?? 0} icon={<ArrowDownCircle className="h-5 w-5" />} tone="cyan" />
                <KpiCard title="TDS Paid" value={summary?.tds_paid_total ?? 0} icon={<ArrowUpCircle className="h-5 w-5" />} tone="amber" />
                <KpiCard title="Calculated Closing Balance" value={summary?.closing_balance_calculated ?? 0} icon={<Calculator className="h-5 w-5" />} tone="indigo" />
                <KpiCard
                  title="Uploaded Closing Balance"
                  value={summary?.uploaded_closing_balance ?? 0}
                  icon={<Database className="h-5 w-5" />}
                  tone="cyan"
                  onView={() => setBalanceDetailsModal("closing")}
                />
                <KpiCard title="Difference" value={summary?.closing_difference_vs_uploaded ?? 0} icon={<AlertTriangle className="h-5 w-5" />} tone={isMatched ? "cyan" : "rose"} />
              </section>

              <section
                className={`tds-receivables-status rounded-3xl border p-4 ${isMatched ? "tds-receivables-status-ok" : "tds-receivables-status-risk"}`}
              >
                <div className="flex items-center gap-2 text-sm font-semibold">
                  {isMatched ? <ShieldCheck className="h-5 w-5" /> : <AlertTriangle className="h-5 w-5" />}
                  {isMatched ? "Calculated closing balance matches uploaded closing balance." : `Closing balance mismatch detected. Difference: ${formatInr(summary?.closing_difference_vs_uploaded ?? 0)}`}
                </div>
              </section>
            </div>
          ) : null}
        </section>

        {view === "reconciliation" ? (
          <section className="grid gap-4 xl:grid-cols-2">
            <div className="rounded-3xl border border-white/40 bg-white/70 p-5 shadow-[0_20px_60px_rgba(15,23,42,0.08)] backdrop-blur-xl">
              <h3 className="text-xl font-semibold text-slate-900">Reconciliation Waterfall</h3>
              <div className="mt-4 space-y-3 text-sm">
                <WaterfallLine label="Uploaded Opening Balance" value={summary?.opening_balance_calculated ?? 0} tone="slate" />
                <WaterfallLine label="+ TDS/TCS Accounted" value={summary?.tds_deducted_total ?? 0} tone="emerald" />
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

        <section className="tds-receivables-table-panel rounded-3xl p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xl font-semibold text-slate-900">
              {tableHeading}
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
                  className="h-10 rounded-2xl border border-slate-200 bg-white pl-8 pr-3 text-xs text-slate-700 shadow-inner outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                />
              </label>
              <label className="inline-flex h-10 items-center gap-2 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700">
                Rows
                <select
                  value={rowsPerPage}
                  onChange={(event) => setRowsPerPage(Number(event.target.value))}
                  className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-cyan-400"
                >
                  {ROWS_PER_PAGE_OPTIONS.map((size) => (
                    <option key={`rows-${size}`} value={size}>
                      {size === 0 ? "All" : size}
                    </option>
                  ))}
                </select>
              </label>
              {view === "deducted" ? (
                <button
                  onClick={() => setDeductedMissingPanOnly((prev) => !prev)}
                  className={`inline-flex h-10 items-center gap-1 rounded-2xl border px-3 text-xs font-semibold ${
                    deductedMissingPanOnly
                      ? "border-rose-300 bg-rose-50 text-rose-700"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {deductedMissingPanOnly ? "Showing: TDS/TCS accounted TAN not updated in books" : "Filter: TDS/TCS accounted TAN not updated in books"}
                </button>
              ) : null}
              {showColumnPicker ? (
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
                            <input type="checkbox" checked={checked} onChange={() => toggleColumn(col.key)} className="accent-cyan-600" />
                            <span className="text-slate-700">{col.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {view === "deducted" && deductedSubview === "final" ? (
                <button
                  disabled={receivableSectionSaving || busy || !receivableCanSaveRecords}
                  onClick={saveReceivableSectionMaps}
                  className="inline-flex h-10 items-center gap-1 rounded-2xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
                >
                  <Save className="h-4 w-4" />
                  {receivableSectionSaving ? "Saving..." : `Save Records${receivableSaveRecordCount ? ` (${receivableSaveRecordCount})` : ""}`}
                </button>
              ) : null}
              {view === "deducted" && deductedSubview === "without_expense" ? (
                <>
                  <button
                    disabled={withoutExpenseSaving || busy}
                    onClick={saveWithoutExpenseTags}
                    className="inline-flex h-10 items-center gap-1 rounded-2xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-60"
                  >
                    {withoutExpenseSaving ? "Saving..." : "Save Summary"}
                  </button>
                  <button
                    disabled={withoutExpenseSaving || loading || busy}
                    onClick={loadWithoutExpenseSavedRows}
                    className="inline-flex h-10 items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                  >
                    Load Saved
                  </button>
                </>
              ) : null}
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
                onClick={async () => {
                  await loadCoaPanLookup();
                  await load({ taxYear, month, branch, tdsLedgerName, booksSource }, view, view === "deducted" ? "final" : deductedSubview, { force: true });
                }}
                className="inline-flex h-10 items-center gap-1 rounded-2xl border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                <RefreshCw className={`h-4 w-4 ${(loading || busy) ? "animate-spin" : ""}`} />
                Refresh
              </button>
            </div>
          </div>

          {view === "deducted" && deductedSubview === "final" ? (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white/70 p-2">
              {RECEIVABLE_TRANSACTION_SECTIONS.map((section) => {
                const active = receivableTransactionSection === section.key;
                const count = section.key === "final" ? receivableFinalCount : receivablePendingRequiredCount;
                return (
                  <button
                    key={`receivable-section-${section.key}`}
                    type="button"
                    onClick={() => changeReceivableTransactionSection(section.key)}
                    className={`inline-flex h-9 items-center gap-2 rounded-xl border px-3 text-xs font-semibold transition-all duration-200 ${
                      active
                        ? "border-cyan-300 bg-cyan-50 text-cyan-800 shadow-sm"
                        : "border-transparent bg-white/60 text-slate-600 hover:border-slate-200 hover:bg-white"
                    }`}
                  >
                    <span>{section.label}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] ${
                        active ? "bg-white text-cyan-800" : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          {view === "deducted" && deductedSubview === "final" ? (
            <div className="mb-3 rounded-2xl border border-cyan-100 bg-cyan-50/60 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <InlineBadge label={`Rows ${rowsForCompute.length}`} tone="slate" />
                <InlineBadge label={`Changed ${receivableSectionChangedCount}`} tone={receivableSectionChangedCount ? "indigo" : "slate"} />
                <InlineBadge label="Save Mode: Entity-wise" tone="indigo" />
              </div>
              {receivableSectionSaveSummary ? (
                <div className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-xl border border-cyan-100 bg-white px-2 py-1">Received: {receivableSectionSaveSummary.received}</div>
                  <div className="rounded-xl border border-cyan-100 bg-white px-2 py-1">Inserted: {receivableSectionSaveSummary.inserted}</div>
                  <div className="rounded-xl border border-cyan-100 bg-white px-2 py-1">Updated: {receivableSectionSaveSummary.updated}</div>
                  <div className="rounded-xl border border-cyan-100 bg-white px-2 py-1">Skipped: {receivableSectionSaveSummary.skipped}</div>
                </div>
              ) : null}
            </div>
          ) : null}
          {view === "deducted" && deductedSubview === "without_expense" ? (
            <div className="mb-3 rounded-2xl border border-slate-200 bg-slate-50 p-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <InlineBadge label={`Rows ${withoutExpenseDisplayRows.length}`} tone="slate" />
                <InlineBadge label={`Changed ${withoutExpenseChangedCount}`} tone={withoutExpenseChangedCount ? "emerald" : "slate"} />
                <InlineBadge label="Save Mode: Entity-wise" tone="indigo" />
              </div>
              {withoutExpenseSaveSummary ? (
                <div className="mt-2 grid gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white px-2 py-1">Received: {withoutExpenseSaveSummary.received}</div>
                  <div className="rounded-xl border border-slate-200 bg-white px-2 py-1">Inserted: {withoutExpenseSaveSummary.inserted}</div>
                  <div className="rounded-xl border border-slate-200 bg-white px-2 py-1">Updated: {withoutExpenseSaveSummary.updated}</div>
                  <div className="rounded-xl border border-slate-200 bg-white px-2 py-1">Skipped: {withoutExpenseSaveSummary.skipped}</div>
                </div>
              ) : null}
            </div>
          ) : null}
          {view === "deducted" ? (
            <div className="mb-3 rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <div className="flex flex-wrap items-center gap-2">
                <InlineBadge label={`TDS/TCS accounted TAN missing ${deductedMissingPanCount}`} tone={deductedMissingPanCount ? "rose" : "slate"} />
                <span>Rows are highlighted where TDS/TCS is accounted but TAN is not updated in books.</span>
              </div>
            </div>
          ) : null}

          {loading ? (
            <AccountedLoadingPanel
              progress={loadingProgress}
              elapsedMs={loadingElapsedMs}
              estimateMs={loadingEstimateMs}
              label={loadingLabel}
            />
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
                <span>
                  {filteredRows.length ? `Showing ${pageStart}-${pageEnd} of ${filteredRows.length} rows` : "Showing 0 rows"}
                </span>
                {filteredRows.length ? (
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
                ) : null}
              </div>
              <div className="tds-receivables-table-wrap overflow-auto rounded-3xl border bg-white/80 shadow-inner">
              <table className="min-w-[1700px] text-xs">
                <thead className="tds-receivables-table-head sticky top-0 z-10 text-slate-700">
                  <tr>
                    {visibleColumns.map((column) => (
                      <th key={`head-${view}-${column.key}`} className="whitespace-nowrap px-3 py-3 text-left font-semibold uppercase tracking-wide">
                        <button
                          type="button"
                          className={`flex items-center gap-1 text-left uppercase tracking-wide ${
                            isColumnFiltered(column.key) || sortDirForColumn(column.key)
                              ? "text-cyan-700"
                              : "text-slate-700 hover:text-slate-950"
                          }`}
                          onClick={(event) => openColumnFilter(column.key, event.currentTarget)}
                        >
                          <span>{column.label}</span>
                          <ReceivableFilterHeaderIcon active={isColumnFiltered(column.key)} sortDir={sortDirForColumn(column.key)} />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {pagedRows.map((row, index) => (
                    <tr
                      key={
                        view === "deducted" && deductedSubview === "without_expense"
                          ? `row-${view}-${resolveWithoutExpenseRecordKey(row as TdsAccountedWithoutExpenseRow, index)}`
                          : view === "deducted" && deductedSubview === "final"
                            ? `row-${view}-${String((row as Record<string, unknown>).receivable_record_key || index)}`
                          : `row-${view}-${index}`
                      }
                      className={`border-t border-slate-100 ${
                        view === "deducted" && isTdsDeductedPanMissingRow(row)
                          ? "bg-amber-50"
                          : "odd:bg-white even:bg-slate-50/60"
                      } hover:bg-cyan-50/70`}
                    >
                      {visibleColumns.map((column) => (
                        <td key={`cell-${view}-${index}-${column.key}`} className={`px-3 py-2.5 text-slate-700 ${column.compact ? "max-w-[280px] truncate" : "whitespace-nowrap"}`}>
                          {view === "deducted" && deductedSubview === "without_expense" && column.key === "expense_tag" ? (
                            <input
                              value={String((row as TdsAccountedWithoutExpenseRow).expense_tag || "")}
                              onChange={(event) =>
                                updateWithoutExpenseDraft(
                                  row as TdsAccountedWithoutExpenseRow,
                                  index,
                                  { expense_tag: event.target.value },
                                )
                              }
                              placeholder="Expense tag"
                              className="h-8 min-w-[180px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
                            />
                          ) : view === "deducted" && deductedSubview === "without_expense" && column.key === "invoice_no" ? (
                            <input
                              value={String((row as TdsAccountedWithoutExpenseRow).invoice_no || "")}
                              onChange={(event) =>
                                updateWithoutExpenseDraft(
                                  row as TdsAccountedWithoutExpenseRow,
                                  index,
                                  { invoice_no: event.target.value },
                                )
                              }
                              placeholder="Invoice no"
                              className="h-8 min-w-[150px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
                            />
                          ) : view === "deducted" && deductedSubview === "without_expense" && column.key === "manual_voucher_type" ? (
                            <select
                              value={String((row as TdsAccountedWithoutExpenseRow).manual_voucher_type || "")}
                              onChange={(event) => {
                                const withoutExpenseRow = row as TdsAccountedWithoutExpenseRow;
                                const nextVoucherType = event.target.value;
                                const voucherNoOptions = getWithoutExpenseVoucherNoOptions(withoutExpenseRow, nextVoucherType);
                                const nextVoucherNo = voucherNoOptions.includes(withoutExpenseRow.manual_voucher_no)
                                  ? withoutExpenseRow.manual_voucher_no
                                  : (voucherNoOptions[0] || "");
                                const transactionMapOptions = getWithoutExpenseTransactionMapOptions(withoutExpenseRow, nextVoucherType, nextVoucherNo);
                                updateWithoutExpenseDraft(
                                  withoutExpenseRow,
                                  index,
                                  {
                                    manual_voucher_type: nextVoucherType,
                                    manual_voucher_no: nextVoucherNo,
                                    transaction_map: transactionMapOptions[0] || "",
                                  },
                                );
                              }}
                              className="h-8 min-w-[150px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
                            >
                              {getWithoutExpenseVoucherTypeOptions(row as TdsAccountedWithoutExpenseRow).length ? (
                                getWithoutExpenseVoucherTypeOptions(row as TdsAccountedWithoutExpenseRow).map((option) => (
                                  <option key={`woexp-vtype-${option}`} value={option}>{option}</option>
                                ))
                              ) : (
                                <option value="">No Vch Type</option>
                              )}
                            </select>
                          ) : view === "deducted" && deductedSubview === "without_expense" && column.key === "manual_voucher_no" ? (
                            <select
                              value={String((row as TdsAccountedWithoutExpenseRow).manual_voucher_no || "")}
                              onChange={(event) => {
                                const withoutExpenseRow = row as TdsAccountedWithoutExpenseRow;
                                const nextVoucherNo = event.target.value;
                                const transactionMapOptions = getWithoutExpenseTransactionMapOptions(
                                  withoutExpenseRow,
                                  withoutExpenseRow.manual_voucher_type,
                                  nextVoucherNo,
                                );
                                updateWithoutExpenseDraft(
                                  withoutExpenseRow,
                                  index,
                                  {
                                    manual_voucher_no: nextVoucherNo,
                                    transaction_map: transactionMapOptions[0] || "",
                                  },
                                );
                              }}
                              className="h-8 min-w-[150px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
                            >
                              {getWithoutExpenseVoucherNoOptions(
                                row as TdsAccountedWithoutExpenseRow,
                                (row as TdsAccountedWithoutExpenseRow).manual_voucher_type,
                              ).length ? (
                                getWithoutExpenseVoucherNoOptions(
                                  row as TdsAccountedWithoutExpenseRow,
                                  (row as TdsAccountedWithoutExpenseRow).manual_voucher_type,
                                ).map((option) => (
                                  <option key={`woexp-vno-${option}`} value={option}>{option}</option>
                                ))
                              ) : (
                                <option value="">No Vch No</option>
                              )}
                            </select>
                          ) : view === "deducted" && deductedSubview === "without_expense" && column.key === "transaction_map" ? (
                            <select
                              value={String((row as TdsAccountedWithoutExpenseRow).transaction_map || "")}
                              onChange={(event) =>
                                updateWithoutExpenseDraft(
                                  row as TdsAccountedWithoutExpenseRow,
                                  index,
                                  { transaction_map: event.target.value },
                                )
                              }
                              className="h-8 min-w-[180px] rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
                            >
                              {getWithoutExpenseTransactionMapOptions(
                                row as TdsAccountedWithoutExpenseRow,
                                (row as TdsAccountedWithoutExpenseRow).manual_voucher_type,
                                (row as TdsAccountedWithoutExpenseRow).manual_voucher_no,
                              ).length ? (
                                getWithoutExpenseTransactionMapOptions(
                                  row as TdsAccountedWithoutExpenseRow,
                                  (row as TdsAccountedWithoutExpenseRow).manual_voucher_type,
                                  (row as TdsAccountedWithoutExpenseRow).manual_voucher_no,
                                ).map((option) => (
                                  <option key={`woexp-tmap-${option || "blank"}`} value={option}>{option || "(Blank)"}</option>
                                ))
                              ) : (
                                <option value="">No Transaction Map</option>
                              )}
                            </select>
                          ) : view === "deducted" && deductedSubview === "without_expense" && column.key === "without_expense_action" ? (
                            <select
                              value={String((row as TdsAccountedWithoutExpenseRow).without_expense_action || "pending")}
                              onChange={(event) =>
                                updateWithoutExpenseDraft(
                                  row as TdsAccountedWithoutExpenseRow,
                                  index,
                                  { without_expense_action: event.target.value.toLowerCase() },
                                )
                              }
                              className="h-8 min-w-[140px] rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700 outline-none focus:border-emerald-400"
                            >
                              {WITHOUT_EXPENSE_ACTION_OPTIONS.map((option) => (
                                <option key={`woexp-action-${option}`} value={option}>
                                  {option}
                                </option>
                              ))}
                            </select>
                          ) : view === "deducted" && deductedSubview === "final" && column.key === "section_map" ? (
                            receivableEditingRows[String((row as Record<string, unknown>).receivable_record_key || "")] ? (
                              <select
                                value={String((row as Record<string, unknown>).section_map || "")}
                                onChange={(event) => updateReceivableSectionDraft(row as Record<string, unknown>, { section_map: event.target.value })}
                                className="h-8 min-w-[130px] rounded-lg border border-cyan-200 bg-white px-2 text-xs font-semibold text-slate-700 outline-none focus:border-cyan-400"
                              >
                                <option value="">(Blank)</option>
                                {[
                                  ...(
                                    String((row as Record<string, unknown>).section_map || "").trim() &&
                                    !SECTION_MAP_OPTIONS.includes(String((row as Record<string, unknown>).section_map || "").trim() as (typeof SECTION_MAP_OPTIONS)[number])
                                      ? [String((row as Record<string, unknown>).section_map || "").trim()]
                                      : []
                                  ),
                                  ...SECTION_MAP_OPTIONS,
                                ].map((option) => (
                                  <option key={`section-map-${option}`} value={option}>{option}</option>
                                ))}
                              </select>
                            ) : (
                              <span className="inline-flex min-w-[70px] justify-center rounded-full border border-cyan-100 bg-cyan-50 px-2 py-1 text-[11px] font-semibold text-cyan-800">
                                {String((row as Record<string, unknown>).section_map || "-")}
                              </span>
                            )
                          ) : view === "deducted" && deductedSubview === "final" && column.key === "section_map_status" ? (
                            <span
                              className={`inline-flex rounded-full border px-2 py-1 text-[11px] font-semibold ${
                                String((row as Record<string, unknown>).section_map_status || "").toLowerCase() === "manual"
                                  ? "border-violet-200 bg-violet-50 text-violet-700"
                                  : "border-slate-200 bg-slate-50 text-slate-600"
                              }`}
                            >
                              {String((row as Record<string, unknown>).section_map_status || "Auto")}
                            </span>
                          ) : view === "deducted" && deductedSubview === "final" && column.key === "remarks" ? (
                            receivableEditingRows[String((row as Record<string, unknown>).receivable_record_key || "")] ? (
                              <input
                                value={String((row as Record<string, unknown>).remarks || "")}
                                onChange={(event) => updateReceivableSectionDraft(row as Record<string, unknown>, { remarks: event.target.value })}
                                placeholder="Remarks"
                                className="h-8 min-w-[240px] rounded-lg border border-cyan-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-cyan-400"
                              />
                            ) : (
                              String((row as Record<string, unknown>).remarks || "-")
                            )
                          ) : view === "deducted" && deductedSubview === "final" && column.key === "action" ? (
                            receivableEditingRows[String((row as Record<string, unknown>).receivable_record_key || "")] ? (
                              <button
                                type="button"
                                onClick={() => finishReceivableEdit(row as Record<string, unknown>)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                              >
                                <Check className="h-3.5 w-3.5" />
                                Done
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => startReceivableEdit(row as Record<string, unknown>)}
                                className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                <PencilLine className="h-3.5 w-3.5" />
                                Edit
                              </button>
                            )
                          ) : (
                            (column as ColumnDef<any>).render(row as any)
                          )}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {!pagedRows.length ? (
                    <tr className="border-t border-slate-100 bg-white">
                      <td colSpan={Math.max(visibleColumns.length, 1)} className="px-3 py-10">
                        <div className="space-y-3">
                          {mappingMissing && mappingWarning ? (
                            <div className="mx-auto max-w-2xl rounded-2xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                              {mappingWarning}
                            </div>
                          ) : null}
                          {view === "deducted" && deductedMissingPanOnly ? (
                            <div className="mx-auto max-w-2xl rounded-2xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                              No rows match the filter: TDS/TCS accounted TAN not updated in books.
                            </div>
                          ) : null}
                          {view === "deducted" && deductedSubview === "final" && !deductedMissingPanOnly && receivableTransactionSection === "final" && receivablePendingRequiredCount > 0 ? (
                            <div className="mx-auto max-w-2xl rounded-2xl border border-cyan-200 bg-cyan-50 px-3 py-2 text-xs text-cyan-800">
                              Remaining rows are available under Transactions Pending Required Details.
                            </div>
                          ) : null}
                          {view === "deducted" && deductedSubview === "final" && !deductedMissingPanOnly && receivableTransactionSection === "pending_required_details" && receivableFinalCount > 0 ? (
                            <div className="mx-auto max-w-2xl rounded-2xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                              No rows are pending required details for the current filters.
                            </div>
                          ) : null}
                          <EmptyIllustration />
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
            </div>
          )}
        </section>
        {balanceDetailsModal ? (
          <BalanceDetailsModal
            title={balanceDetailsModal === "opening" ? "Uploaded Opening Balance Details" : "Uploaded Closing Balance Details"}
            amountLabel={balanceDetailsModal === "opening" ? "Uploaded Opening Balance" : "Uploaded Closing Balance"}
            rows={balanceDetailsModal === "opening" ? openingBalanceDetailsResolved : uploadedClosingBalanceDetailsResolved}
            onClose={() => setBalanceDetailsModal(null)}
          />
        ) : null}
        {filterPopup.open && typeof document !== "undefined"
          ? createPortal(
            <div className="fixed inset-0 z-[2147483000] bg-black/10" onClick={closeFilterPopup}>
              <div
                className="absolute flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white p-3 shadow-2xl"
                style={{ top: filterPopup.top, left: filterPopup.left, width: filterPopup.width, maxHeight: filterPopup.maxHeight }}
                onClick={(event) => event.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">
                    {visibleColumns.find((column) => column.key === filterPopup.columnKey)?.label || filterPopup.columnKey}
                  </p>
                  <button
                    type="button"
                    className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100"
                    onClick={closeFilterPopup}
                  >
                    Close
                  </button>
                </div>
                <div className="mt-2 flex gap-2 text-sm">
                  <button
                    type="button"
                    className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                    onClick={() => setSortState({ view, columnKey: filterPopup.columnKey, dir: "asc" })}
                  >
                    Sort A to Z
                  </button>
                  <button
                    type="button"
                    className="rounded border border-slate-300 px-2 py-1 text-slate-700 hover:bg-slate-50"
                    onClick={() => setSortState({ view, columnKey: filterPopup.columnKey, dir: "desc" })}
                  >
                    Sort Z to A
                  </button>
                </div>
                <div className="mt-2">
                  <input
                    ref={filterSearchInputRef}
                    value={filterSearch}
                    onChange={(event) => setFilterSearch(event.target.value)}
                    placeholder="Search"
                    className="w-full rounded border border-slate-300 px-2 py-1 text-sm outline-none focus:border-cyan-400"
                  />
                </div>
                <div className="mt-2 min-h-0 flex-1 overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200 p-2 text-sm">
                  <label className="mb-1 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={popupOptions.length > 0 && popupOptions.every((value) => filterTempSelection.includes(value))}
                      onChange={(event) => {
                        if (event.target.checked) {
                          setFilterTempSelection(Array.from(new Set([...filterTempSelection, ...popupOptions])));
                        } else {
                          setFilterTempSelection((prev) => prev.filter((value) => !popupOptions.includes(value)));
                        }
                      }}
                      className="accent-cyan-600"
                    />
                    <span>(Select All)</span>
                  </label>
                  {popupOptions.length === 0 ? <p className="py-2 text-xs text-slate-500">No values found.</p> : null}
                  {popupOptions.map((value) => (
                    <label key={`receivable-filter-${filterPopup.columnKey}-${value}`} className="flex w-full items-start gap-2 py-0.5">
                      <input
                        type="checkbox"
                        checked={filterTempSelection.includes(value)}
                        onChange={(event) =>
                          setFilterTempSelection((prev) =>
                            event.target.checked ? Array.from(new Set([...prev, value])) : prev.filter((item) => item !== value),
                          )
                        }
                        className="mt-1 accent-cyan-600"
                      />
                      <span className="min-w-0 break-all whitespace-normal" title={value}>{value}</span>
                    </label>
                  ))}
                </div>
                <div className="mt-2 text-xs text-slate-500">
                  {isColumnFiltered(filterPopup.columnKey)
                    ? `Active filter values: ${(activeColumnFilters[filterPopup.columnKey] || []).length}`
                    : "No active filter on this column."}
                </div>
                <div className="mt-3 flex justify-between gap-2">
                  <button
                    type="button"
                    className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                    onClick={() => {
                      applyFilterSelection(filterPopup.columnKey, []);
                      closeFilterPopup();
                    }}
                  >
                    Clear Filter
                  </button>
                  <div className="flex gap-2">
                    <button type="button" className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={closeFilterPopup}>Cancel</button>
                    <button
                      type="button"
                      className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                      onClick={() => {
                        applyFilterSelection(filterPopup.columnKey, filterTempSelection);
                        closeFilterPopup();
                      }}
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
          : null}
      </div>
    </div>
  );
}

type WithoutExpenseCandidate = {
  voucher_type: string;
  voucher_no: string;
  transaction_map: string;
  nature_of_expense: string;
  taxable_value: number;
  gst_total: number;
  invoice_value: number;
};

function pickFirstText(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (text && text.toLowerCase() !== "nan" && text.toLowerCase() !== "null" && text.toLowerCase() !== "undefined") {
      return text;
    }
  }
  return "";
}

function uniqueNonEmptyText(...values: unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  values.forEach((value) => {
    const text = pickFirstText(value);
    const key = normalizeTextKey(text);
    if (!text || !key || seen.has(key)) return;
    seen.add(key);
    out.push(text);
  });
  return out;
}

function normalizeReceivableSectionValue(...values: unknown[]): string {
  const raw = pickFirstText(...values);
  if (!raw) return "";
  const firstToken = raw.split(/\s[-–—]\s/)[0] || raw;
  const compact = firstToken.trim().toUpperCase().replace(/\s+/g, "").replace(/[()]/g, "");
  if (!compact) return "";
  const exact = SECTION_MAP_OPTIONS.find((option) => option.toUpperCase() === compact);
  if (exact) return exact;
  const matched = [...SECTION_MAP_OPTIONS]
    .sort((a, b) => b.length - a.length)
    .find((option) => compact.startsWith(option.toUpperCase()));
  return matched || compact;
}

function resolveReceivableEdoxId(row: Record<string, unknown>, _index: number): string {
  return pickFirstText(
    row.transaction_section_edox_id,
    row.ledger_transaction_edox_id,
    row.source_edox_id,
    row.edox_id,
    row.edoxId,
    row.edoxID,
    row["EDOX ID"],
    row["Edox ID"],
  );
}

function resolveReceivableSource(row: Record<string, unknown>): string {
  return pickFirstText(
    row.source,
    row.transaction_section_source,
    row.ledger_transaction_source,
    row.data_source,
    row["Source"],
    row["Data Source"],
    row["data source"],
  );
}

function resolveReceivableRecordKey(row: Record<string, unknown>, index: number): string {
  const explicit = pickFirstText(row.receivable_record_key, row.record_key, row.voucher_key, row.edox_id, row.edoxId, row["EDOX ID"]);
  if (explicit) return explicit.startsWith("RCV|") ? explicit : `RCV|${explicit}`;
  const stableParts = [
    row.branch,
    row.accounting_date,
    row.voucher_type,
    row.voucher_no,
    row.ref_type,
    row.ref_no,
    row.party_name,
    row.party_pan,
    row.tds_ledger_name,
  ].map((value) => String(value ?? "").trim());
  return `RCV|${stableParts.join("|")}|${index}`;
}

function resolveReceivableDefaultSectionMap(
  row: Record<string, unknown>,
  sectionLookup?: CoaSectionMappingLookup,
  resolvedLedgerName?: string,
): string {
  const rowSection = normalizeReceivableSectionValue(
    row.section_map,
    row.manual_section,
    row.section_no,
    row.section,
    row.section_code,
    row.sectionNo,
    row.section_number,
    row.mapped_section,
    row.applicable_section,
    row.applicability_rule_section_no,
    row.rule_section_no,
    row.tds_rule_section_no,
    row.applicable_rule_section_no,
    row.tds_section,
    row.tds_section_code,
    row.tds_tcs_section,
  );
  if (rowSection) return rowSection;
  if (!sectionLookup) return "";
  const ledgerNames = uniqueNonEmptyText(
    resolvedLedgerName,
    row.nature_of_transaction_ledger_name,
    row.transaction_section_ledger_name,
    row.ledger_transaction_ledger_name,
    row.mapped_nature_of_expense,
    row.nature_of_expense,
    row.expense_ledger_name,
    row.expenseLedgerName,
    row.sales_ledger_name,
    row.income_ledger_name,
    row.against_ledger,
    row.againstLedger,
    row["Against Ledger"],
  );
  for (const ledgerName of ledgerNames) {
    const branchKey = buildBranchLedgerKey(row.branch, ledgerName);
    if (branchKey && sectionLookup.byBranchLedger.has(branchKey)) {
      return sectionLookup.byBranchLedger.get(branchKey) || "";
    }
    const ledgerKey = normalizeTextKey(ledgerName);
    if (ledgerKey && sectionLookup.byLedger.has(ledgerKey)) {
      return sectionLookup.byLedger.get(ledgerKey) || "";
    }
  }
  return "";
}

function materializeReceivableSectionRow(
  row: Record<string, unknown>,
  index: number,
  savedRows: Record<string, ReceivableSectionMapDraft>,
  draftRows: Record<string, ReceivableSectionMapDraft>,
  sectionLookup?: CoaSectionMappingLookup,
): Record<string, unknown> {
  const rowKey = resolveReceivableRecordKey(row, index);
  const override = draftRows[rowKey] || savedRows[rowKey];
  const defaultStatus = String(row.section_map_status || "").trim().toLowerCase() === "manual" ? "Manual" : "Auto";
  const transactionSectionTaxableRaw = pickFirstText(row.transaction_section_taxable_value);
  const taxableValue = transactionSectionTaxableRaw
    ? toAmount(transactionSectionTaxableRaw, toAmount(row.taxable_value, 0))
    : toAmount(row.taxable_value, 0);
  const transactionSectionLedgerName = pickFirstText(
    row.transaction_section_ledger_name,
    row.ledger_transaction_ledger_name,
  );
  const resolvedLedgerName = transactionSectionLedgerName || pickFirstText(
    row.nature_of_transaction_ledger_name,
    row.mapped_nature_of_expense,
    row.nature_of_expense,
    row.expense_ledger_name,
    row.expenseLedgerName,
    row.sales_ledger_name,
    row.income_ledger_name,
    row.against_ledger,
    row.againstLedger,
    row["Against Ledger"],
  );
  return {
    ...row,
    receivable_record_key: rowKey,
    edox_id: resolveReceivableEdoxId(row, index),
    source: resolveReceivableSource(row),
    party_tan: pickPreferredTan(row.party_tan, row.tan, row.TAN, row["Party TAN"]),
    nature_of_transaction_ledger_name: resolvedLedgerName,
    taxable_value: taxableValue,
    section_map: override ? override.section_map : resolveReceivableDefaultSectionMap(row, sectionLookup, resolvedLedgerName),
    section_map_status: override ? override.section_map_status : defaultStatus,
    remarks: override ? override.remarks : String(row.remarks || "").trim(),
  };
}

function getSelectedProfileEntityContext(): number | null {
  const scoped = (globalThis as any).__TAXLENS_26AS_TDS_SCOPE__;
  if (scoped && typeof scoped === "object") {
    const parsedProfile = Number((scoped as any).profileEntityId ?? "");
    if (Number.isFinite(parsedProfile) && parsedProfile > 0) return parsedProfile;
  }

  const candidates = [
    localStorage.getItem("selected_company_id"),
    localStorage.getItem("selected_entity_id"),
    localStorage.getItem("selectedEntityId"),
    localStorage.getItem("selectedCompanyId"),
  ];
  for (const candidate of candidates) {
    const parsed = Number(candidate || "");
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function getSelectedEntityContext(): number | null {
  const scoped = (globalThis as any).__TAXLENS_26AS_TDS_SCOPE__;
  if (scoped && typeof scoped === "object") {
    const parsedScoped = Number((scoped as any).companyId ?? (scoped as any).entityId ?? "");
    if (Number.isFinite(parsedScoped) && parsedScoped > 0) return parsedScoped;
  }

  const candidates = [
    localStorage.getItem("selected_company_id"),
    localStorage.getItem("selected_entity_id"),
    localStorage.getItem("selectedEntityId"),
    localStorage.getItem("selectedCompanyId"),
  ];
  for (const candidate of candidates) {
    const parsed = Number(candidate || "");
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function normalizePanValue(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function pickPreferredPan(...values: unknown[]): string {
  const normalized = values
    .map((value) => normalizePanValue(value))
    .filter(Boolean);
  if (!normalized.length) return "";
  const valid = normalized.find((value) => PAN_RE.test(value));
  return valid || normalized[0];
}

function normalizeTanValue(value: unknown): string {
  return String(value ?? "").trim().toUpperCase();
}

function pickPreferredTan(...values: unknown[]): string {
  const normalized = values
    .map((value) => normalizeTanValue(value))
    .filter(Boolean);
  if (!normalized.length) return "";
  const valid = normalized.find((value) => TAN_RE.test(value));
  return valid || "";
}

function buildBranchLedgerKey(branch: unknown, ledgerName: unknown): string {
  const ledgerKey = normalizeTextKey(ledgerName);
  if (!ledgerKey) return "";
  const branchKey = normalizeTextKey(branch);
  return `${branchKey}||${ledgerKey}`;
}

function buildBranchPartyMatchKey(branch: unknown, partyName: unknown): string {
  const partyKey = normalizePartyMatchKey(partyName);
  if (!partyKey) return "";
  const branchKey = normalizeTextKey(branch);
  return `${branchKey}||${partyKey}`;
}

function resolvePartyIdentityFromCoa(row: TdsAccountedDeductedRow, lookup: CoaPanLookup): CoaLedgerIdentity {
  const rowRecord = row as Record<string, unknown>;
  const direct = {
    pan: pickPreferredPan(row.party_pan, rowRecord.pan, rowRecord.PAN),
    tan: pickPreferredTan(row.party_tan, rowRecord.tan, rowRecord.TAN, rowRecord["Party TAN"]),
  };
  const partyCandidates = uniqueNonEmptyText(
    row.party_name,
    rowRecord.party_ledger_name,
    rowRecord["Party Ledger Name"],
    rowRecord.customer_name,
    rowRecord["Customer Name"],
  );
  for (const candidate of partyCandidates) {
    const branchPartyKey = buildBranchLedgerKey(row.branch, candidate);
    if (branchPartyKey && lookup.byBranchPartyName.has(branchPartyKey)) {
      const identity = lookup.byBranchPartyName.get(branchPartyKey);
      return { pan: identity?.pan || direct.pan, tan: identity?.tan || direct.tan };
    }
    const partyKey = normalizeTextKey(candidate);
    if (partyKey && lookup.byPartyName.has(partyKey)) {
      const identity = lookup.byPartyName.get(partyKey);
      return { pan: identity?.pan || direct.pan, tan: identity?.tan || direct.tan };
    }
    const branchMatchKey = buildBranchPartyMatchKey(row.branch, candidate);
    if (branchMatchKey && lookup.byBranchPartyName.has(branchMatchKey)) {
      const identity = lookup.byBranchPartyName.get(branchMatchKey);
      return { pan: identity?.pan || direct.pan, tan: identity?.tan || direct.tan };
    }
    const matchKey = normalizePartyMatchKey(candidate);
    if (matchKey && lookup.byPartyName.has(matchKey)) {
      const identity = lookup.byPartyName.get(matchKey);
      return { pan: identity?.pan || direct.pan, tan: identity?.tan || direct.tan };
    }
  }
  const ledgerCandidates = uniqueNonEmptyText(
    rowRecord.party_ledger_name,
    rowRecord["Party Ledger Name"],
    row.party_name,
  );
  for (const candidate of ledgerCandidates) {
    const branchLedgerKey = buildBranchLedgerKey(row.branch, candidate);
    if (branchLedgerKey && lookup.byBranchLedger.has(branchLedgerKey)) {
      const identity = lookup.byBranchLedger.get(branchLedgerKey);
      return { pan: identity?.pan || direct.pan, tan: identity?.tan || direct.tan };
    }
    const ledgerKey = normalizeTextKey(candidate);
    if (ledgerKey && lookup.byLedger.has(ledgerKey)) {
      const identity = lookup.byLedger.get(ledgerKey);
      return { pan: identity?.pan || direct.pan, tan: identity?.tan || direct.tan };
    }
  }
  return direct;
}

function applyCoaIdentityToDeductedRows<T extends TdsAccountedDeductedRow>(rows: T[], lookup: CoaPanLookup): T[] {
  return (rows || []).map((row) => {
    const identity = resolvePartyIdentityFromCoa(row, lookup);
    return {
      ...row,
      party_pan: identity.pan || row.party_pan || "",
      party_tan: identity.tan || "",
    } as T;
  });
}

function isTdsDeductedPanMissingRow(row: Record<string, unknown>): boolean {
  const deducted = Number(row?.tds_deducted || 0);
  if (!Number.isFinite(deducted) || deducted <= 0) return false;
  const tan = pickPreferredTan(
    row?.party_tan,
    row?.tan,
    row?.["Party TAN"],
    row?.TAN,
  );
  return !tan;
}

function normalizeTextKey(value: unknown) {
  return String(value ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

function normalizePartyMatchKey(value: unknown) {
  const text = String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ");
  const skip = new Set(["m", "s", "ms", "pvt", "private", "ltd", "limited", "co", "company", "llp", "inc", "corp", "corporation"]);
  return text
    .split(/\s+/)
    .filter((token) => token && !skip.has(token))
    .join(" ");
}

function toAmount(value: unknown, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function getWithoutExpenseCandidates(row: TdsAccountedWithoutExpenseRow): WithoutExpenseCandidate[] {
  const source = Array.isArray(row.without_expense_candidates) ? row.without_expense_candidates : [];
  const candidates = source
    .map((item) => ({
      voucher_type: String(item?.voucher_type || "").trim(),
      voucher_no: String(item?.voucher_no || "").trim(),
      transaction_map: String(item?.transaction_map || "").trim(),
      nature_of_expense: String(item?.nature_of_expense || "").trim(),
      taxable_value: toAmount(item?.taxable_value, 0),
      gst_total: toAmount(item?.gst_total, 0),
      invoice_value: toAmount(item?.invoice_value, 0),
    }))
    .filter((item) => item.voucher_type || item.voucher_no || item.transaction_map);
  if (candidates.length) return candidates;
  return [
    {
      voucher_type: String(row.voucher_type || "").trim(),
      voucher_no: String(row.voucher_no || "").trim(),
      transaction_map: String(row.transaction_map || "").trim(),
      nature_of_expense: String(row.nature_of_transaction_ledger_name || "").trim(),
      taxable_value: toAmount(row.taxable_value, 0),
      gst_total: toAmount(row.gst_total, 0),
      invoice_value: toAmount(row.invoice_value, 0),
    },
  ];
}

function getWithoutExpenseVoucherTypeOptions(row: TdsAccountedWithoutExpenseRow): string[] {
  const values = new Set<string>();
  getWithoutExpenseCandidates(row).forEach((candidate) => {
    if (candidate.voucher_type) values.add(candidate.voucher_type);
  });
  const selected = String(row.manual_voucher_type || row.voucher_type || "").trim();
  if (selected) values.add(selected);
  return Array.from(values);
}

function getWithoutExpenseVoucherNoOptions(row: TdsAccountedWithoutExpenseRow, voucherType: string): string[] {
  const typeKey = normalizeTextKey(voucherType);
  const values = new Set<string>();
  getWithoutExpenseCandidates(row).forEach((candidate) => {
    if (typeKey && normalizeTextKey(candidate.voucher_type) !== typeKey) return;
    if (candidate.voucher_no) values.add(candidate.voucher_no);
  });
  const selected = String(row.manual_voucher_no || row.voucher_no || "").trim();
  if (selected) values.add(selected);
  return Array.from(values);
}

function getWithoutExpenseTransactionMapOptions(row: TdsAccountedWithoutExpenseRow, voucherType: string, voucherNo: string): string[] {
  const typeKey = normalizeTextKey(voucherType);
  const voucherNoKey = normalizeTextKey(voucherNo);
  const values = new Set<string>();
  getWithoutExpenseCandidates(row).forEach((candidate) => {
    if (typeKey && normalizeTextKey(candidate.voucher_type) !== typeKey) return;
    if (voucherNoKey && normalizeTextKey(candidate.voucher_no) !== voucherNoKey) return;
    values.add(String(candidate.transaction_map || "").trim());
  });
  const selected = String(row.transaction_map || "").trim();
  if (selected) values.add(selected);
  if (!values.size) values.add("");
  return Array.from(values);
}

function getWithoutExpenseSelectedCandidate(row: TdsAccountedWithoutExpenseRow): WithoutExpenseCandidate | null {
  const candidates = getWithoutExpenseCandidates(row);
  if (!candidates.length) return null;
  const selectedVoucherType = normalizeTextKey(row.manual_voucher_type || row.voucher_type || "");
  const selectedVoucherNo = normalizeTextKey(row.manual_voucher_no || row.voucher_no || "");
  const selectedTransactionMap = normalizeTextKey(row.transaction_map || "");

  const exact = candidates.find((candidate) =>
    (!selectedVoucherType || normalizeTextKey(candidate.voucher_type) === selectedVoucherType)
    && (!selectedVoucherNo || normalizeTextKey(candidate.voucher_no) === selectedVoucherNo)
    && (!selectedTransactionMap || normalizeTextKey(candidate.transaction_map) === selectedTransactionMap),
  );
  if (exact) return exact;

  const byVoucher = candidates.find((candidate) =>
    (!selectedVoucherType || normalizeTextKey(candidate.voucher_type) === selectedVoucherType)
    && (!selectedVoucherNo || normalizeTextKey(candidate.voucher_no) === selectedVoucherNo),
  );
  if (byVoucher) return byVoucher;
  return candidates[0];
}

function applyWithoutExpenseSelection(row: TdsAccountedWithoutExpenseRow): TdsAccountedWithoutExpenseRow {
  const selected = getWithoutExpenseSelectedCandidate(row);
  if (!selected) return row;
  const manualVoucherType = String(row.manual_voucher_type || selected.voucher_type || row.voucher_type || "").trim();
  const manualVoucherNo = String(row.manual_voucher_no || selected.voucher_no || row.voucher_no || "").trim();
  const transactionMap = String(row.transaction_map || selected.transaction_map || "").trim();

  const mappedNature = String(
    row.mapped_nature_of_expense
    || selected.nature_of_expense
    || row.nature_of_transaction_ledger_name
    || "",
  ).trim();
  const mappedTaxable = Math.round(toAmount(row.mapped_taxable_value, toAmount(selected.taxable_value, toAmount(row.taxable_value, 0))) * 100) / 100;
  const mappedGst = Math.round(toAmount(row.mapped_gst_total, toAmount(selected.gst_total, toAmount(row.gst_total, 0))) * 100) / 100;
  const mappedInvoiceSource = Math.round(toAmount(row.mapped_invoice_value, toAmount(selected.invoice_value, toAmount(row.invoice_value, 0))) * 100) / 100;
  const mappedInvoice = Math.abs(mappedInvoiceSource) <= 1e-9 && (Math.abs(mappedTaxable) > 1e-9 || Math.abs(mappedGst) > 1e-9)
    ? Math.round((mappedTaxable + mappedGst) * 100) / 100
    : mappedInvoiceSource;

  const partyAmountCalculated = Math.round((mappedInvoice - toAmount(row.tds_deducted, 0)) * 100) / 100;
  const partyAmountActual = Math.round(toAmount(row.party_amount_actual, 0) * 100) / 100;
  const partyAmountDifference = Math.round((partyAmountCalculated - partyAmountActual) * 100) / 100;
  const matchStatus = Math.abs(partyAmountDifference) <= 1 ? "Matched" : "Mismatch";

  return {
    ...row,
    manual_voucher_type: manualVoucherType,
    manual_voucher_no: manualVoucherNo,
    transaction_map: transactionMap,
    mapped_nature_of_expense: mappedNature,
    mapped_taxable_value: mappedTaxable,
    mapped_gst_total: mappedGst,
    mapped_invoice_value: mappedInvoice,
    nature_of_transaction_ledger_name: mappedNature,
    taxable_value: mappedTaxable,
    gst_total: mappedGst,
    invoice_value: mappedInvoice,
    party_amount_calculated: partyAmountCalculated,
    party_amount_difference: partyAmountDifference,
    match_status: matchStatus,
  };
}

function KpiCard({
  title,
  value,
  icon,
  tone,
  onView,
}: {
  title: string;
  value: number;
  icon: ReactNode;
  tone: "slate" | "emerald" | "amber" | "indigo" | "cyan" | "rose";
  onView?: () => void;
}) {
  const toneClass =
    tone === "emerald"
      ? "from-cyan-400 to-sky-300"
      : tone === "amber"
        ? "from-orange-300 to-yellow-200"
        : tone === "indigo"
          ? "from-slate-500 to-blue-300"
          : tone === "cyan"
            ? "from-cyan-400 to-blue-300"
            : tone === "rose"
              ? "from-orange-300 to-red-300"
              : "from-slate-500 to-slate-300";
  return (
    <article className="tds-receivables-kpi-card rounded-3xl p-4 transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl">
      <div className={`mb-3 h-1 w-full rounded-full bg-gradient-to-r ${toneClass}`} />
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wide text-slate-500">{title}</p>
        <span className="text-slate-500">{icon}</span>
      </div>
      <p className="mt-2 text-3xl font-bold text-slate-900">
        <AnimatedAmount value={value} />
      </p>
      {onView ? (
        <button
          type="button"
          onClick={onView}
          className="mt-3 inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Eye className="h-3.5 w-3.5" />
          View
        </button>
      ) : null}
    </article>
  );
}

function BalanceDetailsModal({
  title,
  amountLabel,
  rows,
  onClose,
}: {
  title: string;
  amountLabel: string;
  rows: Array<{ branch: string; tds_ledger_name: string; financial_year: string; amount: number }>;
  onClose: () => void;
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [branchFilter, setBranchFilter] = useState("");
  const [ledgerFilter, setLedgerFilter] = useState("");
  const [financialYearFilter, setFinancialYearFilter] = useState("");
  const [exporting, setExporting] = useState(false);

  const branchOptions = useMemo(
    () => Array.from(new Set(rows.map((row) => String(row.branch || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const ledgerOptions = useMemo(
    () => Array.from(new Set(rows.map((row) => String(row.tds_ledger_name || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const financialYearOptions = useMemo(
    () => Array.from(new Set(rows.map((row) => String(row.financial_year || "").trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const filteredRows = useMemo(() => {
    const searchKey = searchTerm.trim().toLowerCase();
    return rows.filter((row) => {
      const branchValue = String(row.branch || "").trim();
      const ledgerValue = String(row.tds_ledger_name || "").trim();
      const financialYearValue = String(row.financial_year || "").trim();
      if (branchFilter && branchValue !== branchFilter) return false;
      if (ledgerFilter && ledgerValue !== ledgerFilter) return false;
      if (financialYearFilter && financialYearValue !== financialYearFilter) return false;
      if (!searchKey) return true;
      const text = `${branchValue} ${ledgerValue} ${financialYearValue} ${Number(row.amount || 0)}`.toLowerCase();
      return text.includes(searchKey);
    });
  }, [branchFilter, financialYearFilter, ledgerFilter, rows, searchTerm]);

  function exportFilteredRows() {
    if (!filteredRows.length || exporting) return;
    setExporting(true);
    try {
      const exportRows = filteredRows.map((row) => ({
        Branch: String(row.branch || "").trim(),
        "Ledger Name": String(row.tds_ledger_name || "").trim(),
        "Financial Year": String(row.financial_year || "").trim(),
        [amountLabel]: Number(row.amount || 0),
      }));
      const worksheet = XLSX.utils.json_to_sheet(exportRows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Balance Details");
      const binary = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const blob = new Blob([binary], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      downloadBlob(blob, `tds_balance_details_${stamp}.xlsx`);
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/35 p-3" onClick={onClose}>
      <div className="w-full max-w-[96vw] rounded-3xl border border-white/40 bg-white p-4 shadow-2xl lg:max-w-6xl" onClick={(event) => event.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <div>
            <h4 className="text-base font-semibold text-slate-900">{title}</h4>
            <p className="text-xs text-slate-500">
              Showing {filteredRows.length} of {rows.length} row(s)
            </p>
          </div>
          <button
            type="button"
            onClick={exportFilteredRows}
            disabled={!filteredRows.length || exporting}
            className="inline-flex h-8 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {exporting ? "Exporting..." : "Export Excel"}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
            aria-label="Close details popup"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mb-3 grid gap-2 md:grid-cols-4">
          <label className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Search"
              className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-8 pr-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
            />
          </label>
          <select
            value={branchFilter}
            onChange={(event) => setBranchFilter(event.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
          >
            <option value="">All Branches</option>
            {branchOptions.map((item) => (
              <option key={`balance-branch-${item}`} value={item}>{item}</option>
            ))}
          </select>
          <select
            value={ledgerFilter}
            onChange={(event) => setLedgerFilter(event.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
          >
            <option value="">All Ledgers</option>
            {ledgerOptions.map((item) => (
              <option key={`balance-ledger-${item}`} value={item}>{item}</option>
            ))}
          </select>
          <select
            value={financialYearFilter}
            onChange={(event) => setFinancialYearFilter(event.target.value)}
            className="h-9 rounded-xl border border-slate-200 bg-white px-2 text-xs text-slate-700 outline-none focus:border-emerald-400"
          >
            <option value="">All Financial Years</option>
            {financialYearOptions.map((item) => (
              <option key={`balance-fy-${item}`} value={item}>{item}</option>
            ))}
          </select>
        </div>
        {filteredRows.length ? (
          <div className="max-h-[72vh] overflow-auto rounded-2xl border border-slate-200">
            <table className="min-w-[900px] text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-700">
                <tr>
                  <th className="px-3 py-2 text-left">Branch</th>
                  <th className="px-3 py-2 text-left">Ledger Name</th>
                  <th className="px-3 py-2 text-left">Financial Year</th>
                  <th className="px-3 py-2 text-right">{amountLabel}</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((row, index) => (
                  <tr key={`balance-detail-${index}`} className="border-t border-slate-100 odd:bg-white even:bg-slate-50/70">
                    <td className="px-3 py-2 text-slate-700">{row.branch || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.tds_ledger_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{row.financial_year || "-"}</td>
                    <td className="px-3 py-2 text-right font-semibold text-slate-900">{formatInr(Number(row.amount || 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-slate-50 px-3 py-6 text-center text-xs text-slate-600">
            {rows.length
              ? "No rows match the current filters."
              : "No mapped TDS receivable balance rows found for current filters."}
          </div>
        )}
      </div>
    </div>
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
      ? "bg-cyan-100 text-cyan-800"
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
  className = "",
  label,
  icon,
  value,
  onChange,
  options,
}: {
  className?: string;
  label: string;
  icon: ReactNode;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className={`block ${className}`.trim()}>
      <span className="mb-1 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {icon}
        {label}
      </span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-[11px] text-slate-700 shadow-inner outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100 sm:text-xs"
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

function AccountedLoadingPanel({
  progress,
  elapsedMs,
  estimateMs,
  label,
}: {
  progress: number;
  elapsedMs: number;
  estimateMs: number;
  label: string;
}) {
  const pct = Math.min(100, Math.max(0, Math.round(progress)));
  const remainingMs = Math.max(0, estimateMs - elapsedMs);
  const remainingLabel = pct >= 94 ? "Finalising..." : `${formatDuration(remainingMs)} left`;
  const elapsedLabel = formatDuration(elapsedMs);

  return (
    <div className="rounded-3xl border border-slate-200 bg-white p-5 shadow-inner">
      <div className="flex flex-col gap-5 md:flex-row md:items-center">
        <div className="relative grid h-24 w-24 shrink-0 place-items-center rounded-full bg-slate-50">
          <div
            className="absolute inset-0 rounded-full transition-all duration-500"
            style={{ background: `conic-gradient(#1282a8 ${pct * 3.6}deg, #e2e8f0 0deg)` }}
          />
          <div className="absolute inset-2 rounded-full bg-white" />
          <div className="relative text-center">
            <div className="text-xl font-bold text-slate-900">{pct}%</div>
            <div className="text-[10px] font-semibold uppercase text-slate-400">Loaded</div>
          </div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-slate-900">{label}</p>
              <p className="mt-1 text-xs text-slate-500">Elapsed {elapsedLabel} · {remainingLabel}</p>
            </div>
            <span className="inline-flex items-center gap-2 rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1 text-xs font-semibold text-cyan-700">
              <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              Processing
            </span>
          </div>

          <div className="mt-4 h-3 overflow-hidden rounded-full bg-slate-100">
            <div
              className="tds-receivables-loading-bar h-full rounded-full transition-all duration-500"
              style={{ width: `${pct}%` }}
            />
          </div>

          <div className="mt-4 grid gap-2 text-xs text-slate-500 sm:grid-cols-3">
            <div className="rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2">
              <span className="block font-semibold text-slate-700">Request</span>
              Active
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2">
              <span className="block font-semibold text-slate-700">Estimated</span>
              {formatDuration(estimateMs)}
            </div>
            <div className="rounded-2xl border border-slate-100 bg-slate-50 px-3 py-2">
              <span className="flex items-center gap-1 font-semibold text-slate-700">
                <TimerReset className="h-3.5 w-3.5" />
                Status
              </span>
              Preparing rows
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReceivableFilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: "asc" | "desc" | null }) {
  const tone = active || sortDir ? "text-cyan-700" : "text-slate-500";
  return (
    <span className={`inline-flex items-center gap-0.5 ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" />
      </svg>
      {sortDir ? (
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="currentColor">
          {sortDir === "asc" ? <path d="M5 2L8 6H2L5 2z" /> : <path d="M2 4h6L5 8 2 4z" />}
        </svg>
      ) : null}
    </span>
  );
}

function EmptyIllustration() {
  return (
    <div className="tds-receivables-empty-state text-center">
      <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-slate-100 text-slate-500">
        <Database className="h-8 w-8" />
      </div>
      <p className="text-base font-semibold text-slate-800">No TDS transactions found for selected filters</p>
      <p className="mt-2 text-xs text-slate-500">Try changing financial year, month, branch, ledger, or books source filter and refresh.</p>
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

function normalizeCellValue(value: unknown, columnKey = "") {
  if (Array.isArray(value)) {
    const joined = value.map((entry) => String(entry ?? "").trim()).filter(Boolean).join(", ");
    return joined || "-";
  }
  if (String(columnKey || "").toLowerCase().includes("date")) return formatDisplayDate(value);
  const text = String(value ?? "").trim();
  return text || "-";
}

function hasDeductedExpenseMapping(row: Partial<TdsAccountedDeductedRow>) {
  return Boolean(String(row.nature_of_transaction_ledger_name || "").trim());
}

function hasDeductedPartyMapping(row: Partial<TdsAccountedDeductedRow>) {
  return Boolean(String(row.party_name || "").trim());
}

function hasReceivableRequiredTaxableValue(value: unknown) {
  const parsed = Number(String(value ?? "").replace(/,/g, "").trim());
  return Number.isFinite(parsed) && Math.abs(parsed) > 1e-9;
}

function isReceivableFinalReadyRow(row: Record<string, unknown>) {
  const partyName = pickFirstText(row.party_name, row.party_ledger_name, row["Party Name"]);
  const ledgerName = pickFirstText(
    row.nature_of_transaction_ledger_name,
    row.transaction_section_ledger_name,
    row.mapped_nature_of_expense,
  );
  return Boolean(partyName && ledgerName && hasReceivableRequiredTaxableValue(row.taxable_value));
}

function isDeductedMismatchRow(row: Partial<TdsAccountedDeductedRow>) {
  const status = String(row.match_status || "").trim().toLowerCase();
  if (status) return status === "mismatch";
  return Math.abs(Number(row.party_amount_difference || 0)) > 1;
}

function resolveAccountedLoadEstimateMs(view: ViewType, deductedSubview: DeductedSubviewType) {
  if (view === "reconciliation") return 42_000;
  if (view === "paid") return 22_000;
  if (deductedSubview === "without_expense") return 34_000;
  return DEFAULT_ACCOUNTED_LOAD_ESTIMATE_MS;
}

function formatDuration(ms: number) {
  const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return seconds ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

function resolveWithoutExpenseRecordKey(row: Partial<TdsAccountedWithoutExpenseRow>, index: number) {
  const explicit = String(row.without_expense_record_key || "").trim();
  if (explicit) return explicit;
  const voucherKey = String(row.voucher_key || "").trim();
  if (voucherKey) return `WOEXP|${voucherKey}`;
  const voucherType = String(row.voucher_type || "").trim();
  const voucherNo = String(row.voucher_no || "").trim();
  const refNo = String(row.ref_no || "").trim();
  const partyName = String(row.party_name || "").trim();
  const tdsLedgerName = String(row.tds_ledger_name || "").trim();
  return `WOEXP|${voucherType}|${voucherNo}|${refNo}|${partyName}|${tdsLedgerName}|${index}`;
}
