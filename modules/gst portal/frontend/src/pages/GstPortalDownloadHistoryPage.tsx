import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";
import api from "../../../../../platform/frontend/src/lib/api";

type DownloadRecord = {
  quarter: string;
  month: string;
  return_type: string;
  format: string;
  status: string;
  file_path: string;
  file_name: string;
  file_exists?: boolean;
  download_date: string;
  message?: string;
};

type AutomationRun = {
  id: string;
  status: string;
  progress: number;
  messages: string[];
  downloaded_files: string[];
  download_records?: DownloadRecord[];
  company_name: string;
  financial_year: string;
  return_type: string;
  error?: string;
  created_at: string;
  updated_at: string;
};

type HistoryRow = DownloadRecord & {
  run_id: string;
  financial_year: string;
  created_at: string;
};

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return undefined;
}

function fileNameFromPath(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() || filePath;
}

function formatQuarterLabel(value: string) {
  const txt = String(value || "").toUpperCase();
  if (txt === "Q1") return "Quarter 1";
  if (txt === "Q2") return "Quarter 2";
  if (txt === "Q3") return "Quarter 3";
  if (txt === "Q4") return "Quarter 4";
  return value || "-";
}

function normalizeDownloadRecord(raw: unknown): DownloadRecord {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    quarter: asText(row.quarter, "-"),
    month: asText(row.month, "-"),
    return_type: asText(row.return_type, "GSTR3B"),
    format: asText(row.format, "-"),
    status: asText(row.status, "-"),
    file_path: asText(row.file_path, ""),
    file_name: asText(row.file_name, ""),
    file_exists: asOptionalBoolean(row.file_exists ?? row.fileExists),
    download_date: asText(row.download_date, new Date().toISOString()),
    message: asText(row.message, ""),
  };
}

function recordFileMissing(row: Pick<DownloadRecord, "file_path" | "file_exists" | "status">): boolean {
  const status = String(row.status || "").trim().toLowerCase();
  return Boolean(row.file_path) && (row.file_exists === false || status === "missing_file" || status.includes("missing file"));
}

function canUseDownloadedFile(row: Pick<DownloadRecord, "file_path" | "file_exists" | "status">): boolean {
  return Boolean(row.file_path) && !recordFileMissing(row);
}

function formatRecordStatus(value: string): string {
  const status = String(value || "").trim().toLowerCase();
  if (status === "missing_file" || status.includes("missing file")) return "Missing file";
  if (status === "downloaded") return "Downloaded";
  if (status === "failed") return "Failed";
  if (status === "completed") return "Completed";
  return value || "-";
}

function normalizeAutomationRun(raw: unknown): AutomationRun {
  const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const downloadedFiles = Array.isArray(data.downloaded_files)
    ? data.downloaded_files.map((item) => asText(item, "")).filter(Boolean)
    : [];
  const messages = Array.isArray(data.messages)
    ? data.messages.map((item) => asText(item, "")).filter(Boolean)
    : [];
  const downloadRecords = Array.isArray(data.download_records)
    ? data.download_records.map((item) => normalizeDownloadRecord(item))
    : [];

  return {
    id: asText(data.id, ""),
    status: asText(data.status, "failed"),
    progress: Math.max(0, Math.min(100, asNumber(data.progress, 0))),
    messages,
    downloaded_files: downloadedFiles,
    download_records: downloadRecords,
    company_name: asText(data.company_name, ""),
    financial_year: asText(data.financial_year, ""),
    return_type: asText(data.return_type, "GSTR3B"),
    error: asText(data.error, ""),
    created_at: asText(data.created_at, new Date().toISOString()),
    updated_at: asText(data.updated_at, new Date().toISOString()),
  };
}

export default function GstPortalDownloadHistoryPage() {
  const toast = useToast();
  const [history, setHistory] = useState<AutomationRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadHistory() {
      setLoading(true);
      setError("");
      try {
        const response = await api.get<AutomationRun[]>("/compliance/gst/automation/history", {
          params: { include_all_users: 1 },
        });
        if (cancelled) return;
        const rows = Array.isArray(response.data) ? response.data.map((item) => normalizeAutomationRun(item)) : [];
        setHistory(rows);
      } catch (err: any) {
        if (cancelled) return;
        setHistory([]);
        setError(err?.response?.data?.detail || "Failed to load download history.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadHistory();
    return () => {
      cancelled = true;
    };
  }, []);

  const historyRows: HistoryRow[] = useMemo(
    () =>
      history
        .flatMap((item) => {
          const records = item.download_records || [];
          if (!records.length) {
            return (item.downloaded_files || []).map((filePath) => ({
              run_id: item.id,
              financial_year: item.financial_year,
              created_at: item.created_at,
              quarter: "-",
              month: "-",
              return_type: item.return_type,
              format: "-",
              status: item.status || "-",
              file_path: filePath,
              file_name: fileNameFromPath(filePath),
              file_exists: undefined,
              download_date: item.updated_at || item.created_at,
              message: "",
            }));
          }
          return records.map((record) => ({
            ...record,
            run_id: item.id,
            financial_year: item.financial_year,
            created_at: item.created_at,
            file_name: record.file_name || fileNameFromPath(record.file_path || ""),
            download_date: record.download_date || item.updated_at || item.created_at,
          }));
        })
        .sort((a, b) => new Date(b.download_date || b.created_at).getTime() - new Date(a.download_date || a.created_at).getTime()),
    [history],
  );

  async function openDownloadedFile(filePath: string) {
    try {
      const response = await api.get("/compliance/gst/automation/files", {
        params: { file_path: filePath },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      window.open(url, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Unable to open downloaded file.");
    }
  }

  async function downloadFile(filePath: string) {
    try {
      const response = await api.get("/compliance/gst/automation/files", {
        params: { file_path: filePath },
        responseType: "blob",
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileNameFromPath(filePath);
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Unable to download file.");
    }
  }

  return (
    <div className="max-w-6xl space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h2 className="text-sm font-semibold text-slate-900">Download History</h2>
        <p className="mt-1 text-xs text-slate-500">GST portal downloaded file records.</p>

        {error ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
        ) : null}

        {loading ? (
          <p className="mt-3 text-xs text-slate-500">Loading download history...</p>
        ) : null}

        {!loading && !historyRows.length ? (
          <p className="mt-3 text-xs text-slate-500">No download history found.</p>
        ) : null}

        {historyRows.length ? (
          <div className="mt-3 overflow-auto border border-slate-200 rounded-lg">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold">Download Date</th>
                  <th className="text-left px-3 py-2 font-semibold">Financial Year</th>
                  <th className="text-left px-3 py-2 font-semibold">Quarter</th>
                  <th className="text-left px-3 py-2 font-semibold">Month</th>
                  <th className="text-left px-3 py-2 font-semibold">GSTR Type</th>
                  <th className="text-left px-3 py-2 font-semibold">File Format</th>
                  <th className="text-left px-3 py-2 font-semibold">File Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {historyRows.map((row, index) => {
                  const usableFile = canUseDownloadedFile(row);
                  return (
                    <tr key={`${row.run_id}-${row.file_path}-${index}`} className="border-t border-slate-100">
                      <td className="px-3 py-2 text-slate-600">{new Date(row.download_date || row.created_at).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-600">{row.financial_year || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{formatQuarterLabel(row.quarter)}</td>
                      <td className="px-3 py-2 text-slate-600">{row.month || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{row.return_type || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{row.format || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{row.file_name || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{formatRecordStatus(row.status)}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {usableFile ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void openDownloadedFile(row.file_path)}
                                className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              >
                                View
                              </button>
                              <button
                                type="button"
                                onClick={() => void downloadFile(row.file_path)}
                                className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              >
                                Download
                              </button>
                            </>
                          ) : row.file_path ? (
                            <span className="text-[11px] text-amber-700">File missing</span>
                          ) : (
                            <span className="text-[11px] text-slate-400">No file</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </div>
  );
}
