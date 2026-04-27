import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle,
  ChevronDown,
  ChevronRight,
  Clock,
  Play,
  RefreshCw,
  XCircle
} from "lucide-react";
import api from "../../../lib/api";
import { formatDateTime } from "../../../lib/utils";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
};

type SyncRun = {
  id: number;
  company_id: number;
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
    date_from: string | null;
    date_to: string | null;
    assigned_at: string | null;
    heartbeat_at: string | null;
    completed_at: string | null;
    error_summary: string | null;
  } | null;
};

const SELECTED_COMPANY_KEY = "selected_company_id";

function getStoredCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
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

export default function SyncPage() {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedCompanyId, setSelectedCompanyId] = useState<number | null>(getStoredCompanyId());
  const [history, setHistory] = useState<SyncRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [triggering, setTriggering] = useState(false);
  const [testResult, setTestResult] = useState<{ connected: boolean; error?: string } | null>(null);
  const [syncFromDate, setSyncFromDate] = useState("");
  const [syncToDate, setSyncToDate] = useState("");
  const [expandedRunId, setExpandedRunId] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [strategy, setStrategy] = useState("hybrid");
  const [offlineFile, setOfflineFile] = useState<File | null>(null);
  const [offlineSource, setOfflineSource] = useState<OfflineSource | null>(null);
  const [uploadingOffline, setUploadingOffline] = useState(false);
  const [agentStatus, setAgentStatus] = useState<AgentStatus | null>(null);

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
        params: { limit: 30, company_id: selectedCompanyId || undefined }
      });
      setHistory(response.data || []);
      if (selectedCompanyId) {
        const statusResp = await api.get<AgentStatus>(`/sync/agent/status/${selectedCompanyId}`);
        setAgentStatus(statusResp.data);
      } else {
        setAgentStatus(null);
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
    if (selectedCompanyId) {
      localStorage.setItem(SELECTED_COMPANY_KEY, String(selectedCompanyId));
    } else {
      localStorage.removeItem(SELECTED_COMPANY_KEY);
    }
    loadHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCompanyId]);

  useEffect(() => {
    const hasRunning = history.some((run) => run.status === "running" || run.status === "queued");
    if (!hasRunning) return;
    const timer = setInterval(() => {
      loadHistory(true);
    }, 8000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [history]);

  async function triggerSync(module: string) {
    if (!selectedCompanyId) return;
    setTriggering(true);
    try {
      await api.post("/sync/trigger", {
        company_id: selectedCompanyId,
        sync_type: "manual",
        module,
        date_from: syncFromDate || null,
        date_to: syncToDate || null,
        strategy,
        load_mode: "full",
        offline_source_id: offlineSource?.id || null
      });
      setTimeout(() => loadHistory(), 1200);
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail ||
        "Sync trigger failed.";
      window.alert(detail);
    } finally {
      setTriggering(false);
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
      window.alert(detail);
    } finally {
      setUploadingOffline(false);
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
      window.alert(detail);
    } finally {
      setCancellingId(null);
    }
  }

  async function testConnection() {
    if (!selectedCompanyId) return;
    setTestResult(null);
    try {
      const response = await api.post("/sync/test-connection", null, {
        params: { company_id: selectedCompanyId }
      });
      setTestResult({ connected: Boolean(response.data?.connected), error: response.data?.error });
    } catch (err: unknown) {
      const detail =
        (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail || "Test failed.";
      setTestResult({ connected: false, error: detail });
    }
  }

  return (
    <div className="space-y-4 max-w-6xl">
      <h1 className="text-xl font-bold text-slate-900">Sync Management</h1>

      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap gap-3 items-end">
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Company</label>
            <select
              value={selectedCompanyId ?? ""}
              onChange={(event) => setSelectedCompanyId(event.target.value ? Number(event.target.value) : null)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500 min-w-[280px]"
            >
              {companies.length === 0 ? (
                <option value="">No companies</option>
              ) : (
                companies.map((company) => (
                  <option key={company.id} value={company.id}>
                    {company.display_name || company.tally_company_name || `Company #${company.id}`}
                  </option>
                ))
              )}
            </select>
          </div>

          <button
            onClick={testConnection}
            disabled={!selectedCompanyId}
            className="h-9 px-4 rounded-lg border border-slate-200 text-xs font-medium hover:bg-slate-50 transition disabled:opacity-50"
          >
            Test Connection
          </button>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={syncFromDate}
              onChange={(event) => setSyncFromDate(event.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={syncToDate}
              onChange={(event) => setSyncToDate(event.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>

          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-1">Strategy</label>
            <select
              value={strategy}
              onChange={(event) => setStrategy(event.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="hybrid">hybrid</option>
              <option value="live_only">live_only</option>
              <option value="offline_only">offline_only</option>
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
            <div className="text-[10px] text-blue-700 bg-blue-50 border border-blue-200 rounded px-2 py-1 flex items-center gap-2">
              <span>Use local collector app for offline_only strategy.</span>
              <a
                href={`${(import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8014/api")}/sync/collector/download`}
                target="_blank"
                rel="noreferrer"
                className="underline font-medium"
              >
                Download Collector App
              </a>
            </div>
          )}

          <button
            onClick={() => triggerSync("masters")}
            disabled={triggering || !selectedCompanyId}
            className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" />
            Sync Masters
          </button>

          <button
            onClick={() => triggerSync("vouchers")}
            disabled={triggering || !selectedCompanyId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" />
            Sync Vouchers
          </button>

          <button
            onClick={() => triggerSync("all")}
            disabled={triggering || !selectedCompanyId}
            className="h-9 px-4 rounded-lg bg-violet-600 text-white text-xs font-medium hover:bg-violet-700 transition disabled:opacity-50 flex items-center gap-1.5"
          >
            <Play className="w-3 h-3" />
            Full Sync
          </button>
        </div>

        {testResult && (
          <div
            className={`mt-3 p-3 rounded-lg text-xs ${
              testResult.connected ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-800"
            }`}
          >
            {testResult.connected ? "Connection successful." : `Connection failed: ${testResult.error || "Unknown error"}`}
          </div>
        )}
      </div>

      {selectedCompanyId && agentStatus?.has_agent_job && agentStatus.job && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <h3 className="text-sm font-semibold text-slate-800 mb-2">Collector Agent Status</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-2 text-xs">
            <div className="p-2 rounded border border-slate-200 bg-slate-50">
              <div className="text-slate-500">Job</div>
              <div className="font-semibold text-slate-800">
                #{agentStatus.job.id} (run #{agentStatus.job.sync_run_id})
              </div>
            </div>
            <div className="p-2 rounded border border-slate-200 bg-slate-50">
              <div className="text-slate-500">Agent</div>
              <div className="font-semibold text-slate-800">{agentStatus.job.agent_id || "-"}</div>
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
          <h3 className="text-sm font-semibold text-slate-800">Sync History</h3>
          <button
            onClick={() => loadHistory()}
            className="text-xs text-slate-400 hover:text-primary-600 transition flex items-center gap-1"
          >
            <RefreshCw className="w-3 h-3" />
            Refresh
          </button>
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
                  const hasError = Boolean(run.error_summary);
                  const expanded = expandedRunId === run.id;

                  return (
                    <FragmentRow
                      key={run.id}
                      run={run}
                      companyName={company?.display_name || `#${run.company_id}`}
                      hasError={hasError}
                      expanded={expanded}
                      onToggle={() => setExpandedRunId(expanded ? null : run.id)}
                      onCancel={() => cancelSync(run.id)}
                      cancelling={cancellingId === run.id}
                    />
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function FragmentRow({
  run,
  companyName,
  hasError,
  expanded,
  onToggle,
  onCancel,
  cancelling,
}: {
  run: SyncRun;
  companyName: string;
  hasError: boolean;
  expanded: boolean;
  onToggle: () => void;
  onCancel: () => void;
  cancelling: boolean;
}) {
  const isActive = run.status === "running" || run.status === "queued";

  return (
    <>
      <tr
        onClick={() => {
          if (hasError) onToggle();
        }}
        className={`border-b border-slate-50 hover:bg-slate-50/50 ${hasError ? "cursor-pointer" : ""}`}
      >
        <td className="py-2 px-3">#{run.id}</td>
        <td className="py-2 px-3 text-slate-700">{companyName}</td>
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
                {cancelling ? "…" : "Cancel"}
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
            <pre className="text-[11px] text-red-800 whitespace-pre-wrap font-mono">{run.error_summary}</pre>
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
            · {run.records_failed} failed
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



