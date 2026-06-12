import {
  AlertCircle,
  ArrowLeftRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clipboard,
  Clock3,
  Download,
  Eye,
  EyeOff,
  Filter,
  History,
  Keyboard,
  Mail,
  Printer,
  RefreshCw,
  Search,
  Sparkles,
  Target,
  TriangleAlert,
  UserCheck,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { getShowAmountDecimals, onAmountDecimalPreferenceChange } from "../lib/currency";

type Tone = "slate" | "emerald" | "amber" | "rose";
type WorkflowStatus = "Pending Review" | "In Progress" | "Resolved" | "Approved" | "Closed";
type SyncStatus = "Live" | "Syncing" | "Failed" | "Stale";
type TabId = "overview" | "pan" | "pan_accounted" | "pan_computed" | "pan_accounted_computed" | "transaction" | "challan" | "exceptions" | "history";
type Severity = "low" | "medium" | "high";
type PagerKey = "tx" | "pan" | "challan" | "panReco" | "exceptions" | "history";
type CompareMode = "last_quarter" | "last_fy";
type SortDir = "asc" | "desc";
type PanRecoColumnKey =
  | "pan"
  | "deductee_name"
  | "books_total_amount"
  | "books_total_tds"
  | "traces_total_amount"
  | "traces_total_tds"
  | "difference_total_amount"
  | "difference_total_tds"
  | "status";
type PanRecoSortState = { col: PanRecoColumnKey; dir: SortDir } | null;
type PanRecoFilterPopupState = { open: boolean; col: PanRecoColumnKey | ""; top: number; left: number };

type TxComment = {
  id?: string;
  timestamp?: string;
  author?: string;
  text?: string;
};

type TxAuditTrail = {
  id?: string;
  timestamp?: string;
  actor?: string;
  action?: string;
  from_status?: string;
  to_status?: string;
  assignee?: string;
  comment?: string;
};

type TxRow = {
  transaction: string;
  vendor: string;
  pan: string;
  section: string;
  challan: string;
  books_tds: number;
  applicable_tds: number;
  traces_tds: number;
  books_vs_applicable: number;
  books_vs_traces: number;
  traces_vs_applicable: number;
  status: "matched" | "unmatched" | "partially_matched";
  variance_type: string;
  variance_amount: number;
  flagged: boolean;
  workflow_status?: WorkflowStatus | string;
  assignee?: string;
  comments?: TxComment[];
  audit_trail?: TxAuditTrail[];
  last_action_at?: string;
  last_action_by?: string;
};

type PanRecoRow = {
  pan: string;
  deductee_name: string;
  books_total_amount: number;
  books_total_tds: number;
  traces_total_amount: number;
  traces_total_tds: number;
  difference_total_amount: number;
  difference_total_tds: number;
  status: "matched" | "unmatched" | "partially_matched";
};

type EnrichedTxRow = TxRow & {
  severity: Severity;
  risk_score: number;
  recurring_count: number;
  recurring_key: string;
  searchable_text: string;
  workflow_status: WorkflowStatus;
  assignee: string;
  comments: TxComment[];
  audit_trail: TxAuditTrail[];
};

type SavedFilterView = {
  id: string;
  name: string;
  filters: {
    pan: string;
    vendor: string;
    section: string;
    challan: string;
    status: string;
    varianceType: string;
    globalSearch: string;
    materialOnly: boolean;
    recurringOnly: boolean;
  };
  created_at: string;
};

type UiError = {
  code: string;
  what: string;
  why: string;
  fix: string;
  raw: string;
  timestamp: string;
};

type PagerState = {
  page: number;
  pageSize: number;
  jumpTo: string;
};

type TxColumnKey =
  | "transaction"
  | "pan"
  | "vendor"
  | "section"
  | "challan"
  | "variance"
  | "severity"
  | "workflow"
  | "assignee"
  | "status";

type UserPrefs = {
  focusMode: boolean;
  highContrast: boolean;
  pageSize: number;
  visibleColumns: Record<TxColumnKey, boolean>;
};

const WORKFLOW_STATUSES: WorkflowStatus[] = ["Pending Review", "In Progress", "Resolved", "Approved", "Closed"];
const DEFAULT_PAGE_SIZE = 25;
const STORAGE_PREFS = "tds.reconciliation.prefs.v2";
const STORAGE_VIEWS = "tds.reconciliation.saved_views.v2";
const STORAGE_RECENT = "tds.reconciliation.recent_searches.v2";
const PAN_RECO_COLUMN_KEYS: PanRecoColumnKey[] = [
  "pan",
  "deductee_name",
  "books_total_amount",
  "books_total_tds",
  "traces_total_amount",
  "traces_total_tds",
  "difference_total_amount",
  "difference_total_tds",
  "status",
];
const PAN_RECO_COLUMN_LABELS: Record<PanRecoColumnKey, string> = {
  pan: "PAN",
  deductee_name: "Deductee",
  books_total_amount: "Books Amount",
  books_total_tds: "Books TDS",
  traces_total_amount: "TRACES Amount",
  traces_total_tds: "TRACES TDS",
  difference_total_amount: "Diff Amount",
  difference_total_tds: "Diff TDS",
  status: "Status",
};

const defaultVisibleColumns: Record<TxColumnKey, boolean> = {
  transaction: true,
  pan: true,
  vendor: true,
  section: true,
  challan: true,
  variance: true,
  severity: true,
  workflow: true,
  assignee: true,
  status: true,
};

function readLocal<T>(key: string, fallback: T): T {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // ignore
  }
}

const formatCurrency = (value: unknown): string => {
  const num = Number(value);
  const showDecimals = getShowAmountDecimals();
  if (!Number.isFinite(num)) {
    return (0).toLocaleString("en-IN", {
      style: "currency",
      currency: "INR",
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: showDecimals ? 2 : 0,
    });
  }
  const displayValue = showDecimals ? num : (num >= 0 ? Math.round(num) : -Math.round(Math.abs(num)));
  return displayValue.toLocaleString("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  });
};

const calcPct = (value: number, total: number): number => {
  if (!Number.isFinite(value) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((value / total) * 100)));
};

const normalizeFinancialYearLabel = (value: unknown): string => {
  const raw = String(value || "").trim().toUpperCase();
  if (!raw) return "";
  const cleaned = raw.replace(/^FY\s*/i, "").replace(/\s+/g, "").replace(/\//g, "-");
  const compactMatch = /^(\d{4})(\d{2}|\d{4})$/.exec(cleaned);
  if (compactMatch) {
    const start = compactMatch[1];
    const end = compactMatch[2];
    return `${start}-${end.slice(-2)}`;
  }
  const match = /^(\d{4})-(\d{2}|\d{4})$/.exec(cleaned);
  if (!match) return cleaned;
  const start = match[1];
  const end = match[2];
  return `${start}-${end.slice(-2)}`;
};

const deriveAyFromFy = (fy: string): string => {
  const normalized = normalizeFinancialYearLabel(fy);
  const match = /^(\d{4})-(\d{2})$/.exec(normalized);
  if (!match) return "";
  const start = Number(match[1]) + 1;
  const end = String((Number(match[2]) + 1) % 100).padStart(2, "0");
  return `${start}-${end}`;
};

const severityFromVariance = (value: number): Severity => {
  const abs = Math.abs(Number(value || 0));
  if (abs < 100) return "low";
  if (abs <= 1000) return "medium";
  return "high";
};

const fuzzyMatch = (source: string, query: string): boolean => {
  const hay = source.toLowerCase();
  const needle = query.toLowerCase().trim();
  if (!needle) return true;
  if (hay.includes(needle)) return true;
  let index = 0;
  for (let i = 0; i < hay.length && index < needle.length; i += 1) {
    if (hay[i] === needle[index]) index += 1;
  }
  return index === needle.length;
};

const formatRelativeTime = (iso: string | null | undefined): string => {
  if (!iso) return "Never";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "Unknown";
  const diffMs = Date.now() - parsed.getTime();
  if (diffMs < 0) return "just now";
  const mins = Math.floor(diffMs / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} minute${mins === 1 ? "" : "s"} ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
};

function errorDetailText(detail: unknown): string {
  if (typeof detail === "string" && detail.trim()) return detail.trim();
  if (detail && typeof detail === "object") {
    const message = (detail as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  if (Array.isArray(detail) && detail.length) return "Request validation failed.";
  return "";
}

function toUiError(defaultCode: string, error: any): UiError {
  const status = error?.response?.status;
  const detail = error?.response?.data?.detail;
  const rawDetail = error?.response?.data?.raw_detail ?? detail;
  const rawDetailText = errorDetailText(rawDetail);
  const detailText = errorDetailText(detail) || rawDetailText || String(error?.message || "").trim();
  const rawDetailJson = (() => {
    try {
      return JSON.stringify(rawDetail || {});
    } catch {
      return "";
    }
  })();
  const validationCount = Array.isArray((rawDetail as { errors?: unknown[] } | undefined)?.errors)
    ? (rawDetail as { errors: unknown[] }).errors.length
    : 0;
  const isTimeout = error?.code === "ECONNABORTED" || /timeout/i.test(String(error?.message || ""));
  const isNetwork = !status && !isTimeout && (error?.code === "ERR_NETWORK" || Boolean(error?.request));
  const isSectionTagging = /section tagging|MISSING_SECTION|INVALID_SECTION/i.test(`${detailText} ${rawDetailJson}`);
  const code = status
    ? `${defaultCode}_${status}`
    : isTimeout
      ? `${defaultCode}_TIMEOUT`
      : isNetwork
        ? `${defaultCode}_NETWORK`
        : defaultCode;

  let what = detailText || "Failed to fetch reconciliation data.";
  let why =
    status === 401
      ? "Session may have expired."
      : status === 404
        ? "Requested reconciliation source was not found."
        : "Request could not complete due to backend, network, or data availability issues.";
  let fix =
    status === 401
      ? "Re-authenticate and retry refresh."
      : "Retry refresh. If this persists, verify ingestion data and backend health.";

  if (isSectionTagging) {
    what = validationCount
      ? `${detailText || "TDS section tagging is incomplete."} ${validationCount} transaction${validationCount === 1 ? "" : "s"} need attention.`
      : detailText || "TDS section tagging is incomplete.";
    why = "Reconciliation needs a valid TDS section for every transaction so it can compute applicable TDS and compare it with books and TRACES.";
    fix = "Open Section Mapping, run auto-apply or assign valid sections for the pending rows, then refresh reconciliation.";
  } else if (isTimeout) {
    what = "Reconciliation request timed out before the backend returned data.";
    why = "PAN-wise reconciliation can take longer on large accounted, computed, or TRACES datasets.";
    fix = "Retry refresh. If it still takes too long, narrow the FY or quarter filters and check backend processing logs.";
  } else if (isNetwork) {
    what = detailText || "Unable to reach the TDS backend.";
    why = "The browser did not receive an HTTP response from the backend service.";
    fix = "Check that the backend is running, then retry refresh.";
  }

  return {
    code,
    what,
    why,
    fix,
    raw: JSON.stringify(
      {
        message: error?.message,
        status,
        code: error?.code,
        detail,
        raw_detail: rawDetail,
        url: error?.config?.url,
        params: error?.config?.params,
        timeout: error?.config?.timeout,
      },
      null,
      2,
    ),
    timestamp: new Date().toISOString(),
  };
}

function clampPage(page: number, pageCount: number): number {
  if (pageCount <= 0) return 1;
  if (page < 1) return 1;
  if (page > pageCount) return pageCount;
  return page;
}

function paginateRows<T>(rows: T[], pager: PagerState) {
  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / Math.max(1, pager.pageSize)));
  const current = clampPage(pager.page, pageCount);
  const start = (current - 1) * pager.pageSize;
  const end = Math.min(total, start + pager.pageSize);
  return {
    total,
    pageCount,
    current,
    start,
    end,
    rows: rows.slice(start, end),
  };
}

function getWorkflowTone(status: WorkflowStatus): Tone {
  if (status === "Closed" || status === "Approved") return "emerald";
  if (status === "Resolved" || status === "In Progress") return "amber";
  return "rose";
}

function normalizeWorkflowStatus(value: string): WorkflowStatus {
  if (WORKFLOW_STATUSES.includes(value as WorkflowStatus)) return value as WorkflowStatus;
  return "Pending Review";
}

function normalizeFilterValue(value: unknown): string {
  return String(value ?? "").trim();
}

function getPanRecoColumnDisplayValue(row: PanRecoRow, column: PanRecoColumnKey): string {
  if (column === "pan") return normalizeFilterValue(row.pan || "UNKNOWN");
  if (column === "deductee_name") return normalizeFilterValue(row.deductee_name || "UNKNOWN");
  if (column === "books_total_amount") return normalizeFilterValue(formatCurrency(row.books_total_amount));
  if (column === "books_total_tds") return normalizeFilterValue(formatCurrency(row.books_total_tds));
  if (column === "traces_total_amount") return normalizeFilterValue(formatCurrency(row.traces_total_amount));
  if (column === "traces_total_tds") return normalizeFilterValue(formatCurrency(row.traces_total_tds));
  if (column === "difference_total_amount") return normalizeFilterValue(formatCurrency(row.difference_total_amount));
  if (column === "difference_total_tds") return normalizeFilterValue(formatCurrency(row.difference_total_tds));
  return row.status === "partially_matched" ? "partially matched" : normalizeFilterValue(row.status || "");
}

function getPanRecoColumnSortValue(row: PanRecoRow, column: PanRecoColumnKey): string | number {
  if (column === "books_total_amount") return Number(row.books_total_amount || 0);
  if (column === "books_total_tds") return Number(row.books_total_tds || 0);
  if (column === "traces_total_amount") return Number(row.traces_total_amount || 0);
  if (column === "traces_total_tds") return Number(row.traces_total_tds || 0);
  if (column === "difference_total_amount") return Number(row.difference_total_amount || 0);
  if (column === "difference_total_tds") return Number(row.difference_total_tds || 0);
  return getPanRecoColumnDisplayValue(row, column).toLowerCase();
}

function panRecoColumnLabel(column: PanRecoColumnKey, mode: "working" | "accounted" | "computed" | "accounted_computed"): string {
  if (mode === "accounted_computed" && column === "books_total_amount") return "TDS Accounted Amount";
  if (mode === "accounted_computed" && column === "books_total_tds") return "TDS Accounted TDS";
  if (mode === "accounted_computed" && column === "traces_total_amount") return "TDS Computed Amount";
  if (mode === "accounted_computed" && column === "traces_total_tds") return "TDS Computed TDS";
  if (mode === "accounted" && column === "books_total_amount") return "TDS Accounted Amount";
  if (mode === "accounted" && column === "books_total_tds") return "TDS Accounted TDS";
  if (mode === "computed" && column === "books_total_amount") return "TDS Computed Amount";
  if (mode === "computed" && column === "books_total_tds") return "TDS Computed TDS";
  return PAN_RECO_COLUMN_LABELS[column];
}

function buildReportHtml(params: {
  summary: {
    total: number;
    matched: number;
    unmatched: number;
    partial: number;
    variance: number;
  };
  filters: Record<string, string>;
  fy: string;
  ay: string;
  generatedAt: string;
}) {
  const { summary, filters, fy, ay, generatedAt } = params;
  const filterText = Object.entries(filters)
    .filter(([, value]) => String(value || "").trim())
    .map(([key, value]) => `${key}: ${value}`)
    .join(" | ");
  return `
  <html>
    <head>
      <title>TRACES Reconciliation Report</title>
      <style>
        body { font-family: Arial, sans-serif; margin: 24px; color: #0f172a; }
        .header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 20px; }
        .logo { width: 120px; height: 34px; border-radius: 8px; background: linear-gradient(90deg,#0369a1,#16a34a); color: #fff; font-weight: 700; display:flex; align-items:center; justify-content:center; }
        .cards { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 12px; margin-bottom: 16px; }
        .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; }
        .muted { color: #475569; font-size: 12px; }
      </style>
    </head>
    <body>
      <div class="header">
        <div>
          <div class="logo">EDOX</div>
          <h2>TRACES Reconciliation Report</h2>
          <div class="muted">Generated: ${generatedAt}</div>
        </div>
        <div class="muted">FY: ${fy || "All"} | AY: ${ay || "All"}</div>
      </div>
      <div class="cards">
        <div class="card"><strong>Total Records</strong><div>${summary.total}</div></div>
        <div class="card"><strong>Matched</strong><div>${summary.matched}</div></div>
        <div class="card"><strong>Partial</strong><div>${summary.partial}</div></div>
        <div class="card"><strong>Unmatched</strong><div>${summary.unmatched}</div></div>
        <div class="card"><strong>Variance Amount</strong><div>${formatCurrency(summary.variance)}</div></div>
        <div class="card"><strong>Filters Applied</strong><div>${filterText || "None"}</div></div>
      </div>
      <p class="muted">This report includes reconciliation summary, applied filters, and metadata for audit support.</p>
    </body>
  </html>
`;
}

export default function ReconciliationCenterPage() {
  const prefs = readLocal<UserPrefs>(STORAGE_PREFS, {
    focusMode: false,
    highContrast: false,
    pageSize: DEFAULT_PAGE_SIZE,
    visibleColumns: defaultVisibleColumns,
  });
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [focusMode, setFocusMode] = useState<boolean>(prefs.focusMode);
  const [highContrast, setHighContrast] = useState<boolean>(prefs.highContrast);
  const [visibleColumns, setVisibleColumns] = useState<Record<TxColumnKey, boolean>>(prefs.visibleColumns || defaultVisibleColumns);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [panRecoLoading, setPanRecoLoading] = useState(false);
  const [panRecoBusy, setPanRecoBusy] = useState(false);
  const [panAccountedRecoLoading, setPanAccountedRecoLoading] = useState(false);
  const [panAccountedRecoBusy, setPanAccountedRecoBusy] = useState(false);
  const [panComputedRecoLoading, setPanComputedRecoLoading] = useState(false);
  const [panComputedRecoBusy, setPanComputedRecoBusy] = useState(false);
  const [panAccountedComputedRecoLoading, setPanAccountedComputedRecoLoading] = useState(false);
  const [panAccountedComputedRecoBusy, setPanAccountedComputedRecoBusy] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);

  const [data, setData] = useState<any>({});
  const [panRecoData, setPanRecoData] = useState<any>({});
  const [panAccountedRecoData, setPanAccountedRecoData] = useState<any>({});
  const [panComputedRecoData, setPanComputedRecoData] = useState<any>({});
  const [panAccountedComputedRecoData, setPanAccountedComputedRecoData] = useState<any>({});
  const [performance, setPerformance] = useState<any>({});
  const [historyRows, setHistoryRows] = useState<any[]>([]);
  const [trendRows, setTrendRows] = useState<Array<{ label: string; match_rate: number; variance: number }>>([]);
  const [trendLoading, setTrendLoading] = useState(false);
  const [comparisonMode, setComparisonMode] = useState<CompareMode>("last_quarter");
  const [comparisonSummary, setComparisonSummary] = useState<{ label: string; current: number; previous: number; delta: number } | null>(null);

  const [mainError, setMainError] = useState<UiError | null>(null);
  const [panError, setPanError] = useState<UiError | null>(null);
  const [panAccountedError, setPanAccountedError] = useState<UiError | null>(null);
  const [panComputedError, setPanComputedError] = useState<UiError | null>(null);
  const [panAccountedComputedError, setPanAccountedComputedError] = useState<UiError | null>(null);
  const [message, setMessage] = useState("");
  const [successPulse, setSuccessPulse] = useState(false);

  const [globalSearch, setGlobalSearch] = useState("");
  const [pan, setPan] = useState("");
  const [vendor, setVendor] = useState("");
  const [section, setSection] = useState("");
  const [challan, setChallan] = useState("");
  const [status, setStatus] = useState("");
  const [varianceType, setVarianceType] = useState("");
  const [showMaterialOnly, setShowMaterialOnly] = useState(false);
  const [showRecurringOnly, setShowRecurringOnly] = useState(false);

  const [panRecoFy, setPanRecoFy] = useState("");
  const [panRecoReturnType, setPanRecoReturnType] = useState("");
  const [panRecoQuarter, setPanRecoQuarter] = useState("");
  const panRecoAy = panRecoFy ? deriveAyFromFy(panRecoFy) : "";
  const [panRecoColumnFilters, setPanRecoColumnFilters] = useState<Record<string, string[]>>({});
  const [panRecoSortState, setPanRecoSortState] = useState<PanRecoSortState>(null);
  const [panRecoFilterPopup, setPanRecoFilterPopup] = useState<PanRecoFilterPopupState>({ open: false, col: "", top: 0, left: 0 });
  const [panRecoFilterSearch, setPanRecoFilterSearch] = useState("");
  const [panRecoFilterTempSelection, setPanRecoFilterTempSelection] = useState<string[]>([]);

  const [selectedTxKey, setSelectedTxKey] = useState("");
  const [workflowStatusDraft, setWorkflowStatusDraft] = useState<WorkflowStatus>("Pending Review");
  const [assigneeDraft, setAssigneeDraft] = useState("");
  const [commentDraft, setCommentDraft] = useState("");
  const [showDrilldown, setShowDrilldown] = useState(true);

  const [lastUpdatedAt, setLastUpdatedAt] = useState("");

  const [savedViews, setSavedViews] = useState<SavedFilterView[]>(() => readLocal<SavedFilterView[]>(STORAGE_VIEWS, []));
  const [newViewName, setNewViewName] = useState("");
  const [recentSearches, setRecentSearches] = useState<string[]>(() => readLocal<string[]>(STORAGE_RECENT, []));

  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({
    filters: false,
    checklist: false,
    drilldown: false,
    columns: true,
    tips: false,
  });

  const [pagers, setPagers] = useState<Record<PagerKey, PagerState>>({
    tx: { page: 1, pageSize: prefs.pageSize || DEFAULT_PAGE_SIZE, jumpTo: "" },
    pan: { page: 1, pageSize: prefs.pageSize || DEFAULT_PAGE_SIZE, jumpTo: "" },
    challan: { page: 1, pageSize: prefs.pageSize || DEFAULT_PAGE_SIZE, jumpTo: "" },
    panReco: { page: 1, pageSize: prefs.pageSize || DEFAULT_PAGE_SIZE, jumpTo: "" },
    exceptions: { page: 1, pageSize: prefs.pageSize || DEFAULT_PAGE_SIZE, jumpTo: "" },
    history: { page: 1, pageSize: prefs.pageSize || DEFAULT_PAGE_SIZE, jumpTo: "" },
  });

  const [selectedVisibleIndex, setSelectedVisibleIndex] = useState(0);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const panRecoFilterSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [, setAmountPrefVersion] = useState(0);

  const getErrorMessage = useCallback((e: any): string => {
    const detail = e?.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (detail && typeof detail === "object" && typeof detail.message === "string") return detail.message;
    return e?.message || "Failed to load reconciliation data";
  }, []);

  const loadPerformance = useCallback(async () => {
    try {
      const perf = await tdsApi.performanceStatus();
      setPerformance(perf || {});
    } catch {
      setPerformance({});
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const res = await tdsApi.auditLogs({ module: "reconciliation", page: 1, page_size: 200 });
      setHistoryRows(Array.isArray(res?.rows) ? res.rows : []);
    } catch {
      setHistoryRows([]);
    }
  }, []);

  const loadPanWiseReconciliation = useCallback(async () => {
    setPanRecoLoading(true);
    setPanError(null);
    try {
      const res = await tdsApi.panBooksVsTracesReconciliation({
        financial_year: panRecoFy || undefined,
        assessment_year: panRecoAy || undefined,
        quarter: panRecoQuarter || undefined,
        return_type: panRecoReturnType || undefined,
      });
      setPanRecoData(res || {});
      return true;
    } catch (e: any) {
      setPanError(toUiError("PAN_RECO", e));
      setPanRecoData({});
      return false;
    } finally {
      setPanRecoLoading(false);
    }
  }, [panRecoFy, panRecoAy, panRecoQuarter, panRecoReturnType]);

  const loadPanAccountedWiseReconciliation = useCallback(async () => {
    setPanAccountedRecoLoading(true);
    setPanAccountedError(null);
    try {
      const res = await tdsApi.panAccountedVsTracesReconciliation({
        financial_year: panRecoFy || undefined,
        assessment_year: panRecoAy || undefined,
        quarter: panRecoQuarter || undefined,
        return_type: panRecoReturnType || undefined,
      });
      setPanAccountedRecoData(res || {});
      return true;
    } catch (e: any) {
      setPanAccountedError(toUiError("PAN_ACCOUNTED_RECO", e));
      setPanAccountedRecoData({});
      return false;
    } finally {
      setPanAccountedRecoLoading(false);
    }
  }, [panRecoFy, panRecoAy, panRecoQuarter, panRecoReturnType]);

  const loadPanComputedWiseReconciliation = useCallback(async () => {
    setPanComputedRecoLoading(true);
    setPanComputedError(null);
    try {
      const res = await tdsApi.panComputedVsTracesReconciliation({
        financial_year: panRecoFy || undefined,
        assessment_year: panRecoAy || undefined,
        quarter: panRecoQuarter || undefined,
        return_type: panRecoReturnType || undefined,
      });
      setPanComputedRecoData(res || {});
      return true;
    } catch (e: any) {
      setPanComputedError(toUiError("PAN_COMPUTED_RECO", e));
      setPanComputedRecoData({});
      return false;
    } finally {
      setPanComputedRecoLoading(false);
    }
  }, [panRecoFy, panRecoAy, panRecoQuarter, panRecoReturnType]);

  const loadPanAccountedComputedWiseReconciliation = useCallback(async () => {
    setPanAccountedComputedRecoLoading(true);
    setPanAccountedComputedError(null);
    try {
      const res = await tdsApi.panAccountedVsComputedReconciliation({
        financial_year: panRecoFy || undefined,
        assessment_year: panRecoAy || undefined,
        quarter: panRecoQuarter || undefined,
        return_type: panRecoReturnType || undefined,
      });
      setPanAccountedComputedRecoData(res || {});
      return true;
    } catch (e: any) {
      setPanAccountedComputedError(toUiError("PAN_ACCOUNTED_COMPUTED_RECO", e));
      setPanAccountedComputedRecoData({});
      return false;
    } finally {
      setPanAccountedComputedRecoLoading(false);
    }
  }, [panRecoFy, panRecoAy, panRecoQuarter, panRecoReturnType]);

  const load = useCallback(async () => {
    setLoading(true);
    setMainError(null);
    try {
      const res = await tdsApi.reconciliation({
        pan: pan || undefined,
        vendor: vendor || undefined,
        section: section || undefined,
        challan: challan || undefined,
        reconciliation_status: status || undefined,
        variance_type: varianceType || undefined,
      });
      setData(res || {});
      setLastUpdatedAt(new Date().toISOString());
      return true;
    } catch (e: any) {
      console.error("TDS reconciliation API failed", {
        status: e?.response?.status,
        url: e?.config?.url,
        params: e?.config?.params,
        data: e?.response?.data,
      });
      setMainError(toUiError("RECO_FETCH", e));
      setData({});
      return false;
    } finally {
      setLoading(false);
    }
  }, [pan, vendor, section, challan, status, varianceType]);

  const refreshAll = useCallback(
    async (options: { silent?: boolean } = {}) => {
      setBusy(true);
      const [okMain, okPan, okPanAccounted, okPanComputed, okPanAccountedComputed] = await Promise.all([
        load(),
        loadPanWiseReconciliation(),
        loadPanAccountedWiseReconciliation(),
        loadPanComputedWiseReconciliation(),
        loadPanAccountedComputedWiseReconciliation(),
      ]);
      await Promise.all([loadPerformance(), loadHistory()]);
      if (!options.silent) {
        if (okMain || okPan || okPanAccounted || okPanComputed || okPanAccountedComputed) {
          setMessage("Reconciliation data refreshed successfully.");
          setSuccessPulse(true);
          setTimeout(() => setSuccessPulse(false), 900);
        } else {
          setMessage("Refresh completed with issues. See error cards for fixes.");
        }
      }
      setBusy(false);
    },
    [load, loadPanWiseReconciliation, loadPanAccountedWiseReconciliation, loadPanComputedWiseReconciliation, loadPanAccountedComputedWiseReconciliation, loadPerformance, loadHistory],
  );

  const loadTrend = useCallback(async () => {
    const fyOptions: string[] = Array.isArray(panRecoData?.options?.financial_year) ? panRecoData.options.financial_year : [];
    const candidate = Array.from(new Set([...(panRecoFy ? [panRecoFy] : []), ...fyOptions])).filter(Boolean).sort().slice(-6);
    if (!candidate.length) {
      setTrendRows([]);
      return;
    }
    setTrendLoading(true);
    try {
      const results = await Promise.all(
        candidate.map(async (fy) => {
          const res = await tdsApi.panBooksVsTracesReconciliation({
            financial_year: fy,
            quarter: panRecoQuarter || undefined,
            return_type: panRecoReturnType || undefined,
          });
          const rows: PanRecoRow[] = Array.isArray(res?.rows) ? res.rows : [];
          const matched = rows.filter((row) => row.status === "matched").length;
          const variance = rows.reduce((sum, row) => sum + Math.abs(Number(row.difference_total_tds || 0)), 0);
          return {
            label: fy,
            match_rate: rows.length ? Number(((matched / rows.length) * 100).toFixed(1)) : 0,
            variance: Number(variance.toFixed(2)),
          };
        }),
      );
      setTrendRows(results);
    } catch {
      setTrendRows([]);
    } finally {
      setTrendLoading(false);
    }
  }, [panRecoData?.options?.financial_year, panRecoFy, panRecoQuarter, panRecoReturnType]);

  const loadComparison = useCallback(async () => {
    const currentRows: PanRecoRow[] = Array.isArray(panRecoData?.rows) ? panRecoData.rows : [];
    if (!currentRows.length) {
      setComparisonSummary(null);
      return;
    }
    const currentMatched = currentRows.filter((row) => row.status === "matched").length;
    const currentRate = currentRows.length ? (currentMatched / currentRows.length) * 100 : 0;

    let compareFy = panRecoFy;
    let compareQuarter = panRecoQuarter;
    let label = "";

    if (comparisonMode === "last_fy") {
      const match = /^(\d{4})-(\d{2})$/.exec(compareFy || "");
      if (match) {
        const start = Number(match[1]) - 1;
        const end = String((Number(match[2]) + 99) % 100).padStart(2, "0");
        compareFy = `${start}-${end}`;
        label = `Compared with FY ${compareFy}`;
      }
    } else {
      const q = (compareQuarter || "Q1").toUpperCase();
      if (q === "Q1") {
        const match = /^(\d{4})-(\d{2})$/.exec(compareFy || "");
        if (match) {
          const start = Number(match[1]) - 1;
          const end = String((Number(match[2]) + 99) % 100).padStart(2, "0");
          compareFy = `${start}-${end}`;
        }
        compareQuarter = "Q4";
      } else if (q === "Q2") compareQuarter = "Q1";
      else if (q === "Q3") compareQuarter = "Q2";
      else if (q === "Q4") compareQuarter = "Q3";
      label = `Compared with ${compareQuarter || "Q?"} ${compareFy || ""}`.trim();
    }

    try {
      const previous = await tdsApi.panBooksVsTracesReconciliation({
        financial_year: compareFy || undefined,
        assessment_year: compareFy ? deriveAyFromFy(compareFy) : undefined,
        quarter: compareQuarter || undefined,
        return_type: panRecoReturnType || undefined,
      });
      const prevRows: PanRecoRow[] = Array.isArray(previous?.rows) ? previous.rows : [];
      const prevMatched = prevRows.filter((row) => row.status === "matched").length;
      const prevRate = prevRows.length ? (prevMatched / prevRows.length) * 100 : 0;
      setComparisonSummary({
        label,
        current: Number(currentRate.toFixed(1)),
        previous: Number(prevRate.toFixed(1)),
        delta: Number((currentRate - prevRate).toFixed(1)),
      });
    } catch {
      setComparisonSummary(null);
    }
  }, [panRecoData?.rows, panRecoFy, panRecoQuarter, panRecoReturnType, comparisonMode]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => onAmountDecimalPreferenceChange(() => {
    setAmountPrefVersion((version) => version + 1);
  }), []);

  useEffect(() => {
    if (activeTab === "history") {
      void Promise.all([loadTrend(), loadComparison()]);
    }
  }, [activeTab, loadTrend, loadComparison]);

  useEffect(() => {
    const normalized = normalizeFinancialYearLabel(panRecoFy);
    if (normalized !== panRecoFy) {
      setPanRecoFy(normalized);
    }
  }, [panRecoFy]);

  useEffect(() => {
    if (activeTab !== "pan" && activeTab !== "pan_accounted" && activeTab !== "pan_computed" && activeTab !== "pan_accounted_computed" && panRecoFilterPopup.open) {
      setPanRecoFilterPopup({ open: false, col: "", top: 0, left: 0 });
      setPanRecoFilterSearch("");
    }
  }, [activeTab, panRecoFilterPopup.open]);

  useEffect(() => {
    writeLocal(STORAGE_VIEWS, savedViews);
  }, [savedViews]);

  useEffect(() => {
    writeLocal(STORAGE_RECENT, recentSearches);
  }, [recentSearches]);

  useEffect(() => {
    writeLocal(STORAGE_PREFS, {
      focusMode,
      highContrast,
      pageSize: pagers.tx.pageSize,
      visibleColumns,
    } satisfies UserPrefs);
  }, [focusMode, highContrast, pagers.tx.pageSize, visibleColumns]);

  const isLoadingAny =
    loading
    || busy
    || panRecoLoading
    || panRecoBusy
    || panAccountedRecoLoading
    || panAccountedRecoBusy
    || panComputedRecoLoading
    || panComputedRecoBusy
    || panAccountedComputedRecoLoading
    || panAccountedComputedRecoBusy
    || workflowBusy;
  const syncStatus: SyncStatus = useMemo(() => {
    if (isLoadingAny) return "Syncing";
    if (mainError || panError || panAccountedError || panComputedError || panAccountedComputedError) return "Failed";
    if (!lastUpdatedAt) return "Stale";
    const staleMs = 5 * 60 * 1000;
    if (Date.now() - new Date(lastUpdatedAt).getTime() > staleMs) return "Stale";
    return "Live";
  }, [isLoadingAny, mainError, panError, panAccountedError, panComputedError, panAccountedComputedError, lastUpdatedAt]);

  const txRows: TxRow[] = Array.isArray(data?.rows) ? data.rows : [];
  const panRows = Array.isArray(data?.pan_level?.rows) ? data.pan_level.rows : [];
  const challanRows = Array.isArray(data?.challan_level?.rows) ? data.challan_level.rows : [];
  const panRecoRows: PanRecoRow[] = Array.isArray(panRecoData?.rows) ? panRecoData.rows : [];
  const panAccountedRecoRows: PanRecoRow[] = Array.isArray(panAccountedRecoData?.rows) ? panAccountedRecoData.rows : [];
  const panComputedRecoRows: PanRecoRow[] = Array.isArray(panComputedRecoData?.rows) ? panComputedRecoData.rows : [];
  const panAccountedComputedRecoRows: PanRecoRow[] = Array.isArray(panAccountedComputedRecoData?.rows) ? panAccountedComputedRecoData.rows : [];
  const panRecoSummary = panRecoData?.summary || {};
  const panAccountedRecoSummary = panAccountedRecoData?.summary || {};
  const panComputedRecoSummary = panComputedRecoData?.summary || {};
  const panAccountedComputedRecoSummary = panAccountedComputedRecoData?.summary || {};
  const panSourceMode: "working" | "accounted" | "computed" | "accounted_computed" = activeTab === "pan_accounted"
    ? "accounted"
    : activeTab === "pan_computed"
      ? "computed"
      : activeTab === "pan_accounted_computed"
        ? "accounted_computed"
      : "working";
  const isPanAccountedTab = panSourceMode === "accounted";
  const isPanComputedTab = panSourceMode === "computed";
  const isPanAccountedComputedTab = panSourceMode === "accounted_computed";
  const isPanSectionTab = activeTab === "pan" || activeTab === "pan_accounted" || activeTab === "pan_computed" || activeTab === "pan_accounted_computed";
  const panTableRows = isPanAccountedTab
    ? panAccountedRecoRows
    : isPanComputedTab
      ? panComputedRecoRows
      : isPanAccountedComputedTab
        ? panAccountedComputedRecoRows
        : panRecoRows;
  const panTableSummary = isPanAccountedTab
    ? panAccountedRecoSummary
    : isPanComputedTab
      ? panComputedRecoSummary
      : isPanAccountedComputedTab
        ? panAccountedComputedRecoSummary
        : panRecoSummary;
  const panTableLoading = isPanAccountedTab
    ? panAccountedRecoLoading
    : isPanComputedTab
      ? panComputedRecoLoading
      : isPanAccountedComputedTab
        ? panAccountedComputedRecoLoading
        : panRecoLoading;
  const panTableBusy = isPanAccountedTab
    ? panAccountedRecoBusy
    : isPanComputedTab
      ? panComputedRecoBusy
      : isPanAccountedComputedTab
        ? panAccountedComputedRecoBusy
        : panRecoBusy;
  const panTabTitle = isPanAccountedTab
    ? "TDS Accounted vs TRACES (PAN-wise)"
    : isPanComputedTab
      ? "TDS Computed vs TRACES (PAN-wise)"
      : isPanAccountedComputedTab
        ? "TDS Accounted vs TDS Computed (PAN-wise)"
      : "traces vs TDS Working (Pan Wise)";
  const panTabSubtitle = isPanAccountedTab
    ? "PAN-wise reconciliation between data from TRACES upload (Data Ingestion) and data from TDS Accounted module"
    : isPanComputedTab
      ? "PAN-wise reconciliation between data from TRACES upload (Data Ingestion) and data from Computation Engine (Ledger Compute)"
      : isPanAccountedComputedTab
        ? "PAN-wise reconciliation between data from TDS Accounted module and data from Computation Engine (Ledger Compute)"
      : "PAN-wise reconciliation between TRACES uploads (Data Ingestion) and TDS Working module";
  const panPrimarySummaryLabel = isPanAccountedTab || isPanAccountedComputedTab ? "TDS Accounted total" : isPanComputedTab ? "TDS Computed total" : "Books total";
  const panPrimarySummaryValue = isPanAccountedTab
    ? Number((panTableSummary?.accounted_total_tds ?? panTableSummary?.books_total_tds) || 0)
    : isPanComputedTab
      ? Number((panTableSummary?.computed_total_tds ?? panTableSummary?.books_total_tds) || 0)
      : isPanAccountedComputedTab
        ? Number((panTableSummary?.accounted_total_tds ?? panTableSummary?.books_total_tds) || 0)
      : Number(panTableSummary?.books_total_tds || 0);
  const panSecondarySummaryLabel = isPanAccountedComputedTab ? "TDS Computed total" : "TRACES TDS total";
  const panSecondarySummaryValue = isPanAccountedComputedTab
    ? Number((panTableSummary?.computed_total_tds ?? panTableSummary?.traces_total_tds) || 0)
    : Number(panTableSummary?.traces_total_tds || 0);
  const panRefreshSuccessMessage = isPanAccountedTab
    ? "PAN-wise TDS Accounted vs TRACES reconciliation refreshed."
    : isPanComputedTab
      ? "PAN-wise TDS Computed vs TRACES reconciliation refreshed."
      : isPanAccountedComputedTab
        ? "PAN-wise TDS Accounted vs TDS Computed reconciliation refreshed."
      : "PAN-wise TRACES vs TDS Working reconciliation refreshed.";
  const panExportName = isPanAccountedTab
    ? "pan_accounted_reconciliation"
    : isPanComputedTab
      ? "pan_computed_reconciliation"
      : isPanAccountedComputedTab
        ? "pan_accounted_computed_reconciliation"
        : "pan_reconciliation";

  const activePanOptions = isPanAccountedTab
    ? panAccountedRecoData?.options
    : isPanComputedTab
      ? panComputedRecoData?.options
      : isPanAccountedComputedTab
        ? panAccountedComputedRecoData?.options
        : panRecoData?.options;

  const panRecoFyOptions = useMemo(() => {
    const set = new Set<string>();
    (Array.isArray(activePanOptions?.financial_year) ? activePanOptions.financial_year : []).forEach((item: string) => {
      const normalized = normalizeFinancialYearLabel(item);
      if (normalized) set.add(normalized);
    });
    if (panRecoFy) set.add(normalizeFinancialYearLabel(panRecoFy));
    return Array.from(set).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
  }, [activePanOptions?.financial_year, panRecoFy]);

  const panRecoQuarterOptions = useMemo(() => {
    const set = new Set<string>(["Q1", "Q2", "Q3", "Q4"]);
    (Array.isArray(activePanOptions?.quarter) ? activePanOptions.quarter : []).forEach((item: string) => set.add(item));
    if (panRecoQuarter) set.add(panRecoQuarter);
    return Array.from(set);
  }, [activePanOptions?.quarter, panRecoQuarter]);

  const panRecoReturnTypeOptions = useMemo(() => {
    const set = new Set<string>(["24Q", "26Q", "27Q", "27EQ"]);
    (Array.isArray(activePanOptions?.return_type) ? activePanOptions.return_type : []).forEach((item: string) => set.add(item));
    if (panRecoReturnType) set.add(panRecoReturnType);
    return Array.from(set);
  }, [activePanOptions?.return_type, panRecoReturnType]);

  const panRecoFilterOptions = useMemo(() => {
    const options: Record<PanRecoColumnKey, string[]> = {
      pan: [],
      deductee_name: [],
      books_total_amount: [],
      books_total_tds: [],
      traces_total_amount: [],
      traces_total_tds: [],
      difference_total_amount: [],
      difference_total_tds: [],
      status: [],
    };
    PAN_RECO_COLUMN_KEYS.forEach((key) => {
      options[key] = Array.from(
        new Set(
          panTableRows
            .map((row) => normalizeFilterValue(getPanRecoColumnDisplayValue(row, key)))
            .filter(Boolean),
        ),
      ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    });
    return options;
  }, [panTableRows]);

  const closePanRecoFilterPopup = useCallback(() => {
    setPanRecoFilterPopup({ open: false, col: "", top: 0, left: 0 });
    setPanRecoFilterSearch("");
  }, []);

  const applyPanRecoFilterSelection = useCallback(
    (col: PanRecoColumnKey, selection: string[]) => {
      const allOptions = (panRecoFilterOptions[col] || []).map(normalizeFilterValue).filter(Boolean);
      const normalizedSelection = Array.from(new Set(selection.map(normalizeFilterValue).filter(Boolean)));
      const shouldClear =
        normalizedSelection.length === 0 || (allOptions.length > 0 && allOptions.every((option) => normalizedSelection.includes(option)));
      const nextValues = shouldClear ? [] : normalizedSelection;
      setPanRecoColumnFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
    },
    [panRecoFilterOptions],
  );

  const isPanRecoColumnFiltered = useCallback((col: PanRecoColumnKey) => Boolean((panRecoColumnFilters[col] || []).length), [panRecoColumnFilters]);

  const panRecoSortDirForColumn = useCallback(
    (col: PanRecoColumnKey): SortDir | null => (panRecoSortState && panRecoSortState.col === col ? panRecoSortState.dir : null),
    [panRecoSortState],
  );

  const openPanRecoFilterPopup = useCallback(
    (col: PanRecoColumnKey, anchorEl?: HTMLElement | null) => {
      const current = panRecoColumnFilters[col] || [];
      const fallbackAll = panRecoFilterOptions[col] || [];
      const popupWidth = 340;
      const viewportPadding = 12;
      const popupGap = 8;
      let top = Math.max(viewportPadding, Math.round(window.innerHeight * 0.2));
      let left = Math.max(viewportPadding, Math.round((window.innerWidth - popupWidth) / 2));
      if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        const canOpenBelow = rect.bottom + popupGap + 320 <= window.innerHeight - viewportPadding;
        top = canOpenBelow
          ? Math.round(rect.bottom + popupGap)
          : Math.max(viewportPadding, Math.round(rect.top - popupGap - 420));
        left = Math.round(rect.left);
      }
      left = Math.min(Math.max(viewportPadding, left), window.innerWidth - popupWidth - viewportPadding);
      setPanRecoFilterTempSelection(current.length ? [...current] : [...fallbackAll]);
      setPanRecoFilterSearch("");
      setPanRecoFilterPopup({ open: true, col, top, left });
    },
    [panRecoColumnFilters, panRecoFilterOptions],
  );

  const panRecoPopupOptions = useMemo(() => {
    if (!panRecoFilterPopup.open || !panRecoFilterPopup.col) return [];
    const options = panRecoFilterOptions[panRecoFilterPopup.col] || [];
    return options.filter((value) => value.toLowerCase().includes(panRecoFilterSearch.toLowerCase()));
  }, [panRecoFilterPopup, panRecoFilterOptions, panRecoFilterSearch]);

  const panRecoFilteredRows = useMemo(() => {
    const filtered = panTableRows.filter((row) =>
      PAN_RECO_COLUMN_KEYS.every((key) => {
        const selected = (panRecoColumnFilters[key] || []).map(normalizeFilterValue).filter(Boolean);
        if (!selected.length) return true;
        const value = normalizeFilterValue(getPanRecoColumnDisplayValue(row, key));
        return selected.includes(value);
      }),
    );

    const sorted = [...filtered];
    if (panRecoSortState && panRecoSortState.col) {
      sorted.sort((a, b) => {
        const av = getPanRecoColumnSortValue(a, panRecoSortState.col);
        const bv = getPanRecoColumnSortValue(b, panRecoSortState.col);
        if (typeof av === "number" && typeof bv === "number") {
          return panRecoSortState.dir === "asc" ? av - bv : bv - av;
        }
        const as = String(av ?? "");
        const bs = String(bv ?? "");
        return panRecoSortState.dir === "asc"
          ? as.localeCompare(bs, undefined, { numeric: true, sensitivity: "base" })
          : bs.localeCompare(as, undefined, { numeric: true, sensitivity: "base" });
      });
    }
    return sorted;
  }, [panTableRows, panRecoColumnFilters, panRecoSortState]);

  useEffect(() => {
    if (!panRecoFilterPopup.open) return;
    setTimeout(() => panRecoFilterSearchInputRef.current?.focus(), 0);
  }, [panRecoFilterPopup.open]);

  useEffect(() => {
    if (!panRecoFilterPopup.open) return;
    const onResize = () => closePanRecoFilterPopup();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [panRecoFilterPopup.open, closePanRecoFilterPopup]);

  useEffect(() => {
    if (!panRecoFilterPopup.open || !panRecoFilterPopup.col) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePanRecoFilterPopup();
      }
      if (event.key === "Enter") {
        event.preventDefault();
        applyPanRecoFilterSelection(panRecoFilterPopup.col as PanRecoColumnKey, panRecoFilterTempSelection);
        closePanRecoFilterPopup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyPanRecoFilterSelection, closePanRecoFilterPopup, panRecoFilterPopup, panRecoFilterTempSelection]);

  const recurringMap = useMemo(() => {
    const map = new Map<string, number>();
    txRows.forEach((row) => {
      const key = `${row.pan}|${row.vendor}|${row.section}|${row.variance_type}`;
      map.set(key, (map.get(key) || 0) + 1);
    });
    return map;
  }, [txRows]);

  const enrichedTxRows: EnrichedTxRow[] = useMemo(() => {
    const sorted = txRows.map((row) => {
      const recurring_key = `${row.pan}|${row.vendor}|${row.section}|${row.variance_type}`;
      const recurring_count = recurringMap.get(recurring_key) || 1;
      const severity = severityFromVariance(Number(row.variance_amount || 0));
      const workflow_status = normalizeWorkflowStatus(String(row.workflow_status || (row.status === "matched" ? "Closed" : "Pending Review")));
      const comments = Array.isArray(row.comments) ? row.comments : [];
      const audit_trail = Array.isArray(row.audit_trail) ? row.audit_trail : [];
      const risk_score =
        Math.abs(Number(row.variance_amount || 0)) +
        (severity === "high" ? 3000 : severity === "medium" ? 800 : 100) +
        recurring_count * 120 +
        (row.status === "unmatched" ? 500 : row.status === "partially_matched" ? 200 : 0);
      const searchable_text = `${row.transaction} ${row.pan} ${row.vendor} ${row.section} ${row.challan} ${row.variance_type} ${workflow_status}`.toLowerCase();
      return {
        ...row,
        workflow_status,
        assignee: String(row.assignee || ""),
        comments,
        audit_trail,
        recurring_key,
        recurring_count,
        severity,
        risk_score,
        searchable_text,
      };
    });
    sorted.sort((a, b) => b.risk_score - a.risk_score || Math.abs(b.variance_amount) - Math.abs(a.variance_amount));
    return sorted;
  }, [txRows, recurringMap]);

  const filteredTxRows = useMemo(() => {
    return enrichedTxRows.filter((row) => {
      if (showMaterialOnly && Math.abs(Number(row.variance_amount || 0)) <= 1000) return false;
      if (showRecurringOnly && row.recurring_count <= 1) return false;
      if (focusMode && (row.workflow_status === "Resolved" || row.workflow_status === "Approved" || row.workflow_status === "Closed")) return false;
      if (globalSearch && !fuzzyMatch(row.searchable_text, globalSearch)) return false;
      return true;
    });
  }, [enrichedTxRows, showMaterialOnly, showRecurringOnly, focusMode, globalSearch]);

  const exceptionsRows = useMemo(
    () => filteredTxRows.filter((row) => row.status !== "matched" || row.workflow_status !== "Closed"),
    [filteredTxRows],
  );

  const txBreakdown = useMemo(() => {
    const counts = filteredTxRows.reduce(
      (acc, row) => {
        acc.total += 1;
        if (row.status === "matched") acc.matched += 1;
        else if (row.status === "partially_matched") acc.partial += 1;
        else acc.unmatched += 1;
        return acc;
      },
      { total: 0, matched: 0, partial: 0, unmatched: 0 },
    );
    return counts;
  }, [filteredTxRows]);

  const panRecoBreakdown = useMemo(() => {
    return panRecoRows.reduce(
      (acc, row) => {
        acc.total += 1;
        if (row.status === "matched") acc.matched += 1;
        else if (row.status === "partially_matched") acc.partial += 1;
        else acc.unmatched += 1;
        return acc;
      },
      { total: 0, matched: 0, partial: 0, unmatched: 0 },
    );
  }, [panRecoRows]);

  const totalRecords = Number(data?.summary_cards?.total_records || txBreakdown.total || 0);
  const matchedRecords = Number(data?.summary_cards?.matched_records || txBreakdown.matched || 0);
  const unmatchedRecords = Number(data?.summary_cards?.unmatched_records || txBreakdown.unmatched || 0);
  const partialRecords = Math.max(txBreakdown.partial, totalRecords - matchedRecords - unmatchedRecords, 0);
  const varianceAmount = Number(data?.summary_cards?.variance_amount || 0);

  const matchedPct = calcPct(matchedRecords, totalRecords);
  const partialPct = calcPct(partialRecords, totalRecords);
  const unmatchedPct = Math.max(0, 100 - matchedPct - partialPct);

  const hiddenTxRecords = Math.max(0, enrichedTxRows.length - filteredTxRows.length);

  const pagedTx = paginateRows(filteredTxRows, pagers.tx);
  const pagedPan = paginateRows(panRows, pagers.pan);
  const pagedChallan = paginateRows(challanRows, pagers.challan);
  const pagedPanReco = paginateRows(panRecoFilteredRows, pagers.panReco);
  const pagedExceptions = paginateRows(exceptionsRows, pagers.exceptions);
  const pagedHistory = paginateRows(historyRows, pagers.history);

  useEffect(() => {
    setPagers((prev) => {
      const next = { ...prev };
      (Object.keys(next) as PagerKey[]).forEach((key) => {
        const targetCount =
          key === "tx"
            ? pagedTx.pageCount
            : key === "pan"
              ? pagedPan.pageCount
              : key === "challan"
                ? pagedChallan.pageCount
                : key === "panReco"
                  ? pagedPanReco.pageCount
                  : key === "exceptions"
                    ? pagedExceptions.pageCount
                    : pagedHistory.pageCount;
        next[key] = { ...next[key], page: clampPage(next[key].page, targetCount) };
      });
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    filteredTxRows.length,
    panRows.length,
    challanRows.length,
    panRecoFilteredRows.length,
    exceptionsRows.length,
    historyRows.length,
  ]);

  const selectedTx = useMemo(() => {
    if (!filteredTxRows.length) return null;
    const byKey = filteredTxRows.find((row) => row.transaction === selectedTxKey);
    if (byKey) return byKey;
    return pagedTx.rows[0] || filteredTxRows[0] || null;
  }, [filteredTxRows, selectedTxKey, pagedTx.rows]);

  useEffect(() => {
    if (!selectedTx && filteredTxRows.length) {
      setSelectedTxKey(filteredTxRows[0].transaction);
    }
  }, [selectedTx, filteredTxRows]);

  useEffect(() => {
    if (!selectedTx) return;
    setWorkflowStatusDraft(selectedTx.workflow_status);
    setAssigneeDraft(selectedTx.assignee || "");
  }, [selectedTx?.transaction]);

  useEffect(() => {
    const visibleRows = pagedTx.rows;
    if (!visibleRows.length) {
      setSelectedVisibleIndex(0);
      return;
    }
    const idx = visibleRows.findIndex((row) => row.transaction === selectedTxKey);
    setSelectedVisibleIndex(idx >= 0 ? idx : 0);
  }, [pagedTx.rows, selectedTxKey]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isInput =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        target?.isContentEditable;

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (activeTab !== "transaction") return;
      if (isInput) return;

      const visibleRows = pagedTx.rows;
      if (!visibleRows.length) return;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        const next = Math.min(visibleRows.length - 1, selectedVisibleIndex + 1);
        setSelectedVisibleIndex(next);
        setSelectedTxKey(visibleRows[next].transaction);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        const next = Math.max(0, selectedVisibleIndex - 1);
        setSelectedVisibleIndex(next);
        setSelectedTxKey(visibleRows[next].transaction);
      } else if (event.key === "Enter") {
        event.preventDefault();
        setShowDrilldown(true);
      } else if (event.key === "Escape") {
        event.preventDefault();
        setShowDrilldown(false);
      }
    };
    globalThis.addEventListener("keydown", onKeyDown);
    return () => globalThis.removeEventListener("keydown", onKeyDown);
  }, [activeTab, pagedTx.rows, selectedVisibleIndex]);

  const applyFilters = async () => {
    setBusy(true);
    setMessage("");
    const ok = await load();
    if (ok) {
      setMessage("Filters applied. Reconciliation rows updated.");
      if (globalSearch.trim()) {
        setRecentSearches((prev) => [globalSearch.trim(), ...prev.filter((item) => item !== globalSearch.trim())].slice(0, 8));
      }
    }
    setBusy(false);
  };

  const clearFilters = () => {
    setPan("");
    setVendor("");
    setSection("");
    setChallan("");
    setStatus("");
    setVarianceType("");
    setGlobalSearch("");
    setShowMaterialOnly(false);
    setShowRecurringOnly(false);
  };

  const saveCurrentView = () => {
    const name = newViewName.trim();
    if (!name) return;
    const view: SavedFilterView = {
      id: `view-${Date.now()}`,
      name,
      filters: {
        pan,
        vendor,
        section,
        challan,
        status,
        varianceType,
        globalSearch,
        materialOnly: showMaterialOnly,
        recurringOnly: showRecurringOnly,
      },
      created_at: new Date().toISOString(),
    };
    setSavedViews((prev) => [view, ...prev].slice(0, 20));
    setNewViewName("");
    setMessage(`Saved filter view: ${name}`);
  };

  const applyView = (view: SavedFilterView) => {
    setPan(view.filters.pan);
    setVendor(view.filters.vendor);
    setSection(view.filters.section);
    setChallan(view.filters.challan);
    setStatus(view.filters.status);
    setVarianceType(view.filters.varianceType);
    setGlobalSearch(view.filters.globalSearch);
    setShowMaterialOnly(Boolean(view.filters.materialOnly));
    setShowRecurringOnly(Boolean(view.filters.recurringOnly));
    setMessage(`Applied saved view: ${view.name}`);
  };

  const deleteView = (id: string) => {
    setSavedViews((prev) => prev.filter((view) => view.id !== id));
  };

  const updatePager = (key: PagerKey, patch: Partial<PagerState>) => {
    setPagers((prev) => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  };

  const runWorkflowAction = async (
    action: "mark_reviewed" | "resolve_variance" | "approve" | "close" | "status_update" | "assign" | "comment",
  ) => {
    if (!selectedTx) return;
    setWorkflowBusy(true);
    setMessage("");
    try {
      await tdsApi.reconciliationWorkflowAction({
        transaction_key: selectedTx.transaction,
        action,
        workflow_status: action === "status_update" ? workflowStatusDraft : undefined,
        assignee: action === "assign" || action === "status_update" ? assigneeDraft : undefined,
        comment: action === "comment" ? commentDraft : undefined,
      });
      if (action === "comment") setCommentDraft("");
      setMessage(`Action saved: ${action.replace(/_/g, " ")}.`);
      await Promise.all([load(), loadHistory()]);
    } catch (e: any) {
      setMainError(toUiError("WORKFLOW_ACTION", e));
      setMessage(getErrorMessage(e));
    } finally {
      setWorkflowBusy(false);
    }
  };

  const filterChips = [
    pan ? { key: "pan", label: `PAN: ${pan}`, clear: () => setPan("") } : null,
    vendor ? { key: "vendor", label: `Vendor: ${vendor}`, clear: () => setVendor("") } : null,
    section ? { key: "section", label: `Section: ${section}`, clear: () => setSection("") } : null,
    challan ? { key: "challan", label: `Challan: ${challan}`, clear: () => setChallan("") } : null,
    status ? { key: "status", label: `Status: ${status}`, clear: () => setStatus("") } : null,
    varianceType ? { key: "variance", label: `Variance: ${varianceType.replace(/_/g, " ")}`, clear: () => setVarianceType("") } : null,
    globalSearch ? { key: "search", label: `Search: ${globalSearch}`, clear: () => setGlobalSearch("") } : null,
    showMaterialOnly ? { key: "material", label: "Material only", clear: () => setShowMaterialOnly(false) } : null,
    showRecurringOnly ? { key: "recurring", label: "Recurring only", clear: () => setShowRecurringOnly(false) } : null,
  ].filter(Boolean) as Array<{ key: string; label: string; clear: () => void }>;

  const recurringHighlights = useMemo(() => {
    const map = new Map<string, { key: string; count: number; sample: EnrichedTxRow }>();
    filteredTxRows.forEach((row) => {
      if (row.recurring_count <= 1) return;
      if (!map.has(row.recurring_key)) {
        map.set(row.recurring_key, { key: row.recurring_key, count: row.recurring_count, sample: row });
      }
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count).slice(0, 12);
  }, [filteredTxRows]);

  const checklist = useMemo(() => {
    const hasResolved = filteredTxRows.some((row) => row.workflow_status === "Resolved" || row.workflow_status === "Approved" || row.workflow_status === "Closed");
    const hasApproved = filteredTxRows.some((row) => row.workflow_status === "Approved" || row.workflow_status === "Closed");
    const hasReviewed = filteredTxRows.some((row) => row.workflow_status !== "Pending Review");
    return [
      { key: "load", label: "Load Data", done: Boolean(lastUpdatedAt) },
      { key: "summary", label: "Review Summary", done: totalRecords > 0 },
      { key: "investigate", label: "Investigate Mismatches", done: hasReviewed },
      { key: "resolve", label: "Resolve Variances", done: hasResolved },
      { key: "approve", label: "Approve", done: hasApproved },
      { key: "export", label: "Export Report", done: false },
    ];
  }, [lastUpdatedAt, totalRecords, filteredTxRows]);

  const nextAction = useMemo(() => {
    if (!lastUpdatedAt) return "Load data first by clicking Refresh";
    if (!totalRecords) return "Ingest or broaden filters to fetch reconciliation rows";
    if (!selectedTx) return "Open Transaction tab and pick the top high-risk mismatch";
    if (selectedTx.workflow_status === "Pending Review") return "Mark selected mismatch as Reviewed and assign ownership";
    if (selectedTx.workflow_status === "In Progress") return "Resolve variance or add a comment for blocker visibility";
    if (selectedTx.workflow_status === "Resolved") return "Approve resolved variance";
    if (selectedTx.workflow_status === "Approved") return "Close approved mismatch and export report";
    return "Export final report or compare with previous period";
  }, [lastUpdatedAt, totalRecords, selectedTx]);

  const syncDetailText = useMemo(() => {
    if (syncStatus === "Syncing") return "Reconciliation is refreshing.";
    if (syncStatus === "Failed") return "Sync failed. Open error cards and retry.";
    if (syncStatus === "Stale") return "Data is stale. Refresh recommended.";
    return "Data is live.";
  }, [syncStatus]);

  const processingState = data?.processing_state || {};

  const exportTableToExcel = (name: string, rows: Record<string, unknown>[]) => {
    if (!rows.length) {
      setMessage("No rows available for export.");
      return;
    }
    const sheet = XLSX.utils.json_to_sheet(rows);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Reconciliation");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    XLSX.writeFile(workbook, `${name}_${stamp}.xlsx`);
    setMessage(`${name} exported to Excel.`);
  };

  const printOrPdfReport = (mode: "print" | "pdf") => {
    const html = buildReportHtml({
      summary: {
        total: totalRecords,
        matched: matchedRecords,
        unmatched: unmatchedRecords,
        partial: partialRecords,
        variance: varianceAmount,
      },
      filters: {
        PAN: pan,
        Vendor: vendor,
        Section: section,
        Challan: challan,
        Status: status,
        Variance: varianceType,
        Search: globalSearch,
      },
      fy: panRecoFy,
      ay: panRecoAy,
      generatedAt: new Date().toLocaleString("en-IN"),
    });
    const popup = globalThis.open("", "_blank", "width=1000,height=700");
    if (!popup) {
      setMessage("Pop-up blocked. Enable pop-ups to print/download report.");
      return;
    }
    popup.document.write(html);
    popup.document.close();
    popup.focus();
    popup.print();
    setMessage(mode === "pdf" ? "Use browser Save as PDF in print dialog." : "Print dialog opened.");
  };

  const emailSummary = () => {
    const subject = encodeURIComponent("TRACES Reconciliation Summary");
    const body = encodeURIComponent(
      `Summary\n\nTotal: ${totalRecords}\nMatched: ${matchedRecords}\nPartial: ${partialRecords}\nUnmatched: ${unmatchedRecords}\nVariance: ${formatCurrency(varianceAmount)}\nFY/AY: ${panRecoFy || "All"}/${panRecoAy || "All"}\nGenerated: ${new Date().toLocaleString("en-IN")}`,
    );
    globalThis.location.href = `mailto:?subject=${subject}&body=${body}`;
  };

  const rootClass = highContrast
    ? "relative space-y-4 pb-2 animate-fade-up bg-slate-950 text-slate-100 [&_section]:border-slate-700 [&_section]:bg-slate-900 [&_table]:text-slate-100"
    : "relative space-y-4 pb-2 animate-fade-up";

  const controlClass =
    "rounded-xl border border-sky-200 bg-white/90 px-3 py-2 text-xs text-slate-700 shadow-sm transition duration-200 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-200";
  const buttonPrimaryClass =
    "inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-600 to-sky-600 px-3 py-2 text-xs font-semibold text-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:from-cyan-500 hover:to-sky-500 disabled:opacity-60";
  const refreshButtonClass =
    "inline-flex items-center justify-center gap-2 rounded-xl border border-white/35 bg-gradient-to-r from-amber-500 via-orange-500 to-red-500 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_10px_24px_rgba(249,115,22,0.38)] transition duration-200 hover:-translate-y-0.5 hover:from-amber-400 hover:via-orange-400 hover:to-red-400 disabled:opacity-70";
  const buttonGhostClass =
    "inline-flex items-center justify-center gap-2 rounded-xl border border-sky-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition duration-200 hover:-translate-y-0.5 hover:bg-sky-50 disabled:opacity-60";
  const panRefreshButtonClass =
    "inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl border border-fuchsia-200 bg-gradient-to-r from-fuchsia-500 via-rose-500 to-amber-400 px-3 py-2 text-xs font-semibold text-white shadow-[0_10px_24px_rgba(236,72,153,0.35)] transition duration-200 hover:-translate-y-0.5 hover:from-fuchsia-400 hover:via-rose-400 hover:to-amber-300 disabled:opacity-60";
  const panFilterSelectClass = `${controlClass} h-10 w-full border-fuchsia-200 bg-white/85`;
  const panFilterLabelClass = "block px-1 text-[11px] font-semibold uppercase tracking-wide text-fuchsia-700/85";
  const panFilterBlockClass = "w-full space-y-1 rounded-2xl border border-white/70 bg-gradient-to-r from-white/90 via-cyan-50/80 to-emerald-50/75 p-2 shadow-sm backdrop-blur animate-section-in";

  return (
    <div className={rootClass}>
      <div className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[540px] overflow-hidden">
        <div className="absolute -left-8 top-2 h-44 w-44 rounded-full bg-cyan-300/35 blur-3xl animate-orb-float" />
        <div className="absolute right-0 top-12 h-56 w-56 rounded-full bg-emerald-300/30 blur-3xl animate-orb-float-delayed" />
        <div className="absolute left-1/2 top-36 h-48 w-48 -translate-x-1/2 rounded-full bg-indigo-300/25 blur-3xl animate-orb-float-slow" />
      </div>

      <section className="animate-section-in card-sheen relative overflow-hidden rounded-2xl border border-sky-200/70 bg-gradient-to-br from-cyan-50 via-white to-emerald-50 p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="inline-flex items-center gap-2 rounded-full border border-cyan-200 bg-white/85 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-cyan-700">
              <Sparkles className="h-3.5 w-3.5" /> Reconciliation Command Center
            </p>
            <h1 className="mt-2 text-xl font-semibold text-slate-900">TRACES Reconciliation Center</h1>
            <p className="mt-1 text-xs text-slate-600">Action-oriented workflow for accountants, managers, and auditors across desktop and mobile.</p>
          </div>
          <div className="space-y-2">
            <SyncPill status={syncStatus} />
            <p className="text-[11px] text-slate-600">Last updated: {formatRelativeTime(lastUpdatedAt)}</p>
          </div>
        </div>

        <div className="mt-3 grid gap-2 lg:grid-cols-4">
          <div className="rounded-xl border border-cyan-200 bg-white/85 p-3 text-xs">
            <p className="font-semibold text-cyan-700">Sync status</p>
            <p className="mt-1 text-slate-600">{syncDetailText}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-white/85 p-3 text-xs">
            <p className="font-semibold text-emerald-700">Refresh mode</p>
            <p className="mt-1 text-slate-600">Manual refresh only</p>
          </div>
          <div className="rounded-xl border border-indigo-200 bg-white/85 p-3 text-xs">
            <p className="font-semibold text-indigo-700">Backend processing</p>
            <p className="mt-1 text-slate-600">
              {(loading || busy) && !processingState?.status
                ? "Reconciliation is running"
                : `${String(processingState?.status || "idle").toUpperCase()}${processingState?.batch_id ? ` | ${processingState.batch_id}` : ""}`}
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white/85 p-3 text-xs">
            <p className="font-semibold text-slate-700">Keyboard</p>
            <p className="mt-1 text-slate-600">Ctrl/Cmd+F search, Arrow keys navigate, Enter drill-down, Esc close.</p>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button aria-label="Refresh reconciliation now" disabled={busy} onClick={() => void refreshAll()} className={refreshButtonClass}>
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
            {busy ? "Refreshing..." : "Refresh"}
          </button>
          <button
            aria-label="Toggle focus mode"
            className={buttonGhostClass}
            onClick={() => setFocusMode((prev) => !prev)}
            title="Focus mode hides secondary widgets and shows mismatches needing action"
          >
            {focusMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />} {focusMode ? "Exit Focus Mode" : "Focus Mode"}
          </button>
          <button aria-label="Toggle high contrast mode" className={buttonGhostClass} onClick={() => setHighContrast((prev) => !prev)}>
            <Target className="h-3.5 w-3.5" /> {highContrast ? "Normal Contrast" : "High Contrast"}
          </button>
        </div>
      </section>

      {mainError ? (
        <ActionableErrorCard
          error={mainError}
          onRetry={() => {
            void load();
          }}
        />
      ) : null}

      {panError ? (
        <ActionableErrorCard
          error={panError}
          onRetry={() => {
            void loadPanWiseReconciliation();
          }}
        />
      ) : null}

      {panAccountedError ? (
        <ActionableErrorCard
          error={panAccountedError}
          onRetry={() => {
            void loadPanAccountedWiseReconciliation();
          }}
        />
      ) : null}

      {panComputedError ? (
        <ActionableErrorCard
          error={panComputedError}
          onRetry={() => {
            void loadPanComputedWiseReconciliation();
          }}
        />
      ) : null}

      {panAccountedComputedError ? (
        <ActionableErrorCard
          error={panAccountedComputedError}
          onRetry={() => {
            void loadPanAccountedComputedWiseReconciliation();
          }}
        />
      ) : null}

      {message ? (
        <div className={`rounded-xl border p-3 text-xs ${successPulse ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-sky-200 bg-sky-50 text-sky-700"}`}>
          {message}
        </div>
      ) : null}

      <SectionWrap>
        <PageCard
          title="Search & Actions"
          subtitle="Use one global search first, then optional advanced filters"
          actions={<StatusPill label={syncStatus} tone={syncStatus === "Live" ? "emerald" : syncStatus === "Syncing" ? "amber" : "rose"} />}
        >
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="relative min-w-[260px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                ref={searchInputRef}
                aria-label="Global reconciliation search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search PAN, Vendor, Challan, Section, Amount..."
                className="w-full rounded-xl border border-sky-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-700 shadow-sm focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-200"
              />
            </div>
            <button className={buttonGhostClass} onClick={() => exportTableToExcel("transactions_reconciliation", filteredTxRows)}>
              <Download className="h-3.5 w-3.5" /> Export Excel
            </button>
            <button className={buttonGhostClass} onClick={() => printOrPdfReport("pdf")}>
              <Download className="h-3.5 w-3.5" /> Download PDF
            </button>
            <button className={buttonGhostClass} onClick={() => printOrPdfReport("print")}>
              <Printer className="h-3.5 w-3.5" /> Print Report
            </button>
            <button className={buttonGhostClass} onClick={emailSummary}>
              <Mail className="h-3.5 w-3.5" /> Email Summary
            </button>
          </div>

          <div className="mb-3 flex flex-wrap gap-2">
            {filterChips.length ? (
              filterChips.map((chip) => <FilterChip key={chip.key} label={chip.label} onClear={chip.clear} />)
            ) : (
              <span className="rounded-full border border-dashed border-slate-300 bg-slate-50 px-3 py-1 text-[11px] text-slate-500">No active filter chips</span>
            )}
          </div>

          <div className="mb-3 flex flex-wrap items-center gap-2">
            <button className={buttonGhostClass} onClick={() => setCollapsed((prev) => ({ ...prev, filters: !prev.filters }))}>
              <Filter className="h-3.5 w-3.5" />
              {collapsed.filters ? "Show Advanced Filters" : "Hide Advanced Filters"}
            </button>
            <button className={buttonPrimaryClass} onClick={() => void applyFilters()} disabled={busy}>
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? "animate-spin" : ""}`} />
              Apply Filters
            </button>
            <button className={buttonGhostClass} onClick={clearFilters}>Clear Filters</button>
            <label className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700">
              <input type="checkbox" checked={showMaterialOnly} onChange={(e) => setShowMaterialOnly(e.target.checked)} />
              Show only material variances
            </label>
            <label className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-700">
              <input type="checkbox" checked={showRecurringOnly} onChange={(e) => setShowRecurringOnly(e.target.checked)} />
              Highlight recurring only
            </label>
          </div>

          {!collapsed.filters ? (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
              <input aria-label="Filter PAN" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="Filter PAN" className={controlClass} />
              <input aria-label="Filter vendor" value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Filter vendor" className={controlClass} />
              <input aria-label="Filter section" value={section} onChange={(e) => setSection(e.target.value)} placeholder="Filter section" className={controlClass} />
              <input aria-label="Filter challan" value={challan} onChange={(e) => setChallan(e.target.value)} placeholder="Filter challan" className={controlClass} />
              <select aria-label="Filter status" value={status} onChange={(e) => setStatus(e.target.value)} className={controlClass}>
                <option value="">Any status</option>
                <option value="matched">Matched</option>
                <option value="partially_matched">Partially matched</option>
                <option value="unmatched">Unmatched</option>
              </select>
              <select aria-label="Filter variance type" value={varianceType} onChange={(e) => setVarianceType(e.target.value)} className={controlClass}>
                <option value="">Any variance</option>
                <option value="books_vs_applicable">Books vs Applicable</option>
                <option value="books_vs_traces">Books vs TRACES</option>
                <option value="traces_vs_applicable">TRACES vs Applicable</option>
                <option value="none">No variance</option>
              </select>
            </div>
          ) : null}

          <div className="mt-3 grid gap-2 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="mb-2 text-xs font-semibold text-slate-700">Saved filter views</p>
              <div className="mb-2 flex gap-2">
                <input value={newViewName} onChange={(e) => setNewViewName(e.target.value)} className={controlClass} placeholder="View name" />
                <button className={buttonGhostClass} onClick={saveCurrentView}>Save View</button>
              </div>
              <div className="space-y-1">
                {savedViews.length ? (
                  savedViews.slice(0, 5).map((view) => (
                    <div key={view.id} className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs">
                      <button className="text-left text-slate-700 hover:text-sky-700" onClick={() => applyView(view)}>
                        {view.name}
                      </button>
                      <button aria-label={`Delete view ${view.name}`} onClick={() => deleteView(view.id)} className="rounded p-1 hover:bg-rose-50">
                        <X className="h-3 w-3 text-rose-500" />
                      </button>
                    </div>
                  ))
                ) : (
                  <p className="text-xs text-slate-500">No saved views yet.</p>
                )}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="mb-2 text-xs font-semibold text-slate-700">Recent searches</p>
              <div className="flex flex-wrap gap-2">
                {recentSearches.length ? (
                  recentSearches.map((item) => (
                    <button key={item} className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-600 hover:bg-sky-50" onClick={() => setGlobalSearch(item)}>
                      {item}
                    </button>
                  ))
                ) : (
                  <p className="text-xs text-slate-500">Recent queries appear here after you apply filters.</p>
                )}
              </div>
            </div>
          </div>
        </PageCard>
      </SectionWrap>

      <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-sm">
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-9">
          <TabButton active={activeTab === "overview"} onClick={() => setActiveTab("overview")} label="Overview" />
          <TabButton active={activeTab === "pan"} onClick={() => setActiveTab("pan")} label="traces vs TDS Working (Pan Wise)" />
          <TabButton active={activeTab === "pan_accounted"} onClick={() => setActiveTab("pan_accounted")} label="TDS Accounted vs TRACES (PAN-wise)" />
          <TabButton active={activeTab === "pan_computed"} onClick={() => setActiveTab("pan_computed")} label="TDS Computed vs TRACES (PAN-wise)" />
          <TabButton active={activeTab === "pan_accounted_computed"} onClick={() => setActiveTab("pan_accounted_computed")} label="TDS Accounted vs TDS Computed (PAN-wise)" />
          <TabButton active={activeTab === "transaction"} onClick={() => setActiveTab("transaction")} label="Transaction Reconciliation" />
          <TabButton active={activeTab === "challan"} onClick={() => setActiveTab("challan")} label="Challan Reconciliation" />
          <TabButton active={activeTab === "exceptions"} onClick={() => setActiveTab("exceptions")} label="Exceptions" />
          <TabButton active={activeTab === "history"} onClick={() => setActiveTab("history")} label="History" />
        </div>
      </div>

      {focusMode ? (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-800">
          Focus Mode is active: secondary widgets are hidden and only action-required mismatches are prioritized.
        </div>
      ) : null}

      {activeTab === "overview" ? (
        <SectionWrap>
          <PageCard title="Overview" subtitle="Reconciliation health, checklist, and recommended next action">
            {loading ? (
              <LoadingSkeleton rows={3} />
            ) : (
              <>
                <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
                  <Summary label="Total records" value={totalRecords} tone="slate" />
                  <Summary label="Matched records" value={matchedRecords} tone="emerald" />
                  <Summary label="Partially matched" value={partialRecords} tone="amber" />
                  <Summary label="Unmatched records" value={unmatchedRecords} tone="rose" />
                  <Summary label="Variance amount" value={formatCurrency(varianceAmount)} tone="amber" />
                </div>

                <div className="mb-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-600">Reconciliation health</p>
                  <div className="space-y-2">
                    <ProgressStrip label="Matched" tone="emerald" value={matchedPct} />
                    <ProgressStrip label="Partially matched" tone="amber" value={partialPct} />
                    <ProgressStrip label="Unmatched" tone="rose" value={unmatchedPct} />
                  </div>
                </div>

                {!focusMode ? (
                  <CollapsiblePanel
                    title="Guided checklist"
                    subtitle="Progress through the reconciliation workflow"
                    open={!collapsed.checklist}
                    onToggle={() => setCollapsed((prev) => ({ ...prev, checklist: !prev.checklist }))}
                  >
                    <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                      {checklist.map((step) => (
                        <ChecklistStep key={step.key} label={step.label} done={step.done} />
                      ))}
                    </div>
                    <div className="mt-3 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-700">
                      <p className="font-semibold">Next recommended action</p>
                      <p className="mt-1">{nextAction}</p>
                    </div>
                  </CollapsiblePanel>
                ) : null}

                <div className="grid gap-3 xl:grid-cols-2">
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3 text-xs">
                    <p className="font-semibold text-emerald-700">PAN summary</p>
                    <p className="mt-1 text-emerald-700">Matched PANs: {panRecoBreakdown.matched} / {panRecoBreakdown.total || 0}</p>
                    <p className="text-emerald-700">Net TDS diff: {formatCurrency(Number(panRecoSummary?.difference_total_tds || 0))}</p>
                  </div>
                  <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3 text-xs">
                    <p className="font-semibold text-indigo-700">Actionable load</p>
                    <p className="mt-1 text-indigo-700">Mismatches needing attention: {exceptionsRows.length}</p>
                    <p className="text-indigo-700">Hidden by current search/filters: {hiddenTxRecords}</p>
                  </div>
                </div>
              </>
            )}
          </PageCard>
        </SectionWrap>
      ) : null}

      {isPanSectionTab ? (
        <SectionWrap>
          <PageCard
            title={panTabTitle}
            subtitle={panTabSubtitle}
            actions={<StatusPill label={panTableLoading || panTableBusy ? "Refreshing" : "Live"} tone={panTableLoading || panTableBusy ? "amber" : "emerald"} />}
            className="relative overflow-hidden border-white/70 bg-gradient-to-br from-white via-cyan-50/70 to-emerald-50/75 shadow-xl shadow-cyan-100/80 animate-section-in card-sheen"
            headerClassName="border-b border-white/70 bg-white/75 px-4 py-4"
            contentClassName="relative px-4 pb-5 pt-4 sm:px-5"
          >
            <div className="pointer-events-none absolute -right-16 -top-16 h-52 w-52 rounded-full bg-gradient-to-br from-fuchsia-300/25 via-rose-300/20 to-transparent blur-3xl animate-orb-float" />
            <div className="pointer-events-none absolute -left-16 top-28 h-48 w-48 rounded-full bg-gradient-to-br from-cyan-300/20 via-emerald-300/20 to-transparent blur-3xl animate-orb-float-delayed" />
            <div className="pointer-events-none absolute bottom-0 right-1/3 h-44 w-44 rounded-full bg-gradient-to-br from-amber-300/20 via-orange-300/15 to-transparent blur-3xl animate-orb-float-slow" />
            <div className="relative">
            <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className={panFilterBlockClass} style={{ animationDelay: "30ms" }}>
                <label className={panFilterLabelClass}>Financial Year/Tax year</label>
                <select value={panRecoFy} onChange={(e) => setPanRecoFy(normalizeFinancialYearLabel(e.target.value))} className={panFilterSelectClass}>
                  <option value="">Financial Year/Tax year (All)</option>
                  {panRecoFyOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div className={panFilterBlockClass} style={{ animationDelay: "90ms" }}>
                <label className={panFilterLabelClass}>Return Type</label>
                <select value={panRecoReturnType} onChange={(e) => setPanRecoReturnType(e.target.value)} className={panFilterSelectClass}>
                  <option value="">Return Type (All)</option>
                  {panRecoReturnTypeOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div className={panFilterBlockClass} style={{ animationDelay: "150ms" }}>
                <label className={panFilterLabelClass}>Quarter</label>
                <select value={panRecoQuarter} onChange={(e) => setPanRecoQuarter(e.target.value)} className={panFilterSelectClass}>
                  <option value="">Quarter (All)</option>
                  {panRecoQuarterOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </select>
              </div>

              <div className={panFilterBlockClass} style={{ animationDelay: "210ms" }}>
                <label className={panFilterLabelClass}>Action</label>
                <button
                  onClick={async () => {
                    if (isPanAccountedTab) {
                      setPanAccountedRecoBusy(true);
                      const ok = await loadPanAccountedWiseReconciliation();
                      if (ok) setMessage(panRefreshSuccessMessage);
                      setPanAccountedRecoBusy(false);
                      return;
                    }
                    if (isPanComputedTab) {
                      setPanComputedRecoBusy(true);
                      const ok = await loadPanComputedWiseReconciliation();
                      if (ok) setMessage(panRefreshSuccessMessage);
                      setPanComputedRecoBusy(false);
                      return;
                    }
                    if (isPanAccountedComputedTab) {
                      setPanAccountedComputedRecoBusy(true);
                      const ok = await loadPanAccountedComputedWiseReconciliation();
                      if (ok) setMessage(panRefreshSuccessMessage);
                      setPanAccountedComputedRecoBusy(false);
                      return;
                    }
                    setPanRecoBusy(true);
                    const ok = await loadPanWiseReconciliation();
                    if (ok) setMessage(panRefreshSuccessMessage);
                    setPanRecoBusy(false);
                  }}
                  className={panRefreshButtonClass}
                  disabled={panTableBusy}
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${panTableBusy ? "animate-spin" : ""}`} />
                  {panTableBusy ? "Refreshing..." : "Refresh"}
                </button>
              </div>
            </div>

            <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <Summary label="PAN rows" value={panTableSummary?.total_pans || 0} tone="slate" />
              <Summary label={panPrimarySummaryLabel} value={formatCurrency(panPrimarySummaryValue)} tone="emerald" />
              <Summary label={panSecondarySummaryLabel} value={formatCurrency(panSecondarySummaryValue)} tone="amber" />
              <Summary label="Net TDS diff" value={formatCurrency(Number(panTableSummary?.difference_total_tds || 0))} tone="rose" />
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className={buttonGhostClass} onClick={() => exportTableToExcel(panExportName, panRecoFilteredRows as unknown as Record<string, unknown>[])}>
                <Download className="h-3.5 w-3.5" /> Export PAN Table
              </button>
              <button
                className={buttonGhostClass}
                onClick={() => {
                  setPanRecoColumnFilters({});
                  setPanRecoSortState(null);
                }}
                disabled={!Object.keys(panRecoColumnFilters).length && !panRecoSortState}
              >
                <Filter className="h-3.5 w-3.5" /> Clear Column Filters
              </button>
              <PaginationControls pager={pagers.panReco} pageCount={pagedPanReco.pageCount} total={pagedPanReco.total} onChange={(patch) => updatePager("panReco", patch)} />
            </div>

            {!pagedPanReco.rows.length ? (
              <EmptyState text={panTableLoading ? "Loading PAN reconciliation..." : "No PAN rows available. Try changing FY/Quarter filters or clear column filters."} />
            ) : (
              <div className="overflow-auto rounded-2xl border border-fuchsia-100 bg-white/90 shadow-inner backdrop-blur">
                <table className="min-w-[980px] text-xs">
                  <thead>
                    <tr className="bg-gradient-to-r from-fuchsia-50 via-rose-50 to-amber-50 text-left text-slate-700">
                      <th className="border-b border-slate-200 px-2 py-2">Sl.</th>
                      {PAN_RECO_COLUMN_KEYS.map((column) => (
                        <th key={column} className="border-b border-slate-200 px-2 py-2">
                          <button
                            className={`inline-flex items-center gap-1 rounded px-1 py-0.5 text-left transition ${
                              isPanRecoColumnFiltered(column) || panRecoSortDirForColumn(column)
                                ? "text-cyan-700"
                                : "text-slate-700 hover:bg-slate-200/70 hover:text-slate-900"
                            }`}
                            onClick={(e) => openPanRecoFilterPopup(column, e.currentTarget)}
                          >
                            <span>{panRecoColumnLabel(column, panSourceMode)}</span>
                            <FilterHeaderIcon active={isPanRecoColumnFiltered(column)} sortDir={panRecoSortDirForColumn(column)} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPanReco.rows.map((row, idx) => (
                      <tr
                        key={`${row.pan}-${idx}`}
                        className={`border-t border-slate-100 transition ${
                          row.status === "matched"
                            ? "bg-gradient-to-r from-emerald-50/40 to-cyan-50/30 hover:from-emerald-100/60 hover:to-cyan-100/50"
                            : row.status === "partially_matched"
                              ? "bg-gradient-to-r from-amber-50/45 to-orange-50/35 hover:from-amber-100/60 hover:to-orange-100/50"
                              : "bg-gradient-to-r from-rose-50/45 to-pink-50/35 hover:from-rose-100/60 hover:to-pink-100/50"
                        }`}
                      >
                        <td className="px-2 py-2">{pagedPanReco.start + idx + 1}</td>
                        <td className="px-2 py-2 font-medium">{row.pan || "UNKNOWN"}</td>
                        <td className="px-2 py-2">{row.deductee_name || "UNKNOWN"}</td>
                        <td className="px-2 py-2">{formatCurrency(row.books_total_amount)}</td>
                        <td className="px-2 py-2">{formatCurrency(row.books_total_tds)}</td>
                        <td className="px-2 py-2">{formatCurrency(row.traces_total_amount)}</td>
                        <td className="px-2 py-2">{formatCurrency(row.traces_total_tds)}</td>
                        <td className={`px-2 py-2 ${Math.abs(Number(row.difference_total_amount || 0)) <= 1 ? "text-emerald-700" : "text-rose-700"}`}>{formatCurrency(row.difference_total_amount)}</td>
                        <td className={`px-2 py-2 font-semibold ${Math.abs(Number(row.difference_total_tds || 0)) <= 1 ? "text-emerald-700" : "text-rose-700"}`}>{formatCurrency(row.difference_total_tds)}</td>
                        <td className="px-2 py-2">
                          <StatusWithIcon status={row.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {panRecoFilterPopup.open && panRecoFilterPopup.col && typeof document !== "undefined"
              ? createPortal(
                <div className="fixed inset-0 z-[2147483000] bg-black/10" onClick={closePanRecoFilterPopup}>
                  <div
                    className="absolute flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border border-fuchsia-100 bg-gradient-to-br from-white via-fuchsia-50/70 to-rose-50/65 p-3 shadow-2xl animate-section-in"
                    style={{ top: panRecoFilterPopup.top, left: panRecoFilterPopup.left, maxHeight: "calc(100vh - 24px)" }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-900">{panRecoColumnLabel(panRecoFilterPopup.col, panSourceMode)}</p>
                      <button className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100" onClick={closePanRecoFilterPopup}>Close</button>
                    </div>
                    <div className="mt-2 flex gap-2 text-sm">
                      <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setPanRecoSortState({ col: panRecoFilterPopup.col as PanRecoColumnKey, dir: "asc" })}>
                        Sort A to Z
                      </button>
                      <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setPanRecoSortState({ col: panRecoFilterPopup.col as PanRecoColumnKey, dir: "desc" })}>
                        Sort Z to A
                      </button>
                    </div>
                    <div className="mt-2">
                      <input
                        ref={panRecoFilterSearchInputRef}
                        value={panRecoFilterSearch}
                        onChange={(e) => setPanRecoFilterSearch(e.target.value)}
                        placeholder="Search"
                        className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </div>
                    <div className="mt-2 min-h-0 flex-1 overflow-auto rounded border border-slate-200 p-2 text-sm">
                      <label className="mb-1 flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={panRecoPopupOptions.length > 0 && panRecoPopupOptions.every((value) => panRecoFilterTempSelection.includes(value))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setPanRecoFilterTempSelection(Array.from(new Set([...panRecoFilterTempSelection, ...panRecoPopupOptions])));
                            } else {
                              setPanRecoFilterTempSelection((prev) => prev.filter((value) => !panRecoPopupOptions.includes(value)));
                            }
                          }}
                        />
                        <span>(Select All)</span>
                      </label>
                      {panRecoPopupOptions.length === 0 ? <p className="py-2 text-xs text-slate-500">No values found.</p> : null}
                      {panRecoPopupOptions.map((value) => (
                        <label key={value} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={panRecoFilterTempSelection.includes(value)}
                            onChange={(e) =>
                              setPanRecoFilterTempSelection((prev) =>
                                e.target.checked ? Array.from(new Set([...prev, value])) : prev.filter((selected) => selected !== value),
                              )
                            }
                          />
                          <span>{value}</span>
                        </label>
                      ))}
                    </div>
                    <div className="mt-2 text-xs text-slate-500">
                      {isPanRecoColumnFiltered(panRecoFilterPopup.col as PanRecoColumnKey)
                        ? `Active filter values: ${(panRecoColumnFilters[panRecoFilterPopup.col] || []).length}`
                        : "No active filter on this column."}
                    </div>
                    <div className="mt-3 flex justify-between gap-2">
                      <button
                        className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                        onClick={() => {
                          applyPanRecoFilterSelection(panRecoFilterPopup.col as PanRecoColumnKey, []);
                          closePanRecoFilterPopup();
                        }}
                      >
                        Clear Filter
                      </button>
                      <div className="flex gap-2">
                        <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={closePanRecoFilterPopup}>Cancel</button>
                        <button
                          className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                          onClick={() => {
                            applyPanRecoFilterSelection(panRecoFilterPopup.col as PanRecoColumnKey, panRecoFilterTempSelection);
                            closePanRecoFilterPopup();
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
          </PageCard>
        </SectionWrap>
      ) : null}

      {activeTab === "transaction" ? (
        <SectionWrap>
          <PageCard title="Transaction Reconciliation" subtitle="Risk-ranked mismatch queue with workflow and collaboration actions">
            <div className="mb-3 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
              <Summary label="Showing" value={`${pagedTx.start + (pagedTx.total ? 1 : 0)}-${pagedTx.end} of ${pagedTx.total}`} tone="slate" />
              <Summary label="Hidden/filtered" value={hiddenTxRecords} tone="amber" />
              <Summary label="High severity" value={filteredTxRows.filter((row) => row.severity === "high").length} tone="rose" />
              <Summary label="Recurring issues" value={filteredTxRows.filter((row) => row.recurring_count > 1).length} tone="amber" />
              <Summary label="Need action" value={filteredTxRows.filter((row) => !["Resolved", "Approved", "Closed"].includes(row.workflow_status)).length} tone="rose" />
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className={buttonGhostClass} onClick={() => exportTableToExcel("transaction_reconciliation", pagedTx.rows as unknown as Record<string, unknown>[])}>
                <Download className="h-3.5 w-3.5" /> Export Current Page
              </button>
              <button className={buttonGhostClass} onClick={() => exportTableToExcel("transaction_reconciliation_full", filteredTxRows as unknown as Record<string, unknown>[])}>
                <Download className="h-3.5 w-3.5" /> Export All Filtered
              </button>
              <button className={buttonGhostClass} onClick={() => setCollapsed((prev) => ({ ...prev, columns: !prev.columns }))}>
                {collapsed.columns ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />} Columns
              </button>
              <PaginationControls pager={pagers.tx} pageCount={pagedTx.pageCount} total={pagedTx.total} onChange={(patch) => updatePager("tx", patch)} />
            </div>

            {!collapsed.columns ? (
              <div className="mb-3 flex flex-wrap gap-2 rounded-xl border border-slate-200 bg-slate-50 p-2">
                {(Object.keys(visibleColumns) as TxColumnKey[]).map((key) => (
                  <label key={key} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={visibleColumns[key]}
                      onChange={(e) => setVisibleColumns((prev) => ({ ...prev, [key]: e.target.checked }))}
                    />
                    {key.replace(/_/g, " ")}
                  </label>
                ))}
              </div>
            ) : null}

            {loading ? (
              <LoadingSkeleton rows={8} />
            ) : !pagedTx.rows.length ? (
              <EmptyState text="No transaction rows available for current filters and search." />
            ) : filteredTxRows.length > 1500 && pagers.tx.pageSize >= 100 ? (
              <VirtualizedTxList
                rows={pagedTx.rows}
                selectedKey={selectedTxKey}
                onSelect={(row) => {
                  setSelectedTxKey(row.transaction);
                  setShowDrilldown(true);
                }}
              />
            ) : (
              <div className="overflow-auto rounded-2xl border border-sky-100 bg-white shadow-inner">
                <table className="min-w-[1320px] text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500">
                      <th className="sticky left-0 z-10 bg-slate-50 px-2 py-2">Pick</th>
                      {visibleColumns.transaction ? <th className="px-2 py-2">Transaction</th> : null}
                      {visibleColumns.pan ? <th className="px-2 py-2">PAN</th> : null}
                      {visibleColumns.vendor ? <th className="px-2 py-2">Vendor</th> : null}
                      {visibleColumns.section ? <th className="px-2 py-2">Section</th> : null}
                      {visibleColumns.challan ? <th className="px-2 py-2">Challan</th> : null}
                      {visibleColumns.variance ? <th className="px-2 py-2">Variance</th> : null}
                      {visibleColumns.severity ? <th className="px-2 py-2">Severity</th> : null}
                      {visibleColumns.workflow ? <th className="px-2 py-2">Workflow</th> : null}
                      {visibleColumns.assignee ? <th className="px-2 py-2">Assign to</th> : null}
                      {visibleColumns.status ? <th className="px-2 py-2">Reco Status</th> : null}
                      <th className="px-2 py-2">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedTx.rows.map((row, idx) => {
                      const selected = row.transaction === selectedTxKey;
                      return (
                        <tr
                          key={row.transaction}
                          className={`border-t border-slate-100 transition duration-200 hover:bg-sky-50/60 ${selected ? "bg-sky-50" : ""}`}
                          onClick={() => {
                            setSelectedTxKey(row.transaction);
                            setSelectedVisibleIndex(idx);
                          }}
                        >
                          <td className="sticky left-0 z-10 bg-white px-2 py-2">
                            <input
                              type="radio"
                              checked={selected}
                              onChange={() => {
                                setSelectedTxKey(row.transaction);
                                setSelectedVisibleIndex(idx);
                                setShowDrilldown(true);
                              }}
                              aria-label={`Select transaction ${row.transaction}`}
                            />
                          </td>
                          {visibleColumns.transaction ? <td className="px-2 py-2 font-medium">{row.transaction}</td> : null}
                          {visibleColumns.pan ? <td className="px-2 py-2">{row.pan || "UNKNOWN"}</td> : null}
                          {visibleColumns.vendor ? <td className="px-2 py-2">{row.vendor}</td> : null}
                          {visibleColumns.section ? <td className="px-2 py-2">{row.section}</td> : null}
                          {visibleColumns.challan ? <td className="px-2 py-2">{row.challan}</td> : null}
                          {visibleColumns.variance ? <td className="px-2 py-2 font-medium">{formatCurrency(row.variance_amount)}</td> : null}
                          {visibleColumns.severity ? (
                            <td className="px-2 py-2">
                              <SeverityBadge severity={row.severity} recurring={row.recurring_count > 1} />
                            </td>
                          ) : null}
                          {visibleColumns.workflow ? (
                            <td className="px-2 py-2">
                              <StatusPill label={row.workflow_status} tone={getWorkflowTone(row.workflow_status)} />
                            </td>
                          ) : null}
                          {visibleColumns.assignee ? <td className="px-2 py-2">{row.assignee || "Unassigned"}</td> : null}
                          {visibleColumns.status ? (
                            <td className="px-2 py-2">
                              <StatusWithIcon status={row.status} />
                            </td>
                          ) : null}
                          <td className="px-2 py-2">
                            <div className="flex flex-wrap gap-1">
                              <button
                                className="rounded border border-sky-200 bg-sky-50 px-2 py-1 text-[11px] text-sky-700"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedTxKey(row.transaction);
                                  void runWorkflowAction("mark_reviewed");
                                }}
                              >
                                Mark Reviewed
                              </button>
                              <button
                                className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] text-emerald-700"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setSelectedTxKey(row.transaction);
                                  void runWorkflowAction("resolve_variance");
                                }}
                              >
                                Resolve
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-2 text-xs text-slate-500">Sorted by risk/value by default. Recurring mismatches are marked with a recurring badge.</div>
          </PageCard>
        </SectionWrap>
      ) : null}

      {activeTab === "challan" ? (
        <SectionWrap>
          <PageCard title="Challan Reconciliation" subtitle="Utilization validation and mapping health">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className={buttonGhostClass} onClick={() => exportTableToExcel("challan_reconciliation", pagedChallan.rows as unknown as Record<string, unknown>[])}>
                <Download className="h-3.5 w-3.5" /> Export Challan Table
              </button>
              <PaginationControls pager={pagers.challan} pageCount={pagedChallan.pageCount} total={pagedChallan.total} onChange={(patch) => updatePager("challan", patch)} />
            </div>
            {!pagedChallan.rows.length ? (
              <EmptyState text="No challan-level rows for current filters." />
            ) : (
              <div className="overflow-auto rounded-2xl border border-sky-100 bg-white shadow-inner">
                <table className="min-w-[880px] text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500">
                      <th className="px-2 py-2">Challan</th>
                      <th className="px-2 py-2">Paid</th>
                      <th className="px-2 py-2">Utilized</th>
                      <th className="px-2 py-2">Balance</th>
                      <th className="px-2 py-2">Mapped deductions</th>
                      <th className="px-2 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedChallan.rows.map((row: any) => (
                      <tr key={row.challan} className="border-t border-slate-100 hover:bg-sky-50/60">
                        <td className="px-2 py-2 font-medium">{row.challan || "UNASSIGNED"}</td>
                        <td className="px-2 py-2">{formatCurrency(row.amount_paid)}</td>
                        <td className="px-2 py-2">{formatCurrency(row.utilized)}</td>
                        <td className="px-2 py-2">{formatCurrency(row.balance)}</td>
                        <td className="px-2 py-2">{Number(row.mapped_deductions || 0)}</td>
                        <td className="px-2 py-2">
                          <StatusWithIcon status={String(row.utilization_status || "unmatched")} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </PageCard>
        </SectionWrap>
      ) : null}

      {activeTab === "exceptions" ? (
        <SectionWrap>
          <PageCard title="Exceptions" subtitle="Action queue: unresolved mismatches and material variances">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className={buttonGhostClass} onClick={() => exportTableToExcel("reconciliation_exceptions", pagedExceptions.rows as unknown as Record<string, unknown>[])}>
                <Download className="h-3.5 w-3.5" /> Export Exceptions
              </button>
              <PaginationControls pager={pagers.exceptions} pageCount={pagedExceptions.pageCount} total={pagedExceptions.total} onChange={(patch) => updatePager("exceptions", patch)} />
            </div>
            {!pagedExceptions.rows.length ? (
              <EmptyState text="No exception rows. Great work - all current rows look reconciled." />
            ) : (
              <div className="space-y-2">
                {pagedExceptions.rows.map((row) => (
                  <div key={row.transaction} className="rounded-xl border border-rose-200 bg-rose-50/50 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold text-slate-900">{row.transaction}</p>
                      <div className="flex items-center gap-2">
                        <SeverityBadge severity={row.severity} recurring={row.recurring_count > 1} />
                        <StatusPill label={row.workflow_status} tone={getWorkflowTone(row.workflow_status)} />
                      </div>
                    </div>
                    <p className="mt-1 text-slate-600">PAN: {row.pan} | Vendor: {row.vendor} | Section: {row.section} | Variance: {formatCurrency(row.variance_amount)}</p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <button className="rounded border border-sky-200 bg-white px-2 py-1" onClick={() => { setSelectedTxKey(row.transaction); void runWorkflowAction("mark_reviewed"); }}>
                        Mark as Reviewed
                      </button>
                      <button className="rounded border border-emerald-200 bg-white px-2 py-1" onClick={() => { setSelectedTxKey(row.transaction); void runWorkflowAction("resolve_variance"); }}>
                        Resolve Variance
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </PageCard>
        </SectionWrap>
      ) : null}

      {activeTab === "history" ? (
        <SectionWrap>
          <PageCard title="History & Trends" subtitle="Previous-period comparison, recurring patterns, and action audit trail">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select value={comparisonMode} onChange={(e) => setComparisonMode(e.target.value as CompareMode)} className={controlClass}>
                <option value="last_quarter">Compare with last quarter</option>
                <option value="last_fy">Compare with last FY</option>
              </select>
              <button className={buttonGhostClass} onClick={() => void loadComparison()}>
                <History className="h-3.5 w-3.5" /> Refresh comparison
              </button>
              <button className={buttonGhostClass} onClick={() => void loadTrend()}>
                <RefreshCw className="h-3.5 w-3.5" /> Refresh trend
              </button>
            </div>

            {comparisonSummary ? (
              <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                <p className="font-semibold text-slate-700">{comparisonSummary.label || "Previous period comparison"}</p>
                <p className="mt-1 text-slate-600">
                  Current match rate: {comparisonSummary.current}% | Previous: {comparisonSummary.previous}% |{" "}
                  <span className={comparisonSummary.delta >= 0 ? "text-emerald-700" : "text-rose-700"}>
                    {comparisonSummary.delta >= 0 ? `Improved by ${comparisonSummary.delta}%` : `Deteriorated by ${Math.abs(comparisonSummary.delta)}%`}
                  </span>
                </p>
              </div>
            ) : (
              <div className="mb-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-xs text-slate-500">
                Comparison unavailable for selected period. Choose FY/Quarter in PAN tab and refresh.
              </div>
            )}

            <div className="mb-4 h-64 rounded-xl border border-slate-200 bg-white p-2">
              {trendLoading ? (
                <LoadingSkeleton rows={4} />
              ) : trendRows.length ? (
                <div className="grid h-full content-start gap-2 overflow-auto p-2">
                  {trendRows.map((point) => {
                    const matchWidth = Math.max(0, Math.min(100, Number(point.match_rate || 0)));
                    const varianceWidth = Math.max(0, Math.min(100, Number(point.variance || 0) / 1000));
                    return (
                      <div key={point.label} className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-xs">
                        <p className="font-semibold text-slate-700">{point.label}</p>
                        <p className="text-slate-500">Match Rate: {point.match_rate}% | Variance: {formatCurrency(point.variance)}</p>
                        <div className="mt-1 space-y-1">
                          <div className="h-2 rounded-full bg-slate-200">
                            <div className="h-2 rounded-full bg-sky-500" style={{ width: `${matchWidth}%` }} />
                          </div>
                          <div className="h-2 rounded-full bg-slate-200">
                            <div className="h-2 rounded-full bg-rose-500" style={{ width: `${varianceWidth}%` }} />
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <EmptyState text="Trend data unavailable. Refresh PAN reconciliation first." />
              )}
            </div>

            <div className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-semibold text-amber-700">Recurring issue detection</p>
              {!recurringHighlights.length ? (
                <p className="mt-1 text-xs text-amber-700">No recurring mismatch pattern found in current filtered view.</p>
              ) : (
                <div className="mt-2 grid gap-2 lg:grid-cols-2">
                  {recurringHighlights.map((item) => (
                    <div key={item.key} className="rounded-lg border border-amber-200 bg-white px-2 py-1 text-xs">
                      <p className="font-semibold text-slate-800">{item.sample.pan} | {item.sample.vendor}</p>
                      <p className="text-slate-600">Section {item.sample.section} | {item.sample.variance_type} | repeated {item.count} times</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="mb-3 flex flex-wrap items-center gap-2">
              <button className={buttonGhostClass} onClick={() => exportTableToExcel("reconciliation_history", pagedHistory.rows as unknown as Record<string, unknown>[])}>
                <Download className="h-3.5 w-3.5" /> Export History
              </button>
              <PaginationControls pager={pagers.history} pageCount={pagedHistory.pageCount} total={pagedHistory.total} onChange={(patch) => updatePager("history", patch)} />
            </div>

            {!pagedHistory.rows.length ? (
              <EmptyState text="No audit history yet for reconciliation actions." />
            ) : (
              <div className="overflow-auto rounded-2xl border border-sky-100 bg-white shadow-inner">
                <table className="min-w-[980px] text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-500">
                      <th className="px-2 py-2">When</th>
                      <th className="px-2 py-2">Event</th>
                      <th className="px-2 py-2">Actor</th>
                      <th className="px-2 py-2">Entity</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2">Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedHistory.rows.map((row: any) => (
                      <tr key={`${row.id}-${row.created_at}`} className="border-t border-slate-100 hover:bg-sky-50/60">
                        <td className="px-2 py-2">{row.created_at ? new Date(row.created_at).toLocaleString("en-IN") : "-"}</td>
                        <td className="px-2 py-2 font-medium">{row.event_type}</td>
                        <td className="px-2 py-2">{row.actor || "system"}</td>
                        <td className="px-2 py-2">{row.entity_key || row.entity_type}</td>
                        <td className="px-2 py-2">{row.status}</td>
                        <td className="px-2 py-2 text-slate-600">{Object.keys(row.details || {}).length ? JSON.stringify(row.details) : "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </PageCard>
        </SectionWrap>
      ) : null}

      {showDrilldown ? (
        <SectionWrap>
          <PageCard title="Drill-Down & Workflow" subtitle="Inline comments, assignment, status actions, and audit trail">
            {!selectedTx ? (
              <EmptyState text="Select a transaction row to open detailed reconciliation actions." />
            ) : (
              <div className="space-y-3 transition-all duration-300">
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  <Detail label="Transaction" value={selectedTx.transaction} />
                  <Detail label="PAN" value={selectedTx.pan} />
                  <Detail label="Vendor" value={selectedTx.vendor} />
                  <Detail label="Section" value={selectedTx.section} />
                  <Detail label="Variance Type" value={selectedTx.variance_type} />
                  <Detail label="Variance Amount" value={formatCurrency(selectedTx.variance_amount)} />
                  <Detail label="Workflow Status" value={selectedTx.workflow_status} />
                  <Detail label="Assign To" value={selectedTx.assignee || "Unassigned"} />
                </div>

                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-slate-700">Workflow actions</p>
                  <div className="grid gap-2 md:grid-cols-4">
                    <select value={workflowStatusDraft} onChange={(e) => setWorkflowStatusDraft(e.target.value as WorkflowStatus)} className={controlClass}>
                      {WORKFLOW_STATUSES.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                    <input value={assigneeDraft} onChange={(e) => setAssigneeDraft(e.target.value)} className={controlClass} placeholder="Assign to user/team" />
                    <button className={buttonGhostClass} onClick={() => void runWorkflowAction("status_update")} disabled={workflowBusy}>
                      <UserCheck className="h-3.5 w-3.5" /> Save Status/Assignee
                    </button>
                    <div className="flex flex-wrap gap-2">
                      <button className="rounded-lg border border-sky-200 bg-white px-2 py-2 text-xs text-sky-700" onClick={() => void runWorkflowAction("mark_reviewed")} disabled={workflowBusy}>
                        Mark as Reviewed
                      </button>
                      <button className="rounded-lg border border-emerald-200 bg-white px-2 py-2 text-xs text-emerald-700" onClick={() => void runWorkflowAction("resolve_variance")} disabled={workflowBusy}>
                        Resolve Variance
                      </button>
                      <button className="rounded-lg border border-emerald-200 bg-white px-2 py-2 text-xs text-emerald-700" onClick={() => void runWorkflowAction("approve")} disabled={workflowBusy}>
                        Approve
                      </button>
                      <button className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-xs text-slate-700" onClick={() => void runWorkflowAction("close")} disabled={workflowBusy}>
                        Close
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 xl:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-700">Inline comments</p>
                    <div className="mb-2 flex gap-2">
                      <input value={commentDraft} onChange={(e) => setCommentDraft(e.target.value)} className={controlClass} placeholder="Add comment for audit and collaboration" />
                      <button className={buttonGhostClass} onClick={() => void runWorkflowAction("comment")} disabled={workflowBusy || !commentDraft.trim()}>
                        Save Comment
                      </button>
                    </div>
                    <div className="max-h-44 space-y-2 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                      {selectedTx.comments.length ? (
                        selectedTx.comments
                          .slice()
                          .reverse()
                          .map((comment, idx) => (
                            <div key={`${comment.id || idx}`} className="rounded border border-slate-200 bg-white p-2 text-xs">
                              <p className="font-semibold text-slate-700">{comment.author || "user"}</p>
                              <p className="text-slate-500">{comment.timestamp ? new Date(comment.timestamp).toLocaleString("en-IN") : "-"}</p>
                              <p className="mt-1 text-slate-700">{comment.text || "-"}</p>
                            </div>
                          ))
                      ) : (
                        <p className="text-xs text-slate-500">No comments yet.</p>
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-3">
                    <p className="mb-2 text-xs font-semibold text-slate-700">Audit trail</p>
                    <div className="max-h-44 space-y-2 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                      {selectedTx.audit_trail.length ? (
                        selectedTx.audit_trail
                          .slice()
                          .reverse()
                          .map((entry, idx) => (
                            <div key={`${entry.id || idx}`} className="rounded border border-slate-200 bg-white p-2 text-xs">
                              <p className="font-semibold text-slate-700">{entry.action || "action"} by {entry.actor || "system"}</p>
                              <p className="text-slate-500">{entry.timestamp ? new Date(entry.timestamp).toLocaleString("en-IN") : "-"}</p>
                              <p className="text-slate-600">Status: {entry.from_status || "-"} {"->"} {entry.to_status || "-"}</p>
                              {entry.comment ? <p className="mt-1 text-slate-700">Comment: {entry.comment}</p> : null}
                            </div>
                          ))
                      ) : (
                        <p className="text-xs text-slate-500">No workflow audit events for this row yet.</p>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </PageCard>
        </SectionWrap>
      ) : (
        <button className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700" onClick={() => setShowDrilldown(true)}>
          Open drill-down
        </button>
      )}

      <SectionWrap>
        <PageCard title="Accessibility & Onboarding" subtitle="Tooltips, guidance, and keyboard productivity">
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <p className="mb-2 font-semibold">Shortcuts</p>
              <ul className="space-y-1">
                <li><Keyboard className="mr-1 inline h-3.5 w-3.5" /> Ctrl/Cmd + F: focus global search</li>
                <li><ArrowLeftRight className="mr-1 inline h-3.5 w-3.5" /> Arrow keys: row navigation (Transaction tab)</li>
                <li><Target className="mr-1 inline h-3.5 w-3.5" /> Enter: open drill-down</li>
                <li><X className="mr-1 inline h-3.5 w-3.5" /> Esc: close drill-down</li>
              </ul>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
              <p className="mb-2 font-semibold">Onboarding hints</p>
              <p title="Start by narrowing rows with global search, then open Focus Mode for unresolved variances.">Use global search first, then Focus Mode for action queue.</p>
              <p title="Workflow status and comments are audit-tracked.">Every workflow update and comment is audit tracked.</p>
              <p title="Enable high contrast for better readability.">Enable high contrast for accessibility-sensitive reviews.</p>
            </div>
          </div>
        </PageCard>
      </SectionWrap>
    </div>
  );
}

function SectionWrap({ children }: { children: ReactNode }) {
  return (
    <div className="animate-section-in">
      <div className="rounded-[1.15rem] bg-gradient-to-r from-cyan-200/70 via-emerald-200/55 to-indigo-200/70 p-[1px] shadow-[0_16px_40px_rgba(15,23,42,0.08)]">
        {children}
      </div>
    </div>
  );
}

function CollapsiblePanel({
  title,
  subtitle,
  open,
  onToggle,
  children,
}: {
  title: string;
  subtitle?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <button onClick={onToggle} className="mb-2 flex w-full items-center justify-between text-left">
        <div>
          <p className="text-sm font-semibold text-slate-800">{title}</p>
          {subtitle ? <p className="text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        {open ? <ChevronUp className="h-4 w-4 text-slate-500" /> : <ChevronDown className="h-4 w-4 text-slate-500" />}
      </button>
      {open ? <div>{children}</div> : null}
    </div>
  );
}

function TabButton({ active, onClick, label }: { active: boolean; onClick: () => void; label: string }) {
  return (
    <button
      aria-label={label}
      onClick={onClick}
      className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${active ? "bg-slate-900 text-white" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}
    >
      {label}
    </button>
  );
}

function ProgressStrip({ label, value, tone }: { label: string; value: number; tone: Tone }) {
  const map = {
    slate: "bg-slate-500",
    emerald: "bg-emerald-500",
    amber: "bg-amber-500",
    rose: "bg-rose-500",
  };
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-[11px] text-slate-600">
        <span>{label}</span>
        <span className="font-semibold text-slate-700">{value}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-slate-200">
        <div className={`h-2 rounded-full transition-all duration-700 ${map[tone]}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
    </div>
  );
}

function Summary({ label, value, tone }: { label: string; value: string | number; tone: Tone }) {
  const map = {
    slate: "border-slate-200 bg-gradient-to-br from-white to-slate-50 text-slate-900",
    emerald: "border-emerald-200 bg-gradient-to-br from-white to-emerald-50 text-emerald-900",
    amber: "border-amber-200 bg-gradient-to-br from-white to-amber-50 text-amber-900",
    rose: "border-rose-200 bg-gradient-to-br from-white to-rose-50 text-rose-900",
  };
  return (
    <div className={`rounded-xl border p-3 text-left ${map[tone]}`}>
      <p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-sky-100 bg-gradient-to-br from-white to-sky-50/70 p-3 shadow-sm">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function ChecklistStep({ label, done }: { label: string; done: boolean }) {
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${done ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-white text-slate-700"}`}>
      <p className="inline-flex items-center gap-1.5 font-semibold">
        {done ? <CheckCircle2 className="h-3.5 w-3.5 animate-pulse" /> : <Clock3 className="h-3.5 w-3.5" />} {label}
      </p>
    </div>
  );
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: SortDir | null }) {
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

function FilterChip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-3 py-1 text-[11px] text-sky-700">
      {label}
      <button aria-label={`Remove ${label}`} onClick={onClear} className="rounded-full p-0.5 hover:bg-sky-100">
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

function PaginationControls({
  pager,
  pageCount,
  total,
  onChange,
}: {
  pager: PagerState;
  pageCount: number;
  total: number;
  onChange: (patch: Partial<PagerState>) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white px-2 py-1 text-xs">
      <span>
        Showing {(pager.page - 1) * pager.pageSize + (total ? 1 : 0)}-{Math.min(total, pager.page * pager.pageSize)} of {total}
      </span>
      <button disabled={pager.page <= 1} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-50" onClick={() => onChange({ page: Math.max(1, pager.page - 1) })}>
        Prev
      </button>
      <span>
        Page {pager.page} / {pageCount}
      </span>
      <button disabled={pager.page >= pageCount} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-50" onClick={() => onChange({ page: Math.min(pageCount, pager.page + 1) })}>
        Next
      </button>
      <select value={pager.pageSize} onChange={(e) => onChange({ pageSize: Number(e.target.value), page: 1 })} className="rounded border border-slate-200 px-2 py-1">
        <option value={25}>25</option>
        <option value={50}>50</option>
        <option value={100}>100</option>
      </select>
      <input
        value={pager.jumpTo}
        onChange={(e) => onChange({ jumpTo: e.target.value })}
        className="w-14 rounded border border-slate-200 px-2 py-1"
        placeholder="Page"
      />
      <button
        className="rounded border border-slate-200 px-2 py-1"
        onClick={() => {
          const numeric = Number(pager.jumpTo || "1");
          if (!Number.isFinite(numeric)) return;
          onChange({ page: Math.max(1, Math.min(pageCount, Math.floor(numeric))), jumpTo: "" });
        }}
      >
        Go
      </button>
    </div>
  );
}

function SyncPill({ status }: { status: SyncStatus }) {
  if (status === "Live") return <StatusPill label="Live" tone="emerald" />;
  if (status === "Syncing") return <StatusPill label="Syncing" tone="amber" />;
  if (status === "Failed") return <StatusPill label="Failed" tone="rose" />;
  return <StatusPill label="Stale" tone="amber" />;
}

function StatusWithIcon({ status }: { status: string }) {
  const normalized = status === "partially_matched" ? "partially matched" : status;
  if (status === "matched") return <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-3.5 w-3.5" />Matched</span>;
  if (status === "partially_matched") return <span className="inline-flex items-center gap-1 text-amber-700"><AlertCircle className="h-3.5 w-3.5" />Partially matched</span>;
  return <span className="inline-flex items-center gap-1 text-rose-700"><TriangleAlert className="h-3.5 w-3.5" />{normalized}</span>;
}

function SeverityBadge({ severity, recurring = false }: { severity: Severity; recurring?: boolean }) {
  const map = {
    low: "border-emerald-200 bg-emerald-50 text-emerald-700",
    medium: "border-amber-200 bg-amber-50 text-amber-700",
    high: "border-rose-200 bg-rose-50 text-rose-700",
  };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${map[severity]}`}>
      {severity.toUpperCase()}
      {recurring ? <span className="rounded-full bg-slate-100 px-1 text-[10px] text-slate-600">Recurring</span> : null}
    </span>
  );
}

function ActionableErrorCard({ error, onRetry }: { error: UiError; onRetry: () => void }) {
  return (
    <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900">
      <p className="font-semibold">What went wrong</p>
      <p className="mt-1">{error.what}</p>
      <p className="mt-2 font-semibold">Why it may have happened</p>
      <p className="mt-1">{error.why}</p>
      <p className="mt-2 font-semibold">Suggested fix</p>
      <p className="mt-1">{error.fix}</p>
      <p className="mt-2">Error code: <span className="font-mono">{error.code}</span> | Timestamp: {new Date(error.timestamp).toLocaleString("en-IN")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button className="rounded border border-rose-300 bg-white px-2 py-1" onClick={onRetry}>Retry</button>
        <button
          className="inline-flex items-center gap-1 rounded border border-rose-300 bg-white px-2 py-1"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(error.raw);
            } catch {
              // ignore
            }
          }}
        >
          <Clipboard className="h-3.5 w-3.5" /> Copy Support Info
        </button>
      </div>
    </div>
  );
}

function LoadingSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2">
      {Array.from({ length: rows }).map((_, idx) => (
        <div key={idx} className="h-8 animate-pulse rounded-lg bg-slate-100" />
      ))}
    </div>
  );
}

function VirtualizedTxList({
  rows,
  selectedKey,
  onSelect,
}: {
  rows: EnrichedTxRow[];
  selectedKey: string;
  onSelect: (row: EnrichedTxRow) => void;
}) {
  const rowHeight = 54;
  const viewportHeight = 420;
  const [scrollTop, setScrollTop] = useState(0);
  const totalHeight = rows.length * rowHeight;
  const start = Math.max(0, Math.floor(scrollTop / rowHeight) - 4);
  const visibleCount = Math.ceil(viewportHeight / rowHeight) + 8;
  const end = Math.min(rows.length, start + visibleCount);
  const offsetY = start * rowHeight;
  const visibleRows = rows.slice(start, end);

  return (
    <div className="rounded-2xl border border-sky-100 bg-white shadow-inner">
      <div className="grid grid-cols-[1.4fr_1fr_1fr_1fr_1fr] gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">
        <span>Transaction</span>
        <span>PAN</span>
        <span>Variance</span>
        <span>Severity</span>
        <span>Workflow</span>
      </div>
      <div className="overflow-auto" style={{ height: `${viewportHeight}px` }} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
        <div style={{ height: `${totalHeight}px`, position: "relative" }}>
          <div style={{ transform: `translateY(${offsetY}px)` }}>
            {visibleRows.map((row) => {
              const selected = row.transaction === selectedKey;
              return (
                <button
                  key={row.transaction}
                  className={`grid w-full grid-cols-[1.4fr_1fr_1fr_1fr_1fr] gap-2 border-b border-slate-100 px-3 py-2 text-left text-xs ${selected ? "bg-sky-50" : "hover:bg-slate-50"}`}
                  onClick={() => onSelect(row)}
                  style={{ height: `${rowHeight}px` }}
                >
                  <span className="font-semibold text-slate-800">{row.transaction}</span>
                  <span>{row.pan}</span>
                  <span>{formatCurrency(row.variance_amount)}</span>
                  <span><SeverityBadge severity={row.severity} recurring={row.recurring_count > 1} /></span>
                  <span><StatusPill label={row.workflow_status} tone={getWorkflowTone(row.workflow_status)} /></span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
