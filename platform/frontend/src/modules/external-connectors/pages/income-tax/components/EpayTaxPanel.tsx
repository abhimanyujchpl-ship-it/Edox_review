import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteEpayFile,
  downloadEpayFile,
  downloadEpayPaymentHistoryRow,
  listEpayApplicableActs,
  listEpayTaxRows,
  openEpayTaxDashboard,
  syncEpayTaxRows,
  viewEpayFile,
  type IncomeTaxEpayApplicableAct,
  type IncomeTaxEpayTaxRow,
  type IncomeTaxEpayTaxTabKey,
  type IncomeTaxWorkflowType,
} from "../api/incomeTaxApi";
import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";
import IncomeTaxConfirmDialog from "./IncomeTaxConfirmDialog";

type EpayTaxPanelProps = {
  entityId?: string;
  workflowType: IncomeTaxWorkflowType;
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  step?: string;
  error?: string;
  heading?: string;
  options?: Array<Record<string, unknown>>;
  refreshToken?: number;
  selectedActCode?: string;
  onSelectedActCodeChange: (actCode: string) => void;
  onContinue: () => void;
  onNotifySuccess?: (message: string) => void;
  onNotifyError?: (message: string) => void;
};

type NoticeState = {
  type: "success" | "error" | "info";
  text: string;
};

type RowActionType = "view" | "download" | "delete" | "";

const EPAY_TABS: Array<{ key: IncomeTaxEpayTaxTabKey; label: string }> = [
  { key: "saved_drafts", label: "Saved Drafts" },
  { key: "generated_challans", label: "Generated Challans" },
  { key: "payment_history", label: "Payment History" },
];

const ACTION_BUTTON_CLASS = "h-8 px-3 rounded-lg border text-xs border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5";
const DELETE_BUTTON_CLASS = "h-8 px-3 rounded-lg border text-xs border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-50 inline-flex items-center gap-1.5";

function parseApiError(error: any, fallback: string) {
  return String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || fallback);
}

function normalizeDate(value: string | null | undefined) {
  const token = String(value || "").trim();
  if (!token) return "-";
  return token;
}

function normalizeAmount(value: string | null | undefined) {
  const token = String(value || "").trim();
  if (!token) return "-";
  const numeric = Number(token.replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(numeric)) return token;
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(numeric);
}

function isSessionActiveStatus(status: string | null | undefined) {
  const normalized = String(status || "").trim().toLowerCase();
  return normalized === "active" || normalized === "busy" || normalized === "running";
}

function isBrowserViewableMime(mimeType: string | null | undefined) {
  const token = String(mimeType || "").trim().toLowerCase();
  if (!token) return true;
  return token.includes("pdf")
    || token.startsWith("image/")
    || token.startsWith("text/")
    || token.includes("json")
    || token.includes("xml");
}

function triggerBlobDownload(fileName: string, blob: Blob) {
  const safeName = String(fileName || "").trim() || `income-tax-epay-${Date.now()}`;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = safeName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

function resolveRowActionKey(row: IncomeTaxEpayTaxRow, index = 0) {
  return String(row?.id || row?.rowUid || row?.rowKey || index);
}

export default function EpayTaxPanel({
  entityId = "",
  workflowType,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  refreshToken = 0,
  selectedActCode = "",
  onSelectedActCodeChange,
  onContinue,
  onNotifySuccess,
  onNotifyError,
}: EpayTaxPanelProps) {
  const isSessionActive = isSessionActiveStatus(sessionStatus);
  const [acts, setActs] = useState<IncomeTaxEpayApplicableAct[]>([]);
  const [actsLoading, setActsLoading] = useState(false);
  const [actsError, setActsError] = useState("");
  const [selectedActKey, setSelectedActKey] = useState("");
  const [activeTab, setActiveTab] = useState<IncomeTaxEpayTaxTabKey>("saved_drafts");
  const [rows, setRows] = useState<IncomeTaxEpayTaxRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [rowsError, setRowsError] = useState("");
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [syncLoading, setSyncLoading] = useState(false);
  const [actionRowKey, setActionRowKey] = useState("");
  const [actionType, setActionType] = useState<RowActionType>("");
  const [downloadConfirmRow, setDownloadConfirmRow] = useState<IncomeTaxEpayTaxRow | null>(null);
  const [deleteConfirmRow, setDeleteConfirmRow] = useState<IncomeTaxEpayTaxRow | null>(null);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const initialActsFetchDoneRef = useRef<string>("");

  const selectedAct = useMemo(
    () => acts.find((item) => String(item?.applicableActKey || "") === selectedActKey) || null,
    [acts, selectedActKey],
  );

  const totalPages = useMemo(
    () => Math.max(1, Math.ceil(total / Math.max(1, pageSize))),
    [total, pageSize],
  );

  const emitSuccess = useCallback((message: string) => {
    setNotice({ type: "success", text: message });
    if (typeof onNotifySuccess === "function") onNotifySuccess(message);
  }, [onNotifySuccess]);

  const emitError = useCallback((message: string) => {
    setNotice({ type: "error", text: message });
    if (typeof onNotifyError === "function") onNotifyError(message);
  }, [onNotifyError]);

  const loadActsFromDb = useCallback(async () => {
    if (!entityId) {
      setActs([]);
      setSelectedActKey("");
      setActsError("Please select company and try again.");
      return [];
    }
    setActsLoading(true);
    setActsError("");
    try {
      const data = await listEpayApplicableActs(entityId, workflowType);
      const nextActs = Array.isArray(data?.acts) ? data.acts : [];
      setActs(nextActs);
      const preferred = String(selectedActCode || "").trim();
      const current = String(selectedActKey || "").trim();
      const available = new Set(nextActs.map((item) => String(item?.applicableActKey || "")));
      let nextSelected = current;
      if (preferred && available.has(preferred)) nextSelected = preferred;
      if (!nextSelected || !available.has(nextSelected)) nextSelected = String(nextActs[0]?.applicableActKey || "");
      setSelectedActKey(nextSelected);
      if (nextSelected) onSelectedActCodeChange(nextSelected);
      return nextActs;
    } catch (error: any) {
      const detail = parseApiError(error, "Failed to load Income Tax Act options.");
      setActsError(detail);
      return [];
    } finally {
      setActsLoading(false);
    }
  }, [entityId, workflowType, selectedActCode, selectedActKey, onSelectedActCodeChange]);

  const loadRows = useCallback(async () => {
    if (!entityId) {
      setRows([]);
      setTotal(0);
      setRowsError("Please select company and try again.");
      return;
    }
    if (!selectedActKey) {
      setRows([]);
      setTotal(0);
      setRowsError("");
      return;
    }
    setRowsLoading(true);
    setRowsError("");
    try {
      const data = await listEpayTaxRows(entityId, workflowType, {
        applicableActKey: selectedActKey,
        tabType: activeTab,
        page,
        pageSize,
      });
      const items = Array.isArray(data?.items) ? data.items : [];
      setRows(items);
      setTotal(Number(data?.total || 0));
    } catch (error: any) {
      setRows([]);
      setTotal(0);
      setRowsError(parseApiError(error, "Failed to load E-Pay Tax rows."));
    } finally {
      setRowsLoading(false);
    }
  }, [entityId, workflowType, selectedActKey, activeTab, page, pageSize]);

  const syncFromPortal = useCallback(async (showSuccessNotice = true) => {
    if (!entityId || !isSessionActive) return;
    const selectedKey = String(selectedActKey || "").trim();
    if (!selectedKey) {
      if (showSuccessNotice) emitError("Please select Applicable Income Tax Act.");
      return;
    }
    setSyncLoading(true);
    try {
      const payload = {
        company_id: entityId,
        workflowType,
        applicableActKey: selectedKey,
        applicableActLabel: selectedAct?.applicableActLabel || undefined,
        tabs: EPAY_TABS.map((item) => item.key),
      };
      const data = await syncEpayTaxRows(payload);
      const latestActs = Array.isArray(data?.acts) ? data.acts : [];
      if (latestActs.length > 0) {
        setActs(latestActs);
        const available = new Set(latestActs.map((item) => String(item?.applicableActKey || "")));
        let nextSelected = selectedActKey;
        if (!nextSelected || !available.has(nextSelected)) {
          nextSelected = String(latestActs[0]?.applicableActKey || "");
        }
        setSelectedActKey(nextSelected);
        if (nextSelected) onSelectedActCodeChange(nextSelected);
      } else {
        await loadActsFromDb();
      }

      if (showSuccessNotice) {
        const syncStatus = String(data?.syncStatus || "success").toLowerCase();
        if (syncStatus === "partial") {
          emitSuccess("E-Pay Tax sync completed with partial updates.");
        } else {
          emitSuccess("E-Pay Tax data refreshed from portal.");
        }
      }
      setPage(1);
      await loadRows();
    } catch (error: any) {
      emitError(parseApiError(error, "Failed to refresh E-Pay Tax data from portal."));
    } finally {
      setSyncLoading(false);
    }
  }, [entityId, workflowType, isSessionActive, selectedActKey, selectedAct?.applicableActLabel, onSelectedActCodeChange, loadActsFromDb, loadRows, emitSuccess, emitError]);

  const refreshActsFromPortal = useCallback(async () => {
    if (!entityId || !isSessionActive) return;
    try {
      await openEpayTaxDashboard({
        company_id: entityId,
        workflowType,
      });
      await loadActsFromDb();
    } catch (error: any) {
      if (!acts.length) {
        setActsError(parseApiError(error, "Failed to fetch Income Tax Act options from portal."));
      }
    }
  }, [entityId, workflowType, isSessionActive, loadActsFromDb, acts.length]);

  useEffect(() => {
    void loadActsFromDb();
  }, [loadActsFromDb, refreshToken]);

  useEffect(() => {
    if (!selectedActCode) return;
    setSelectedActKey(String(selectedActCode || "").trim());
  }, [selectedActCode]);

  useEffect(() => {
    void loadRows();
  }, [loadRows, refreshToken]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  useEffect(() => {
    if (!entityId || !isSessionActive) return;
    const scope = `${entityId}:${workflowType}`;
    if (initialActsFetchDoneRef.current === scope) return;
    initialActsFetchDoneRef.current = scope;
    void refreshActsFromPortal();
  }, [entityId, workflowType, isSessionActive, refreshActsFromPortal]);

  const hasActs = acts.length > 0;
  const rangeStart = total === 0 ? 0 : ((page - 1) * pageSize) + 1;
  const rangeEnd = total === 0 ? 0 : Math.min(total, page * pageSize);

  async function handleViewRow(row: IncomeTaxEpayTaxRow) {
    const rowKey = resolveRowActionKey(row);
    const fileId = String(row?.fileId || "").trim();
    if (!fileId) {
      emitError("No downloaded document is available. Please download it first.");
      return;
    }
    if (!isBrowserViewableMime(row?.mimeType)) {
      emitError("This file cannot be opened in your browser; please download it to access the contents.");
      return;
    }
    setActionRowKey(rowKey);
    setActionType("view");
    try {
      const file = await viewEpayFile(fileId, entityId, workflowType);
      if (!isBrowserViewableMime(file?.mimeType || row?.mimeType)) {
        emitError("This file cannot be opened in your browser; please download it to access the contents.");
        return;
      }
      const objectUrl = URL.createObjectURL(file.blob);
      window.open(objectUrl, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
    } catch (error: any) {
      emitError(parseApiError(error, "Unable to open this file."));
    } finally {
      setActionRowKey("");
      setActionType("");
    }
  }

  function requestDownloadRow(row: IncomeTaxEpayTaxRow) {
    const fileId = String(row?.fileId || "").trim();
    if (!fileId && activeTab !== "payment_history") {
      emitError("No downloaded document is available. Please download it first.");
      return;
    }
    if (!fileId && !isSessionActive) {
      emitError("Income Tax session is inactive. Please login using Income TAX Session Manager.");
      return;
    }
    setDownloadConfirmRow(row);
  }

  async function confirmDownloadRow() {
    if (!downloadConfirmRow) return;
    const row = downloadConfirmRow;
    const rowKey = resolveRowActionKey(row);
    const fileId = String(row?.fileId || "").trim();
    setActionRowKey(rowKey);
    setActionType("download");
    try {
      if (fileId) {
        const file = await downloadEpayFile(fileId, entityId, workflowType);
        triggerBlobDownload(file.fileName, file.blob);
      } else {
        await downloadEpayPaymentHistoryRow({
          company_id: entityId,
          workflowType,
          rowId: String(row?.id || ""),
          applicableActKey: selectedAct?.applicableActKey || selectedActKey,
          applicableActLabel: selectedAct?.applicableActLabel,
        });
        emitSuccess("Payment History document downloaded and saved successfully.");
        await loadRows();
      }
      setDownloadConfirmRow(null);
    } catch (error: any) {
      emitError(parseApiError(error, fileId ? "Unable to download this file." : "Failed to download Payment History document."));
    } finally {
      setActionRowKey("");
      setActionType("");
    }
  }

  function requestDeleteRow(row: IncomeTaxEpayTaxRow) {
    const fileId = String(row?.fileId || "").trim();
    if (!fileId) {
      emitError("No local downloaded file is linked with this row.");
      return;
    }
    setDeleteConfirmRow(row);
  }

  async function confirmDeleteRow() {
    if (!deleteConfirmRow) return;
    const row = deleteConfirmRow;
    const rowKey = resolveRowActionKey(row);
    const fileId = String(row?.fileId || "").trim();
    if (!fileId) {
      emitError("No local downloaded file is linked with this row.");
      setDeleteConfirmRow(null);
      return;
    }
    setActionRowKey(rowKey);
    setActionType("delete");
    try {
      await deleteEpayFile(fileId, entityId, workflowType);
      emitSuccess("Local downloaded file deleted.");
      await loadRows();
      setDeleteConfirmRow(null);
    } catch (error: any) {
      emitError(parseApiError(error, "Failed to delete local file."));
    } finally {
      setActionRowKey("");
      setActionType("");
    }
  }

  function renderSavedDraftsTable() {
    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Sl. No</th>
              <th className="px-3 py-2 text-left font-medium">Type of Payment</th>
              <th className="px-3 py-2 text-left font-medium">Assessment Year</th>
              <th className="px-3 py-2 text-left font-medium">Saved On</th>
            </tr>
          </thead>
          <tbody>
            {rowsLoading ? (
              <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-500">Loading rows...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={4} className="px-3 py-4 text-center text-slate-500">No E-Pay Tax records found for selected Income Tax Act.</td></tr>
            ) : rows.map((row, index) => (
              <tr key={`${row.id}-${row.rowUid || row.rowKey || index}`} className="border-t border-slate-100">
                <td className="px-3 py-2 text-slate-700">{rangeStart + index}</td>
                <td className="px-3 py-2 text-slate-700">{row.typeOfPayment || row.paymentType || "-"}</td>
                <td className="px-3 py-2 text-slate-700">{row.assessmentYear || row.taxYear || "-"}</td>
                <td className="px-3 py-2 text-slate-700">{normalizeDate(row.savedOn || row.createdOn)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  function renderGeneratedChallansTable() {
    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Sl. No</th>
              <th className="px-3 py-2 text-left font-medium">CRN</th>
              <th className="px-3 py-2 text-left font-medium">Type of Payment</th>
              <th className="px-3 py-2 text-left font-medium">Assessment Year</th>
              <th className="px-3 py-2 text-right font-medium">Amount(₹)</th>
              <th className="px-3 py-2 text-left font-medium">Mode</th>
              <th className="px-3 py-2 text-left font-medium">Status</th>
              <th className="px-3 py-2 text-left font-medium">Created On</th>
              <th className="px-3 py-2 text-left font-medium">Valid Till</th>
              <th className="px-3 py-2 text-left font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rowsLoading ? (
              <tr><td colSpan={10} className="px-3 py-4 text-center text-slate-500">Loading rows...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={10} className="px-3 py-4 text-center text-slate-500">No E-Pay Tax records found for selected Income Tax Act.</td></tr>
            ) : rows.map((row, index) => {
              const rowKey = resolveRowActionKey(row, index);
              const isViewing = actionRowKey === rowKey && actionType === "view";
              const isDownloading = actionRowKey === rowKey && actionType === "download";
              const isDeleting = actionRowKey === rowKey && actionType === "delete";
              const isBusy = isViewing || isDownloading || isDeleting;
              return (
                <tr key={`${row.id}-${row.rowUid || row.rowKey || index}`} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-700">{rangeStart + index}</td>
                  <td className="px-3 py-2 text-slate-700">{row.crn || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.typeOfPayment || row.paymentType || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.assessmentYear || row.taxYear || "-"}</td>
                  <td className="px-3 py-2 text-right text-slate-700">{normalizeAmount(row.amount)}</td>
                  <td className="px-3 py-2 text-slate-700">{row.mode || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.status || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{normalizeDate(row.createdOn)}</td>
                  <td className="px-3 py-2 text-slate-700">{normalizeDate(row.validTill)}</td>
                  <td className="px-3 py-2 text-slate-700">
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" disabled={isBusy || !row.fileId} onClick={() => void handleViewRow(row)} className={ACTION_BUTTON_CLASS}>
                        {isViewing ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
                        {isViewing ? "Opening..." : "View"}
                      </button>
                      <button type="button" disabled={isBusy} onClick={() => requestDownloadRow(row)} className={ACTION_BUTTON_CLASS}>
                        {isDownloading ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
                        {isDownloading ? "Downloading..." : "Download"}
                      </button>
                      <button type="button" disabled={isBusy || !row.fileId} onClick={() => requestDeleteRow(row)} className={DELETE_BUTTON_CLASS}>
                        {isDeleting ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-rose-500/35 border-t-rose-700 animate-spin" aria-hidden="true" /> : null}
                        {isDeleting ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  function renderPaymentHistoryTable() {
    return (
      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Sl. No</th>
              <th className="px-3 py-2 text-left font-medium">CIN</th>
              <th className="px-3 py-2 text-left font-medium">Bank Reference Number</th>
              <th className="px-3 py-2 text-left font-medium">Assessment Year</th>
              <th className="px-3 py-2 text-left font-medium">Type of Payment</th>
              <th className="px-3 py-2 text-right font-medium">Amount(₹)</th>
              <th className="px-3 py-2 text-left font-medium">Payment Date & Time</th>
              <th className="px-3 py-2 text-left font-medium">Action</th>
            </tr>
          </thead>
          <tbody>
            {rowsLoading ? (
              <tr><td colSpan={8} className="px-3 py-4 text-center text-slate-500">Loading rows...</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={8} className="px-3 py-4 text-center text-slate-500">No E-Pay Tax records found for selected Income Tax Act.</td></tr>
            ) : rows.map((row, index) => {
              const rowKey = resolveRowActionKey(row, index);
              const isViewing = actionRowKey === rowKey && actionType === "view";
              const isDownloading = actionRowKey === rowKey && actionType === "download";
              const isDeleting = actionRowKey === rowKey && actionType === "delete";
              const isBusy = isViewing || isDownloading || isDeleting;
              return (
                <tr key={`${row.id}-${row.rowUid || row.rowKey || index}`} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-700">{rangeStart + index}</td>
                  <td className="px-3 py-2 text-slate-700">{row.cin || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.bankReferenceNumber || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.assessmentYear || row.taxYear || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.typeOfPayment || row.paymentType || "-"}</td>
                  <td className="px-3 py-2 text-right text-slate-700">{normalizeAmount(row.amount)}</td>
                  <td className="px-3 py-2 text-slate-700">{normalizeDate(row.paymentDateTime)}</td>
                  <td className="px-3 py-2 text-slate-700">
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" disabled={isBusy || !row.fileId} onClick={() => void handleViewRow(row)} className={ACTION_BUTTON_CLASS}>
                        {isViewing ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
                        {isViewing ? "Opening..." : "View"}
                      </button>
                      <button type="button" disabled={isBusy || (!row.fileId && !isSessionActive)} onClick={() => requestDownloadRow(row)} className={ACTION_BUTTON_CLASS}>
                        {isDownloading ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
                        {isDownloading ? "Downloading..." : "Download"}
                      </button>
                      <button type="button" disabled={isBusy || !row.fileId} onClick={() => requestDeleteRow(row)} className={DELETE_BUTTON_CLASS}>
                        {isDeleting ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-rose-500/35 border-t-rose-700 animate-spin" aria-hidden="true" /> : null}
                        {isDeleting ? "Deleting..." : "Delete"}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-base font-semibold text-slate-900">E-Pay Tax</h2>
          <p className="text-sm text-slate-500 mt-1">Tab-wise data is loaded from DB and filtered by selected Income Tax Act.</p>
        </div>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>

      {notice ? (
        <p className={`text-sm ${notice.type === "error" ? "text-rose-700" : notice.type === "success" ? "text-emerald-700" : "text-slate-600"}`}>
          {notice.text}
        </p>
      ) : null}
      {actsError ? <p className="text-sm text-rose-700">{actsError}</p> : null}
      {rowsError ? <p className="text-sm text-rose-700">{rowsError}</p> : null}

      <div className="mb-1 max-w-sm">
        <label className="block text-sm font-medium text-slate-700 mb-2">
          Select Applicable Income Tax Act
        </label>
        <select
          value={selectedActKey}
          onChange={(event) => {
            const next = String(event.target.value || "");
            setSelectedActKey(next);
            onSelectedActCodeChange(next);
            setPage(1);
          }}
          disabled={!entityId || actsLoading}
          className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
        >
          <option value="">Select Applicable Income Tax Act</option>
          {acts.map((item) => (
            <option key={item.applicableActKey} value={item.applicableActKey}>
              {item.applicableActLabel}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-center justify-between flex-wrap gap-2">
        <div className="text-xs text-slate-500">
          {rangeStart}-{rangeEnd} of {total}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadRows()}
            disabled={!entityId || rowsLoading}
            className="h-9 px-3 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50 disabled:opacity-60"
          >
            Reload
          </button>
          <button
            type="button"
            onClick={() => void syncFromPortal(true)}
            disabled={!entityId || !isSessionActive || !selectedActKey || syncLoading || loading}
            className="h-9 px-3 rounded-lg border border-blue-300 text-blue-700 text-sm hover:bg-blue-50 disabled:opacity-60"
          >
            {syncLoading ? "Syncing..." : "Sync from Portal"}
          </button>
        </div>
      </div>

      {!isSessionActive && hasActs ? (
        <p className="text-xs text-slate-500">
          Showing saved E-Pay Tax data. Login to refresh from portal.
        </p>
      ) : null}
      {!isSessionActive && !hasActs ? (
        <p className="text-sm text-rose-700">
          Income Tax session is inactive. Please login using Income TAX Session Manager to fetch E-Pay Tax options.
        </p>
      ) : null}

      <nav aria-label="E-Pay Tax sections" className="flex flex-wrap gap-3">
        {EPAY_TABS.map((tab) => {
          const active = tab.key === activeTab;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setActiveTab(tab.key);
                setPage(1);
              }}
              className={`rounded-full border px-5 py-2 text-sm font-medium transition-colors ${
                active
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </nav>

      {activeTab === "saved_drafts" ? renderSavedDraftsTable() : null}
      {activeTab === "generated_challans" ? renderGeneratedChallansTable() : null}
      {activeTab === "payment_history" ? renderPaymentHistoryTable() : null}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
        <div className="flex items-center gap-2 text-sm text-slate-700">
          <span>Rows per page</span>
          <select
            value={pageSize}
            onChange={(event) => {
              setPageSize(Number(event.target.value) || 50);
              setPage(1);
            }}
            className="h-9 rounded-md border border-slate-300 bg-white px-2 text-sm"
          >
            <option value={10}>10</option>
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </div>

        <div className="text-xs text-slate-600">Page {page} of {totalPages}</div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPage(1)}
            disabled={page <= 1 || rowsLoading}
            className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
          >
            First
          </button>
          <button
            type="button"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={page <= 1 || rowsLoading}
            className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
          >
            Prev
          </button>
          <button
            type="button"
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
            disabled={page >= totalPages || rowsLoading}
            className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
          >
            Next
          </button>
          <button
            type="button"
            onClick={() => setPage(totalPages)}
            disabled={page >= totalPages || rowsLoading}
            className="h-8 px-3 rounded-md border border-slate-300 bg-white text-xs text-slate-700 disabled:opacity-50"
          >
            Last
          </button>
        </div>
      </div>

      <div className="hidden">
        <button type="button" onClick={onContinue}>Continue</button>
      </div>

      <IncomeTaxConfirmDialog
        open={Boolean(downloadConfirmRow)}
        title="Download File"
        description="Do you want to download this file to local storage?"
        confirmLabel="Download"
        intent="primary"
        loading={Boolean(downloadConfirmRow && actionType === "download")}
        onCancel={() => setDownloadConfirmRow(null)}
        onConfirm={() => void confirmDownloadRow()}
      />

      <IncomeTaxConfirmDialog
        open={Boolean(deleteConfirmRow)}
        title="Delete File"
        description="Are you sure you want to delete this saved file?"
        confirmLabel="Delete"
        intent="danger"
        loading={Boolean(deleteConfirmRow && actionType === "delete")}
        onCancel={() => setDeleteConfirmRow(null)}
        onConfirm={() => void confirmDeleteRow()}
      />
    </section>
  );
}
