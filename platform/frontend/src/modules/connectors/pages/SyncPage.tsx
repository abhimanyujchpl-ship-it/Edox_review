import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Cloud,
  Clock,
  Play,
  RefreshCw,
  Search,
  Server,
  XCircle
} from "lucide-react";
import api from "../../../lib/api";
import { formatDateTime } from "../../../lib/utils";
import { useToast } from "../../../contexts/ToastContext";
import ConfirmDialog from "../components/ConfirmDialog";
import { SELECTED_BOOK_EVENT, SELECTED_BOOK_KEY, SELECTED_COMPANY_EVENT, SELECTED_COMPANY_KEY } from "../lib/selection";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  enable_stock?: boolean;
  enable_cost_centre_extraction?: boolean;
};

type Book = {
  id: number;
  entity_id: number;
  book_name: string;
  source_type?: string;
  tally_company_name: string | null;
  zoho_organization_name?: string | null;
  zoho_organization_id?: string | null;
  has_zoho_refresh_token?: boolean;
  is_primary: boolean;
  is_active: boolean;
};

type SyncRun = {
  id: number;
  company_id: number;
  entity_book_id: number | null;
  sync_type: string;
  module: string | null;
  status: string;
  records_processed: number;
  records_failed: number;
  total_records: number;
  error_summary: string | null;
  started_at: string | null;
  finished_at: string | null;
  triggered_by: string | null;
  date_from: string | null;
  date_to: string | null;
  progress_note: string | null;
  windows_done: number;
  strategy?: string;
  load_mode?: string;
  offline_source_id?: number | null;
  stage: string | null;
  stage_status: string | null;
  last_activity_at: string | null;
  fallback_reason: string | null;
  checkpoint_token: string | null;
};

type SyncStrategy = "offline_only";
type SyncSource = "tally" | "zoho_books";
type ZohoMasterResource = "chartofaccounts" | "contacts" | "items" | "projects" | "reporting_tags";

const ZOHO_MASTER_OPTIONS: Array<{ key: ZohoMasterResource; label: string }> = [
  { key: "chartofaccounts", label: "Chart of Accounts" },
  { key: "contacts", label: "Contacts" },
  { key: "items", label: "Items" },
  { key: "projects", label: "Projects" },
  { key: "reporting_tags", label: "Reporting Tags" }
];

const DEFAULT_ZOHO_MASTER_RESOURCES: ZohoMasterResource[] = ["chartofaccounts", "contacts", "items"];

const ZOHO_MASTER_LABELS: Record<ZohoMasterResource, string> = {
  chartofaccounts: "Chart of Accounts",
  contacts: "Contacts",
  items: "Items",
  projects: "Projects",
  reporting_tags: "Reporting Tags"
};
const ZOHO_COUNTS_TIMEOUT_MS = 5 * 60 * 1000;

type ZohoConnectionStatus = {
  connected: boolean;
  api_domain?: string | null;
  organization_id?: string | null;
  organization_name?: string | null;
  organizations_found?: number | null;
};

type ZohoResourceCounts = {
  masters_first_page?: Record<string, number | string | null>;
  transactions_first_page?: Record<string, number | string | null>;
  masters_total?: Record<string, number | string | null>;
  transactions_total?: Record<string, number | string | null>;
  errors?: Record<string, string>;
  date_from?: string | null;
  date_to?: string | null;
  master_resources?: ZohoMasterResource[];
  counts_exact?: boolean;
};

type OfflineSource = {
  id: number;
  company_id: number;
  filename: string;
  file_size: number;
  created_at: string | null;
};

type AgentStatus = {
  has_agent_job: boolean;
  is_stale: boolean;
  heartbeat_timeout_minutes: number;
  job: {
    id: number;
    sync_run_id: number;
    status: string;
    agent_id: string | null;
    target_agent_id?: string | null;
    requested_by_user_id?: number | null;
    date_from: string | null;
    date_to: string | null;
    assigned_at: string | null;
    heartbeat_at: string | null;
    completed_at: string | null;
    error_summary: string | null;
  } | null;
};

type SyncWorkflowState = {
  company_id: number;
  entity_book_id: number | null;
  date_from: string | null;
  date_to: string | null;
  dates_fresh_for_vouchers: boolean;
  can_sync_masters: boolean;
  can_sync_vouchers: boolean;
  dates_run: SyncRun | null;
  masters_run: SyncRun | null;
  vouchers_run: SyncRun | null;
};

type PairCompleteResult = {
  pair_code: string;
  status: string;
  agent_id: string;
  workspace_id: number | null;
  company_id: number | null;
  completed_at: string;
};

type PairResetResult = {
  revoked_registration_count: number;
  expired_pairing_count: number;
  company_scope_count: number;
};

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getStoredBookId(): number | null {
  const raw = localStorage.getItem(SELECTED_BOOK_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function statusIcon(status: string) {
  if (status === "success") return <CheckCircle className="w-4 h-4 text-emerald-500" />;
  if (status === "failed") return <XCircle className="w-4 h-4 text-red-500" />;
  if (status === "partial") return <AlertTriangle className="w-4 h-4 text-amber-500" />;
  if (status === "running") return <RefreshCw className="w-4 h-4 text-blue-500 animate-spin" />;
  if (status === "queued") return <Clock className="w-4 h-4 text-slate-400" />;
  if (status === "cancelled") return <Ban className="w-4 h-4 text-slate-400" />;
  return <Clock className="w-4 h-4 text-slate-400" />;
}

function formatDuration(startedAt: string | null, finishedAt: string | null): string {
  if (!startedAt) return "-";
  const start = new Date(startedAt).getTime();
  const end = finishedAt ? new Date(finishedAt).getTime() : Date.now();
  const totalSeconds = Math.max(0, Math.floor((end - start) / 1000));
  if (totalSeconds < 60) return `${totalSeconds}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes < 60) return `${minutes}m ${seconds}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function isIsoDate(value: string | null | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function nextIsoDay(value: string): string {
  const d = new Date(`${value}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function localIsoDate(date: Date): string {
  const normalized = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return normalized.toISOString().slice(0, 10);
}

function formatZohoCountSummary(
  counts: Record<string, number | string | null> | undefined,
  labels: Record<string, string> = {}
): string {
  const entries = Object.entries(counts || {});
  if (!entries.length) return "-";
  return entries
    .map(([key, value]) => `${labels[key] || key.replace(/_/g, " ")}: ${value ?? "-"}`)
    .join(" | ");
}

function pickRecord<T>(record: Record<string, T> | undefined, keys: readonly string[]): Record<string, T> {
  const result: Record<string, T> = {};
  for (const key of keys) {
    if (record && Object.prototype.hasOwnProperty.call(record, key)) {
      result[key] = record[key];
    }
  }
  return result;
}

function suggestedResumeFrom(run: SyncRun): string {
  try {
    if (run.checkpoint_token) {
      const parsed = JSON.parse(run.checkpoint_token) as Record<string, unknown>;
      const candidates = [
        parsed.last_chunk_to,
        parsed.last_processed_to,
        parsed.last_voucher_date,
        parsed.last_success_date
      ];
      for (const candidate of candidates) {
        if (typeof candidate === "string" && isIsoDate(candidate)) {
          return nextIsoDay(candidate);
        }
      }
    }
  } catch {
    // ignore malformed checkpoint payload
  }
  return isIsoDate(run.date_from) ? run.date_from : "";
}

function responseHeader(headers: unknown, name: string): string | null {
  if (!headers || typeof headers !== "object") return null;
  const headerBag = headers as Record<string, unknown> & { get?: (key: string) => unknown };
  const rawValue = typeof headerBag.get === "function" ? headerBag.get(name) : headerBag[name.toLowerCase()] ?? headerBag[name];
  if (Array.isArray(rawValue)) {
    const first = rawValue.find((value): value is string => typeof value === "string");
    return first || null;
  }
  return typeof rawValue === "string" ? rawValue : null;
}

function filenameFromContentDisposition(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try {
      return decodeURIComponent(encoded.replace(/^"|"$/g, ""));
    } catch {
      return encoded.replace(/^"|"$/g, "");
    }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1]?.trim() || null;
}

async function apiErrorDetail(err: unknown, fallback: string): Promise<string> {
  const data = (err as { response?: { data?: unknown } })?.response?.data;
  if (data instanceof Blob) {
    const text = await data.text();
    if (!text) return fallback;
    try {
      const parsed = JSON.parse(text) as { detail?: string };
      return parsed.detail || fallback;
    } catch {
      return text;
    }
  }
  return (data as { detail?: string } | undefined)?.detail || fallback;
}

function isRequestTimeout(err: unknown): boolean {
  const item = err as { code?: string; message?: string } | null | undefined;
  return item?.code === "ECONNABORTED" || /timeout/i.test(String(item?.message || ""));
}

export default function SyncPage() {
  const toast = useToast();
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [books, setBooks] = useState<Book[]>([]);
  const [selectedBookId, setSelectedBookId] = useState<number | null>(getStoredBookId());
  const [history, setHistory] = useState<SyncRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [syncSource, setSyncSource] = useState<SyncSource>("tally");
  const [syncFromDate, setSyncFromDate] = useState("");
  const [syncToDate, setSyncToDate] = useState("");
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [strategy, setStrategy] = useState<SyncStrategy>("offline_only");
  const [offlineFile, setOfflineFile] = useState<File | null>(null);
  const [offlineSource, setOfflineSource] = useState<OfflineSource | null>(null);
  const [uploadingOffline, setUploadingOffline] = useState(false);
  const [agentStatus, setAgentStatus] = useState<AgentStatus | null>(null);
  const [workflowState, setWorkflowState] = useState<SyncWorkflowState | null>(null);
  const [zohoBusy, setZohoBusy] = useState<"test" | "counts" | null>(null);
  const [zohoConnection, setZohoConnection] = useState<ZohoConnectionStatus | null>(null);
  const [zohoCounts, setZohoCounts] = useState<ZohoResourceCounts | null>(null);
  const [zohoMasterResources, setZohoMasterResources] = useState<ZohoMasterResource[]>(
    DEFAULT_ZOHO_MASTER_RESOURCES
  );
  const [pairCode, setPairCode] = useState("");
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingMessage, setPairingMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [pairResetBusy, setPairResetBusy] = useState(false);
  const [showResetConfirm, setShowResetConfirm] = useState(false);
  const [runActionBusy, setRunActionBusy] = useState<{ runId: number; action: "accept" | "resume" } | null>(null);
  const [runActionMessage, setRunActionMessage] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [historyStatus, setHistoryStatus] = useState<string>("");
  const [historyModule, setHistoryModule] = useState<string>("");
  const [historyAgent, setHistoryAgent] = useState<string>("");
  const [historyDateFrom, setHistoryDateFrom] = useState<string>("");
  const [historyDateTo, setHistoryDateTo] = useState<string>("");
  const [historyPage, setHistoryPage] = useState(1);
  const [historyHasMore, setHistoryHasMore] = useState(false);
  const [downloadingCollector, setDownloadingCollector] = useState<"legacy" | "v2" | null>(null);
  const selectedCompany = useMemo(
    () => companies.find((company) => company.id === selectedCompanyId) || null,
    [companies, selectedCompanyId]
  );
  const selectedBook = useMemo(
    () => books.find((book) => book.id === selectedBookId) || null,
    [books, selectedBookId]
  );
  const sourceBooks = useMemo(
    () => (syncSource === "zoho_books" ? books.filter((book) => book.source_type === "zoho_books") : books),
    [books, syncSource]
  );
  const historyPageSize = 25;
  const strategyOptions = useMemo(() => {
    return ["offline_only"] as const;
  }, []);
  const isZohoSource = syncSource === "zoho_books";
  const selectedBookIsZohoReady = Boolean(selectedBook?.source_type === "zoho_books" && selectedBook.has_zoho_refresh_token);
  const hasZohoMasterSelection = zohoMasterResources.length > 0;
  const selectedZohoMasterCounts = useMemo(
    () => pickRecord(zohoCounts?.masters_total || zohoCounts?.masters_first_page, zohoMasterResources),
    [zohoCounts, zohoMasterResources]
  );
  const selectedZohoMasterErrors = useMemo(
    () => pickRecord(zohoCounts?.errors, zohoMasterResources),
    [zohoCounts, zohoMasterResources]
  );
  const canSyncMasters = isZohoSource
    ? Boolean(selectedCompanyId && selectedBookIsZohoReady && hasZohoMasterSelection)
    : Boolean(selectedCompanyId && workflowState?.can_sync_masters);
  const canSyncVouchers = isZohoSource
    ? Boolean(selectedCompanyId && selectedBookIsZohoReady && isIsoDate(syncFromDate) && isIsoDate(syncToDate))
    : Boolean(selectedCompanyId && workflowState?.can_sync_vouchers);

  async function loadCompanies() {
    try {
      const response = await api.get<Company[]>("/companies");
      const list = response.data || [];
      setCompanies(list);
      if (!selectedCompanyId && list[0]) {
        setSelectedCompanyId(list[0].id);
      }
    } catch {
      setCompanies([]);
    }
  }

  async function loadHistory(silent = false) {
    if (!silent) setLoading(true);
    try {
      const response = await api.get<SyncRun[]>("/sync/history", {
        params: {
          limit: historyPageSize,
          page: historyPage,
          company_id: selectedCompanyId || undefined,
          entity_book_id: selectedBookId || undefined,
          status: historyStatus || undefined,
          module: historyModule || undefined,
          agent_id: historyAgent || undefined,
          date_from: historyDateFrom || undefined,
          date_to: historyDateTo || undefined
        }
      });
      const rows = response.data || [];
      setHistory(rows);
      setHistoryHasMore(rows.length >= historyPageSize);
      if (selectedCompanyId) {
        const statusResp = await api.get<AgentStatus>(`/sync/agent/status/${selectedCompanyId}`);
        setAgentStatus(statusResp.data);
        const workflowResp = await api.get<SyncWorkflowState>("/sync/workflow-state", {
          params: {
            company_id: selectedCompanyId,
            entity_book_id: selectedBookId || undefined
          }
        });
        const nextWorkflow = workflowResp.data || null;
        setWorkflowState(nextWorkflow);
        if (!isZohoSource) {
          if (
            nextWorkflow?.dates_fresh_for_vouchers &&
            isIsoDate(nextWorkflow?.date_from) &&
            isIsoDate(nextWorkflow?.date_to)
          ) {
            setSyncFromDate(nextWorkflow.date_from);
            setSyncToDate(nextWorkflow.date_to);
          } else {
            setSyncFromDate("");
            setSyncToDate("");
          }
        }
      } else {
        setAgentStatus(null);
        setWorkflowState(null);
        setSyncFromDate("");
        setSyncToDate("");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    loadCompanies();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const syncFromStorage = () => {
      setSelectedCompanyId(getStoredCompanyId());
      setSelectedBookId(getStoredBookId());
    };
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
    const onSelectedBookChange = (event: Event) => {
      const payload = (event as CustomEvent<{ bookId?: number | null }>).detail;
      if (payload && typeof payload.bookId === "number") {
        setSelectedBookId(payload.bookId);
        return;
      }
      if (payload && payload.bookId === null) {
        setSelectedBookId(null);
        return;
      }
      syncFromStorage();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
    window.addEventListener(SELECTED_BOOK_EVENT, onSelectedBookChange as EventListener);
    window.addEventListener("storage", syncFromStorage);
    window.addEventListener("focus", syncFromStorage);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, onSelectedCompanyChange as EventListener);
      window.removeEventListener(SELECTED_BOOK_EVENT, onSelectedBookChange as EventListener);
      window.removeEventListener("storage", syncFromStorage);
      window.removeEventListener("focus", syncFromStorage);
    };
  }, []);

  useEffect(() => {
    if (selectedCompanyId) {
      localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
      window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: selectedCompanyId } }));
    } else {
      localStorage.removeItem(SELECTED_COMPANY_KEY);
      window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: null } }));
    }
    loadBooks(selectedCompanyId);
    setHistoryPage(1);
    if (historyPage === 1) {
      loadHistory();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId]);

  useEffect(() => {
    if (!selectedCompanyId) return;
    setHistoryPage(1);
    if (historyPage === 1) {
      loadHistory(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedBookId]);

  useEffect(() => {
    if (selectedBookId) {
      localStorage.setItem(SELECTED_BOOK_KEY, String(selectedBookId));
      window.dispatchEvent(new CustomEvent(SELECTED_BOOK_EVENT, { detail: { bookId: selectedBookId } }));
    } else {
      localStorage.removeItem(SELECTED_BOOK_KEY);
      window.dispatchEvent(new CustomEvent(SELECTED_BOOK_EVENT, { detail: { bookId: null } }));
    }
  }, [selectedBookId]);

  useEffect(() => {
    if (!selectedCompanyId) return;
    loadHistory(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historyPage, historyStatus, historyModule, historyAgent, historyDateFrom, historyDateTo]);

  useEffect(() => {
    if (!strategyOptions.some((option) => option === strategy)) {
      setStrategy("offline_only");
    }
  }, [strategy, strategyOptions]);

  useEffect(() => {
    const hasRunning = history.some((run) => run.status === "running" || run.status === "queued");
    if (!hasRunning) return;
    const timer = setInterval(() => {
      loadHistory(true);
    }, 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history]);

  function chooseSyncSource(nextSource: SyncSource) {
    setSyncSource(nextSource);
    setZohoCounts(null);
    if (nextSource !== "zoho_books") return;
    const currentBook = books.find((book) => book.id === selectedBookId);
    if (currentBook?.source_type !== "zoho_books") {
      const firstZohoBook = books.find((book) => book.source_type === "zoho_books" && book.is_active);
      if (firstZohoBook) setSelectedBookId(firstZohoBook.id);
    }
    const today = new Date();
    const from = new Date(today);
    from.setDate(today.getDate() - 30);
    if (!syncFromDate) setSyncFromDate(localIsoDate(from));
    if (!syncToDate) setSyncToDate(localIsoDate(today));
  }

  function selectZohoMasterResources(nextResources: ZohoMasterResource[]) {
    setZohoMasterResources(nextResources);
    setZohoCounts(null);
  }

  function toggleZohoMasterResource(resource: ZohoMasterResource) {
    setZohoCounts(null);
    setZohoMasterResources((current) => {
      if (current.includes(resource)) {
        return current.filter((item) => item !== resource);
      }
      return [...current, resource];
    });
  }

  async function triggerSync(module: string) {
    if (!selectedCompanyId) return;
    setTriggering(true);
    try {
      await api.post("/sync/trigger", {
        company_id: selectedCompanyId,
        entity_book_id: selectedBookId || null,
        sync_type: "manual",
        module,
        date_from: module === "vouchers" ? syncFromDate || null : null,
        date_to: module === "vouchers" ? syncToDate || null : null,
        strategy,
        load_mode: "full",
        offline_source_id: module === "vouchers" ? offlineSource?.id || null : null
      });
      setTimeout(() => loadHistory(), 1200);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Sync trigger failed.";
      toast.error(detail);
    } finally {
      setTriggering(false);
    }
  }

  async function triggerZohoSync(module: "masters" | "vouchers") {
    if (!selectedCompanyId) return;
    if (!selectedBookId) {
      toast.error("Select a Zoho Books book before fetching data.");
      return;
    }
    if (!selectedBookIsZohoReady) {
      toast.error("Selected book does not have a stored Zoho refresh token.");
      return;
    }
    if (module === "masters" && !hasZohoMasterSelection) {
      toast.error("Select at least one Zoho master group.");
      return;
    }
    if (module === "vouchers" && (!isIsoDate(syncFromDate) || !isIsoDate(syncToDate))) {
      toast.error("Select a valid From and To date for Zoho vouchers.");
      return;
    }
    setTriggering(true);
    try {
      await api.post("/sync/zoho-books/trigger", {
        company_id: selectedCompanyId,
        entity_book_id: selectedBookId || null,
        sync_type: "manual",
        module,
        date_from: module === "vouchers" ? syncFromDate : null,
        date_to: module === "vouchers" ? syncToDate : null,
        strategy: "zoho_books_api",
        load_mode: "full",
        offline_source_id: null,
        zoho_master_resources: module === "masters" ? zohoMasterResources : undefined
      });
      toast.success(`Zoho Books ${module} sync started.`);
      setTimeout(() => loadHistory(), 1200);
    } catch (err: unknown) {
      toast.error(await apiErrorDetail(err, "Zoho Books sync trigger failed."));
    } finally {
      setTriggering(false);
    }
  }

  async function testZohoConnection() {
    if (!selectedCompanyId || !selectedBookId) {
      toast.error("Select a Zoho Books book before testing.");
      return;
    }
    if (!selectedBookIsZohoReady) {
      toast.error("Selected book does not have a stored Zoho refresh token.");
      return;
    }
    setZohoBusy("test");
    try {
      const response = await api.get<ZohoConnectionStatus>("/sync/zoho-books/test-connection", {
        params: {
          company_id: selectedCompanyId,
          entity_book_id: selectedBookId
        }
      });
      setZohoConnection(response.data);
      toast.success(response.data.organization_name ? `Zoho connected: ${response.data.organization_name}` : "Zoho Books connected.");
    } catch (err: unknown) {
      toast.error(await apiErrorDetail(err, "Zoho Books connection failed."));
    } finally {
      setZohoBusy(null);
    }
  }

  async function loadZohoCounts() {
    if (!selectedCompanyId || !selectedBookId) {
      toast.error("Select a Zoho Books book before checking counts.");
      return;
    }
    if (!selectedBookIsZohoReady) {
      toast.error("Selected book does not have a stored Zoho refresh token.");
      return;
    }
    if (!isIsoDate(syncFromDate) || !isIsoDate(syncToDate)) {
      toast.error("Select a valid From and To date before checking Zoho counts.");
      return;
    }
    setZohoBusy("counts");
    setZohoCounts(null);
    try {
      const response = await api.get<ZohoResourceCounts>("/sync/zoho-books/resource-counts", {
        params: {
          company_id: selectedCompanyId,
          entity_book_id: selectedBookId,
          date_from: syncFromDate,
          date_to: syncToDate,
          master_resources: zohoMasterResources.join(",")
        },
        timeout: ZOHO_COUNTS_TIMEOUT_MS
      });
      setZohoCounts(response.data);
      toast.success("Zoho counts loaded.");
    } catch (err: unknown) {
      if (isRequestTimeout(err)) {
        toast.error("Zoho count check timed out. Try a smaller date range or retry.");
      } else {
        toast.error(await apiErrorDetail(err, "Zoho count check failed."));
      }
    } finally {
      setZohoBusy(null);
    }
  }

  async function uploadOfflineSource() {
    if (!selectedCompanyId || !offlineFile) return;
    const formData = new FormData();
    formData.append("company_id", String(selectedCompanyId));
    formData.append("xml_file", offlineFile);
    setUploadingOffline(true);
    try {
      const response = await api.post<OfflineSource>("/sync/offline-source", formData, {
        headers: { "Content-Type": "multipart/form-data" }
      });
      setOfflineSource(response.data);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Offline file upload failed.";
      toast.error(detail);
    } finally {
      setUploadingOffline(false);
    }
  }

  async function completeCollectorPairing() {
    const normalizedCode = pairCode.trim().toUpperCase().replace(/[\s-]/g, "");
    if (!normalizedCode) return;
    setPairingBusy(true);
    setPairingMessage(null);
    try {
      const response = await api.post<PairCompleteResult>("/sync/collector/pair/complete", {
        pair_code: normalizedCode,
        company_id: null
      });
      const data = response.data;
      setPairingMessage({
        kind: "success",
        text: `Collector ${data.agent_id} paired to your user in this license successfully.`
      });
      setPairCode("");
      await loadHistory(true);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Pairing failed.";
      setPairingMessage({ kind: "error", text: detail });
    } finally {
      setPairingBusy(false);
    }
  }

  async function loadBooks(entityId: number | null) {
    if (!entityId) {
      setBooks([]);
      setSelectedBookId(null);
      localStorage.removeItem(SELECTED_BOOK_KEY);
      return;
    }
    try {
      const response = await api.get<Book[]>(`/companies/${entityId}/books`);
      const list = (response.data || []).filter((book) => book.is_active);
      setBooks(list);
      const storedRaw = localStorage.getItem(SELECTED_BOOK_KEY);
      const storedId = storedRaw ? Number(storedRaw) : null;
      const fallbackId = list.find((book) => book.is_primary)?.id || list[0]?.id || null;
      const nextId = storedId && list.some((book) => book.id === storedId) ? storedId : fallbackId;
      setSelectedBookId(nextId);
    } catch {
      setBooks([]);
      setSelectedBookId(null);
    }
  }

  async function resetCollectorPairing() {
    if (!selectedCompanyId) return;
    setPairResetBusy(true);
    setPairingMessage(null);
    try {
      const response = await api.post<PairResetResult>("/sync/collector/pair/reset", {
        company_id: null
      });
      const data = response.data;
      setPairingMessage({
        kind: "success",
        text: `Your collector pairing reset complete. Revoked ${data.revoked_registration_count} registration(s), expired ${data.expired_pairing_count} pairing record(s).`
      });
      await loadHistory(true);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Pair reset failed.";
      setPairingMessage({ kind: "error", text: detail });
    } finally {
      setPairResetBusy(false);
    }
  }

  async function downloadCollectorApp(version: "legacy" | "v2") {
    const endpoint = version === "v2" ? "/sync/collector/v2/download" : "/sync/collector/download";
    const fallbackFilename = version === "v2" ? "tally_collector_agent_v2.zip" : "tally_collector_agent.zip";
    setDownloadingCollector(version);
    try {
      const response = await api.get<Blob>(endpoint, {
        responseType: "blob"
      });
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data]);
      const disposition = responseHeader(response.headers, "content-disposition");
      const filename = filenameFromContentDisposition(disposition) || fallbackFilename;
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err: unknown) {
      toast.error(await apiErrorDetail(err, "Collector app download failed."));
    } finally {
      setDownloadingCollector(null);
    }
  }

  async function cancelSync(runId: number) {
    setCancellingId(runId);
    try {
      await api.post(`/sync/cancel/${runId}`);
      await loadHistory(true);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Cancel failed.";
      toast.error(detail);
    } finally {
      setCancellingId(null);
    }
  }

  async function confirmResetCollectorPairing() {
    setShowResetConfirm(false);
    await resetCollectorPairing();
  }

  async function acceptProcessedRun(runId: number) {
    setRunActionBusy({ runId, action: "accept" });
    setRunActionMessage(null);
    try {
      const response = await api.post<SyncRun>(`/sync/history/${runId}/accept-partial`);
      const updated = response.data;
      setRunActionMessage({
        kind: "success",
        text: `Run #${updated.id} marked partial. Processed records kept: ${updated.records_processed.toLocaleString()}.`
      });
      await loadHistory(true);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Accept partial failed.";
      setRunActionMessage({ kind: "error", text: detail });
    } finally {
      setRunActionBusy(null);
    }
  }

  async function resumeRun(runId: number, dateFrom: string, dateTo: string) {
    setRunActionBusy({ runId, action: "resume" });
    setRunActionMessage(null);
    try {
      const response = await api.post<SyncRun>(`/sync/history/${runId}/resume`, {
        date_from: dateFrom || null,
        date_to: dateTo || null,
        reuse_current_run: true
      });
      const resumed = response.data;
      const resumedInPlace = resumed.id === runId;
      setRunActionMessage({
        kind: "success",
        text: resumedInPlace
          ? `Resume continued on same run #${resumed.id} for ${resumed.date_from || "-"} to ${resumed.date_to || "-"}.`
          : `Resume queued as run #${resumed.id} for ${resumed.date_from || "-"} to ${resumed.date_to || "-"}.`
      });
      await loadHistory(true);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Resume failed.";
      setRunActionMessage({ kind: "error", text: detail });
    } finally {
      setRunActionBusy(null);
    }
  }

  function applyHistoryFilters() {
    setHistoryPage(1);
  }

  function clearHistoryFilters() {
    setHistoryStatus("");
    setHistoryModule("");
    setHistoryAgent("");
    setHistoryDateFrom("");
    setHistoryDateTo("");
    setHistoryPage(1);
  }

  return (
    <div className="space-y-4 max-w-6xl">
      <h1 className="text-xl font-bold text-slate-900">Sync Management</h1>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <SearchableSelect
              value={selectedCompanyId}
              options={companies.map((company) => ({
                value: company.id,
                label: company.display_name || company.tally_company_name || `Company #${company.id}`,
                description:
                  company.tally_company_name && company.tally_company_name !== company.display_name
                    ? company.tally_company_name
                    : undefined,
                searchText: `${company.display_name || ""} ${company.tally_company_name || ""} ${company.id}`
              }))}
              onChange={setSelectedCompanyId}
              emptyLabel="No companies"
              placeholder="Select company"
              searchPlaceholder="Search company"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">
              {isZohoSource ? "Book" : "Book / Tally"}
            </label>
            <SearchableSelect
              value={selectedBookId}
              options={sourceBooks.map((book) => ({
                value: book.id,
                label: book.book_name,
                description:
                  book.source_type === "zoho_books"
                    ? book.zoho_organization_name || book.zoho_organization_id || "Zoho Books"
                    : book.tally_company_name || "Tally",
                searchText: `${book.book_name || ""} ${book.tally_company_name || ""} ${book.zoho_organization_name || ""} ${book.zoho_organization_id || ""} ${book.id}`
              }))}
              onChange={setSelectedBookId}
              emptyLabel="No books"
              placeholder="Select book"
              searchPlaceholder="Search book"
              disabled={!selectedCompanyId}
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Source</label>
            <div className="inline-flex h-9 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => chooseSyncSource("tally")}
                className={`px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition ${
                  syncSource === "tally" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Server className="w-3 h-3" />
                Tally
              </button>
              <button
                type="button"
                onClick={() => chooseSyncSource("zoho_books")}
                className={`px-3 rounded-md text-xs font-medium flex items-center gap-1.5 transition ${
                  syncSource === "zoho_books" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600 hover:text-slate-900"
                }`}
              >
                <Cloud className="w-3 h-3" />
                Zoho Books
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={syncFromDate}
              readOnly={!isZohoSource}
              onChange={(event) => {
                setSyncFromDate(event.target.value);
                setZohoCounts(null);
              }}
              className={`h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 focus:outline-none ${
                isZohoSource ? "bg-white focus:ring-2 focus:ring-primary-500" : "bg-slate-50 cursor-default"
              }`}
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={syncToDate}
              readOnly={!isZohoSource}
              onChange={(event) => {
                setSyncToDate(event.target.value);
                setZohoCounts(null);
              }}
              className={`h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 focus:outline-none ${
                isZohoSource ? "bg-white focus:ring-2 focus:ring-primary-500" : "bg-slate-50 cursor-default"
              }`}
            />
          </div>

          {!isZohoSource && (
            <>
              <div>
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Strategy</label>
                <select
                  value={strategy}
                  onChange={(event) => setStrategy(event.target.value as SyncStrategy)}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  {strategyOptions.map((option) => (
                    <option key={option} value={option}>
                      {option === "offline_only" ? "Collector" : option}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-end gap-2">
                <div>
                  <label className="block text-[10px] font-medium text-slate-500 mb-1">Offline XML</label>
                  <input
                    type="file"
                    accept=".xml,text/xml,application/xml"
                    onChange={(event) => setOfflineFile(event.target.files?.[0] || null)}
                    className="h-9 text-xs"
                  />
                </div>
                <button
                  onClick={uploadOfflineSource}
                  disabled={!selectedCompanyId || !offlineFile || uploadingOffline}
                  className="h-9 px-3 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
                >
                  {uploadingOffline ? "Uploading..." : "Upload XML"}
                </button>
              </div>
              {offlineSource && (
                <div className="text-[10px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                  offline_source_id #{offlineSource.id} - {offlineSource.filename}
                </div>
              )}
              {strategy === "offline_only" && (
                <div className="text-[10px] text-blue-700 bg-blue-50 border border-blue-200 rounded px-2 py-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <span>Use Collector app for local Tally extraction. Pairing applies to your user in this license.</span>
                    <button
                      type="button"
                      onClick={() => downloadCollectorApp("legacy")}
                      disabled={downloadingCollector !== null}
                      className="underline font-medium disabled:opacity-50"
                    >
                      {downloadingCollector === "legacy" ? "Downloading..." : "Download Legacy Collector"}
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadCollectorApp("v2")}
                      disabled={downloadingCollector !== null}
                      className="underline font-medium disabled:opacity-50"
                    >
                      {downloadingCollector === "v2" ? "Downloading..." : "Download Collector V2"}
                    </button>
                  </div>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-blue-700 mb-1">Collector Pair Code</label>
                      <input
                        type="text"
                        value={pairCode}
                        onChange={(event) => setPairCode(event.target.value)}
                        placeholder="Enter 8-char code"
                        className="h-8 px-2 rounded border border-blue-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-400 min-w-[180px]"
                      />
                    </div>
                    <button
                      onClick={completeCollectorPairing}
                      disabled={pairingBusy || !pairCode.trim()}
                      className="h-8 px-3 rounded border border-blue-300 text-xs font-medium bg-white hover:bg-blue-100 transition disabled:opacity-50"
                    >
                      {pairingBusy ? "Pairing..." : "Pair Collector"}
                    </button>
                    <button
                      onClick={() => setShowResetConfirm(true)}
                      disabled={pairResetBusy}
                      className="h-8 px-3 rounded border border-amber-300 text-xs font-medium bg-white hover:bg-amber-100 transition disabled:opacity-50"
                    >
                      {pairResetBusy ? "Resetting..." : "Reset My Pairing"}
                    </button>
                  </div>
                  {pairingMessage && (
                    <div
                      className={`text-[10px] rounded px-2 py-1 border ${
                        pairingMessage.kind === "success"
                          ? "text-emerald-700 bg-emerald-50 border-emerald-200"
                          : "text-red-700 bg-red-50 border-red-200"
                      }`}
                    >
                      {pairingMessage.text}
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {isZohoSource && (
            <div className="text-[10px] text-slate-700 bg-sky-50 border border-sky-200 rounded px-2 py-2 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={testZohoConnection}
                  disabled={zohoBusy !== null}
                  className="h-8 px-3 rounded border border-sky-300 text-xs font-medium bg-white hover:bg-sky-100 transition disabled:opacity-50 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${zohoBusy === "test" ? "animate-spin" : ""}`} />
                  Test Zoho
                </button>
                <button
                  type="button"
                  onClick={loadZohoCounts}
                  disabled={zohoBusy !== null || !isIsoDate(syncFromDate) || !isIsoDate(syncToDate)}
                  className="h-8 px-3 rounded border border-sky-300 text-xs font-medium bg-white hover:bg-sky-100 transition disabled:opacity-50 flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${zohoBusy === "counts" ? "animate-spin" : ""}`} />
                  {zohoBusy === "counts" ? "Counting..." : "Check Counts"}
                </button>
                {zohoConnection?.connected && (
                  <span className="font-medium text-emerald-700">
                    {zohoConnection.organization_name || zohoConnection.organization_id || "Connected"}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium text-slate-600">Masters</span>
                {ZOHO_MASTER_OPTIONS.map((option) => {
                  const checked = zohoMasterResources.includes(option.key);
                  return (
                    <label
                      key={option.key}
                      className={`h-7 px-2 rounded border text-[10px] font-medium flex items-center gap-1.5 cursor-pointer transition ${
                        checked
                          ? "border-sky-400 bg-white text-sky-800"
                          : "border-sky-200 bg-sky-50 text-slate-500 hover:bg-white"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleZohoMasterResource(option.key)}
                        className="h-3 w-3"
                      />
                      {option.label}
                    </label>
                  );
                })}
                <button
                  type="button"
                  onClick={() => selectZohoMasterResources([...DEFAULT_ZOHO_MASTER_RESOURCES])}
                  className="h-7 px-2 rounded border border-sky-200 bg-white text-[10px] font-medium text-slate-600 hover:bg-sky-100"
                >
                  Common
                </button>
                <button
                  type="button"
                  onClick={() => selectZohoMasterResources(ZOHO_MASTER_OPTIONS.map((option) => option.key))}
                  className="h-7 px-2 rounded border border-sky-200 bg-white text-[10px] font-medium text-slate-600 hover:bg-sky-100"
                >
                  All
                </button>
              </div>
              {zohoCounts && (
                <div className="space-y-1">
                  <div>Masters: {formatZohoCountSummary(selectedZohoMasterCounts, ZOHO_MASTER_LABELS)}</div>
                  <div>Vouchers: {formatZohoCountSummary(zohoCounts.transactions_total || zohoCounts.transactions_first_page)}</div>
                  {Object.keys(selectedZohoMasterErrors).length > 0 && (
                    <div className="text-amber-700">Some selected Zoho master endpoints were skipped.</div>
                  )}
                </div>
              )}
              {!zohoCounts && <div className="text-slate-500">Counts not loaded yet. Fetch can start directly.</div>}
            </div>
          )}

          {!isZohoSource && (
            <button
              onClick={() => triggerSync("dates")}
              disabled={triggering || !selectedCompanyId}
              className="h-9 px-4 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50 flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3 h-3 ${triggering ? "animate-spin" : ""}`} />
              Fetch Dates
            </button>
          )}

          <button
            onClick={() => (isZohoSource ? triggerZohoSync("masters") : triggerSync("masters"))}
            disabled={triggering || !canSyncMasters}
            className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" />
            {isZohoSource ? "Fetch Zoho Masters" : "Sync Masters"}
          </button>

          <button
            onClick={() => (isZohoSource ? triggerZohoSync("vouchers") : triggerSync("vouchers"))}
            disabled={triggering || !canSyncVouchers}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" />
            {isZohoSource ? "Fetch Zoho Vouchers" : "Sync Vouchers"}
          </button>
        </div>

      </div>

      {!isZohoSource && selectedCompanyId && agentStatus?.has_agent_job && agentStatus.job && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-2">Your Collector Job Status</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
            <div className="p-2 rounded border border-slate-200 bg-slate-50">
              <div className="text-slate-500">Job</div>
              <div className="font-semibold text-slate-800">
                #{agentStatus.job.id} (run #{agentStatus.job.sync_run_id})
              </div>
            </div>
            <div className="p-2 rounded border border-slate-200 bg-slate-50">
              <div className="text-slate-500">Agent</div>
              <div className="font-semibold text-slate-800">
                {agentStatus.job.agent_id || agentStatus.job.target_agent_id || "-"}
              </div>
            </div>
            <div className="p-2 rounded border border-slate-200 bg-slate-50">
              <div className="text-slate-500">Heartbeat</div>
              <div className={`${agentStatus.is_stale ? "text-red-700" : "text-slate-800"} font-semibold`}>
                {formatDateTime(agentStatus.job.heartbeat_at)}
              </div>
            </div>
            <div className="p-2 rounded border border-slate-200 bg-slate-50">
              <div className="text-slate-500">Status</div>
              <div className={`${agentStatus.is_stale ? "text-red-700" : "text-slate-800"} font-semibold capitalize`}>
                {agentStatus.job.status}
                {agentStatus.is_stale ? ` (stale > ${agentStatus.heartbeat_timeout_minutes}m)` : ""}
              </div>
            </div>
          </div>
          {agentStatus.job.error_summary && (
            <div className="mt-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
              {agentStatus.job.error_summary}
            </div>
          )}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-800">Sync History</h3>
            <p className="text-[11px] text-slate-500">
              Showing: {selectedCompany?.display_name || selectedCompany?.tally_company_name || "-"}
              {" / "}
              {selectedBook?.book_name || "All books"}
            </p>
          </div>
          <button
            onClick={() => loadHistory()}
            className="text-xs text-slate-400 hover:text-primary-600 transition flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
        </div>
        {runActionMessage && (
          <div
            className={`mx-4 mt-3 rounded border px-3 py-2 text-xs ${
              runActionMessage.kind === "success"
                ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                : "border-red-200 bg-red-50 text-red-700"
            }`}
          >
            {runActionMessage.text}
          </div>
        )}
        <div className="mx-4 mt-3 rounded border border-slate-200 bg-slate-50/60 p-3">
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Status</label>
              <select
                value={historyStatus}
                onChange={(event) => setHistoryStatus(event.target.value)}
                className="h-8 px-2 rounded border border-slate-200 text-xs bg-white"
              >
                <option value="">All</option>
                <option value="queued">Queued</option>
                <option value="running">Running</option>
                <option value="success">Success</option>
                <option value="partial">Partial</option>
                <option value="failed">Failed</option>
                <option value="cancelled">Cancelled</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Module</label>
              <select
                value={historyModule}
                onChange={(event) => setHistoryModule(event.target.value)}
                className="h-8 px-2 rounded border border-slate-200 text-xs bg-white"
              >
                <option value="">All</option>
                <option value="dates">Dates</option>
                <option value="masters">Masters</option>
                <option value="vouchers">Vouchers</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
              <input
                type="date"
                value={historyDateFrom}
                onChange={(event) => setHistoryDateFrom(event.target.value)}
                className="h-8 px-2 rounded border border-slate-200 text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
              <input
                type="date"
                value={historyDateTo}
                onChange={(event) => setHistoryDateTo(event.target.value)}
                className="h-8 px-2 rounded border border-slate-200 text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">Agent</label>
              <input
                type="text"
                value={historyAgent}
                onChange={(event) => setHistoryAgent(event.target.value)}
                placeholder="agent id"
                className="h-8 px-2 rounded border border-slate-200 text-xs bg-white min-w-[130px]"
              />
            </div>
            <button
              type="button"
              onClick={applyHistoryFilters}
              className="h-8 px-3 rounded border border-slate-300 text-xs font-medium bg-white hover:bg-slate-100"
            >
              Apply
            </button>
            <button
              type="button"
              onClick={clearHistoryFilters}
              className="h-8 px-3 rounded border border-slate-300 text-xs font-medium bg-white hover:bg-slate-100"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-slate-50">
                <th className="text-left py-2 px-3 font-semibold text-slate-500">ID</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Company</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Type</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Module</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Date Range</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Status</th>
                <th className="text-right py-2 px-3 font-semibold text-slate-500">Processed</th>
                <th className="text-right py-2 px-3 font-semibold text-slate-500">Failed</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Started</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">Duration</th>
                <th className="text-left py-2 px-3 font-semibold text-slate-500">By</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={11} className="text-center py-8 text-slate-400">
                    Loading...
                  </td>
                </tr>
              ) : history.length === 0 ? (
                <tr>
                  <td colSpan={11} className="text-center py-8 text-slate-400">
                    No sync runs yet
                  </td>
                </tr>
              ) : (
                history.map((run) => {
                  const company = companies.find((item) => item.id === run.company_id);
                  const runBook = books.find((item) => item.id === run.entity_book_id);
                  const hasError = Boolean(run.error_summary) || run.status === "failed" || run.status === "partial";
                  const expanded = expandedRunId === run.id;

                  return (
                    <FragmentRow
                      key={run.id}
                      run={run}
                      companyName={company?.display_name || `#${run.company_id}`}
                      bookName={runBook?.book_name || (run.entity_book_id ? `Book #${run.entity_book_id}` : "All books")}
                      hasError={hasError}
                      expanded={expanded}
                      onToggle={() => setExpandedRunId(expanded ? null : run.id)}
                      onCancel={() => cancelSync(run.id)}
                      cancelling={cancellingId === run.id}
                      onAcceptPartial={() => acceptProcessedRun(run.id)}
                      onResume={(dateFrom, dateTo) => resumeRun(run.id, dateFrom, dateTo)}
                      actionBusy={runActionBusy?.runId === run.id ? runActionBusy.action : null}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <div className="px-4 py-2 border-t border-slate-100 bg-slate-50/60 flex items-center justify-between text-xs">
          <div>Page {historyPage}</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={historyPage <= 1 || loading}
              onClick={() => setHistoryPage((current) => Math.max(1, current - 1))}
              className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={!historyHasMore || loading}
              onClick={() => setHistoryPage((current) => current + 1)}
              className="h-8 px-3 rounded border border-slate-200 bg-white disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
      <ConfirmDialog
        open={showResetConfirm}
        title="Reset Collector Pairing"
        message="Reset your collector pairing for this license? Active collector token will be revoked."
        confirmLabel="Reset Pairing"
        destructive
        busy={pairResetBusy}
        onCancel={() => setShowResetConfirm(false)}
        onConfirm={confirmResetCollectorPairing}
      />
    </div>
  );
}

type SearchableSelectOption = {
  value: number;
  label: string;
  description?: string;
  searchText?: string;
};

function normalizeSearch(value: string): string {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function SearchableSelect({
  value,
  options,
  onChange,
  emptyLabel,
  placeholder,
  searchPlaceholder,
  disabled = false
}: {
  value: number | null;
  options: SearchableSelectOption[];
  onChange: (next: number | null) => void;
  emptyLabel: string;
  placeholder: string;
  searchPlaceholder: string;
  disabled?: boolean;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const selected = options.find((option) => option.value === value) || null;
  const selectedLabel = selected?.label || "";
  const filteredOptions = useMemo(() => {
    const q = normalizeSearch(query);
    if (!q) return options;
    return options.filter((option) => {
      const haystack = normalizeSearch(`${option.label} ${option.description || ""} ${option.searchText || ""}`);
      return haystack.includes(q);
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(0);
  }, [open, query, options.length]);

  useEffect(() => {
    function closeOnOutsideClick(event: MouseEvent) {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }

    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, []);

  function choose(option: SearchableSelectOption) {
    onChange(option.value);
    setOpen(false);
    setQuery("");
    requestAnimationFrame(() => inputRef.current?.blur());
  }

  return (
    <div ref={wrapperRef} className="relative min-w-[280px]">
      <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
      <input
        ref={inputRef}
        type="text"
        value={open ? query : selectedLabel}
        onFocus={() => {
          if (disabled) return;
          setOpen(true);
          setQuery("");
        }}
        onChange={(event) => {
          setQuery(event.target.value);
          setOpen(true);
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setActiveIndex((current) => Math.min(current + 1, Math.max(0, filteredOptions.length - 1)));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setActiveIndex((current) => Math.max(0, current - 1));
          } else if (event.key === "Enter") {
            event.preventDefault();
            const active = filteredOptions[activeIndex];
            if (active) choose(active);
          } else if (event.key === "Escape") {
            setOpen(false);
            setQuery("");
            inputRef.current?.blur();
          }
        }}
        disabled={disabled}
        placeholder={open ? searchPlaceholder : placeholder}
        className="h-9 w-full rounded-lg border border-slate-200 bg-white pl-8 pr-8 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-slate-50 disabled:text-slate-400"
      />
      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
      {open && !disabled && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg">
          {filteredOptions.length === 0 ? (
            <div className="px-3 py-2 text-xs text-slate-400">{query.trim() ? "No matches" : emptyLabel}</div>
          ) : (
            filteredOptions.map((option, index) => {
              const isSelected = option.value === value;
              const isActive = index === activeIndex;
              return (
                <button
                  key={option.value}
                  type="button"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(option)}
                  className={`w-full px-3 py-2 text-left text-xs transition ${
                    isActive || isSelected ? "bg-primary-50 text-primary-800" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="block truncate font-medium">{option.label}</span>
                  {option.description && (
                    <span className="block truncate text-[10px] text-slate-500">{option.description}</span>
                  )}
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function FragmentRow({
  run,
  companyName,
  bookName,
  hasError,
  expanded,
  onToggle,
  onCancel,
  cancelling,
  onAcceptPartial,
  onResume,
  actionBusy,
}: {
  run: SyncRun;
  companyName: string;
  bookName: string;
  hasError: boolean;
  expanded: boolean;
  onToggle: () => void;
  onCancel: () => void;
  cancelling: boolean;
  onAcceptPartial: () => void;
  onResume: (dateFrom: string, dateTo: string) => void;
  actionBusy: "accept" | "resume" | null;
}) {
  const isActive = run.status === "running" || run.status === "queued";
  const canRecover = (run.module || "").toLowerCase() === "vouchers" && (run.status === "failed" || run.status === "partial");
  const [resumeFrom, setResumeFrom] = useState<string>(() => suggestedResumeFrom(run));
  const [resumeTo, setResumeTo] = useState<string>(() => (isIsoDate(run.date_to) ? run.date_to : ""));
  const canResumeSubmit = Boolean(isIsoDate(resumeFrom) && isIsoDate(resumeTo));

  return (
    <>
      <tr
        onClick={() => {
          if (hasError) onToggle();
        }}
        className={`border-b border-slate-50 hover:bg-slate-50/50 ${hasError ? "cursor-pointer" : ""}`}
      >
        <td className="py-2 px-3">#{run.id}</td>
        <td className="py-2 px-3 text-slate-700">
          <div className="font-medium">{companyName}</div>
          <div className="text-[10px] text-slate-500">{bookName}</div>
        </td>
        <td className="py-2 px-3 capitalize">{run.sync_type}</td>
        <td className="py-2 px-3">{run.module || "all"}</td>
        <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
          {run.date_from && run.date_to ? `${run.date_from} - ${run.date_to}` : "-"}
        </td>
        <td className="py-2 px-3">
          <div className="flex items-center gap-1.5">
            {statusIcon(run.status)}
            <span className="capitalize text-slate-600">{run.status}</span>
            {hasError && (expanded ? <ChevronDown className="w-3 h-3 text-slate-400" /> : <ChevronRight className="w-3 h-3 text-slate-400" />)}
            {isActive && (
              <button
                onClick={(e) => { e.stopPropagation(); onCancel(); }}
                disabled={cancelling}
                title="Cancel this sync"
                className="ml-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 disabled:opacity-50 transition"
              >
                {cancelling ? "..." : "Cancel"}
              </button>
            )}
          </div>
        </td>
        <td className="py-2 px-3 text-right">{run.records_processed.toLocaleString()}</td>
        <td className="py-2 px-3 text-right">{run.records_failed > 0 ? <span className="text-red-600">{run.records_failed}</span> : "0"}</td>
        <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{formatDateTime(run.started_at)}</td>
        <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
          <span className={isActive ? "text-amber-600 font-medium" : ""}>{formatDuration(run.started_at, run.finished_at)}</span>
        </td>
        <td className="py-2 px-3 text-slate-500">{run.triggered_by || "-"}</td>
      </tr>

      {isActive && (
        <tr className="border-b border-blue-100 bg-blue-50/60">
          <td colSpan={11} className="px-4 py-2">
            <ProgressStrip run={run} />
          </td>
        </tr>
      )}

      {expanded && hasError && (
        <tr className="border-b border-red-100 bg-red-50">
          <td colSpan={11} className="py-2 px-6">
            <p className="text-[11px] font-semibold text-red-700 mb-0.5">Error Details</p>
            <pre className="text-[11px] text-red-800 whitespace-pre-wrap font-mono">{run.error_summary || "No error summary available."}</pre>
            {canRecover && (
              <div className="mt-3 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      onAcceptPartial();
                    }}
                    disabled={actionBusy !== null || (run.records_processed || 0) <= 0}
                    className="h-8 px-3 rounded border border-emerald-300 text-[11px] font-medium bg-white hover:bg-emerald-100 transition disabled:opacity-50"
                  >
                    {actionBusy === "accept" ? "Accepting..." : "Add Processed Data"}
                  </button>
                  <span className="text-[10px] text-red-700">
                    Keep currently imported vouchers and mark this run as partial.
                  </span>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-[10px] font-medium text-red-700 mb-1">Resume From</label>
                    <input
                      type="date"
                      value={resumeFrom}
                      onChange={(event) => setResumeFrom(event.target.value)}
                      className="h-8 px-2 rounded border border-red-200 text-[11px] bg-white focus:outline-none focus:ring-2 focus:ring-red-300"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-red-700 mb-1">Resume To</label>
                    <input
                      type="date"
                      value={resumeTo}
                      onChange={(event) => setResumeTo(event.target.value)}
                      className="h-8 px-2 rounded border border-red-200 text-[11px] bg-white focus:outline-none focus:ring-2 focus:ring-red-300"
                    />
                  </div>
                  <button
                    onClick={(event) => {
                      event.stopPropagation();
                      if (!canResumeSubmit) return;
                      onResume(resumeFrom, resumeTo);
                    }}
                    disabled={actionBusy !== null || !canResumeSubmit}
                    className="h-8 px-3 rounded border border-blue-300 text-[11px] font-medium bg-white hover:bg-blue-100 transition disabled:opacity-50"
                  >
                    {actionBusy === "resume" ? "Resuming..." : "Resume From Checkpoint"}
                  </button>
                </div>
              </div>
            )}
          </td>
        </tr>
      )}
    </>
  );
}

function ProgressStrip({ run }: { run: SyncRun }) {
  const hasWindows = run.total_records > 0;
  const pct = hasWindows ? Math.min(100, Math.round((run.windows_done / run.total_records) * 100)) : null;

  return (
    <div className="flex items-center gap-3">
      {/* Live transaction counter */}
      <div className="flex items-center gap-1.5 shrink-0">
        <RefreshCw className="w-3 h-3 text-blue-500 animate-spin" />
        <span className="text-[11px] font-semibold text-blue-700">
          {run.records_processed.toLocaleString()} txns fetched
        </span>
        {run.records_failed > 0 && (
          <span className="text-[11px] text-red-600 font-medium">
            - {run.records_failed} failed
          </span>
        )}
      </div>

      {/* Progress bar */}
      <div className="flex-1 flex items-center gap-2">
        <div className="flex-1 bg-blue-100 rounded-full h-1.5 overflow-hidden">
          {pct !== null ? (
            <div
              className="h-full bg-blue-500 rounded-full transition-all duration-700"
              style={{ width: `${pct}%` }}
            />
          ) : (
            // Indeterminate bar for masters phase
            <div className="h-full w-1/3 bg-blue-400 rounded-full animate-indeterminate" />
          )}
        </div>
        {pct !== null && (
          <span className="text-[10px] text-blue-600 font-medium shrink-0 w-8 text-right">
            {pct}%
          </span>
        )}
      </div>

      {/* Current step note */}
      <span className="text-[10px] text-slate-500 truncate max-w-xs shrink-0">
        {[run.stage, run.stage_status].filter(Boolean).join(" / ")} {run.progress_note || ""}
      </span>
    </div>
  );
}

