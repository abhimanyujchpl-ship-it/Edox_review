import { useEffect, useMemo, useState } from "react";
import { Download, FileCheck2, Loader2, Trash2 } from "lucide-react";
import {
  deleteTaxpayerTraceFile,
  deleteTaxpayerTraceHistoryDocument,
  downloadTaxpayerTraceFile,
  downloadTaxpayerTraceHistoryFile,
  fetchTaxpayerTraceDownloadHistory,
  fetchTaxpayerTraceDownloads,
  fetchTaxpayerTraceDownloadsCache,
  redownloadTaxpayerTraceFile,
  selectTaxpayerTraceDownloadRow,
  TRACES_TAXPAYER_SESSION_TYPE,
} from "../../services/tracesApi";
import type { TracesSessionType } from "../../services/tracesApi";
import { getTracesEntityStore, patchTracesEntityStore } from "../../services/tracesStore";
import { useTracesSessionStatus } from "../../components/traces/useTracesSessionStatus";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import { useTracesToast } from "../../components/traces/useTracesToast";
import { useTracesModuleContext } from "../../components/traces/TracesModuleContext";

type DownloadRow = {
  id: number;
  request_date: string | null;
  request_number: string | null;
  assessment_year: string | null;
  ack_no: string | null;
  form_type: string | null;
  file_processed: string | null;
  traces_status: string | null;
  status?: string | null;
  remarks: string | null;
  local_file_status: string | null;
  file_available?: boolean | null;
};
type DownloadHistoryRow = {
  id: number;
  request_number: string | null;
  original_file_name: string | null;
  downloaded_at: string | null;
  has_file?: boolean | null;
  file_available?: boolean | null;
};

type DownloadMode = "requestNumber" | "dateRange" | "viewAll";

const PAGE_SIZE = 10;
const DOWNLOADS_PAN_SESSION_TYPE: TracesSessionType = TRACES_TAXPAYER_SESSION_TYPE;

function isDownloadsPanRow(row: unknown) {
  if (!row || typeof row !== "object") return false;
  const record = row as Record<string, any>;
  const values = record.values && typeof record.values === "object" ? record.values as Record<string, unknown> : {};
  const assessmentYear = String(record.assessment_year ?? record.assessmentYear ?? values["Assessment Year"] ?? "").trim();
  const ackNo = String(record.ack_no ?? record.ackNo ?? values["Ack No."] ?? values["Ack No"] ?? "").trim();
  const hasDeductorOnlyFields = Boolean(record.financial_year ?? record.financialYear ?? record.quarter ?? values["Financial Year"] ?? values.Quarter);
  return Boolean(assessmentYear || ackNo || !hasDeductorOnlyFields);
}

function onlyDownloadsPanRows(rows: unknown): DownloadRow[] {
  return Array.isArray(rows) ? rows.filter(isDownloadsPanRow) as DownloadRow[] : [];
}

function statusClass(status: string) {
  const s = status.toLowerCase();
  if (s.includes("available") || s.includes("processed")) return "bg-emerald-100 text-emerald-700 border border-emerald-200";
  if (s.includes("pending") || s.includes("processing")) return "bg-amber-100 text-amber-700 border border-amber-200";
  return "bg-red-100 text-red-700 border border-red-200";
}

function toTracesDate(inputDate: string) {
  const text = String(inputDate || "").trim();
  if (!text) return "";
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return text;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return text;
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const monthName = monthNames[month - 1];
  if (!monthName) return text;
  return `${String(day).padStart(2, "0")}-${monthName}-${year}`;
}

export default function TracesDownloadsPanPage() {
  const currentEntityId = useSelectedCompanyId();
  const scopedEntityKey = currentEntityId ? `${currentEntityId}:taxpayer` : "";
  const [mode, setMode] = useState<DownloadMode>("viewAll");
  const [requestNumber, setRequestNumber] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<DownloadRow[]>([]);
  const [rowsByMode, setRowsByMode] = useState<Record<DownloadMode, DownloadRow[]>>({
    requestNumber: [],
    dateRange: [],
    viewAll: [],
  });
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [page, setPage] = useState(1);
  const { isTraceActive: sessionActive, refreshStatus: refreshSessionStatus } = useTracesSessionStatus(currentEntityId, 30000, DOWNLOADS_PAN_SESSION_TYPE);
  const tracesModule = useTracesModuleContext();
  const [cachedOnly, setCachedOnly] = useState(false);
  const [historyRows, setHistoryRows] = useState<DownloadHistoryRow[]>([]);
  const [downloadingRowId, setDownloadingRowId] = useState<number | null>(null);
  const [savedDownloadRowId, setSavedDownloadRowId] = useState<number | null>(null);
  const [deletingRowId, setDeletingRowId] = useState<number | null>(null);
  const [confirmActionLoading, setConfirmActionLoading] = useState(false);
  const [confirmAction, setConfirmAction] = useState<null | {
    type: "downloadSaved" | "deleteRow";
    rowId: number;
    historyId?: number;
    requestNumber?: string;
    title: string;
    message: string;
    confirmLabel: string;
  }>(null);
  const [selectedRequestNumber, setSelectedRequestNumber] = useState<string>("");
  const { showSuccess, showError } = useTracesToast();

  const pagedRows = useMemo(() => rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [rows, page]);
  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));

  useEffect(() => {
    const contextRows = tracesModule?.getDownloadsRows(scopedEntityKey) as DownloadRow[] | undefined;
    const contextHistory = tracesModule?.getDownloadHistory(scopedEntityKey) as DownloadHistoryRow[] | undefined;
    const cachedState = getTracesEntityStore(scopedEntityKey);
    const cachedByMode = cachedState.downloadRowsByMode || {};
    const cachedRows = onlyDownloadsPanRows(Array.isArray(contextRows) && contextRows.length
      ? contextRows
      : cachedState.rows);
    const cachedHistory = Array.isArray(contextHistory) && contextHistory.length
      ? contextHistory
      : (Array.isArray(cachedState.downloadHistory) ? cachedState.downloadHistory as DownloadHistoryRow[] : []);
    const nextRowsByMode: Record<DownloadMode, DownloadRow[]> = {
      requestNumber: onlyDownloadsPanRows(cachedByMode.requestNumber),
      dateRange: onlyDownloadsPanRows(cachedByMode.dateRange),
      viewAll: onlyDownloadsPanRows(cachedByMode.viewAll),
    };
    if (nextRowsByMode.viewAll.length === 0) {
      nextRowsByMode.viewAll = cachedRows;
    }

    setRowsByMode(nextRowsByMode);
    setRows(nextRowsByMode[mode] || []);
    setHistoryRows(cachedHistory);
    setPage(1);
    setSelectedRequestNumber("");

    void loadInitialData({
      loadRows: true,
      loadHistoryRows: true,
    });
  }, [currentEntityId, scopedEntityKey]);

  useEffect(() => {
    setRows(rowsByMode[mode] || []);
    setPage(1);
    setSelectedRequestNumber("");
  }, [mode, rowsByMode]);

  async function loadInitialData(options: { loadRows?: boolean; loadHistoryRows?: boolean } = {}) {
    if (!currentEntityId) return;
    const shouldLoadRows = options.loadRows !== false;
    const shouldLoadHistory = options.loadHistoryRows !== false;

    if (shouldLoadRows) {
      try {
        const cache = await fetchTaxpayerTraceDownloadsCache();
        const cacheRows = onlyDownloadsPanRows(cache?.rows);
        const nextRowsByMode = { ...rowsByMode, viewAll: cacheRows };
        setRowsByMode(nextRowsByMode);
        setRows(nextRowsByMode[mode] || []);
        tracesModule?.setDownloadsRows(scopedEntityKey, nextRowsByMode[mode] || []);
        patchTracesEntityStore(scopedEntityKey, {
          rows: nextRowsByMode[mode] || [],
          downloadRowsByMode: nextRowsByMode,
        });
        setCachedOnly(true);
        setPage(1);
        setSelectedRequestNumber("");
        console.log("[traces][downloads] rows set to state from cache:", cacheRows.length);
        if (cacheRows.length) showSuccess("Cached download rows loaded successfully.");
      } catch {
        const nextRowsByMode = { ...rowsByMode, viewAll: [] };
        setRowsByMode(nextRowsByMode);
        setRows([]);
        setCachedOnly(true);
        setSelectedRequestNumber("");
        showError("Failed to load cached rows from database.");
      }
    }
    if (shouldLoadHistory) {
      await loadHistory(true);
    }
  }

  async function loadHistory(silent = false) {
    if (!silent) {
      setError("");
    }
    try {
      const history = await fetchTaxpayerTraceDownloadHistory();
      setHistoryRows(history?.rows || []);
      tracesModule?.setDownloadHistory(scopedEntityKey, history?.rows || []);
      patchTracesEntityStore(scopedEntityKey, { downloadHistory: history?.rows || [] });
    } catch (e: any) {
      if (!silent) {
        setError(e?.response?.data?.detail || "Failed to load download history.");
        showError("Failed to load cached rows from database.");
      }
    }
  }

  async function handleFetch(silent = false) {
    setLoading(true);
    if (!silent) {
      setError("");
      setMessage("");
    }
    try {
      const selectedEntityId = currentEntityId;
      const payload = {
        sessionType: DOWNLOADS_PAN_SESSION_TYPE,
        mode,
        request_number: mode === "requestNumber" ? requestNumber : undefined,
        from_date: mode === "dateRange" ? toTracesDate(fromDate) : undefined,
        to_date: mode === "dateRange" ? toTracesDate(toDate) : undefined,
      };
      console.log("[traces][downloads] request payload", {
        ...payload,
        entityId: selectedEntityId,
        userId: selectedEntityId,
        requestUrl: "/api/traces/fetch-rows (via /external-connectors/traces/downloads/fetch, sessionType=taxpayer)",
        filterMode: mode,
        sessionStatus: sessionActive ? "ACTIVE" : "INACTIVE",
      });
      const data = await (tracesModule?.runOperation(() => fetchTaxpayerTraceDownloads(payload)) || fetchTaxpayerTraceDownloads(payload));
      console.log("[traces][downloads] raw response", data);
      const resolved = data?.rows ? data : (data?.data || {});
      const liveRows = onlyDownloadsPanRows(resolved?.rows);
      console.log("[traces][downloads] rows length", liveRows.length);
      if (resolved?.source === "TRACES_LIVE") {
        console.log("[traces][downloads] live rows received:", liveRows.length);
      }
      const nextRowsByMode = { ...rowsByMode, [mode]: liveRows };
      setRowsByMode(nextRowsByMode);
      setRows(nextRowsByMode[mode] || []);
      tracesModule?.setDownloadsRows(scopedEntityKey, nextRowsByMode[mode] || []);
      patchTracesEntityStore(scopedEntityKey, {
        rows: nextRowsByMode[mode] || [],
        downloadRowsByMode: nextRowsByMode,
      });
      console.log("[traces][downloads] rows set to state", liveRows.length);
      setCachedOnly(Boolean(resolved?.cachedOnly));
      setSelectedRequestNumber("");

      setPage(1);
      if (!silent) {
        if (resolved?.source === "TRACES_LIVE") {
          if (liveRows.length) {
            showSuccess("Download rows fetched successfully.");
          } else {
            showError("No download rows found for selected filters.");
          }
        } else if (resolved?.source === "CACHE_FALLBACK") {
          showError("TRACES session is inactive. Showing cached data.");
        } else if (resolved?.source === "CACHE") {
          showSuccess("Cached download rows loaded successfully.");
        } else {
          if (liveRows.length) {
            showSuccess("Download rows fetched successfully.");
          } else {
            showError("No download rows found for selected filters.");
          }
        }
      }
      await refreshSessionStatus();
    } catch (e: any) {
      const apiError = e?.response?.data?.detail || "";
      if (String(apiError).toLowerCase().includes("login required")) {
        const cache = await fetchTaxpayerTraceDownloadsCache();
        const cacheRows = onlyDownloadsPanRows(cache?.rows);
        const nextRowsByMode = mode === "viewAll"
          ? { ...rowsByMode, viewAll: cacheRows }
          : { ...rowsByMode, [mode]: cacheRows };
        setRowsByMode(nextRowsByMode);
        setRows(nextRowsByMode[mode] || []);
        tracesModule?.setDownloadsRows(scopedEntityKey, nextRowsByMode[mode] || []);
        patchTracesEntityStore(scopedEntityKey, {
          rows: nextRowsByMode[mode] || [],
          downloadRowsByMode: nextRowsByMode,
        });
        setCachedOnly(true);
        setSelectedRequestNumber("");
        if (!silent) showError("TRACES session is inactive. Showing cached data.");
      } else {
        setError(apiError || "Failed to fetch download rows.");
        if (!silent && String(apiError).includes("TRACES is processing another action")) {
          showError("TRACES is processing another action. Please wait.");
        } else if (!silent) {
          showError("Failed to fetch rows. Please try again.");
        }
      }
      await refreshSessionStatus();
    } finally {
      setLoading(false);
    }
  }

  async function handleSelectRow(row: DownloadRow, silent = false) {
    const requestNo = String(row.request_number || "").trim();
    if (!requestNo) {
      if (!silent) showError("Request number missing for selected row.");
      return;
    }
    setSelectedRequestNumber(requestNo);
    if (!sessionActive) return;
    try {
      await (tracesModule?.runOperation(() => selectTaxpayerTraceDownloadRow(requestNo, row as unknown as Record<string, unknown>)) || selectTaxpayerTraceDownloadRow(requestNo, row as unknown as Record<string, unknown>));
      if (!silent) showSuccess(`Selected request ${requestNo} in TRACES.`);
    } catch (e: any) {
      const detail = e?.response?.data?.detail || e?.message || "";
      if (!silent && String(detail).includes("TRACES is processing another action")) {
        showError("TRACES is processing another action. Please wait.");
      } else if (!silent) {
        showError(detail || "Failed to select row in TRACES.");
      }
    }
  }

  async function handleDownloadFromTraces(row: DownloadRow) {
    if (!row.request_number) return;
    try {
      setDownloadingRowId(row.id);
      await (tracesModule?.runOperation(() => downloadTaxpayerTraceFile(row.id, row.request_number, row as unknown as Record<string, unknown>)) || downloadTaxpayerTraceFile(row.id, row.request_number, row as unknown as Record<string, unknown>));
      showSuccess("File downloaded successfully from TRACES.");
      const nextRowsByMode: Record<DownloadMode, DownloadRow[]> = {
        requestNumber: rowsByMode.requestNumber.map((item) => (
          item.id === row.id ? { ...item, local_file_status: "DOWNLOADED", file_available: true } : item
        )),
        dateRange: rowsByMode.dateRange.map((item) => (
          item.id === row.id ? { ...item, local_file_status: "DOWNLOADED", file_available: true } : item
        )),
        viewAll: rowsByMode.viewAll.map((item) => (
          item.id === row.id ? { ...item, local_file_status: "DOWNLOADED", file_available: true } : item
        )),
      };
      setRowsByMode(nextRowsByMode);
      setRows(nextRowsByMode[mode] || []);
      tracesModule?.setDownloadsRows(scopedEntityKey, nextRowsByMode[mode] || []);
      patchTracesEntityStore(scopedEntityKey, {
        rows: nextRowsByMode[mode] || [],
        downloadRowsByMode: nextRowsByMode,
      });
      await loadHistory(true);
      showSuccess("Download history updated successfully.");
    } catch (e: any) {
      const message = e?.response?.data?.detail || e?.message || "Download failed.";
      setError(message);
      if (String(message).toLowerCase().includes("inactive") || String(message).toLowerCase().includes("login required")) {
        showError("TRACES session inactive for live download.");
      } else if (String(message).includes("TRACES is processing another action")) {
        showError("TRACES is processing another action. Please wait.");
      } else {
        showError("File download failed. Please try again.");
      }
    } finally {
      setDownloadingRowId(null);
    }
  }

  async function onRedownload(id: number) {
    try {
      await redownloadTaxpayerTraceFile(id);
      showSuccess("Saved file downloaded successfully.");
      await handleFetch(true);
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Re-download failed.";
      setError(message);
      showError("Saved file not found in archive.");
    }
  }

  async function handleDeleteDownloadRow(id: number) {
    try {
      await deleteTaxpayerTraceFile(id);
      showSuccess("Row deleted successfully.");
      await Promise.all([handleFetch(true), loadHistory(true)]);
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Delete failed.";
      setError(message);
      showError("Failed to delete row. Please try again.");
    }
  }

  async function handleDownloadSavedFile(documentId: number, requestNo?: string) {
    try {
      await downloadTaxpayerTraceHistoryFile(documentId, requestNo);
      showSuccess("Saved file downloaded successfully.");
    } catch (e: any) {
      const detail = e?.response?.data?.detail || e?.response?.data?.message || e?.message || "";
      if (String(detail).toLowerCase().includes("not authenticated")) {
        showError("Session authentication is missing. Please login again.");
        return;
      }
      showError("Saved file not found in archive.");
    }
  }

  async function onDeleteHistory(documentId: number) {
    try {
      await deleteTaxpayerTraceHistoryDocument(documentId);
      await loadHistory(true);
      setMessage("History document deleted.");
      showSuccess("Row deleted successfully.");
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Failed to delete history document.";
      setError(message);
      showError("Failed to delete row. Please try again.");
    }
  }

  const historyByRequest = useMemo(() => {
    const map = new Map<string, DownloadHistoryRow[]>();
    for (const row of historyRows) {
      const key = (row.request_number || "").trim();
      if (!key) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(row);
    }
    return map;
  }, [historyRows]);

  useEffect(() => {
    console.log("[traces][downloads] rendered rows count", rows.length);
  }, [rows]);

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-semibold text-slate-900">Downloads PAN Filters</h1>
          <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${sessionActive ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
            {sessionActive ? "Active" : "Inactive"}
          </span>
        </div>
        <p className="text-sm text-slate-500 mt-1">Fetch all available TAX PAYER/PAN requested download rows.</p>

        <div className="mt-4 flex flex-wrap gap-4 text-sm">
          <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "requestNumber"} onChange={() => setMode("requestNumber")} />Request Number</label>
          <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "dateRange"} onChange={() => setMode("dateRange")} />Date Range</label>
          <label className="inline-flex items-center gap-2"><input type="radio" checked={mode === "viewAll"} onChange={() => setMode("viewAll")} />View All</label>
        </div>

        {mode === "requestNumber" ? (
          <input value={requestNumber} onChange={(e) => setRequestNumber(e.target.value)} placeholder="Request Number" className="mt-3 h-10 w-full md:w-80 rounded-lg border border-slate-300 px-3 text-sm" />
        ) : null}

        {mode === "dateRange" ? (
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-10 rounded-lg border border-slate-300 px-3 text-sm" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-10 rounded-lg border border-slate-300 px-3 text-sm" />
          </div>
        ) : null}

        <button
          onClick={() => { void handleFetch(); }}
          disabled={loading}
          className="mt-4 h-10 px-4 rounded-lg border border-blue-500 bg-white text-sm hover:bg-blue-600 hover:text-white transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          {loading ? "Loading..." : "Fetch New Data"}
        </button>
        {cachedOnly ? (
          <p className="mt-2 text-xs text-amber-700">
            {sessionActive
              ? "Showing cached rows (live fetch fallback)."
              : "Live TRACES session is inactive. Showing cached rows."}
          </p>
        ) : null}
        {message ? <p className="mt-2 text-sm text-emerald-700">{message}</p> : null}
        {error ? <p className="mt-2 text-sm text-red-600">{error}</p> : null}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                {['Sl.No','Request Date','Request Number','Assessment Year','Form Type','Ack No.','File Processed','Status','Remarks','Download / Actions'].map((h) => (
                  <th key={h} className="text-left px-3 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? Array.from({ length: 5 }).map((_, i) => (
                <tr key={i} className="border-t border-slate-100 animate-pulse">
                  <td className="px-3 py-3" colSpan={10}><div className="h-4 bg-slate-100 rounded" /></td>
                </tr>
              )) : null}
              {!loading && pagedRows.length === 0 ? (
                <tr><td className="px-3 py-8 text-center text-slate-500" colSpan={10}>No requested download rows found.</td></tr>
              ) : null}
              {!loading && pagedRows.map((row, idx) => {
                const tracesStatus = row.traces_status || row.status || "Failed";
                const canDownload = tracesStatus.toLowerCase().includes("available") || tracesStatus.toLowerCase().includes("processed");
                const hasLocal = row.local_file_status === "DOWNLOADED" && row.file_available === true;
                const requestNumber = (row.request_number || "").trim();
                const historyForRow = requestNumber ? (historyByRequest.get(requestNumber) || []) : [];
                const latestHistory = historyForRow[0];
                const historyFileAvailable = Boolean(
                  latestHistory
                  && (latestHistory.file_available === true || latestHistory.has_file === true)
                );
                const hasSavedFile = hasLocal || historyFileAvailable;
                const canLiveDownload = sessionActive && canDownload;
                const rowHasActionInProgress = (
                  downloadingRowId === row.id
                  || savedDownloadRowId === row.id
                  || deletingRowId === row.id
                );
                return (
                  <tr
                    key={row.id}
                    onClick={() => { void handleSelectRow(row); }}
                    className={`border-t border-slate-100 cursor-pointer ${selectedRequestNumber && selectedRequestNumber === requestNumber ? "bg-rose-50/60" : ""}`}
                  >
                    <td className="px-3 py-2">{(page - 1) * PAGE_SIZE + idx + 1}</td>
                    <td className="px-3 py-2">{row.request_date || "-"}</td>
                    <td className="px-3 py-2">{row.request_number || "-"}</td>
                    <td className="px-3 py-2">{row.assessment_year || "-"}</td>
                    <td className="px-3 py-2">{row.form_type || "-"}</td>
                    <td className="px-3 py-2">{row.ack_no || "-"}</td>
                    <td className="px-3 py-2">{row.file_processed || "-"}</td>
                    <td className="px-3 py-2"><span className={`px-2 py-0.5 rounded-full text-xs ${statusClass(tracesStatus)}`}>{tracesStatus}</span></td>
                    <td className="px-3 py-2">{row.remarks || "-"}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-3">
                        <button
                          disabled={!canLiveDownload || rowHasActionInProgress || !requestNumber || confirmActionLoading}
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleDownloadFromTraces(row);
                          }}
                          className="h-10 px-4 rounded-xl bg-[#9b8df2] text-white font-medium disabled:opacity-40 inline-flex items-center gap-2"
                        >
                          {downloadingRowId === row.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                          {downloadingRowId === row.id ? "Downloading..." : "Download"}
                        </button>
                        <button
                          disabled={!hasSavedFile || rowHasActionInProgress || confirmActionLoading}
                          onClick={(event) => {
                            event.stopPropagation();
                            setConfirmAction({
                              type: "downloadSaved",
                              rowId: row.id,
                              historyId: latestHistory?.id,
                              requestNumber,
                              title: "Download Saved File",
                              message: "Do you want to download the saved file from archive?",
                              confirmLabel: "Download",
                            });
                          }}
                          className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-600 disabled:opacity-40 flex items-center justify-center"
                        >
                          {savedDownloadRowId === row.id
                            ? <Loader2 className="w-4 h-4 animate-spin" />
                            : <FileCheck2 className="w-4 h-4" />}
                        </button>
                        <button
                          disabled={!hasSavedFile || rowHasActionInProgress || confirmActionLoading}
                          onClick={(event) => {
                            event.stopPropagation();
                            setConfirmAction({
                             type: "deleteRow",
                             rowId: row.id,
                             historyId: latestHistory?.id,
                             requestNumber,
                             title: "Delete Download Row",
                             message: "Are you sure you want to delete this row from the frontend application?",
                             confirmLabel: "Delete",
                            });
                          }}
                          className="h-10 w-10 rounded-xl bg-rose-100 text-rose-600 disabled:opacity-40 flex items-center justify-center"
                        >
                          {deletingRowId === row.id
                            ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex items-center justify-between px-3 py-2 border-t border-slate-100 text-xs text-slate-600">
          <span>Page {page} of {totalPages}</span>
          <div className="flex gap-2">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="h-8 px-2 rounded border border-slate-300 disabled:opacity-40">Previous</button>
            <button disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="h-8 px-2 rounded border border-slate-300 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>
      {confirmAction ? (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">{confirmAction.title}</h3>
            <p className="mt-2 text-sm text-slate-600">{confirmAction.message}</p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                onClick={() => setConfirmAction(null)}
                disabled={confirmActionLoading}
                className="h-10 px-4 rounded-xl border border-slate-300 text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={async () => {
                  const action = confirmAction;
                  if (!action) return;
                  setConfirmActionLoading(true);
                  try {
                    if (action.type === "downloadSaved") {
                      setSavedDownloadRowId(action.rowId);
                      if (action.historyId || action.requestNumber) {
                        await handleDownloadSavedFile(action.historyId || action.rowId, action.requestNumber);
                      } else {
                        await onRedownload(action.rowId);
                      }
                      setConfirmAction(null);
                      return;
                    }
                    setDeletingRowId(action.rowId);
                    if (action.historyId) {
                      await onDeleteHistory(action.historyId);
                    } else {
                      await handleDeleteDownloadRow(action.rowId);
                    }
                    setConfirmAction(null);
                  } finally {
                    setSavedDownloadRowId(null);
                    setDeletingRowId(null);
                    setConfirmActionLoading(false);
                  }
                }}
                disabled={confirmActionLoading}
                className={`h-10 px-4 rounded-xl text-white disabled:opacity-50 inline-flex items-center gap-2 ${confirmAction.type === "deleteRow" ? "bg-rose-600" : "bg-emerald-600"}`}
              >
                {confirmActionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {confirmAction.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

