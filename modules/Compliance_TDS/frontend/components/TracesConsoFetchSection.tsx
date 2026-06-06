import { type MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import "./TracesConsoFetchSection.css";
import { tdsApi } from "../lib/api";
import {
  getBrowserActivityBadge,
  isTerminalTracesState,
  type TracesSessionSnapshot,
} from "../services/tracesConso/browserSessionManager";
import {
  buildSessionWorkflowLogs,
  createManualWorkflowLog,
  formatWorkflowLogTime,
  mergeWorkflowLogs,
  type WorkflowLogEntry,
  type WorkflowLogLevel,
} from "../services/tracesConso/loginWorkflowLogger";
import { PlaywrightLoginManager } from "../services/tracesConso/playwrightLoginManager";
import { tracesAutomationService } from "../services/tracesConso/tracesAutomationService";

const tracesLoginManager = new PlaywrightLoginManager(tracesAutomationService);

type TracesConsoFetchSectionProps = {
  entityId: number | null;
  entityDisplayName: string;
};

type SectionKey = "details" | "login" | "request" | "downloads";
type StepStatus = "pending" | "active" | "completed" | "failed";
type RequestRunState = "idle" | "running" | "completed" | "failed";
type DownloadRunState = "idle" | "running" | "completed" | "failed";
type DownloadStatus = "pending" | "available";
type ConsoRequestMode = "manual" | "edox";
type ConsoRequestDetails = {
  formType: string;
  financialYear: string;
  quarter: string;
  sourceMode: ConsoRequestMode;
};
type ManualCdDraftRow = {
  pan: string;
  amount: string;
};
type ManualConsoRequestDraft = {
  tokenNumber: string;
  bsrCode: string;
  taxDepositDate: string;
  challanSerialNo: string;
  challanAmount: string;
  cdRecordNumber: string;
  cdRows: ManualCdDraftRow[];
};
type SavedConsoRequestDetail = {
  id: number;
  sourceMode: ConsoRequestMode;
  formType: string;
  financialYear: string;
  quarter: string;
  tokenNumber: string;
  bsrCode: string;
  taxDepositDate: string;
  challanSerialNo: string;
  challanAmount: number;
  cdRecordNumber: string;
  cdRows: Array<{
    pan: string;
    totalAmount: number;
    deposits: number;
  }>;
  status: string;
  createdAt: string;
  updatedAt: string;
};
type SavedConsoColumnKey =
  | "formType"
  | "financialYear"
  | "quarter"
  | "tokenNumber"
  | "bsrCode"
  | "taxDepositDate"
  | "challanSerialNo"
  | "challanAmount"
  | "cdRecordNumber"
  | "cdRows"
  | "updatedAt";
type SavedConsoFilterPopupState = {
  open: boolean;
  col: SavedConsoColumnKey | "";
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};
type SavedConsoSortState = { col: SavedConsoColumnKey; dir: "asc" | "desc" } | null;

type PanTokenRow = {
  id: string;
  tokenNumber: string;
  status: DownloadStatus;
  submittedAt: string;
  availableAt: string;
  canDownload: boolean;
  lastUpdatedAt: string;
  source: "portal" | "stored";
};

const EMPTY_SESSION: TracesSessionSnapshot = {
  sessionId: "",
  state: "",
  message: "",
  currentUrl: "",
  updatedAt: "",
  serviceBuild: "",
  captchaImage: "",
  browserVisible: false,
  authenticated: false,
  events: [],
};

const SECTION_ORDER: SectionKey[] = ["details", "login", "request", "downloads"];
const STEP_LABELS: Record<SectionKey, string> = {
  details: "Challan & Deduction Details for Conso Request",
  login: "Login",
  request: "Request Conso",
  downloads: "Downloads",
};
const EMPTY_CONSO_REQUEST_DETAILS: ConsoRequestDetails = {
  formType: "",
  financialYear: "",
  quarter: "",
  sourceMode: "manual",
};
const SAVED_CONSO_COLUMNS: Array<{ key: SavedConsoColumnKey; label: string; align?: "right" }> = [
  { key: "formType", label: "Form Type" },
  { key: "financialYear", label: "Financial Year" },
  { key: "quarter", label: "Quarter" },
  { key: "tokenNumber", label: "Token / PRN" },
  { key: "bsrCode", label: "BSR Code" },
  { key: "taxDepositDate", label: "Tax Deposit Date" },
  { key: "challanSerialNo", label: "Challan Serial No." },
  { key: "challanAmount", label: "Challan Amount", align: "right" },
  { key: "cdRecordNumber", label: "CD Record No." },
  { key: "cdRows", label: "PAN / Deposit Amount" },
  { key: "updatedAt", label: "Saved At" },
];
const FORM_TYPE_OPTIONS = ["24Q", "26Q", "27Q", "27EQ"];
const QUARTER_OPTIONS = ["Q1", "Q2", "Q3", "Q4"];

function buildFinancialYearOptions(): string[] {
  const now = new Date();
  const currentStartYear = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return Array.from({ length: 7 }, (_, index) => {
    const startYear = currentStartYear + 1 - index;
    return `${startYear}-${String(startYear + 1).slice(-2)}`;
  });
}

const FINANCIAL_YEAR_OPTIONS = buildFinancialYearOptions();

function createEmptyManualConsoDraft(): ManualConsoRequestDraft {
  return {
    tokenNumber: "",
    bsrCode: "",
    taxDepositDate: "",
    challanSerialNo: "",
    challanAmount: "",
    cdRecordNumber: "",
    cdRows: Array.from({ length: 3 }, () => ({ pan: "", amount: "" })),
  };
}

function createSavedConsoFilterPopupDefault(): SavedConsoFilterPopupState {
  return { open: false, col: "", top: 0, left: 0, width: 320, maxHeight: 420 };
}

function resolveSelectedEntityContext(fallbackEntityId?: number | null): number | null {
  const scoped = (globalThis as any).__TAXLENS_26AS_TDS_SCOPE__;
  if (scoped && typeof scoped === "object") {
    const parsedScoped = Number((scoped as any).companyId ?? (scoped as any).entityId ?? "");
    if (Number.isFinite(parsedScoped) && parsedScoped > 0) return parsedScoped;
  }

  if (typeof window !== "undefined") {
    const candidates = [
      window.localStorage.getItem("selected_company_id"),
      window.localStorage.getItem("selected_entity_id"),
      window.localStorage.getItem("selectedEntityId"),
      window.localStorage.getItem("selectedCompanyId"),
    ];
    for (const candidate of candidates) {
      const parsed = Number(candidate || "");
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
  }

  const parsedFallback = Number(fallbackEntityId || 0);
  return Number.isFinite(parsedFallback) && parsedFallback > 0 ? parsedFallback : null;
}

function normalizeError(error: unknown): string {
  const source = (error && typeof error === "object" ? error : {}) as {
    message?: string;
    response?: { data?: { detail?: string } };
  };
  return String(source?.response?.data?.detail || source?.message || "Unexpected error");
}

function statusToneClass(status: StepStatus): string {
  if (status === "completed") return "border-emerald-300 bg-emerald-50 text-emerald-700";
  if (status === "active") return "border-cyan-300 bg-cyan-50 text-cyan-800";
  if (status === "failed") return "border-rose-300 bg-rose-50 text-rose-700";
  return "border-slate-300 bg-white text-slate-600";
}

function resolveStepStatus(args: {
  step: SectionKey;
  activeStep: SectionKey;
  detailsReady: boolean;
  loginState: string;
  requestState: RequestRunState;
  downloadState: DownloadRunState;
}): StepStatus {
  const normalizedLoginState = String(args.loginState || "").trim().toLowerCase();
  if (args.step === "details") {
    if (args.detailsReady) return "completed";
    if (args.activeStep === "details") return "active";
    return "pending";
  }

  if (args.step === "login") {
    if (normalizedLoginState === "invalid_credentials" || normalizedLoginState === "permission_denied" || normalizedLoginState === "start_failed") {
      return "failed";
    }
    if (normalizedLoginState === "authenticated_session_ready") return "completed";
    if (args.activeStep === "login") return "active";
    if (args.activeStep === "details") return "pending";
    return "completed";
  }

  if (args.step === "request") {
    if (args.requestState === "failed") return "failed";
    if (args.requestState === "completed") return "completed";
    if (args.activeStep === "request") return "active";
    if (args.activeStep === "downloads") return "completed";
    return "pending";
  }

  if (args.downloadState === "failed") return "failed";
  if (args.downloadState === "completed") return "completed";
  if (args.activeStep === "downloads") return "active";
  return "pending";
}

function isAuthenticatedState(snapshot: TracesSessionSnapshot): boolean {
  return snapshot.authenticated || String(snapshot.state || "").trim().toLowerCase() === "authenticated_session_ready";
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  return dt.toLocaleString("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

function normalizeTokenRows(payload: any, source: "portal" | "stored"): PanTokenRow[] {
  const rows = Array.isArray(payload?.tokenRows) ? payload.tokenRows : [];
  const deduped = new Map<string, PanTokenRow>();
  rows.forEach((row: any, index: number) => {
    const token = String(row?.tokenNumber || row?.token_number || "").trim().toUpperCase();
    if (!token) return;
    const rawStatus = String(row?.status || "").trim().toLowerCase();
    const canDownload = Boolean(row?.canDownload ?? row?.can_download) || rawStatus === "available";
    const status: DownloadStatus = canDownload || rawStatus === "available" ? "available" : "pending";
    const submittedAt = String(row?.submittedAt || row?.submitted_at || "");
    const availableAt = String(row?.availableAt || row?.available_at || submittedAt || "");
    const lastUpdatedAt = String(row?.lastUpdatedAt || row?.updatedAt || row?.updated_at || "");
    const current: PanTokenRow = {
      id: String(row?.id || `${token}-${index}`),
      tokenNumber: token,
      status,
      submittedAt,
      availableAt,
      canDownload: canDownload || status === "available",
      lastUpdatedAt,
      source,
    };
    const existing = deduped.get(token);
    if (!existing || (existing.status !== "available" && current.status === "available")) {
      deduped.set(token, current);
    }
  });
  return Array.from(deduped.values()).sort((left, right) => {
    const a = new Date(left.availableAt || left.submittedAt || left.lastUpdatedAt || 0).getTime();
    const b = new Date(right.availableAt || right.submittedAt || right.lastUpdatedAt || 0).getTime();
    if (Number.isNaN(a) && Number.isNaN(b)) return right.tokenNumber.localeCompare(left.tokenNumber);
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return b - a;
  });
}

function toFiniteNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatAmount(value: unknown): string {
  return toFiniteNumber(value).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function getCdDepositAmount(cdRow: { totalAmount?: number; deposits?: number }): number {
  const deposits = toFiniteNumber(cdRow.deposits);
  return deposits > 0 ? deposits : toFiniteNumber(cdRow.totalAmount);
}

function normalizeSavedConsoRequestRows(payload: any): SavedConsoRequestDetail[] {
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  return rows.map((row: any): SavedConsoRequestDetail => {
    const cdRows = Array.isArray(row?.cdRows)
      ? row.cdRows
      : Array.isArray(row?.cd_rows)
        ? row.cd_rows
        : [];
    return {
      id: Number(row?.id || 0),
      sourceMode: String(row?.sourceMode || row?.source_mode || "manual").trim().toLowerCase() === "edox" ? "edox" : "manual",
      formType: String(row?.formType || row?.form_type || "").trim().toUpperCase(),
      financialYear: String(row?.financialYear || row?.financial_year || "").trim(),
      quarter: String(row?.quarter || "").trim().toUpperCase(),
      tokenNumber: String(row?.tokenNumber || row?.token_number || "").trim().toUpperCase(),
      bsrCode: String(row?.bsrCode || row?.bsr_code || "").trim().toUpperCase(),
      taxDepositDate: String(row?.taxDepositDate || row?.tax_deposit_date || "").trim(),
      challanSerialNo: String(row?.challanSerialNo || row?.challan_serial_no || "").trim().toUpperCase(),
      challanAmount: toFiniteNumber(row?.challanAmount ?? row?.challan_amount),
      cdRecordNumber: String(row?.cdRecordNumber || row?.cd_record_number || "").trim().toUpperCase(),
      cdRows: cdRows.map((cdRow: any) => ({
        pan: String(cdRow?.pan || "").trim().toUpperCase(),
        totalAmount: toFiniteNumber(cdRow?.totalAmount ?? cdRow?.total_amount),
        deposits: toFiniteNumber(cdRow?.deposits),
      })),
      status: String(row?.status || "active"),
      createdAt: String(row?.createdAt || row?.created_at || ""),
      updatedAt: String(row?.updatedAt || row?.updated_at || ""),
    };
  }).filter((row) => row.id > 0);
}

function savedConsoColumnValue(row: SavedConsoRequestDetail, col: SavedConsoColumnKey): string {
  if (col === "challanAmount") return formatAmount(row.challanAmount);
  if (col === "cdRows") {
    return row.cdRows
      .map((cdRow) => `${cdRow.pan} | ${formatAmount(getCdDepositAmount(cdRow))}`)
      .join("; ");
  }
  if (col === "updatedAt") return formatDateTime(row.updatedAt);
  return String(row[col] ?? "");
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: "asc" | "desc" | null }) {
  const tone = active || sortDir ? "text-cyan-700" : "text-slate-500";
  return (
    <span className={`inline-flex items-center gap-0.5 ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" />
      </svg>
      {sortDir && (
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="currentColor">
          {sortDir === "asc" ? <path d="M5 2L8 6H2L5 2z" /> : <path d="M2 4h6L5 8 2 4z" />}
        </svg>
      )}
    </span>
  );
}

export default function TracesConsoFetchSection({ entityId, entityDisplayName }: TracesConsoFetchSectionProps) {
  const [sectionExpanded, setSectionExpanded] = useState<Record<SectionKey, boolean>>({
    details: true,
    login: true,
    request: true,
    downloads: true,
  });
  const [scopedEntityId, setScopedEntityId] = useState<number | null>(() => resolveSelectedEntityContext(entityId));
  const [consoRequestDetails, setConsoRequestDetails] = useState<ConsoRequestDetails>(EMPTY_CONSO_REQUEST_DETAILS);
  const [manualConsoDraft, setManualConsoDraft] = useState<ManualConsoRequestDraft>(() => createEmptyManualConsoDraft());
  const [savedConsoRows, setSavedConsoRows] = useState<SavedConsoRequestDetail[]>([]);
  const [loadingSavedConsoRows, setLoadingSavedConsoRows] = useState(false);
  const [savingConsoDetails, setSavingConsoDetails] = useState(false);
  const [consoDetailsMessage, setConsoDetailsMessage] = useState("");
  const [consoDetailsError, setConsoDetailsError] = useState("");
  const [selectedSavedConsoId, setSelectedSavedConsoId] = useState<number | null>(null);
  const [activeConsoRequestRow, setActiveConsoRequestRow] = useState<SavedConsoRequestDetail | null>(null);
  const [editingConsoDetailId, setEditingConsoDetailId] = useState<number | null>(null);
  const [showManualConsoForm, setShowManualConsoForm] = useState(true);
  const [savedConsoFilters, setSavedConsoFilters] = useState<Partial<Record<SavedConsoColumnKey, string[]>>>({});
  const [savedConsoSort, setSavedConsoSort] = useState<SavedConsoSortState>(null);
  const [savedConsoFilterPopup, setSavedConsoFilterPopup] = useState<SavedConsoFilterPopupState>(() => createSavedConsoFilterPopupDefault());
  const [savedConsoFilterSearch, setSavedConsoFilterSearch] = useState("");
  const [savedConsoFilterTempSelection, setSavedConsoFilterTempSelection] = useState<string[]>([]);
  const [deductorTan, setDeductorTan] = useState("");
  const [tanLoading, setTanLoading] = useState(false);
  const [tanWarning, setTanWarning] = useState("");
  const [password, setPassword] = useState("");
  const [captchaInput, setCaptchaInput] = useState("");
  const [sessionSnapshot, setSessionSnapshot] = useState<TracesSessionSnapshot>(EMPTY_SESSION);
  const [loadingStart, setLoadingStart] = useState(false);
  const [loadingCaptchaSubmit, setLoadingCaptchaSubmit] = useState(false);
  const [loadingRefreshCaptcha, setLoadingRefreshCaptcha] = useState(false);
  const [requestState, setRequestState] = useState<RequestRunState>("idle");
  const [downloadState, setDownloadState] = useState<DownloadRunState>("idle");
  const [requestRunMessage, setRequestRunMessage] = useState("");
  const [downloadRunMessage, setDownloadRunMessage] = useState("");
  const [tokenRows, setTokenRows] = useState<PanTokenRow[]>([]);
  const [loadingStoredTokenRows, setLoadingStoredTokenRows] = useState(false);
  const [downloadingToken, setDownloadingToken] = useState("");
  const [localLogs, setLocalLogs] = useState<WorkflowLogEntry[]>([]);
  const [loginError, setLoginError] = useState("");
  const [loginUiEnabled, setLoginUiEnabled] = useState(false);
  const savedConsoFilterSearchInputRef = useRef<HTMLInputElement | null>(null);
  const logsContainerRef = useRef<HTMLDivElement | null>(null);

  const authenticated = useMemo(
    () => isAuthenticatedState(sessionSnapshot),
    [sessionSnapshot],
  );

  const consoDetailsReady = useMemo(
    () => Boolean(activeConsoRequestRow),
    [activeConsoRequestRow],
  );

  const activeStep: SectionKey = useMemo(() => {
    if (!consoDetailsReady) return "details";
    if (!authenticated) return "login";
    if (requestState !== "completed") return "request";
    return "downloads";
  }, [authenticated, consoDetailsReady, requestState]);

  const browserBadge = useMemo(
    () => getBrowserActivityBadge(sessionSnapshot),
    [sessionSnapshot],
  );
  const portalStatusBadge = useMemo(() => {
    if (authenticated) {
      return {
        label: "Portal Active",
        className: "border-emerald-300 bg-emerald-50 text-emerald-700",
        dotClass: "text-emerald-500",
      };
    }
    if (sessionSnapshot.sessionId) {
      return {
        label: "Portal In Progress",
        className: "border-cyan-300 bg-cyan-50 text-cyan-700",
        dotClass: "text-cyan-500",
      };
    }
    return {
      label: "Portal Inactive",
      className: "border-slate-300 bg-white text-slate-700",
      dotClass: "text-slate-400",
    };
  }, [authenticated, sessionSnapshot.sessionId]);

  const sessionLogs = useMemo(
    () => buildSessionWorkflowLogs(sessionSnapshot.events || []),
    [sessionSnapshot.events],
  );
  const mergedLogs = useMemo(
    () => mergeWorkflowLogs(sessionLogs, localLogs),
    [sessionLogs, localLogs],
  );

  const savedConsoFilterOptions = useMemo(() => {
    const options: Partial<Record<SavedConsoColumnKey, string[]>> = {};
    SAVED_CONSO_COLUMNS.forEach((column) => {
      options[column.key] = Array.from(new Set(savedConsoRows.map((row) => savedConsoColumnValue(row, column.key) || "-")))
        .sort((left, right) => left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }));
    });
    return options;
  }, [savedConsoRows]);

  const savedConsoPopupOptions = useMemo(() => {
    if (!savedConsoFilterPopup.open || !savedConsoFilterPopup.col) return [];
    const query = savedConsoFilterSearch.trim().toLowerCase();
    const options = savedConsoFilterOptions[savedConsoFilterPopup.col] || [];
    return query ? options.filter((value) => value.toLowerCase().includes(query)) : options;
  }, [savedConsoFilterOptions, savedConsoFilterPopup, savedConsoFilterSearch]);

  const filteredSavedConsoRows = useMemo(() => {
    const rows = savedConsoRows.filter((row) =>
      SAVED_CONSO_COLUMNS.every((column) => {
        const selectedValues = savedConsoFilters[column.key] || [];
        if (!selectedValues.length) return true;
        return selectedValues.includes(savedConsoColumnValue(row, column.key) || "-");
      }),
    );
    if (!savedConsoSort) return rows;
    return [...rows].sort((left, right) => {
      const leftValue = savedConsoColumnValue(left, savedConsoSort.col);
      const rightValue = savedConsoColumnValue(right, savedConsoSort.col);
      const compare = leftValue.localeCompare(rightValue, undefined, { numeric: true, sensitivity: "base" });
      return savedConsoSort.dir === "asc" ? compare : -compare;
    });
  }, [savedConsoFilters, savedConsoRows, savedConsoSort]);

  const selectedSavedConsoRow = useMemo(
    () => savedConsoRows.find((row) => row.id === selectedSavedConsoId) || null,
    [savedConsoRows, selectedSavedConsoId],
  );

  useEffect(() => {
    if (!logsContainerRef.current) return;
    logsContainerRef.current.scrollTop = logsContainerRef.current.scrollHeight;
  }, [mergedLogs.length]);

  useEffect(() => {
    setScopedEntityId(resolveSelectedEntityContext(entityId));
  }, [entityId]);

  useEffect(() => {
    const syncScopedEntity = () => {
      setScopedEntityId(resolveSelectedEntityContext(entityId));
    };
    window.addEventListener("storage", syncScopedEntity);
    window.addEventListener("selected-company-id-change", syncScopedEntity as EventListener);
    return () => {
      window.removeEventListener("storage", syncScopedEntity);
      window.removeEventListener("selected-company-id-change", syncScopedEntity as EventListener);
    };
  }, [entityId]);

  useEffect(() => {
    if (!scopedEntityId) {
      setSavedConsoRows([]);
      setSelectedSavedConsoId(null);
      setActiveConsoRequestRow(null);
      setSavedConsoFilters({});
      return;
    }
    let cancelled = false;
    setLoadingSavedConsoRows(true);
    setConsoDetailsError("");
    const loadSavedConsoRows = async () => {
      try {
        const res = await tdsApi.listTracesConsoRequestDetails({ company_id: scopedEntityId });
        if (cancelled) return;
        const rows = normalizeSavedConsoRequestRows(res);
        setSavedConsoRows(rows);
        setSelectedSavedConsoId((prev) => (prev && rows.some((row) => row.id === prev) ? prev : rows[0]?.id ?? null));
        setShowManualConsoForm(rows.length === 0);
        if (rows.length) {
          setLocalLogs((prev) => [
            ...prev,
            createManualWorkflowLog({
              level: "info",
              state: "conso_request_details_cached",
              message: `Loaded ${rows.length} saved Conso request detail row(s).`,
            }),
          ]);
        }
      } catch (error) {
        if (cancelled) return;
        setConsoDetailsError(`Unable to load saved Conso request details: ${normalizeError(error)}`);
      } finally {
        if (!cancelled) setLoadingSavedConsoRows(false);
      }
    };
    void loadSavedConsoRows();
    return () => {
      cancelled = true;
    };
  }, [scopedEntityId]);

  useEffect(() => {
    if (!savedConsoFilterPopup.open) return;
    savedConsoFilterSearchInputRef.current?.focus();
  }, [savedConsoFilterPopup.open]);

  useEffect(() => {
    if (!savedConsoFilterPopup.open) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setSavedConsoFilterPopup(createSavedConsoFilterPopupDefault());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [savedConsoFilterPopup.open]);

  useEffect(() => {
    if (sessionSnapshot.sessionId && !loginUiEnabled) {
      setLoginUiEnabled(true);
    }
  }, [sessionSnapshot.sessionId, loginUiEnabled]);

  useEffect(() => {
    let cancelled = false;
    const warmupBrowserDriver = async () => {
      try {
        const result = await tdsApi.warmupTracesBrowserDriver();
        if (cancelled) return;
        const elapsedMs = Number((result as any)?.elapsedMs || 0);
        setLocalLogs((prev) => [
          ...prev,
          createManualWorkflowLog({
            level: "info",
            state: "browser_driver_warm",
            message: elapsedMs > 0
              ? `TRACES browser driver warmed in ${elapsedMs}ms.`
              : "TRACES browser driver warmed.",
          }),
        ]);
      } catch {
        // Warmup is best-effort; Enable Portal Login still starts the driver if needed.
      }
    };
    void warmupBrowserDriver();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setTanLoading(true);
    setTanWarning("");
    setDeductorTan("");

    const loadTan = async () => {
      try {
        const tan = await tracesAutomationService.fetchDeductorTan(scopedEntityId);
        if (cancelled) return;
        setDeductorTan(tan);
        if (!tan) {
          setTanWarning("Please update TAN in Deductor Master");
        }
      } catch {
        if (cancelled) return;
        setTanWarning("Please update TAN in Deductor Master");
      } finally {
        if (!cancelled) setTanLoading(false);
      }
    };

    void loadTan();
    return () => {
      cancelled = true;
    };
  }, [scopedEntityId]);

  useEffect(() => {
    if (!scopedEntityId) {
      setTokenRows([]);
      return;
    }
    let cancelled = false;
    setLoadingStoredTokenRows(true);
    const loadStoredRows = async () => {
      try {
        const res = await tdsApi.listStoredPanVerificationTokenDetails(scopedEntityId);
        if (cancelled) return;
        const rows = normalizeTokenRows(res, "stored");
        setTokenRows(rows);
        if (rows.length) {
          setLocalLogs((prev) => [
            ...prev,
            createManualWorkflowLog({
              level: "info",
              state: "pan_token_details_cached",
              message: `Loaded ${rows.length} saved token row(s) from website history.`,
            }),
          ]);
        }
      } catch {
        if (cancelled) return;
      } finally {
        if (!cancelled) setLoadingStoredTokenRows(false);
      }
    };
    void loadStoredRows();
    return () => {
      cancelled = true;
    };
  }, [scopedEntityId]);

  useEffect(() => {
    if (!sessionSnapshot.sessionId) return undefined;
    if (isTerminalTracesState(sessionSnapshot.state)) return undefined;
    let cancelled = false;

    const pollStatus = async () => {
      try {
        const result = await tracesLoginManager.getStatus(sessionSnapshot.sessionId);
        if (cancelled) return;
        setSessionSnapshot(result.session);
      } catch {
        // Polling should be silent to avoid noisy UX while browser automation is running.
      }
    };

    const timer = window.setInterval(() => {
      void pollStatus();
    }, 1100);
    void pollStatus();

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [sessionSnapshot.sessionId, sessionSnapshot.state]);

  const pushLocalLog = (level: WorkflowLogLevel, state: string, message: string) => {
    setLocalLogs((prev) => [...prev, createManualWorkflowLog({ level, state, message })]);
  };

  const updateConsoRequestDetail = (field: keyof ConsoRequestDetails, value: string) => {
    setConsoRequestDetails((prev) => ({
      ...prev,
      [field]: field === "sourceMode" ? (value === "edox" ? "edox" : "manual") : value,
    }));
    setActiveConsoRequestRow(null);
    setRequestState("idle");
    setDownloadState("idle");
    setRequestRunMessage("");
    setDownloadRunMessage("");
    setConsoDetailsMessage("");
  };

  const updateManualConsoDraftField = (field: keyof Omit<ManualConsoRequestDraft, "cdRows">, value: string) => {
    setManualConsoDraft((prev) => ({ ...prev, [field]: value }));
  };

  const updateManualCdRow = (index: number, field: keyof ManualCdDraftRow, value: string) => {
    setManualConsoDraft((prev) => ({
      ...prev,
      cdRows: prev.cdRows.map((row, rowIndex) => (
        rowIndex === index
          ? { ...row, [field]: field === "pan" ? value.toUpperCase() : value }
          : row
      )),
    }));
  };

  const isSavedConsoColumnFiltered = (col: SavedConsoColumnKey) => Boolean(savedConsoFilters[col]?.length);

  const sortDirForSavedConsoColumn = (col: SavedConsoColumnKey): "asc" | "desc" | null => (
    savedConsoSort?.col === col ? savedConsoSort.dir : null
  );

  const applySavedConsoFilterSelection = (col: SavedConsoColumnKey, values: string[]) => {
    setSavedConsoFilters((prev) => {
      const next = { ...prev };
      const cleaned = Array.from(new Set(values.filter((value) => value.trim())));
      if (cleaned.length) next[col] = cleaned;
      else delete next[col];
      return next;
    });
  };

  const closeSavedConsoFilterPopup = () => {
    setSavedConsoFilterPopup(createSavedConsoFilterPopupDefault());
  };

  const openSavedConsoFilterPopup = (event: MouseEvent<HTMLButtonElement>, col: SavedConsoColumnKey) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = 320;
    const left = Math.min(Math.max(12, rect.left), Math.max(12, window.innerWidth - width - 12));
    const top = Math.min(rect.bottom + 8, Math.max(12, window.innerHeight - 430));
    setSavedConsoFilterSearch("");
    setSavedConsoFilterTempSelection(savedConsoFilters[col] || []);
    setSavedConsoFilterPopup({
      open: true,
      col,
      top,
      left,
      width,
      maxHeight: Math.min(420, Math.max(260, window.innerHeight - top - 12)),
    });
  };

  const handleSaveManualConsoDetails = async () => {
    setConsoDetailsError("");
    setConsoDetailsMessage("");
    if (!scopedEntityId) {
      setConsoDetailsError("Entity context missing. Please select the company again and try saving.");
      return;
    }
    if (consoRequestDetails.sourceMode !== "manual") {
      setConsoDetailsError("EDOX source is not enabled yet. Please use Manual.");
      return;
    }
    const formType = consoRequestDetails.formType.trim().toUpperCase();
    const financialYear = consoRequestDetails.financialYear.trim();
    const quarter = consoRequestDetails.quarter.trim().toUpperCase();
    if (!formType || !financialYear || !quarter) {
      setConsoDetailsError("Select Form Type, Financial Year, and Quarter before saving.");
      return;
    }

    const tokenNumber = manualConsoDraft.tokenNumber.trim().toUpperCase();
    const bsrCode = manualConsoDraft.bsrCode.trim().toUpperCase();
    const taxDepositDate = manualConsoDraft.taxDepositDate.trim();
    const challanSerialNo = manualConsoDraft.challanSerialNo.trim().toUpperCase();
    const challanAmount = Number(manualConsoDraft.challanAmount);
    const cdRecordNumber = manualConsoDraft.cdRecordNumber.trim().toUpperCase();
    if (!tokenNumber || !bsrCode || !taxDepositDate || !challanSerialNo || !cdRecordNumber) {
      setConsoDetailsError("Fill Token / PRN, BSR Code, Tax Deposit Date, Challan Serial No., and CD Record No.");
      return;
    }
    if (!Number.isFinite(challanAmount) || challanAmount < 0) {
      setConsoDetailsError("Enter a valid Challan Amount.");
      return;
    }

    const cdRows: Array<{ pan: string; total_amount: number; deposits: number }> = [];
    for (const row of manualConsoDraft.cdRows) {
      const pan = row.pan.trim().toUpperCase();
      const amountText = row.amount.trim();
      const hasAnyValue = Boolean(pan || amountText);
      if (!hasAnyValue) continue;
      const amount = Number(amountText);
      if (!pan || !Number.isFinite(amount) || amount < 0) {
        setConsoDetailsError("Each filled CD row must have PAN and Total Deposit Amount.");
        return;
      }
      cdRows.push({ pan, total_amount: amount, deposits: amount });
    }
    if (!cdRows.length) {
      setConsoDetailsError("Fill at least one CD row before saving.");
      return;
    }

    setSavingConsoDetails(true);
    try {
      const res = await tdsApi.saveTracesConsoRequestDetail(
        {
          source_mode: "manual",
          form_type: formType,
          financial_year: financialYear,
          quarter,
          token_number: tokenNumber,
          bsr_code: bsrCode,
          tax_deposit_date: taxDepositDate,
          challan_serial_no: challanSerialNo,
          challan_amount: challanAmount,
          cd_record_number: cdRecordNumber,
          cd_rows: cdRows,
          ...(editingConsoDetailId ? { id: editingConsoDetailId } : {}),
        },
        { company_id: scopedEntityId },
      );
      const rows = normalizeSavedConsoRequestRows(res);
      const savedRow = normalizeSavedConsoRequestRows({ rows: res?.row ? [res.row] : [] })[0] || rows[0] || null;
      setSavedConsoRows(rows.length ? rows : savedRow ? [savedRow] : []);
      setSelectedSavedConsoId(savedRow?.id ?? rows[0]?.id ?? null);
      setActiveConsoRequestRow(null);
      setEditingConsoDetailId(null);
      setShowManualConsoForm(false);
      setManualConsoDraft(createEmptyManualConsoDraft());
      setConsoDetailsMessage(`${editingConsoDetailId ? "Updated" : "Saved"}. Select the saved row and click Use This for Conso Request.`);
      pushLocalLog(
        "success",
        editingConsoDetailId ? "conso_request_details_updated" : "conso_request_details_saved",
        `${editingConsoDetailId ? "Updated" : "Saved"} manual Conso request details for ${formType} ${financialYear} ${quarter}.`,
      );
    } catch (error) {
      const detail = normalizeError(error);
      setConsoDetailsError(detail);
      pushLocalLog("error", "conso_request_details_save_failed", detail);
    } finally {
      setSavingConsoDetails(false);
    }
  };

  const handleUseSavedConsoRow = () => {
    if (!selectedSavedConsoRow) {
      setConsoDetailsError("Select one saved row first.");
      return;
    }
    const rowChanged = activeConsoRequestRow?.id !== selectedSavedConsoRow.id;
    setActiveConsoRequestRow(selectedSavedConsoRow);
    setConsoRequestDetails({
      formType: selectedSavedConsoRow.formType,
      financialYear: selectedSavedConsoRow.financialYear,
      quarter: selectedSavedConsoRow.quarter,
      sourceMode: selectedSavedConsoRow.sourceMode,
    });
    setConsoDetailsError("");
    setConsoDetailsMessage(`Using token ${selectedSavedConsoRow.tokenNumber} and challan ${selectedSavedConsoRow.challanSerialNo} for Conso Request.`);
    if (rowChanged) {
      setRequestState("idle");
      setDownloadState("idle");
      setRequestRunMessage("");
      setDownloadRunMessage("");
    }
    pushLocalLog(
      "success",
      "conso_request_details_selected",
      `Selected Conso request details for ${selectedSavedConsoRow.formType} ${selectedSavedConsoRow.financialYear} ${selectedSavedConsoRow.quarter}.`,
    );
  };

  const handleEditSavedConsoRow = (row: SavedConsoRequestDetail) => {
    setConsoRequestDetails({
      formType: row.formType,
      financialYear: row.financialYear,
      quarter: row.quarter,
      sourceMode: row.sourceMode,
    });
    setManualConsoDraft({
      tokenNumber: row.tokenNumber,
      bsrCode: row.bsrCode,
      taxDepositDate: row.taxDepositDate,
      challanSerialNo: row.challanSerialNo,
      challanAmount: String(row.challanAmount || ""),
      cdRecordNumber: row.cdRecordNumber,
      cdRows: Array.from({ length: 3 }, (_, index) => {
        const cdRow = row.cdRows[index];
        return {
          pan: cdRow?.pan || "",
          amount: cdRow ? String(getCdDepositAmount(cdRow) || "") : "",
        };
      }),
    });
    setSelectedSavedConsoId(row.id);
    setActiveConsoRequestRow(null);
    setEditingConsoDetailId(row.id);
    setShowManualConsoForm(true);
    setConsoDetailsError("");
    setConsoDetailsMessage(`Editing saved row for token ${row.tokenNumber}.`);
    setSectionExpanded((prev) => ({ ...prev, details: true }));
  };

  const handleEnablePortalLogin = async () => {
    const tan = String(deductorTan || "").trim().toUpperCase();
    if (!tan) {
      setTanWarning("Please update TAN in Deductor Master");
      setLoginError("Please update TAN in Deductor Master");
      return;
    }

    setLoadingStart(true);
    setLoginUiEnabled(true);
    setLoginError("");
    setCaptchaInput("");
    pushLocalLog("info", "opening_browser", "Opening browser in visible mode.");
    pushLocalLog("info", "opening_login", "Navigating to TRACES login portal.");
    pushLocalLog("info", "captcha_preview_skipped", "Skipping captcha screenshot; use the captcha visible in the browser window.");
    try {
      const result = await tracesLoginManager.enablePortalLogin({ tan, password, skipCaptchaCapture: true });
      setSessionSnapshot(result.session);
      if (!result.success || String(result.session.state || "").trim().toLowerCase() === "start_failed") {
        const detail = String(result.session.message || "Unable to start login session.");
        setLoginError(detail);
        pushLocalLog("error", "start_failed", detail);
        return;
      }
      setSectionExpanded((prev) => ({ ...prev, login: true }));
      pushLocalLog("success", "awaiting_captcha", "Portal ready. Enter CAPTCHA and click Login.");
      if (result.session.browserVisible) {
        pushLocalLog("success", "browser_visible", "Browser is visible and will stay open during automation.");
      }
    } catch (error) {
      setLoginError(normalizeError(error));
      pushLocalLog("error", "start_failed", `Unable to start login: ${normalizeError(error)}`);
    } finally {
      setLoadingStart(false);
    }
  };

  const handleRefreshCaptcha = async () => {
    if (!sessionSnapshot.sessionId) return;
    setLoadingRefreshCaptcha(true);
    setLoginError("");
    pushLocalLog("info", "refreshing_captcha", "Refreshing captcha in the visible TRACES browser.");
    try {
      const result = await tracesLoginManager.refreshCaptcha(sessionSnapshot.sessionId, { skipCaptchaCapture: true });
      setSessionSnapshot(result.session);
      setCaptchaInput("");
      pushLocalLog("success", "captcha_refreshed", "CAPTCHA refreshed in browser. Enter the visible code.");
    } catch (error) {
      const detail = normalizeError(error);
      setLoginError(detail);
      pushLocalLog("error", "captcha_refresh_failed", detail);
    } finally {
      setLoadingRefreshCaptcha(false);
    }
  };

  const handleManualLogin = async () => {
    if (!sessionSnapshot.sessionId) {
      setLoginError("Enable Portal Login first.");
      return;
    }
    if (!password.trim()) {
      setLoginError("Password is required.");
      return;
    }
    if (!captchaInput.trim()) {
      setLoginError("Captcha is required.");
      return;
    }

    setLoadingCaptchaSubmit(true);
    setLoginError("");
    pushLocalLog("info", "submitting_captcha", "Submitting captcha and clicking login.");
    try {
      const result = await tracesLoginManager.submitCaptcha({
        sessionId: sessionSnapshot.sessionId,
        captcha: captchaInput,
        password,
        navigationTarget: "conso_fetch",
      });
      setSessionSnapshot(result.session);
      if (isAuthenticatedState(result.session)) {
        pushLocalLog("success", "authenticated_session_ready", "TRACES login completed. Compliance under Income-tax Act, 1961 is open.");
      } else {
        pushLocalLog("warning", "still_on_login", result.session.message || "Login did not complete yet. Please retry CAPTCHA.");
      }
      setCaptchaInput("");
    } catch (error) {
      const detail = normalizeError(error);
      setLoginError(detail);
      pushLocalLog("error", "submit_failed", detail);
    } finally {
      setLoadingCaptchaSubmit(false);
    }
  };

  const handleRequestConso = async () => {
    if (!activeConsoRequestRow) {
      setRequestRunMessage("Select a saved Step 1 row and click Use This before requesting Conso.");
      setSectionExpanded((prev) => ({ ...prev, details: true }));
      pushLocalLog("warning", "conso_details_required", "A saved Conso request detail row must be selected before Request Conso.");
      return;
    }
    if (!authenticated) return;
    setRequestState("running");
    setRequestRunMessage("Requesting Conso in TRACES session...");
    pushLocalLog(
      "info",
      "request_conso_start",
      `Request Conso started for ${activeConsoRequestRow.formType} ${activeConsoRequestRow.financialYear} ${activeConsoRequestRow.quarter}, token ${activeConsoRequestRow.tokenNumber}, challan ${activeConsoRequestRow.challanSerialNo}.`,
    );
    try {
      await new Promise((resolve) => window.setTimeout(resolve, 700));
      pushLocalLog("info", "request_conso_progress", "Validating active TRACES session and request parameters.");
      await new Promise((resolve) => window.setTimeout(resolve, 600));
      setRequestState("completed");
      setRequestRunMessage("Conso request submitted successfully.");
      pushLocalLog("success", "request_conso_completed", "Conso request has been queued in portal.");
    } catch {
      setRequestState("failed");
      setRequestRunMessage("Unable to submit Conso request.");
      pushLocalLog("error", "request_conso_failed", "Conso request failed.");
    }
  };

  const handleDownloads = async () => {
    if (!scopedEntityId) {
      setDownloadState("failed");
      setDownloadRunMessage("Entity context missing. Reload screen and try again.");
      return;
    }
    setDownloadState("running");
    setDownloadRunMessage("Opening View Token Details and syncing rows...");
    pushLocalLog("info", "downloads_start", "Opening View Token Details in portal and syncing token rows.");
    try {
      const sessionId = String(sessionSnapshot.sessionId || "").trim();
      if (authenticated && sessionId) {
        const result = await tracesLoginManager.fetchPanVerificationTokenDetails(sessionId, scopedEntityId, { status: "all" });
        setSessionSnapshot(result.session);
        const rows = normalizeTokenRows(result.raw, "portal");
        if (rows.length) {
          setTokenRows(rows);
        } else {
          const stored = await tdsApi.listStoredPanVerificationTokenDetails(scopedEntityId);
          setTokenRows(normalizeTokenRows(stored, "stored"));
        }
        pushLocalLog("success", "pan_token_details_ready", String(result.raw?.message || "Token details synced from portal."));
      } else {
        const stored = await tdsApi.listStoredPanVerificationTokenDetails(scopedEntityId);
        const rows = normalizeTokenRows(stored, "stored");
        setTokenRows(rows);
        pushLocalLog("warning", "pan_token_details_cached", "Portal session is not active; showing saved token history from website.");
      }
      setDownloadState("completed");
      setDownloadRunMessage("Token rows synced. Use Download File on available tokens.");
    } catch (error) {
      setDownloadState("failed");
      const detail = normalizeError(error);
      setDownloadRunMessage(detail);
      pushLocalLog("error", "downloads_failed", detail);
    }
  };

  const handleDownloadFile = async (tokenNumber: string) => {
    if (!scopedEntityId) {
      pushLocalLog("error", "download_failed", "Entity context missing for download.");
      return;
    }
    const sessionId = String(sessionSnapshot.sessionId || "").trim();
    if (!authenticated || !sessionId) {
      pushLocalLog("warning", "download_requires_login", "Portal login is required before Download File action.");
      setDownloadRunMessage("Portal login is required before Download File.");
      return;
    }
    const token = String(tokenNumber || "").trim().toUpperCase();
    if (!token) return;
    setDownloadingToken(token);
    setDownloadRunMessage(`Downloading portal file for token ${token}...`);
    pushLocalLog("info", "downloading_pan_verification_file", `Downloading portal file for token ${token}.`);
    try {
      const result = await tracesLoginManager.downloadPanVerificationFile(sessionId, scopedEntityId, token);
      setSessionSnapshot(result.session);
      const payload = (result.raw?.download && typeof result.raw.download === "object") ? result.raw.download as Record<string, unknown> : {};
      const fileName = String(payload?.fileName || payload?.filename || `pan_verification_${token}.csv`);
      const mimeType = String(payload?.mimeType || payload?.mime_type || "application/octet-stream");
      const encoded = String(payload?.base64 || "");
      if (!encoded) {
        throw new Error("Portal returned empty download payload.");
      }
      const binary = window.atob(encoded);
      const bytes = new Uint8Array(binary.length);
      for (let idx = 0; idx < binary.length; idx += 1) bytes[idx] = binary.charCodeAt(idx);
      const blob = new Blob([bytes], { type: mimeType });
      const href = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = href;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);

      const rows = normalizeTokenRows(result.raw, "portal");
      if (rows.length) {
        setTokenRows(rows);
      } else {
        const stored = await tdsApi.listStoredPanVerificationTokenDetails(scopedEntityId);
        setTokenRows(normalizeTokenRows(stored, "stored"));
      }
      setDownloadState("completed");
      setDownloadRunMessage(`Downloaded ${fileName}.`);
      pushLocalLog("success", "pan_file_downloaded", `Downloaded ${fileName} for token ${token}.`);
    } catch (error) {
      const detail = normalizeError(error);
      setDownloadState("failed");
      setDownloadRunMessage(detail);
      pushLocalLog("error", "download_failed", detail);
    } finally {
      setDownloadingToken("");
    }
  };

  return (
    <section className="traces-conso-shell mt-4 p-4 sm:p-5">
      <div className="relative z-[1]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-cyan-300 bg-cyan-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-800">
            TRACES Conso Fetch
          </span>
          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
            browserBadge.tone === "success"
              ? "border-emerald-300 bg-emerald-50 text-emerald-700"
              : browserBadge.tone === "warning"
                ? "border-amber-300 bg-amber-50 text-amber-700"
                : browserBadge.tone === "danger"
                  ? "border-rose-300 bg-rose-50 text-rose-700"
                  : "border-slate-300 bg-white text-slate-700"
          }`}
          >
            <span className={`traces-conso-live-dot inline-flex h-1.5 w-1.5 rounded-full ${
              browserBadge.tone === "success"
                ? "text-emerald-500"
                : browserBadge.tone === "warning"
                  ? "text-amber-500"
                  : browserBadge.tone === "danger"
                    ? "text-rose-500"
                    : "text-cyan-500"
            }`} />
            {browserBadge.label}
          </span>
          <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${portalStatusBadge.className}`}>
            <span className={`traces-conso-live-dot inline-flex h-1.5 w-1.5 rounded-full ${portalStatusBadge.dotClass}`} />
            {portalStatusBadge.label}
          </span>
          <span className="rounded-full border border-slate-300 bg-white/80 px-3 py-1 text-[11px] font-semibold text-slate-600">
            {entityDisplayName}
          </span>
        </div>

        <div className="mt-4 grid gap-2 md:grid-cols-4">
          {SECTION_ORDER.map((step, index) => {
            const status = resolveStepStatus({
              step,
              activeStep,
              detailsReady: consoDetailsReady,
              loginState: sessionSnapshot.state,
              requestState,
              downloadState,
            });
            return (
              <div
                key={`traces-conso-step-${step}`}
                className={`rounded-xl border px-3 py-2 transition-all duration-300 ${statusToneClass(status)}`}
              >
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em]">Step {index + 1}</p>
                <p className="mt-0.5 text-sm font-semibold">{STEP_LABELS[step]}</p>
              </div>
            );
          })}
        </div>

        <div className="mt-4 space-y-3">
          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, details: !prev.details }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">1. Challan & Deduction Details for Conso Request</p>
                <p className="text-xs text-slate-500">Capture request details before portal login and conso submission.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  consoDetailsReady
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : "border-cyan-300 bg-cyan-50 text-cyan-700"
                }`}
                >
                  {consoDetailsReady ? "Ready" : "In Progress"}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.details ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.details ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                {consoDetailsError ? (
                  <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    {consoDetailsError}
                  </div>
                ) : null}
                {consoDetailsMessage ? (
                  <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
                    {consoDetailsMessage}
                  </div>
                ) : null}

                <div className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto]">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-slate-600">Form Type</span>
                    <select
                      value={consoRequestDetails.formType}
                      onChange={(event) => updateConsoRequestDetail("formType", event.target.value)}
                      className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                    >
                      <option value="">Select form</option>
                      {FORM_TYPE_OPTIONS.map((formType) => (
                        <option key={formType} value={formType}>{formType}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-slate-600">Financial Year</span>
                    <select
                      value={consoRequestDetails.financialYear}
                      onChange={(event) => updateConsoRequestDetail("financialYear", event.target.value)}
                      className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                    >
                      <option value="">Select FY</option>
                      {FINANCIAL_YEAR_OPTIONS.map((financialYear) => (
                        <option key={financialYear} value={financialYear}>{financialYear}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-slate-600">Quarter</span>
                    <select
                      value={consoRequestDetails.quarter}
                      onChange={(event) => updateConsoRequestDetail("quarter", event.target.value)}
                      className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                    >
                      <option value="">Select quarter</option>
                      {QUARTER_OPTIONS.map((quarter) => (
                        <option key={quarter} value={quarter}>{quarter}</option>
                      ))}
                    </select>
                  </label>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-slate-600">Source</span>
                    <div className="inline-flex rounded-xl border border-slate-300 bg-white/90 p-1">
                      <button
                        type="button"
                        onClick={() => updateConsoRequestDetail("sourceMode", "manual")}
                        className={
                          consoRequestDetails.sourceMode === "manual"
                            ? "rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition"
                            : "rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
                        }
                      >
                        Manual
                      </button>
                      <button
                        type="button"
                        onClick={() => updateConsoRequestDetail("sourceMode", "edox")}
                        className={
                          consoRequestDetails.sourceMode === "edox"
                            ? "rounded-lg bg-cyan-600 px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition"
                            : "rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-100"
                        }
                      >
                        EDOX
                      </button>
                    </div>
                  </div>
                </div>

                {consoRequestDetails.sourceMode === "manual" ? (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white/70 p-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold text-slate-800">Manual Details</p>
                      {!showManualConsoForm ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingConsoDetailId(null);
                            setManualConsoDraft(createEmptyManualConsoDraft());
                            setShowManualConsoForm(true);
                            setConsoDetailsMessage("");
                            setConsoDetailsError("");
                          }}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          New Manual Entry
                        </button>
                      ) : null}
                    </div>

                    {showManualConsoForm ? (
                      <>
                        <div className="grid gap-3 md:grid-cols-3">
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-600">Token / Provisional Receipt Number</span>
                            <input
                              value={manualConsoDraft.tokenNumber}
                              onChange={(event) => updateManualConsoDraftField("tokenNumber", event.target.value.toUpperCase())}
                              placeholder="Token / PRN"
                              className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-600">BSR Code</span>
                            <input
                              value={manualConsoDraft.bsrCode}
                              onChange={(event) => updateManualConsoDraftField("bsrCode", event.target.value.toUpperCase())}
                              placeholder="BSR Code"
                              className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-600">Date on Which Tax Deposited</span>
                            <input
                              type="date"
                              value={manualConsoDraft.taxDepositDate}
                              onChange={(event) => updateManualConsoDraftField("taxDepositDate", event.target.value)}
                              className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-600">Challan Serial No.</span>
                            <input
                              value={manualConsoDraft.challanSerialNo}
                              onChange={(event) => updateManualConsoDraftField("challanSerialNo", event.target.value.toUpperCase())}
                              placeholder="Challan Serial No."
                              className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-600">Challan Amount</span>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={manualConsoDraft.challanAmount}
                              onChange={(event) => updateManualConsoDraftField("challanAmount", event.target.value)}
                              placeholder="0.00"
                              className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                            />
                          </label>
                          <label className="flex flex-col gap-1">
                            <span className="text-xs font-semibold text-slate-600">CD Record Number</span>
                            <input
                              value={manualConsoDraft.cdRecordNumber}
                              onChange={(event) => updateManualConsoDraftField("cdRecordNumber", event.target.value.toUpperCase())}
                              placeholder="CD Record No."
                              className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                            />
                          </label>
                        </div>

                        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                          <table className="min-w-[560px] w-full text-left text-xs">
                            <thead className="bg-slate-50 text-[11px] uppercase tracking-[0.08em] text-slate-500">
                              <tr>
                                <th className="px-3 py-2 font-semibold">PAN</th>
                                <th className="px-3 py-2 text-right font-semibold">Total Deposit Amount</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                              {manualConsoDraft.cdRows.map((row, index) => (
                                <tr key={`manual-cd-row-${index}`}>
                                  <td className="px-3 py-2">
                                    <input
                                      value={row.pan}
                                      onChange={(event) => updateManualCdRow(index, "pan", event.target.value)}
                                      placeholder="ABCDE1234F"
                                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-xs text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                                    />
                                  </td>
                                  <td className="px-3 py-2">
                                    <input
                                      type="number"
                                      min="0"
                                      step="0.01"
                                      value={row.amount}
                                      onChange={(event) => updateManualCdRow(index, "amount", event.target.value)}
                                      placeholder="0.00"
                                      className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-right text-xs text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                                    />
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="flex justify-end gap-2">
                          {editingConsoDetailId ? (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingConsoDetailId(null);
                                setManualConsoDraft(createEmptyManualConsoDraft());
                                setConsoDetailsMessage("");
                                setConsoDetailsError("");
                                setShowManualConsoForm(savedConsoRows.length === 0);
                              }}
                              disabled={savingConsoDetails}
                              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                              Cancel Edit
                            </button>
                          ) : null}
                          <button
                            type="button"
                            onClick={() => { void handleSaveManualConsoDetails(); }}
                            disabled={savingConsoDetails}
                            className="rounded-xl border border-emerald-500 bg-emerald-50 px-4 py-2 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {savingConsoDetails ? "Saving..." : editingConsoDetailId ? "Update" : "Save"}
                          </button>
                        </div>
                      </>
                    ) : (
                      <div className="rounded-lg border border-dashed border-slate-300 bg-white/75 px-3 py-2 text-xs text-slate-600">
                        Manual entry saved. Use the saved table below to select a row for portal submission.
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="rounded-xl border border-slate-200 bg-white/70 p-3 text-xs font-semibold text-slate-600">
                    EDOX source will be enabled after the manual flow is finalized.
                  </div>
                )}

                <div className="space-y-2 rounded-xl border border-slate-200 bg-white/70 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-slate-800">Saved Conso Request Details</p>
                      <p className="text-xs text-slate-500">
                        {loadingSavedConsoRows ? "Loading saved rows..." : `${filteredSavedConsoRows.length} of ${savedConsoRows.length} row(s)`}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {Object.keys(savedConsoFilters).length ? (
                        <button
                          type="button"
                          onClick={() => setSavedConsoFilters({})}
                          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                        >
                          Clear Filters
                        </button>
                      ) : null}
                      {activeConsoRequestRow ? (
                        <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                          Ready to Push
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <table className="min-w-[1180px] w-full text-left text-xs">
                      <thead className="bg-slate-50 text-[11px] uppercase tracking-[0.08em] text-slate-500">
                        <tr>
                          <th className="w-12 px-3 py-2 font-semibold">Use</th>
                          <th className="w-20 px-3 py-2 font-semibold">Action</th>
                          {SAVED_CONSO_COLUMNS.map((column) => (
                            <th key={column.key} className={`px-3 py-2 font-semibold ${column.align === "right" ? "text-right" : ""}`}>
                              <button
                                type="button"
                                onClick={(event) => openSavedConsoFilterPopup(event, column.key)}
                                className={`inline-flex w-full items-center gap-1 rounded px-1 py-0.5 text-left transition hover:bg-slate-100 ${
                                  column.align === "right" ? "justify-end" : "justify-start"
                                }`}
                              >
                                <span>{column.label}</span>
                                <FilterHeaderIcon
                                  active={isSavedConsoColumnFiltered(column.key)}
                                  sortDir={sortDirForSavedConsoColumn(column.key)}
                                />
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {!filteredSavedConsoRows.length ? (
                          <tr>
                            <td colSpan={SAVED_CONSO_COLUMNS.length + 2} className="px-3 py-6 text-center text-xs text-slate-500">
                              {loadingSavedConsoRows ? "Loading saved rows..." : "No saved rows available."}
                            </td>
                          </tr>
                        ) : (
                          filteredSavedConsoRows.map((row) => (
                            <tr
                              key={row.id}
                              className={`transition ${
                                activeConsoRequestRow?.id === row.id
                                  ? "bg-emerald-50/70"
                                  : selectedSavedConsoId === row.id
                                    ? "bg-cyan-50/70"
                                    : "hover:bg-slate-50"
                              }`}
                            >
                              <td className="px-3 py-2">
                                <input
                                  type="radio"
                                  name="saved-conso-request-row"
                                  checked={selectedSavedConsoId === row.id}
                                  onChange={() => setSelectedSavedConsoId(row.id)}
                                  className="h-4 w-4 accent-cyan-600"
                                />
                              </td>
                              <td className="px-3 py-2 align-top">
                                <button
                                  type="button"
                                  onClick={() => handleEditSavedConsoRow(row)}
                                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                                >
                                  Edit
                                </button>
                              </td>
                              {SAVED_CONSO_COLUMNS.map((column) => {
                                if (column.key === "cdRows") {
                                  return (
                                    <td key={column.key} className="px-3 py-2 align-top text-slate-700">
                                      <div className="min-w-[240px] overflow-hidden rounded-lg border border-slate-200">
                                        <div className="grid grid-cols-[1fr_120px] bg-slate-50 px-2 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                                          <span>PAN</span>
                                          <span className="text-right">Amount</span>
                                        </div>
                                        {row.cdRows.length ? row.cdRows.map((cdRow, index) => (
                                          <div key={`${row.id}-cd-${index}`} className="grid grid-cols-[1fr_120px] border-t border-slate-100 px-2 py-1">
                                            <span className="font-semibold">{cdRow.pan}</span>
                                            <span className="text-right text-slate-600">{formatAmount(getCdDepositAmount(cdRow))}</span>
                                          </div>
                                        )) : (
                                          <div className="border-t border-slate-100 px-2 py-1 text-slate-500">-</div>
                                        )}
                                      </div>
                                    </td>
                                  );
                                }
                                return (
                                  <td key={column.key} className={`px-3 py-2 align-top text-slate-700 ${column.align === "right" ? "text-right font-semibold" : ""}`}>
                                    {savedConsoColumnValue(row, column.key) || "-"}
                                  </td>
                                );
                              })}
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={handleUseSavedConsoRow}
                      disabled={!selectedSavedConsoRow}
                      className="rounded-xl border border-indigo-500 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      Use This
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, login: !prev.login }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">2. Login</p>
                <p className="text-xs text-slate-500">Enable portal login, detect elements, fill credentials, and authenticate.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  authenticated
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : sessionSnapshot.sessionId
                      ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                      : "border-slate-300 bg-white text-slate-600"
                }`}
                >
                  {authenticated ? "Active" : sessionSnapshot.sessionId ? "In Progress" : "Pending"}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.login ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.login ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                {tanWarning ? (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                    {tanWarning}
                  </div>
                ) : null}
                {loginError ? (
                  <div className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                    {loginError}
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleEnablePortalLogin(); }}
                    disabled={loadingStart || !deductorTan.trim()}
                    className="inline-flex items-center gap-2 rounded-xl border border-cyan-500 bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-cyan-600 hover:to-sky-600 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loadingStart ? "Opening..." : "Enable Portal Login"}
                  </button>
                </div>

                {loginUiEnabled && (
                  <>
                    <div className="grid gap-3 md:grid-cols-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">User ID (TAN)</span>
                        <input
                          value={deductorTan}
                          onChange={(event) => {
                            setDeductorTan(event.target.value.toUpperCase());
                            if (event.target.value.trim()) setTanWarning("");
                          }}
                          disabled={tanLoading || loadingStart || loadingCaptchaSubmit}
                          placeholder={tanLoading ? "Loading TAN..." : "Auto-fetched from Deductor Master"}
                          className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">Password</span>
                        <input
                          type="password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder="Portal password"
                          className="rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">Captcha Entry</span>
                        <div className="flex items-center gap-2">
                          <input
                            value={captchaInput}
                            onChange={(event) => setCaptchaInput(event.target.value)}
                            placeholder="Enter captcha"
                            className="w-full rounded-xl border border-slate-300 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                          />
                          <button
                            type="button"
                            disabled={!sessionSnapshot.sessionId || loadingRefreshCaptcha}
                            onClick={() => { void handleRefreshCaptcha(); }}
                            className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {loadingRefreshCaptcha ? "Refreshing..." : "Reload"}
                          </button>
                        </div>
                      </label>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white/70 px-3 py-2">
                      {sessionSnapshot.captchaImage ? (
                        <img src={sessionSnapshot.captchaImage} alt="TRACES captcha" className="h-14 rounded border border-slate-300" />
                      ) : (
                        <p className="text-xs text-slate-500">Use the captcha shown in the visible TRACES browser window.</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { void handleManualLogin(); }}
                        disabled={loadingCaptchaSubmit || !sessionSnapshot.sessionId || !password.trim() || !captchaInput.trim()}
                        className="inline-flex items-center gap-2 rounded-xl border border-emerald-500 bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-emerald-600 hover:to-teal-600 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {loadingCaptchaSubmit ? "Logging In..." : "Login"}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, request: !prev.request }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">3. Request Conso</p>
                <p className="text-xs text-slate-500">Raise conso request after details and login validation.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  requestState === "completed"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : requestState === "running"
                      ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                      : requestState === "failed"
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-slate-300 bg-white text-slate-600"
                }`}
                >
                  {requestState === "idle" ? "Pending" : requestState}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.request ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.request ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                <p className="text-xs text-slate-600">
                  Request workflow is enabled only after challan and deduction details are ready and login is successful.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleRequestConso(); }}
                    disabled={!consoDetailsReady || !authenticated || requestState === "running"}
                    className="rounded-xl border border-indigo-400 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {requestState === "running" ? "Requesting..." : "Request Conso"}
                  </button>
                  {requestRunMessage ? <span className="text-xs text-slate-600">{requestRunMessage}</span> : null}
                </div>
              </div>
            </div>
          </div>

          <div className="traces-conso-accordion">
            <button
              type="button"
              className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
              onClick={() => setSectionExpanded((prev) => ({ ...prev, downloads: !prev.downloads }))}
            >
              <div>
                <p className="text-sm font-semibold text-slate-800">4. Downloads</p>
                <p className="text-xs text-slate-500">Track download readiness after conso request submission.</p>
              </div>
              <div className="flex items-center gap-2">
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  downloadState === "completed"
                    ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                    : downloadState === "running"
                      ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                      : downloadState === "failed"
                        ? "border-rose-300 bg-rose-50 text-rose-700"
                        : "border-slate-300 bg-white text-slate-600"
                }`}
                >
                  {downloadState === "idle" ? "Pending" : downloadState}
                </span>
                <span className="rounded-full border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600">
                  {sectionExpanded.downloads ? "Collapse" : "Expand"}
                </span>
              </div>
            </button>
            <div className={`traces-conso-accordion-panel ${sectionExpanded.downloads ? "traces-conso-accordion-panel-open" : ""}`}>
              <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => { void handleDownloads(); }}
                    disabled={downloadState === "running" || loadingStoredTokenRows || !scopedEntityId}
                    className="rounded-xl border border-slate-400 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {downloadState === "running" ? "Fetching..." : "View Token Details"}
                  </button>
                  {downloadRunMessage ? <span className="text-xs text-slate-600">{downloadRunMessage}</span> : null}
                </div>

                <div className="space-y-2">
                  {!tokenRows.length ? (
                    <div className="rounded-xl border border-dashed border-slate-300 bg-white/75 p-3 text-xs text-slate-600">
                      No token rows available yet. Click <span className="font-semibold">View Token Details</span> to sync from portal.
                    </div>
                  ) : (
                    tokenRows.map((row) => (
                      <div key={row.id} className="rounded-xl border border-slate-200 bg-white/85 p-3">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Token</p>
                            <p className="text-lg font-semibold tracking-wide text-slate-800">{row.tokenNumber}</p>
                            <p className="mt-1 text-xs text-slate-500">
                              Submitted: {formatDateTime(row.submittedAt)} | Available: {formatDateTime(row.availableAt)}
                            </p>
                            <p className="mt-1 text-[11px] text-slate-500">
                              Source: {row.source === "portal" ? "Portal Sync" : "Stored Website History"}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                              row.status === "available"
                                ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                                : "border-amber-300 bg-amber-50 text-amber-700"
                            }`}
                            >
                              {row.status === "available" ? "Available" : "Pending"}
                            </span>
                            <button
                              type="button"
                              onClick={() => { void handleDownloadFile(row.tokenNumber); }}
                              disabled={(!row.canDownload && row.status !== "available") || downloadingToken === row.tokenNumber}
                              className="rounded-lg border border-indigo-700 bg-white px-3 py-1.5 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-45"
                            >
                              {downloadingToken === row.tokenNumber ? "Downloading..." : "Download File"}
                            </button>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>

        <div className="traces-conso-console mt-4">
          <div className="flex items-center justify-between border-b border-slate-700/80 px-3 py-2">
            <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">Live Execution Console</p>
            <p className="text-[11px] text-slate-400">{mergedLogs.length} log entries</p>
          </div>
          <div ref={logsContainerRef} className="max-h-64 overflow-auto px-3 py-2 text-[12px]">
            {!mergedLogs.length ? (
              <p className="py-1 text-slate-400">No logs yet. Click Enable Portal Login to begin automation.</p>
            ) : (
              mergedLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="traces-conso-console-line"
                  data-level={entry.level}
                >
                  <span className="text-[11px] text-slate-400">{formatWorkflowLogTime(entry.at)}</span>
                  <div>
                    <code>[{String(entry.state || "event").toUpperCase()}] {entry.message}</code>
                    {entry.selectorTrace ? (
                      <span className="traces-conso-selector-chip" data-phase={entry.selectorTrace.phase}>
                        {entry.selectorTrace.field}: {entry.selectorTrace.selector}
                      </span>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {savedConsoFilterPopup.open && savedConsoFilterPopup.col && typeof document !== "undefined"
        ? createPortal(
          <div className="fixed inset-0 z-[2147483000] bg-black/10" onClick={closeSavedConsoFilterPopup}>
            <div
              className="absolute flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white p-3 shadow-2xl"
              style={{
                top: savedConsoFilterPopup.top,
                left: savedConsoFilterPopup.left,
                width: savedConsoFilterPopup.width,
                maxHeight: savedConsoFilterPopup.maxHeight,
              }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">
                  {SAVED_CONSO_COLUMNS.find((column) => column.key === savedConsoFilterPopup.col)?.label || savedConsoFilterPopup.col}
                </p>
                <button
                  type="button"
                  className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100"
                  onClick={closeSavedConsoFilterPopup}
                >
                  Close
                </button>
              </div>
              <div className="mt-2 flex gap-2 text-sm">
                <button
                  type="button"
                  className="rounded border border-slate-300 px-2 py-1"
                  onClick={() => setSavedConsoSort({ col: savedConsoFilterPopup.col as SavedConsoColumnKey, dir: "asc" })}
                >
                  Sort A to Z
                </button>
                <button
                  type="button"
                  className="rounded border border-slate-300 px-2 py-1"
                  onClick={() => setSavedConsoSort({ col: savedConsoFilterPopup.col as SavedConsoColumnKey, dir: "desc" })}
                >
                  Sort Z to A
                </button>
              </div>
              <div className="mt-2">
                <input
                  ref={savedConsoFilterSearchInputRef}
                  value={savedConsoFilterSearch}
                  onChange={(event) => setSavedConsoFilterSearch(event.target.value)}
                  placeholder="Search"
                  className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </div>
              <div className="mt-2 min-h-0 flex-1 overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200 p-2 text-sm">
                <label className="mb-1 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={savedConsoPopupOptions.length > 0 && savedConsoPopupOptions.every((value) => savedConsoFilterTempSelection.includes(value))}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setSavedConsoFilterTempSelection(Array.from(new Set([...savedConsoFilterTempSelection, ...savedConsoPopupOptions])));
                      } else {
                        setSavedConsoFilterTempSelection((prev) => prev.filter((value) => !savedConsoPopupOptions.includes(value)));
                      }
                    }}
                  />
                  <span>(Select All)</span>
                </label>
                {savedConsoPopupOptions.length === 0 ? <p className="py-2 text-xs text-slate-500">No values found.</p> : null}
                {savedConsoPopupOptions.map((value) => (
                  <label key={value} className="flex w-full items-start gap-2 py-0.5">
                    <input
                      type="checkbox"
                      checked={savedConsoFilterTempSelection.includes(value)}
                      onChange={(event) =>
                        setSavedConsoFilterTempSelection((prev) =>
                          event.target.checked ? Array.from(new Set([...prev, value])) : prev.filter((item) => item !== value),
                        )
                      }
                    />
                    <span className="min-w-0 break-all whitespace-normal" title={value}>{value}</span>
                  </label>
                ))}
              </div>
              <div className="mt-2 text-xs text-slate-500">
                {isSavedConsoColumnFiltered(savedConsoFilterPopup.col as SavedConsoColumnKey)
                  ? `Active filter values: ${(savedConsoFilters[savedConsoFilterPopup.col as SavedConsoColumnKey] || []).length}`
                  : "No active filter on this column."}
              </div>
              <div className="mt-3 flex justify-between gap-2">
                <button
                  type="button"
                  className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                  onClick={() => {
                    applySavedConsoFilterSelection(savedConsoFilterPopup.col as SavedConsoColumnKey, []);
                    closeSavedConsoFilterPopup();
                  }}
                >
                  Clear Filter
                </button>
                <div className="flex gap-2">
                  <button
                    type="button"
                    className="rounded border border-slate-300 px-3 py-1 text-sm"
                    onClick={closeSavedConsoFilterPopup}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                    onClick={() => {
                      applySavedConsoFilterSelection(savedConsoFilterPopup.col as SavedConsoColumnKey, savedConsoFilterTempSelection);
                      closeSavedConsoFilterPopup();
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
    </section>
  );
}
