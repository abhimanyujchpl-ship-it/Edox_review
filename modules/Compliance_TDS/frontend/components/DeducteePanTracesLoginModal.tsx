import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { tdsApi } from "../lib/api";
import "./DeducteePanTracesLoginModal.css";

type PanUploadRow = {
  pan: string;
  name?: string;
  person_status?: string;
};

type TracesEvent = {
  at?: string;
  state?: string;
  message?: string;
  url?: string;
};

type TracesSessionSnapshot = {
  sessionId: string;
  state: string;
  message: string;
  currentUrl: string;
  updatedAt: string;
  captchaImage: string;
  authenticated: boolean;
  browserVisible: boolean;
  serviceBuild: string;
  events: TracesEvent[];
};

type DownloadStatus = "pending" | "available";
type DownloadRecord = {
  id: string;
  tokenNumber: string;
  status: DownloadStatus;
  submittedAt: string;
  availableAt: string;
  lastUpdatedAt: string;
  canDownload: boolean;
  hasStoredFile: boolean;
  storedFileName: string;
  storedFileFetchedAt: string;
  source: "portal" | "local";
};

type DownloadFilters = {
  status: "pending" | "available" | "all";
  fromDate: string;
  toDate: string;
  tokenNumber: string;
};

const DEFAULT_DOWNLOAD_FILTERS: DownloadFilters = {
  status: "all",
  fromDate: "",
  toDate: "",
  tokenNumber: "",
};

type PanValidityStatus = "validated" | "invalid" | "pending";

type PanValidationUpdate = {
  pan: string;
  panValidityStatus: PanValidityStatus;
  validationDate: string;
  portalStatus: string;
  tokenNumber: string;
  lastUpdatedAt?: string;
};

type ConsolidatedPanStatusRow = {
  pan: string;
  nameAsPerPan: string;
  portalStatus: string;
  panValidityStatus: PanValidityStatus;
  validationDate: string;
  aadhaarPanLinkingDate: string;
  lastUpdatedAt: string;
  tokenNumber: string;
  sourceFileName: string;
};

type DeducteePanTracesLoginModalProps = {
  open: boolean;
  entityId: number;
  selectedPanCount: number;
  panRows: PanUploadRow[];
  initialTan?: string;
  initialPassword?: string;
  onTanResolved?: (tan: string) => void;
  onPasswordChange?: (nextPassword: string) => void;
  onAuthenticated?: () => void;
  onPanValidationResolved?: (updates: PanValidationUpdate[]) => Promise<void> | void;
  onClose: () => void;
};

const EMPTY_SESSION: TracesSessionSnapshot = {
  sessionId: "",
  state: "",
  message: "",
  currentUrl: "",
  updatedAt: "",
  captchaImage: "",
  authenticated: false,
  browserVisible: false,
  serviceBuild: "",
  events: [],
};

const TERMINAL_STATES = new Set([
  "failed",
  "start_failed",
  "stopped",
  "permission_denied",
  "session_expired",
  "authenticated_session_ready",
  "invalid_credentials",
]);

function normalizeError(error: unknown): string {
  const source = (error && typeof error === "object" ? error : {}) as {
    message?: string;
    response?: { data?: { detail?: string } };
  };
  return String(source?.response?.data?.detail || source?.message || "Unexpected error");
}

function isTerminalState(state: string | null | undefined): boolean {
  return TERMINAL_STATES.has(String(state || "").trim().toLowerCase());
}

function formatState(state: string | null | undefined): string {
  const normalized = String(state || "").trim();
  if (!normalized) return "Not Started";
  return normalized
    .split("_")
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(" ");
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

function formatDateOnly(value: string | null | undefined): string {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return String(value);
  const dd = String(dt.getDate()).padStart(2, "0");
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const yyyy = dt.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
}

function parseIsoDateOnly(value: string | null | undefined): string {
  if (!value) return "";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return "";
  const yyyy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, "0");
  const dd = String(dt.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function parseFlexibleDateOnly(value: string | null | undefined): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const iso = parseIsoDateOnly(raw);
  if (iso) return iso;
  const normalized = raw.replace(/\./g, "/").replace(/-/g, "/");
  const parts = normalized.split("/").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 3) {
    const [first, second, third] = parts;
    if (first.length === 4) {
      const yyyy = first;
      const mm = second.padStart(2, "0");
      const dd = third.padStart(2, "0");
      if (/^\d{4}$/.test(yyyy) && /^\d{2}$/.test(mm) && /^\d{2}$/.test(dd)) return `${yyyy}-${mm}-${dd}`;
    }
    const dd = first.padStart(2, "0");
    const mm = second.padStart(2, "0");
    let yyyy = third;
    if (yyyy.length === 2) yyyy = `20${yyyy}`;
    if (/^\d{4}$/.test(yyyy) && /^\d{2}$/.test(mm) && /^\d{2}$/.test(dd)) return `${yyyy}-${mm}-${dd}`;
  }
  return "";
}

function normalizePanValidityStatus(rawStatus: string): PanValidityStatus {
  const text = String(rawStatus || "").trim().toLowerCase();
  if (!text) return "pending";
  if (
    text.includes("invalid")
    || text.includes("inoperative")
    || text.includes("deactivated")
    || text.includes("inactive")
    || text.includes("fake")
    || text.includes("not valid")
    || text.includes("mismatch")
    || text.includes("rejected")
  ) {
    return "invalid";
  }
  if (
    text.includes("valid")
    || text.includes("operative")
    || text.includes("active")
    || text.includes("matched")
    || text.includes("success")
  ) {
    return "validated";
  }
  return "pending";
}

function normalizePanValidationDate(rawDate: string): string {
  const parsed = parseFlexibleDateOnly(rawDate);
  if (parsed) return parsed;
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function normalizePanValidationUpdates(payload: any, tokenNumber = "", tokenAvailableAt = ""): PanValidationUpdate[] {
  const rows = Array.isArray(payload?.panStatusRows) ? payload.panStatusRows : [];
  const deduped = new Map<string, PanValidationUpdate>();
  const tokenAvailableDate = parseFlexibleDateOnly(String(tokenAvailableAt || ""));
  const tokenAvailableDateTime = String(tokenAvailableAt || "").trim();
  rows.forEach((row: any) => {
    const pan = String(row?.pan || row?.PAN || "").trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return;
    const sourceStatus = String(row?.portalStatus || row?.panStatus || row?.status || row?.panValidityStatus || "").trim();
    const panValidityStatus = normalizePanValidityStatus(String(row?.panValidityStatus || sourceStatus || ""));
    const rowTokenAvailableDate = parseFlexibleDateOnly(String(row?.tokenAvailableAt || row?.availableAt || row?.available_at || ""));
    const rowTokenAvailableDateTime = String(row?.tokenAvailableAt || row?.availableAt || row?.available_at || "").trim();
    const validationDate = tokenAvailableDate || rowTokenAvailableDate || normalizePanValidationDate(String(row?.validationDate || row?.last_pan_validation_date || row?.date || ""));
    const next: PanValidationUpdate = {
      pan,
      panValidityStatus,
      validationDate,
      portalStatus: sourceStatus || panValidityStatus,
      tokenNumber: String(row?.tokenNumber || tokenNumber || "").trim().toUpperCase(),
      lastUpdatedAt: tokenAvailableDateTime || rowTokenAvailableDateTime || String(row?.lastUpdatedAt || row?.updatedAt || row?.fetchedAt || "").trim(),
    };
    const existing = deduped.get(pan);
    if (!existing) {
      deduped.set(pan, next);
      return;
    }
    if (existing.panValidityStatus !== "validated" && next.panValidityStatus === "validated") {
      deduped.set(pan, next);
      return;
    }
    if (next.validationDate && next.validationDate > existing.validationDate) {
      deduped.set(pan, next);
    }
  });
  return Array.from(deduped.values());
}

function normalizeConsolidatedPanStatusRows(payload: any): ConsolidatedPanStatusRow[] {
  const rows = Array.isArray(payload?.rows) ? payload.rows : [];
  const deduped = new Map<string, ConsolidatedPanStatusRow>();
  rows.forEach((row: any) => {
    const pan = String(row?.pan || row?.PAN || "").trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return;
    const sourceStatus = String(row?.portalStatus || row?.status || row?.panValidityStatus || row?.panStatus || "").trim();
    const panValidityStatus = normalizePanValidityStatus(String(row?.panValidityStatus || sourceStatus || ""));
    const validationDate = parseFlexibleDateOnly(String(row?.validationDate || row?.last_pan_validation_date || row?.date || ""));
    const aadhaarPanLinkingDate = parseFlexibleDateOnly(
      String(
        row?.aadhaarPanLinkingDate
        || row?.dateOfAadhaarPanLinking
        || row?.date_of_aadhaar_pan_linking
        || row?.aadhaar_pan_linking_date
        || "",
      ),
    );
    const lastUpdatedAt = String(row?.lastUpdatedAt || row?.updatedAt || row?.fetchedAt || "").trim();
    const next: ConsolidatedPanStatusRow = {
      pan,
      nameAsPerPan: String(
        row?.nameAsPerPan
        || row?.fullNameAsPan
        || row?.full_name_as_pan
        || row?.name_as_per_pan
        || "",
      ).trim(),
      portalStatus: sourceStatus || panValidityStatus,
      panValidityStatus,
      validationDate,
      aadhaarPanLinkingDate,
      lastUpdatedAt,
      tokenNumber: String(row?.tokenNumber || "").trim().toUpperCase(),
      sourceFileName: String(row?.sourceFileName || row?.fileName || "").trim(),
    };
    const existing = deduped.get(pan);
    if (!existing) {
      deduped.set(pan, next);
      return;
    }
    const currentRank = toDateTimeEpoch(existing.lastUpdatedAt || existing.validationDate);
    const nextRank = toDateTimeEpoch(next.lastUpdatedAt || next.validationDate);
    if (nextRank > currentRank) {
      deduped.set(pan, next);
      return;
    }
    if (nextRank === currentRank) {
      if (existing.panValidityStatus !== "validated" && next.panValidityStatus === "validated") {
        deduped.set(pan, next);
        return;
      }
      if (next.validationDate && next.validationDate > existing.validationDate) {
        deduped.set(pan, next);
        return;
      }
      if (!existing.nameAsPerPan && next.nameAsPerPan) {
        deduped.set(pan, next);
      }
    }
  });
  return Array.from(deduped.values()).sort((left, right) => {
    const rankLeft = toDateTimeEpoch(left.lastUpdatedAt || left.validationDate);
    const rankRight = toDateTimeEpoch(right.lastUpdatedAt || right.validationDate);
    if (rankLeft === rankRight) return left.pan.localeCompare(right.pan);
    return rankRight - rankLeft;
  });
}

function toDateEpoch(isoDateValue: string): number | null {
  if (!isoDateValue) return null;
  const dt = new Date(`${isoDateValue}T00:00:00`);
  if (Number.isNaN(dt.getTime())) return null;
  return dt.getTime();
}

function toDateTimeEpoch(value: string | null | undefined): number {
  if (!value) return 0;
  const dt = new Date(String(value));
  if (Number.isNaN(dt.getTime())) return 0;
  return dt.getTime();
}

function tokenFromText(value: string): string {
  const text = String(value || "");
  const match =
    text.match(/\b\d{10,}\b/) ||
    text.match(/token[^0-9a-zA-Z]*([0-9A-Z-]{8,})/i) ||
    text.match(/\b[A-Z0-9-]{10,}\b/);
  if (!match) return "";
  return String(match[1] || match[0] || "").trim();
}

function buildFallbackToken(sessionId: string, index: number): string {
  const cleaned = String(sessionId || "").replace(/[^A-Z0-9]/gi, "").toUpperCase();
  const slice = cleaned.slice(0, 6) || "TRACES";
  const seq = String(index).padStart(3, "0");
  return `${slice}${seq}`;
}

function statusPillClass(status: DownloadStatus): string {
  if (status === "available") {
    return "border-emerald-300 bg-emerald-50 text-emerald-700";
  }
  return "border-amber-300 bg-amber-50 text-amber-700";
}

function hasActiveDownloadFilters(filters: DownloadFilters): boolean {
  return Boolean(
    (filters.status && filters.status !== "all")
    || String(filters.fromDate || "").trim()
    || String(filters.toDate || "").trim()
    || String(filters.tokenNumber || "").trim(),
  );
}

function resolveDownloadStatus(rawStatus: string, canDownload: boolean): DownloadStatus {
  const normalized = String(rawStatus || "").trim().toLowerCase();
  if (canDownload) return "available";
  if (normalized === "available") return "available";
  return "pending";
}

function normalizePortalTokenRows(payload: any): DownloadRecord[] {
  const rows = Array.isArray(payload?.tokenRows) ? payload.tokenRows : [];
  const deduped = new Map<string, DownloadRecord>();
  rows.forEach((row: any, index: number) => {
    const token = String(row?.tokenNumber || row?.token_number || "").trim().toUpperCase();
    if (!token) return;
    const canDownload = Boolean(row?.canDownload ?? row?.can_download);
    const status = resolveDownloadStatus(String(row?.status || ""), canDownload);
    const submittedAt = String(row?.submittedAt || row?.submitted_at || "");
    const availableAt = String(row?.availableAt || row?.available_at || submittedAt || "");
    const lastUpdatedAt = String(
      row?.lastUpdatedAt
      || row?.last_updated_at
      || row?.updatedAt
      || row?.updated_at
      || availableAt
      || submittedAt
      || "",
    );
    const hasStoredFile = Boolean(
      row?.hasStoredFile
      ?? row?.has_stored_file
      ?? row?.storedFileName
      ?? row?.stored_file_name
      ?? row?.storedFileFetchedAt
      ?? row?.stored_file_fetched_at
      ?? false,
    );
    const storedFileName = String(row?.storedFileName || row?.stored_file_name || "").trim();
    const storedFileFetchedAt = String(row?.storedFileFetchedAt || row?.stored_file_fetched_at || "").trim();
    const existing = deduped.get(token);
    const next: DownloadRecord = {
      id: existing?.id || `download-${Date.now()}-${index}-${Math.random().toString(16).slice(2, 7)}`,
      tokenNumber: token,
      status,
      submittedAt,
      availableAt,
      lastUpdatedAt,
      canDownload: canDownload || status === "available",
      hasStoredFile: hasStoredFile || Boolean(existing?.hasStoredFile),
      storedFileName: storedFileName || String(existing?.storedFileName || ""),
      storedFileFetchedAt: storedFileFetchedAt || String(existing?.storedFileFetchedAt || ""),
      source: "portal",
    };
    const shouldReplace =
      !existing
      || (existing.status !== "available" && next.status === "available")
      || (next.status === existing.status && toDateTimeEpoch(next.lastUpdatedAt) > toDateTimeEpoch(existing.lastUpdatedAt));
    if (shouldReplace) {
      deduped.set(token, next);
    }
  });
  return Array.from(deduped.values()).sort((left, right) => {
    const a = toDateTimeEpoch(left.lastUpdatedAt || left.availableAt || left.submittedAt);
    const b = toDateTimeEpoch(right.lastUpdatedAt || right.availableAt || right.submittedAt);
    if (Number.isNaN(a) && Number.isNaN(b)) return right.tokenNumber.localeCompare(left.tokenNumber);
    if (Number.isNaN(a)) return 1;
    if (Number.isNaN(b)) return -1;
    return b - a;
  });
}

function sessionBadgeClass(state: string, authenticated: boolean): string {
  if (authenticated) return "border-emerald-300 bg-emerald-50 text-emerald-700";
  const normalized = String(state || "").trim().toLowerCase();
  if (
    normalized === "permission_denied"
    || normalized === "failed"
    || normalized === "start_failed"
    || normalized === "invalid_credentials"
    || normalized === "session_expired"
  ) {
    return "border-rose-300 bg-rose-50 text-rose-700";
  }
  if (normalized === "awaiting_captcha" || normalized === "capturing_captcha" || normalized === "still_on_login") {
    return "border-cyan-300 bg-cyan-50 text-cyan-700";
  }
  return "border-slate-300 bg-white text-slate-600";
}

export default function DeducteePanTracesLoginModal({
  open,
  entityId,
  selectedPanCount,
  panRows,
  initialTan,
  initialPassword,
  onTanResolved,
  onPasswordChange,
  onAuthenticated,
  onPanValidationResolved,
  onClose,
}: DeducteePanTracesLoginModalProps) {
  const [activeSection, setActiveSection] = useState<"portal_login" | "upload_request" | "view_download">("portal_login");
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [captchaValue, setCaptchaValue] = useState("");
  const [session, setSession] = useState<TracesSessionSnapshot>(EMPTY_SESSION);
  const [errorText, setErrorText] = useState("");
  const [infoText, setInfoText] = useState("");
  const [loadingStart, setLoadingStart] = useState(false);
  const [loadingLogin, setLoadingLogin] = useState(false);
  const [loadingCaptchaRefresh, setLoadingCaptchaRefresh] = useState(false);
  const [loadingUpload, setLoadingUpload] = useState(false);
  const [loadingStop, setLoadingStop] = useState(false);
  const [loadingTokenDetails, setLoadingTokenDetails] = useState(false);
  const [downloadingToken, setDownloadingToken] = useState("");
  const [fetchingToken, setFetchingToken] = useState("");
  const [deletingToken, setDeletingToken] = useState("");
  const [autoDownloadAvailable, setAutoDownloadAvailable] = useState(true);
  const [autoDownloadRunning, setAutoDownloadRunning] = useState(false);
  const [uploadState, setUploadState] = useState<"idle" | "running" | "completed" | "failed">("idle");
  const [uploadMessage, setUploadMessage] = useState("");
  const [downloadRecords, setDownloadRecords] = useState<DownloadRecord[]>([]);
  const [consolidatedRows, setConsolidatedRows] = useState<ConsolidatedPanStatusRow[]>([]);
  const [loadingConsolidatedRows, setLoadingConsolidatedRows] = useState(false);
  const [filtersDraft, setFiltersDraft] = useState<DownloadFilters>(DEFAULT_DOWNLOAD_FILTERS);
  const [filtersApplied, setFiltersApplied] = useState<DownloadFilters>(DEFAULT_DOWNLOAD_FILTERS);

  const logsContainerRef = useRef<HTMLDivElement | null>(null);
  const openedRef = useRef(false);
  const autoDownloadedTokensRef = useRef<Set<string>>(new Set());
  const viewDownloadRefreshRef = useRef("");

  const normalizedRows = useMemo(() => {
    const seen = new Set<string>();
    const result: Array<{ pan: string; name: string; person_status: string }> = [];
    for (const item of panRows || []) {
      const pan = String(item.pan || "").trim().toUpperCase();
      if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) continue;
      if (seen.has(pan)) continue;
      seen.add(pan);
      result.push({
        pan,
        name: String(item.name || "").trim(),
        person_status: String(item.person_status || "").trim(),
      });
    }
    return result;
  }, [panRows]);

  const authenticated = useMemo(() => {
    return Boolean(session.authenticated || String(session.state || "").trim().toLowerCase() === "authenticated_session_ready");
  }, [session.authenticated, session.state]);
  const canPortalRefresh = Boolean(authenticated && String(session.sessionId || "").trim());

  const filteredDownloadRecords = useMemo(() => {
    const queryToken = String(filtersApplied.tokenNumber || "").trim().toLowerCase();
    const fromEpoch = toDateEpoch(filtersApplied.fromDate);
    const toEpoch = toDateEpoch(filtersApplied.toDate);
    return (downloadRecords || []).filter((row) => {
      if (filtersApplied.status !== "all" && row.status !== filtersApplied.status) return false;
      if (queryToken && !row.tokenNumber.toLowerCase().includes(queryToken)) return false;
      const recordEpoch = toDateEpoch(parseFlexibleDateOnly(row.submittedAt));
      if (fromEpoch !== null && (recordEpoch === null || recordEpoch < fromEpoch)) return false;
      if (toEpoch !== null && (recordEpoch === null || recordEpoch > toEpoch)) return false;
      return true;
    });
  }, [downloadRecords, filtersApplied]);

  const hasAppliedFilters = useMemo(() => hasActiveDownloadFilters(filtersApplied), [filtersApplied]);

  const displayDownloadRecords = useMemo(
    () => (hasAppliedFilters ? filteredDownloadRecords : downloadRecords),
    [downloadRecords, filteredDownloadRecords, hasAppliedFilters],
  );

  const tokenSummary = useMemo(() => {
    const total = downloadRecords.length;
    const available = downloadRecords.filter((item) => item.status === "available").length;
    const pending = total - available;
    return { total, pending, available };
  }, [downloadRecords]);

  const consolidatedSummary = useMemo(() => {
    const total = consolidatedRows.length;
    const validated = consolidatedRows.filter((item) => item.panValidityStatus === "validated").length;
    const invalid = consolidatedRows.filter((item) => item.panValidityStatus === "invalid").length;
    const pending = total - validated - invalid;
    return { total, validated, invalid, pending };
  }, [consolidatedRows]);

  const combinedLogs = useMemo(() => {
    return (session.events || []).slice().reverse();
  }, [session.events]);

  const sectionSteps = useMemo(
    () => ([
      {
        key: "portal_login" as const,
        label: "Portal Login",
        hint: "Start and authenticate session",
      },
      {
        key: "upload_request" as const,
        label: "Upload Request",
        hint: "Submit PAN CSV in portal",
      },
      {
        key: "view_download" as const,
        label: "View Download",
        hint: "Track token and download",
      },
    ]),
    [],
  );

  useEffect(() => {
    if (!logsContainerRef.current) return;
    logsContainerRef.current.scrollTop = 0;
  }, [combinedLogs.length]);

  useEffect(() => {
    if (open && !openedRef.current) {
      openedRef.current = true;
      setUserId(String(initialTan || "").trim().toUpperCase());
      setPassword(String(initialPassword || ""));
      setCaptchaValue("");
      setSession(EMPTY_SESSION);
      setErrorText("");
      setInfoText("");
      setUploadState("idle");
      setUploadMessage("");
      setLoadingTokenDetails(false);
      setDownloadingToken("");
      setAutoDownloadAvailable(true);
      setAutoDownloadRunning(false);
      autoDownloadedTokensRef.current.clear();
      viewDownloadRefreshRef.current = "";
      setDownloadRecords([]);
      setConsolidatedRows([]);
      setLoadingConsolidatedRows(false);
      setActiveSection("portal_login");
      setFiltersDraft({ ...DEFAULT_DOWNLOAD_FILTERS });
      setFiltersApplied({ ...DEFAULT_DOWNLOAD_FILTERS });
      return;
    }
    if (!open && openedRef.current) {
      openedRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    if (!open || !entityId) return;
    let cancelled = false;
    const loadSavedRows = async () => {
      try {
        const res = await tdsApi.listStoredPanVerificationTokenDetails(entityId);
        if (cancelled) return;
        const rows = normalizePortalTokenRows(res);
        setDownloadRecords(rows);
        await refreshConsolidatedPanRows({ silent: true, applyToMaster: true });
        setInfoText(String(
          res?.message
          || (rows.length
            ? "Loaded saved token rows for selected entity."
            : "No saved token rows found for selected entity yet."),
        ));
      } catch {
        // Keep this silent; users can fetch fresh rows from portal after login.
      }
    };
    void loadSavedRows();
    return () => {
      cancelled = true;
    };
  }, [open, entityId]);

  useEffect(() => {
    if (!open) return;
    onPasswordChange?.(password);
  }, [password, onPasswordChange, open]);

  useEffect(() => {
    if (!open) return;
    const sessionId = String(session.sessionId || "").trim();
    if (!sessionId) return;
    if (isTerminalState(session.state)) return;
    let cancelled = false;

    const pollStatus = async () => {
      try {
        const res = await tdsApi.getTracesSessionStatus(sessionId);
        if (cancelled) return;
        applySessionSnapshot(res);
      } catch {
        // Keep polling silent; user sees explicit errors on action buttons.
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
  }, [open, session.sessionId, session.state]);

  useEffect(() => {
    if (!open || !entityId || activeSection !== "view_download") return;
    const sessionKey = String(session.sessionId || "").trim() || "stored";
    const refreshKey = `${entityId}|${sessionKey}`;
    if (viewDownloadRefreshRef.current === refreshKey) return;
    viewDownloadRefreshRef.current = refreshKey;
    void handleRefreshTokenDetails({ silent: true });
    void refreshConsolidatedPanRows({ silent: true, applyToMaster: true });
  }, [open, entityId, activeSection, session.sessionId]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loadingStop) {
        void handleClose();
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("keydown", onEsc);
    };
  }, [open, loadingStop, session.sessionId, session.state]);

  function applySessionSnapshot(payload: any) {
    setSession((prev) => {
      const nextSessionId = String(payload?.sessionId || payload?.session_id || "").trim();
      const nextState = String(payload?.state || "").trim();
      const nextMessage = String(payload?.message || "");
      const nextCurrentUrl = String(payload?.currentUrl || payload?.current_url || "");
      const nextUpdatedAt = String(payload?.updatedAt || payload?.updated_at || "");
      const nextCaptchaImage = String(payload?.captchaImage || "");
      const nextServiceBuild = String(payload?.serviceBuild || payload?.service_build || "");
      const hasAuthenticated = typeof payload?.authenticated === "boolean";
      const hasBrowserVisible = typeof payload?.browserVisible === "boolean";

      return {
        sessionId: nextSessionId || prev.sessionId,
        state: nextState || prev.state,
        message: nextMessage || prev.message,
        currentUrl: nextCurrentUrl || prev.currentUrl,
        updatedAt: nextUpdatedAt || prev.updatedAt,
        captchaImage: nextCaptchaImage || prev.captchaImage,
        authenticated: hasAuthenticated ? Boolean(payload?.authenticated) : prev.authenticated,
        browserVisible: hasBrowserVisible ? Boolean(payload?.browserVisible) : prev.browserVisible,
        serviceBuild: nextServiceBuild || prev.serviceBuild,
        events: Array.isArray(payload?.events) ? payload.events : prev.events,
      };
    });
  }

  async function handleEnablePortalLogin() {
    const tan = String(userId || "").trim().toUpperCase();
    if (!tan) {
      setErrorText("User ID (TAN) is required. Configure deductor TAN first.");
      return;
    }
    setLoadingStart(true);
    setErrorText("");
    setInfoText("");
    setUploadState("idle");
    setUploadMessage("");
    try {
      const res = await tdsApi.startTracesSession(tan, String(password || "").trim(), true);
      applySessionSnapshot(res);
      onTanResolved?.(tan);
      const nextState = String(res?.state || "").trim().toLowerCase();
      if (!res?.success || nextState === "start_failed") {
        setErrorText(String(res?.message || "Failed to start TRACES session"));
        return;
      }
      if (nextState === "authenticated_session_ready" || res?.alreadyAuthenticated) {
        setInfoText("TRACES session is already authenticated and ready for upload.");
        onAuthenticated?.();
        setActiveSection("upload_request");
        return;
      }
      setInfoText(String(res?.message || "Portal opened. Enter CAPTCHA and click Login."));
    } catch (error) {
      setErrorText(normalizeError(error));
    } finally {
      setLoadingStart(false);
    }
  }

  async function handleLoginWithCaptcha() {
    const sessionId = String(session.sessionId || "").trim();
    if (!sessionId) {
      setErrorText("Enable Portal Login first.");
      return;
    }
    if (!String(password || "").trim()) {
      setErrorText("Password is required.");
      return;
    }
    if (!String(captchaValue || "").trim()) {
      setErrorText("Captcha is required.");
      return;
    }
    setLoadingLogin(true);
    setErrorText("");
    setInfoText("");
    try {
      const res = await tdsApi.submitTracesSessionCaptcha(sessionId, String(captchaValue || "").trim(), {
        password: String(password || ""),
        autoLogin: true,
      });
      applySessionSnapshot(res);
      const nextState = String(res?.state || "").trim().toLowerCase();
      if (res?.success || nextState === "authenticated_session_ready") {
        setCaptchaValue("");
        setInfoText(String(res?.message || "TRACES login successful. Session is active and ready to upload."));
        onAuthenticated?.();
        setActiveSection("upload_request");
        return;
      }
      const message = String(res?.message || "Authentication did not complete. Refresh CAPTCHA and click Login again.");
      if (nextState === "captcha_invalid") {
        setErrorText("Invalid CAPTCHA. Refresh CAPTCHA and click Login again.");
      } else {
        setErrorText(message);
      }
      setCaptchaValue("");
    } catch (error) {
      setErrorText(normalizeError(error));
    } finally {
      setLoadingLogin(false);
    }
  }

  async function handleRefreshCaptcha() {
    const sessionId = String(session.sessionId || "").trim();
    if (!sessionId) return;
    setLoadingCaptchaRefresh(true);
    setErrorText("");
    try {
      const res = await tdsApi.refreshTracesSessionCaptcha(sessionId);
      applySessionSnapshot(res);
      setCaptchaValue("");
      setInfoText(String(res?.message || "CAPTCHA refreshed."));
    } catch (error) {
      setErrorText(normalizeError(error));
    } finally {
      setLoadingCaptchaRefresh(false);
    }
  }

  function upsertDownloadRecordsFromPortal(rows: DownloadRecord[], preserveLocalFallback = true) {
    setDownloadRecords((prev) => {
      const merged = new Map<string, DownloadRecord>();
      if (preserveLocalFallback) {
        prev.forEach((item) => {
          if (item.source === "local") {
            merged.set(item.tokenNumber, item);
          }
        });
      }
      rows.forEach((item) => {
        const existing = merged.get(item.tokenNumber);
        if (!existing || (existing.status !== "available" && item.status === "available") || existing.source === "local") {
          merged.set(item.tokenNumber, item);
        }
      });
      return Array.from(merged.values())
        .sort((left, right) => {
          const a = toDateTimeEpoch(left.lastUpdatedAt || left.availableAt || left.submittedAt);
          const b = toDateTimeEpoch(right.lastUpdatedAt || right.availableAt || right.submittedAt);
          if (Number.isNaN(a) && Number.isNaN(b)) return right.tokenNumber.localeCompare(left.tokenNumber);
          if (Number.isNaN(a)) return 1;
          if (Number.isNaN(b)) return -1;
          return b - a;
        })
        .slice(0, 80);
    });
  }

  function buildPanValidationUpdatesFromConsolidated(rows: ConsolidatedPanStatusRow[]): PanValidationUpdate[] {
    return (rows || [])
      .map((row) => ({
        pan: String(row.pan || "").trim().toUpperCase(),
        panValidityStatus: normalizePanValidityStatus(String(row.panValidityStatus || row.portalStatus || "pending")),
        validationDate: parseFlexibleDateOnly(String(row.validationDate || "")),
        portalStatus: String(row.portalStatus || row.panValidityStatus || ""),
        tokenNumber: String(row.tokenNumber || ""),
        lastUpdatedAt: String(row.lastUpdatedAt || ""),
      }))
      .filter((row) => Boolean(row.pan && /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(row.pan)));
  }

  async function refreshConsolidatedPanRows(options?: { silent?: boolean; applyToMaster?: boolean }) {
    if (!open || !entityId) return [];
    setLoadingConsolidatedRows(true);
    try {
      const res = await tdsApi.listStoredPanVerificationConsolidatedRows(entityId);
      const rows = normalizeConsolidatedPanStatusRows(res);
      setConsolidatedRows(rows);
      if (options?.applyToMaster && rows.length) {
        await onPanValidationResolved?.(buildPanValidationUpdatesFromConsolidated(rows));
      }
      if (!options?.silent) {
        setInfoText(String(res?.message || `Loaded ${rows.length} consolidated PAN row(s).`));
      }
      return rows;
    } catch (error) {
      if (!options?.silent) {
        setErrorText(normalizeError(error));
      }
      return [];
    } finally {
      setLoadingConsolidatedRows(false);
    }
  }

  async function handleRefreshTokenDetails(options?: {
    tokenHint?: string;
    silent?: boolean;
    statusHint?: "pending" | "available" | "all" | "";
    skipAutoDownload?: boolean;
  }): Promise<DownloadRecord[]> {
    const sessionId = String(session.sessionId || "").trim();
    const statusFilter = String(options?.statusHint || filtersApplied.status || "").trim().toLowerCase();
    if (!sessionId) {
      setLoadingTokenDetails(true);
      try {
        const res = await tdsApi.listStoredPanVerificationTokenDetails(entityId, {
          tokenNumber: String(options?.tokenHint || "").trim().toUpperCase(),
          status: statusFilter,
        });
        const rows = normalizePortalTokenRows(res);
        upsertDownloadRecordsFromPortal(rows, rows.length === 0);
        if (!options?.silent) {
          setInfoText(String(res?.message || "Loaded saved token details from database."));
        }
        return rows;
      } catch (error) {
        if (!options?.silent) {
          setErrorText(normalizeError(error));
        }
        return [];
      } finally {
        setLoadingTokenDetails(false);
      }
    }
    setLoadingTokenDetails(true);
    if (!options?.silent) {
      setErrorText("");
      setInfoText("");
    }
    try {
      const res = await tdsApi.fetchPanVerificationTokenDetails(sessionId, entityId, {
        tokenNumber: String(options?.tokenHint || "").trim().toUpperCase(),
        status: statusFilter,
      });
      applySessionSnapshot(res);
      const rows = normalizePortalTokenRows(res);
      upsertDownloadRecordsFromPortal(rows, rows.length === 0);

      if (autoDownloadAvailable && !options?.skipAutoDownload) {
        const autoCandidates = rows.filter((item) => {
          const token = String(item.tokenNumber || "").trim().toUpperCase();
          if (!token) return false;
          if (item.status !== "available" && !item.canDownload) return false;
          return !autoDownloadedTokensRef.current.has(token);
        });
        if (autoCandidates.length) {
          setAutoDownloadRunning(true);
          let appliedCount = 0;
          for (const candidate of autoCandidates) {
            const fetched = await runPortalFileFetch(candidate, { auto: true, silent: true });
            if (!fetched.ok) continue;
            const downloaded = await runStoredFileDownload(candidate, { auto: true, silent: true, skipState: true });
            if (downloaded.ok) appliedCount += 1;
          }
          setAutoDownloadRunning(false);
          if (appliedCount > 0 && !options?.silent) {
            setUploadMessage(`Auto-fetched and downloaded ${appliedCount} available token file(s) from database.`);
          }
        }
      }

      const summary = (res?.summary && typeof res.summary === "object") ? res.summary : {};
      const total = Number(summary?.total || rows.length || 0);
      const pending = Number(summary?.pending || rows.filter((item) => item.status !== "available").length || 0);
      const available = Number(summary?.available || rows.filter((item) => item.status === "available").length || 0);
      setInfoText(String(res?.message || `Token details refreshed. Pending: ${pending}, Available: ${available}.`));
      if (!options?.silent) {
        setUploadMessage(`Token details synced from portal (${total} row${total === 1 ? "" : "s"}).`);
      }
      return rows;
    } catch (error) {
      const detail = normalizeError(error);
      if (!options?.silent) {
        setErrorText(detail);
      }
      return [];
    } finally {
      setAutoDownloadRunning(false);
      setLoadingTokenDetails(false);
    }
  }

  async function handleUploadRequest() {
    const sessionId = String(session.sessionId || "").trim();
    if (!sessionId) {
      setErrorText("Enable Portal Login first.");
      return;
    }
    if (!authenticated) {
      setErrorText("Login session is not active yet. Complete Portal Login first.");
      return;
    }
    if (!normalizedRows.length) {
      setErrorText("No valid PAN rows are available to upload.");
      return;
    }
    setLoadingUpload(true);
    setErrorText("");
    setInfoText("");
    setUploadState("running");
    setUploadMessage(`Uploading ${normalizedRows.length} PAN row(s) as CSV to TRACES portal...`);
    try {
      const res = await tdsApi.uploadAndSubmitPanVerificationCsv(sessionId, entityId, normalizedRows);
      applySessionSnapshot(res);
      if (!res?.success) {
        setUploadState("failed");
        setUploadMessage(String(res?.message || "Upload request failed."));
        return;
      }

      const portalRows = normalizePortalTokenRows(res);
      if (portalRows.length) {
        upsertDownloadRecordsFromPortal(portalRows, true);
      }
      const token =
        portalRows[0]?.tokenNumber
        || tokenFromText(String(res?.message || ""))
        || tokenFromText(String(res?.state || ""))
        || tokenFromText((Array.isArray(res?.events) ? res.events.map((event: any) => event?.message || "").join(" ") : ""))
        || buildFallbackToken(sessionId, downloadRecords.length + 1);
      const submittedAt = String(res?.updatedAt || new Date().toISOString());
      if (!portalRows.length) {
        upsertDownloadRecordsFromPortal([
          {
            id: `download-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
            tokenNumber: token,
            status: "pending",
            submittedAt,
            availableAt: submittedAt,
            lastUpdatedAt: submittedAt,
            canDownload: false,
            hasStoredFile: false,
            storedFileName: "",
            storedFileFetchedAt: "",
            source: "local",
          },
        ]);
      }

      setUploadState("completed");
      setUploadMessage("Upload request submitted in portal. Track token status in View Download section.");
      setInfoText(String(res?.message || "CSV uploaded and submit action completed successfully."));
      setActiveSection("view_download");
      setFiltersDraft((prev) => ({
        ...prev,
        status: "all",
        tokenNumber: token,
        fromDate: parseIsoDateOnly(submittedAt),
        toDate: parseIsoDateOnly(submittedAt),
      }));
      setFiltersApplied((prev) => ({
        ...prev,
        status: "all",
        tokenNumber: token,
        fromDate: parseIsoDateOnly(submittedAt),
        toDate: parseIsoDateOnly(submittedAt),
      }));
      await handleRefreshTokenDetails({ tokenHint: token, silent: true });
    } catch (error) {
      setUploadState("failed");
      setUploadMessage("Upload request could not be submitted.");
      setErrorText(normalizeError(error));
    } finally {
      setLoadingUpload(false);
    }
  }

  async function handleApplyFilters() {
    const nextFilters = { ...filtersDraft };
    setFiltersApplied(nextFilters);
    const tokenHint = String(nextFilters.tokenNumber || "").trim().toUpperCase();
    await handleRefreshTokenDetails({
      tokenHint,
      silent: false,
      statusHint: nextFilters.status,
    });
  }

  function handleResetFilters() {
    setFiltersDraft({ ...DEFAULT_DOWNLOAD_FILTERS });
    setFiltersApplied({ ...DEFAULT_DOWNLOAD_FILTERS });
  }

  function handleViewAllTable() {
    setFiltersDraft({ ...DEFAULT_DOWNLOAD_FILTERS });
    setFiltersApplied({ ...DEFAULT_DOWNLOAD_FILTERS });
    void handleRefreshTokenDetails({ silent: true, statusHint: "all" });
  }

  async function handleSyncWithWebsite() {
    const tokenHint = String(filtersDraft.tokenNumber || "").trim().toUpperCase();
    await handleRefreshTokenDetails({
      tokenHint,
      silent: false,
      statusHint: filtersDraft.status,
    });
  }

  async function handleFetchForToken(record: DownloadRecord) {
    const tokenNumber = String(record.tokenNumber || "").trim().toUpperCase();
    if (!tokenNumber) return;
    const sessionId = String(session.sessionId || "").trim();
    if (!sessionId) {
      setErrorText("Enable Portal Login first.");
      return;
    }

    setFetchingToken(tokenNumber);
    setErrorText("");
    setInfoText("");
    try {
      const syncedRows = await handleRefreshTokenDetails({
        tokenHint: tokenNumber,
        silent: true,
        statusHint: "all",
        skipAutoDownload: true,
      });
      const latest = syncedRows.find((item) => String(item.tokenNumber || "").trim().toUpperCase() === tokenNumber)
        || downloadRecords.find((item) => String(item.tokenNumber || "").trim().toUpperCase() === tokenNumber)
        || record;

      if (!latest.canDownload && latest.status !== "available") {
        setInfoText(`Token ${tokenNumber} is still pending on website. Please sync again after some time.`);
        return;
      }

      await runPortalFileFetch(latest, { auto: false, silent: false });
      await handleRefreshTokenDetails({
        tokenHint: tokenNumber,
        silent: true,
        statusHint: filtersApplied.status,
        skipAutoDownload: true,
      });
    } finally {
      setFetchingToken("");
    }
  }

  async function handleDownloadFileFromDatabase(record: DownloadRecord) {
    const tokenNumber = String(record.tokenNumber || "").trim().toUpperCase();
    if (!tokenNumber) return;
    await runStoredFileDownload(record, { auto: false, silent: false });
  }

  async function handleDeleteTokenRow(record: DownloadRecord) {
    const tokenNumber = String(record.tokenNumber || "").trim().toUpperCase();
    if (!tokenNumber) return;
    if (!window.confirm(`Delete token ${tokenNumber} from saved history?`)) return;

    setDeletingToken(tokenNumber);
    setErrorText("");
    try {
      const res = await tdsApi.deletePanVerificationTokenDetail(entityId, tokenNumber);
      const rows = normalizePortalTokenRows(res);
      setDownloadRecords(rows);
      await refreshConsolidatedPanRows({ silent: true });
      setInfoText(String(res?.message || `Token ${tokenNumber} deleted.`));
    } catch (error) {
      setErrorText(normalizeError(error));
    } finally {
      setDeletingToken("");
    }
  }

  async function applyPanValidationUpdatesFromDownload(payload: any, tokenHint = "", tokenAvailableAt = "") {
    const updates = normalizePanValidationUpdates(payload, tokenHint, tokenAvailableAt);
    if (!updates.length) return 0;
    try {
      await onPanValidationResolved?.(updates);
      return updates.length;
    } catch (error) {
      setErrorText(normalizeError(error));
      return 0;
    }
  }

  function downloadPayloadToSystem(download: any, tokenNumber: string): string {
    const fileName = String(download?.fileName || download?.filename || `pan_verification_${tokenNumber}.csv`);
    const mimeType = String(download?.mimeType || download?.mime_type || "application/octet-stream");
    const payload = String(download?.base64 || "");
    if (!payload) {
      throw new Error("Download payload was empty.");
    }
    const binary = window.atob(payload);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    const blob = new Blob([bytes], { type: mimeType });
    const link = document.createElement("a");
    const objectUrl = URL.createObjectURL(blob);
    link.href = objectUrl;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(objectUrl);
    return fileName;
  }

  async function runPortalFileFetch(
    record: DownloadRecord,
    options?: { auto?: boolean; silent?: boolean },
  ) {
    if (!record.canDownload && record.status !== "available") {
      if (!options?.silent) {
        setErrorText("Fetch is not available yet for this token.");
      }
      return { ok: false, updatesApplied: 0 };
    }
    const sessionId = String(session.sessionId || "").trim();
    if (!sessionId) {
      if (!options?.silent) {
        setErrorText("Enable Portal Login first.");
      }
      return { ok: false, updatesApplied: 0 };
    }
    if (!options?.silent) {
      setErrorText("");
      setInfoText("");
    }
    try {
      const res = await tdsApi.downloadPanVerificationFile(sessionId, entityId, record.tokenNumber, {
        tokenAvailableAt: String(record.availableAt || ""),
      });
      applySessionSnapshot(res);
      const download = (res?.download && typeof res.download === "object") ? res.download : {};
      const fileName = String(download?.fileName || download?.filename || `pan_verification_${record.tokenNumber}.csv`);
      const updatesApplied = await applyPanValidationUpdatesFromDownload(download, record.tokenNumber, record.availableAt || "");
      if (!options?.silent) {
        if (options?.auto) {
          setInfoText(`Auto-fetched ${fileName} from portal and saved it in database.`);
        } else {
          setInfoText(`Fetched ${fileName} from portal and saved in database for token ${record.tokenNumber}.`);
        }
      }
      const rows = normalizePortalTokenRows(res);
      if (rows.length) {
        upsertDownloadRecordsFromPortal(rows, false);
      } else {
        await handleRefreshTokenDetails({ tokenHint: record.tokenNumber, silent: true, skipAutoDownload: true });
      }
      if (options?.auto) {
        autoDownloadedTokensRef.current.add(String(record.tokenNumber || "").trim().toUpperCase());
      }
      await refreshConsolidatedPanRows({ silent: true, applyToMaster: updatesApplied > 0 });
      return { ok: true, updatesApplied };
    } catch (error) {
      if (!options?.silent) {
        setErrorText(normalizeError(error));
      }
      return { ok: false, updatesApplied: 0 };
    }
  }

  async function runStoredFileDownload(
    record: DownloadRecord,
    options?: { auto?: boolean; silent?: boolean; skipState?: boolean },
  ) {
    if (!options?.skipState) {
      setDownloadingToken(record.tokenNumber);
    }
    if (!options?.silent) {
      setErrorText("");
      setInfoText("");
    }
    try {
      const res = await tdsApi.downloadStoredPanVerificationFile(entityId, record.tokenNumber);
      const download = (res?.download && typeof res.download === "object") ? res.download : {};
      const fileName = downloadPayloadToSystem(download, record.tokenNumber);
      const updatesApplied = await applyPanValidationUpdatesFromDownload(download, record.tokenNumber, record.availableAt || "");
      await refreshConsolidatedPanRows({ silent: true, applyToMaster: updatesApplied > 0 });
      if (!options?.silent) {
        if (options?.auto) {
          setInfoText(`Auto-downloaded ${fileName} from database and applied ${updatesApplied} PAN validation update(s).`);
        } else {
          setInfoText(`Downloaded ${fileName} from database for token ${record.tokenNumber}.`);
        }
      }
      return { ok: true, updatesApplied };
    } catch (error) {
      if (!options?.silent) {
        setErrorText(normalizeError(error));
      }
      return { ok: false, updatesApplied: 0 };
    } finally {
      if (!options?.skipState) {
        setDownloadingToken("");
      }
    }
  }

  async function handleClose() {
    if (loadingStop) return;
    const sessionId = String(session.sessionId || "").trim();
    if (sessionId) {
      setLoadingStop(true);
      try {
        await tdsApi.stopTracesSession(sessionId);
      } catch {
        // Silent close to avoid blocking modal close.
      } finally {
        setLoadingStop(false);
      }
    }
    onClose();
  }

  if (!open) return null;

  return createPortal(
    <div
      className="deductee-pan-modal-overlay fixed inset-0 z-[110] bg-slate-950/55 p-2 sm:p-4"
      onClick={() => { void handleClose(); }}
    >
      <div
        className="deductee-pan-modal-shell mx-auto flex h-[calc(100vh-1rem)] flex-col overflow-hidden rounded-2xl sm:h-[calc(100vh-2rem)]"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="border-b border-slate-200/80 bg-white/95 px-4 py-3 backdrop-blur sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-cyan-700">TDS Module - Deductee Master</p>
              <h2 className="text-xl font-bold text-slate-900">Check PAN Status</h2>
              <p className="text-xs text-slate-600">
                Entity #{entityId} - Selected PAN rows: <span className="font-semibold">{selectedPanCount}</span> - Valid for upload:{" "}
                <span className="font-semibold">{normalizedRows.length}</span>
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full border px-3 py-1 text-xs font-semibold ${sessionBadgeClass(session.state, authenticated)}`}>
                {authenticated ? "Session Active" : formatState(session.state)}
              </span>
              <button
                type="button"
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                disabled={loadingStop}
                onClick={() => { void handleClose(); }}
              >
                {loadingStop ? "Closing..." : "Close"}
              </button>
            </div>
          </div>
          {errorText ? (
            <div className="mt-3 rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
              {errorText}
            </div>
          ) : null}
          {infoText ? (
            <div className="mt-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700">
              {infoText}
            </div>
          ) : null}
        </div>
        <div className="deductee-pan-modal-body flex-1 overflow-auto px-4 py-4 sm:px-6 sm:py-5">
          <div className="deductee-pan-layout">
            <div className="min-w-0 space-y-4">
              <div className="deductee-pan-step-grid">
                {sectionSteps.map((step, index) => {
                  const active = activeSection === step.key;
                  return (
                    <button
                      key={step.key}
                      type="button"
                      onClick={() => setActiveSection(step.key)}
                      className={`deductee-pan-step ${active ? "deductee-pan-step-active" : ""}`}
                    >
                      <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Step {index + 1}</p>
                      <p className="mt-0.5 text-sm font-semibold text-slate-900">{step.label}</p>
                      <p className="mt-0.5 text-[11px] text-slate-600">{step.hint}</p>
                    </button>
                  );
                })}
              </div>

              <section className={`deductee-pan-card ${activeSection === "portal_login" ? "deductee-pan-card-active" : ""}`}>
                <button
                  type="button"
                  className="deductee-pan-card-head"
                  onClick={() => setActiveSection("portal_login")}
                >
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-cyan-700">Section 1</p>
                    <h3 className="text-base font-semibold text-slate-900">Portal Login</h3>
                    <p className="text-xs text-slate-600">Enable session, enter CAPTCHA, and activate portal login.</p>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${sessionBadgeClass(session.state, authenticated)}`}>
                    {authenticated ? "Active" : session.sessionId ? "In Progress" : "Pending"}
                  </span>
                </button>
                {activeSection === "portal_login" ? (
                  <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                    <div className="grid gap-3 md:grid-cols-3">
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">User ID (TAN)</span>
                        <input
                          value={userId}
                          onChange={(event) => setUserId(event.target.value.toUpperCase())}
                          placeholder="Auto-filled from Deductor Master"
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">Password</span>
                        <input
                          type="password"
                          value={password}
                          onChange={(event) => setPassword(event.target.value)}
                          placeholder="Portal password"
                          className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-slate-600">Captcha</span>
                        <div className="flex items-center gap-2">
                          <input
                            value={captchaValue}
                            onChange={(event) => setCaptchaValue(event.target.value)}
                            placeholder="Enter captcha"
                            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-800 outline-none transition focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                          />
                          <button
                            type="button"
                            className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 disabled:opacity-50"
                            disabled={!session.sessionId || loadingCaptchaRefresh}
                            onClick={() => { void handleRefreshCaptcha(); }}
                          >
                            {loadingCaptchaRefresh ? "Refreshing..." : "Refresh"}
                          </button>
                        </div>
                      </label>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3">
                      {session.captchaImage ? (
                        <img src={session.captchaImage} alt="TRACES captcha" className="h-16 rounded border border-slate-300 bg-white" />
                      ) : (
                        <p className="text-xs text-slate-500">Captcha image will appear here after portal loads.</p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { void handleEnablePortalLogin(); }}
                        disabled={loadingStart || !String(userId || "").trim()}
                        className="rounded-xl border border-cyan-500 bg-gradient-to-r from-cyan-500 to-sky-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-cyan-600 hover:to-sky-600 disabled:opacity-50"
                      >
                        {loadingStart ? "Opening..." : "Enable Portal Login"}
                      </button>
                      <button
                        type="button"
                        onClick={() => { void handleLoginWithCaptcha(); }}
                        disabled={loadingLogin || !session.sessionId || !password.trim() || !captchaValue.trim()}
                        className="rounded-xl border border-emerald-500 bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-emerald-600 hover:to-teal-600 disabled:opacity-50"
                      >
                        {loadingLogin ? "Logging In..." : "Login"}
                      </button>
                      <span className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600">
                        Last update: {formatDateTime(session.updatedAt)}
                      </span>
                    </div>
                  </div>
                ) : null}
              </section>

              <section className={`deductee-pan-card ${activeSection === "upload_request" ? "deductee-pan-card-active" : ""}`}>
                <button
                  type="button"
                  className="deductee-pan-card-head"
                  onClick={() => setActiveSection("upload_request")}
                >
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-indigo-700">Section 2</p>
                    <h3 className="text-base font-semibold text-slate-900">Upload Request</h3>
                    <p className="text-xs text-slate-600">Upload CSV to portal once session becomes active.</p>
                  </div>
                  <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    uploadState === "completed"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                      : uploadState === "running"
                        ? "border-cyan-300 bg-cyan-50 text-cyan-700"
                        : uploadState === "failed"
                          ? "border-rose-300 bg-rose-50 text-rose-700"
                          : "border-slate-300 bg-white text-slate-600"
                  }`}
                  >
                    {uploadState === "idle" ? "Pending" : uploadState}
                  </span>
                </button>
                {activeSection === "upload_request" ? (
                  <div className="space-y-3 border-t border-slate-200/80 px-4 pb-4 pt-3">
                    <div className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
                      <p className="text-xs font-semibold text-indigo-800">CSV Mapping (current backend)</p>
                      <p className="mt-1 text-xs text-indigo-700">
                        CSV file uploaded to TRACES currently uses only one required column: <span className="font-semibold">PAN</span>. Data is taken from selected
                        deductee rows in this screen.
                      </p>
                      <p className="mt-1 text-xs text-indigo-700">
                        Optional row context sent with request: <span className="font-semibold">Name</span>, <span className="font-semibold">Person Status</span>.
                      </p>
                    </div>

                    <div className="grid gap-3 md:grid-cols-3">
                      <div className="rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Session</p>
                        <p className="mt-1 text-sm font-semibold text-slate-800">{authenticated ? "Authenticated" : "Not Authenticated"}</p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">PAN Rows</p>
                        <p className="mt-1 text-sm font-semibold text-slate-800">{normalizedRows.length} ready</p>
                      </div>
                      <div className="rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">Session ID</p>
                        <p className="mt-1 truncate text-sm font-semibold text-slate-800">{session.sessionId || "-"}</p>
                      </div>
                    </div>
                    {!normalizedRows.length ? (
                      <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                        No valid selected PAN rows are available right now. Portal login and View Download are available, but Upload CSV stays disabled until rows are selected.
                      </div>
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => { void handleUploadRequest(); }}
                        disabled={!authenticated || !session.sessionId || !normalizedRows.length || loadingUpload}
                        className="rounded-xl border border-indigo-500 bg-gradient-to-r from-indigo-500 to-blue-500 px-4 py-2 text-sm font-semibold text-white shadow transition hover:from-indigo-600 hover:to-blue-600 disabled:opacity-50"
                      >
                        {loadingUpload ? "Uploading..." : "Upload CSV to Portal"}
                      </button>
                      {uploadMessage ? <span className="text-xs font-semibold text-slate-600">{uploadMessage}</span> : null}
                    </div>
                  </div>
                ) : null}
              </section>

              <section className={`deductee-pan-card ${activeSection === "view_download" ? "deductee-pan-card-active" : ""}`}>
                <button
                  type="button"
                  className="deductee-pan-card-head"
                  onClick={() => setActiveSection("view_download")}
                >
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-sky-700">Section 3</p>
                    <h3 className="text-base font-semibold text-slate-900">View Download</h3>
                    <p className="text-xs text-slate-600">Track token status and view download-ready rows.</p>
                  </div>
                  <span className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                    {downloadRecords.length} request(s)
                  </span>
                </button>
                {activeSection === "view_download" ? (
                  <div className="space-y-4 border-t border-slate-200/80 px-4 pb-4 pt-3">
                    <div className="rounded-xl border border-slate-200 bg-white p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-sm font-semibold text-slate-800">Token Download Table</p>
                          <p className="text-xs text-slate-600">
                            All token rows are loaded entity-wise from database, and synced from portal when session is active.
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs font-semibold text-slate-700">
                            Total: {tokenSummary.total}
                          </span>
                          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
                            Pending: {tokenSummary.pending}
                          </span>
                          <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-700">
                            Available: {tokenSummary.available}
                          </span>
                          <button
                            type="button"
                            onClick={() => { void handleSyncWithWebsite(); }}
                            disabled={!canPortalRefresh || loadingTokenDetails || autoDownloadRunning}
                            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                          >
                            {(loadingTokenDetails || autoDownloadRunning) ? "Syncing..." : "Sync with Website"}
                          </button>
                          <button
                            type="button"
                            onClick={handleViewAllTable}
                            disabled={loadingTokenDetails || autoDownloadRunning}
                            className="rounded-lg border border-indigo-300 bg-indigo-50 px-4 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50"
                          >
                            View All
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-slate-50/85 p-4">
                      <div className="grid gap-4 xl:grid-cols-12">
                        <div className="xl:col-span-4">
                          <p className="text-sm font-semibold text-slate-700">Status <span className="text-rose-600">*</span></p>
                          <div className="mt-2 space-y-2">
                            <label className="deductee-pan-radio-option">
                              <input
                                type="radio"
                                name="download-status"
                                checked={filtersDraft.status === "pending"}
                                onChange={() => setFiltersDraft((prev) => ({ ...prev, status: "pending" }))}
                              />
                              <span>Pending</span>
                            </label>
                            <label className="deductee-pan-radio-option">
                              <input
                                type="radio"
                                name="download-status"
                                checked={filtersDraft.status === "available"}
                                onChange={() => setFiltersDraft((prev) => ({ ...prev, status: "available" }))}
                              />
                              <span>Available for Download</span>
                            </label>
                            <label className="deductee-pan-radio-option">
                              <input
                                type="radio"
                                name="download-status"
                                checked={filtersDraft.status === "all"}
                                onChange={() => setFiltersDraft((prev) => ({ ...prev, status: "all" }))}
                              />
                              <span>All</span>
                            </label>
                          </div>
                        </div>

                        <div className="xl:col-span-5">
                          <p className="text-sm font-semibold text-slate-700">Select Period of Submission (DD/MM/YYYY)</p>
                          <div className="mt-2 grid gap-2 sm:grid-cols-2">
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">From</span>
                              <input
                                type="date"
                                value={filtersDraft.fromDate}
                                onChange={(event) => setFiltersDraft((prev) => ({ ...prev, fromDate: event.target.value }))}
                                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                              />
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-500">To</span>
                              <input
                                type="date"
                                value={filtersDraft.toDate}
                                onChange={(event) => setFiltersDraft((prev) => ({ ...prev, toDate: event.target.value }))}
                                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                              />
                            </label>
                          </div>
                        </div>

                        <div className="xl:col-span-3">
                          <p className="text-sm font-semibold text-slate-700">Token Number</p>
                          <input
                            value={filtersDraft.tokenNumber}
                            onChange={(event) => setFiltersDraft((prev) => ({ ...prev, tokenNumber: event.target.value }))}
                            placeholder="Enter Token No."
                            className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-cyan-400 focus:ring-2 focus:ring-cyan-100"
                          />
                          <div className="mt-3 grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => { void handleApplyFilters(); }}
                              className="rounded-lg border border-indigo-600 bg-indigo-700 px-4 py-2 text-sm font-semibold text-white transition hover:bg-indigo-800"
                            >
                              Search
                            </button>
                            <button
                              type="button"
                              onClick={handleResetFilters}
                              className="rounded-lg border border-indigo-300 bg-white px-4 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50"
                            >
                              Reset
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                        <p className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">Token Status Table</p>
                        {hasAppliedFilters ? (
                          <span className="rounded-full border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700">
                            Filtered rows: {displayDownloadRecords.length}
                          </span>
                        ) : (
                          <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
                            Showing all rows
                          </span>
                        )}
                      </div>
                      {displayDownloadRecords.length ? (
                        <div className="overflow-auto rounded-lg border border-slate-200">
                          <table className="min-w-full text-sm">
                            <thead className="bg-slate-100 text-slate-700">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold">Token Number</th>
                                <th className="px-3 py-2 text-left font-semibold">Submitted</th>
                                <th className="px-3 py-2 text-left font-semibold">Availability</th>
                                <th className="px-3 py-2 text-left font-semibold">File</th>
                              </tr>
                            </thead>
                            <tbody>
                              {displayDownloadRecords.map((item) => (
                                <tr key={item.id} className="border-t border-slate-200 bg-white">
                                  <td className="px-3 py-2">
                                    <p className="font-semibold text-slate-900">{item.tokenNumber}</p>
                                  </td>
                                  <td className="px-3 py-2">
                                    <p className="text-slate-800">Submitted</p>
                                    <p className="text-xs text-slate-500">{formatDateOnly(item.submittedAt)}</p>
                                  </td>
                                  <td className="px-3 py-2">
                                    <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${statusPillClass(item.status)}`}>
                                      {item.status === "available" ? "Available for Download" : "Pending"}
                                    </span>
                                    <p className="mt-1 text-xs text-slate-500">
                                      {item.status === "available" ? formatDateOnly(item.availableAt) : "-"}
                                    </p>
                                  </td>
                                  <td className="px-3 py-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <button
                                        type="button"
                                        onClick={() => { void handleFetchForToken(item); }}
                                        disabled={
                                          !canPortalRefresh
                                          || loadingTokenDetails
                                          || fetchingToken === item.tokenNumber
                                          || downloadingToken === item.tokenNumber
                                          || autoDownloadRunning
                                        }
                                        className="rounded-md border border-indigo-700 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-50 disabled:cursor-not-allowed disabled:opacity-45"
                                      >
                                        {fetchingToken === item.tokenNumber
                                          ? "Fetching..."
                                          : "Fetch"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => { void handleDownloadFileFromDatabase(item); }}
                                        disabled={
                                          loadingTokenDetails
                                          || fetchingToken === item.tokenNumber
                                          || downloadingToken === item.tokenNumber
                                          || !item.hasStoredFile
                                        }
                                        className="rounded-md border border-blue-700 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 transition hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-45"
                                      >
                                        {downloadingToken === item.tokenNumber ? "Downloading..." : "Download File"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => { void handleDeleteTokenRow(item); }}
                                        disabled={deletingToken === item.tokenNumber}
                                        className="rounded-md border border-rose-300 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-45"
                                      >
                                        {deletingToken === item.tokenNumber ? "Deleting..." : "Delete"}
                                      </button>
                                    </div>
                                    <p className="mt-1 text-[11px] text-slate-500">
                                      {item.hasStoredFile
                                        ? `Fetched in DB: ${formatDateTime(item.storedFileFetchedAt)}${item.storedFileName ? ` (${item.storedFileName})` : ""}`
                                        : "No fetched file saved yet. Click Fetch first."}
                                    </p>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600">
                          No token rows found. Upload request first, then click Sync with Website.
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl border border-slate-200 bg-white p-3">
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                        <p className="text-xs font-semibold uppercase tracking-[0.1em] text-slate-500">Consolidated PAN Status Table</p>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                            Total: {consolidatedSummary.total}
                          </span>
                          <span className="rounded-full border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-700">
                            Validated: {consolidatedSummary.validated}
                          </span>
                          <span className="rounded-full border border-rose-300 bg-rose-50 px-2.5 py-1 text-[11px] font-semibold text-rose-700">
                            Invalid: {consolidatedSummary.invalid}
                          </span>
                          <button
                            type="button"
                            onClick={() => { void refreshConsolidatedPanRows({ silent: false, applyToMaster: true }); }}
                            disabled={loadingConsolidatedRows}
                            className="rounded-md border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {loadingConsolidatedRows ? "Refreshing..." : "Refresh Consolidated"}
                          </button>
                        </div>
                      </div>
                      {consolidatedRows.length ? (
                        <div className="overflow-auto rounded-lg border border-slate-200">
                          <table className="min-w-full text-sm">
                            <thead className="bg-slate-100 text-slate-700">
                              <tr>
                                <th className="px-3 py-2 text-left font-semibold">PAN</th>
                                <th className="px-3 py-2 text-left font-semibold">Name as per PAN</th>
                                <th className="px-3 py-2 text-left font-semibold">Status</th>
                                <th className="px-3 py-2 text-left font-semibold">Date of Aadhaar-PAN linking</th>
                                <th className="px-3 py-2 text-left font-semibold">Last Updated</th>
                              </tr>
                            </thead>
                            <tbody>
                              {consolidatedRows.map((item) => (
                                <tr key={`${item.pan}-${item.lastUpdatedAt || item.tokenNumber}`} className="border-t border-slate-200 bg-white">
                                  <td className="px-3 py-2 font-semibold text-slate-900">{item.pan}</td>
                                  <td className="px-3 py-2 text-slate-700">{item.nameAsPerPan || "-"}</td>
                                  <td className="px-3 py-2 text-slate-700">{item.portalStatus || item.panValidityStatus || "-"}</td>
                                  <td className="px-3 py-2 text-slate-700">{formatDateOnly(item.aadhaarPanLinkingDate)}</td>
                                  <td className="px-3 py-2 text-slate-700">{formatDateTime(item.lastUpdatedAt)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4 text-sm text-slate-600">
                          No consolidated PAN rows found yet. Fetch token files first, then this table will show latest unique PAN status rows.
                        </div>
                      )}
                      <p className="mt-2 text-[11px] text-slate-500">
                        Duplicate PAN values are auto-consolidated entity-wise using the latest available update timestamp.
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="flex items-center gap-2 text-sm text-slate-700">
                        <input
                          type="checkbox"
                          checked={autoDownloadAvailable}
                          onChange={(event) => setAutoDownloadAvailable(event.target.checked)}
                        />
                        Auto-download files when token becomes available
                        {autoDownloadRunning ? <span className="text-xs text-cyan-700">(running)</span> : null}
                      </label>
                      <span className="rounded-full border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600">
                        Last sync: {formatDateTime(session.updatedAt)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500">
                      {canPortalRefresh
                        ? "Sync with Website pulls latest token rows from portal and updates selected-entity history in database."
                        : "Portal session not active. Token table shows saved selected-entity history from database."}
                    </p>
                  </div>
                ) : null}
              </section>
            </div>

            <aside className="deductee-pan-console min-w-0">
              <div className="flex items-center justify-between border-b border-slate-700/70 px-4 py-3">
                <p className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">Live Session Logs</p>
                <p className="text-[11px] text-slate-400">{combinedLogs.length} entries</p>
              </div>
              <div className="deductee-pan-console-meta">
                <div className="deductee-pan-console-meta-item">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Session ID</p>
                  <p className="break-all text-xs font-semibold text-slate-200">{session.sessionId || "-"}</p>
                </div>
                <div className="deductee-pan-console-meta-item">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Build</p>
                  <p className="break-all text-xs font-semibold text-slate-200">{session.serviceBuild || "-"}</p>
                </div>
                <div className="deductee-pan-console-meta-item deductee-pan-console-meta-item-wide">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">URL</p>
                  <p className="break-all text-xs font-semibold text-slate-200">{session.currentUrl || "-"}</p>
                </div>
                <div className="deductee-pan-console-meta-item deductee-pan-console-meta-item-wide">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-500">Message</p>
                  <p className="break-all text-xs font-semibold text-slate-200">{session.message || "-"}</p>
                </div>
              </div>
              <div ref={logsContainerRef} className="max-h-[52vh] overflow-auto px-4 py-3 text-xs text-slate-200">
                {!combinedLogs.length ? (
                  <p className="text-slate-500">No logs yet. Start Portal Login to begin.</p>
                ) : (
                  combinedLogs.map((entry, index) => (
                    <div key={`${index}-${entry.at || entry.state || ""}`} className="deductee-pan-log-row">
                      <span className="text-[11px] text-slate-500">{formatDateTime(entry.at)}</span>
                      <code className="text-[12px]">
                        [{String(entry.state || "event").toUpperCase()}] {String(entry.message || "-")}
                      </code>
                    </div>
                  ))
                )}
              </div>
            </aside>
          </div>
        </div>

        <div className="border-t border-slate-200/80 bg-white/95 px-4 py-3 text-xs text-blue-700 sm:px-6">
          Date of Aadhaar-PAN linking is displayed in case Aadhaar has been linked with PAN after 1st July 2023.
        </div>
      </div>
    </div>,
    document.body,
  );
}
