import { useCallback, useEffect, useMemo, useState } from "react";
import {
  deleteFile,
  downloadFile,
  downloadFiledFormDetailRow,
  listFiledFormDetails,
  listFiledFormsRows,
  syncFiledFormsRows,
  viewAllFiledFormRows,
  viewFile,
  type IncomeTaxFiledFormDetailRow,
  type IncomeTaxFiledFormRow,
  type IncomeTaxWorkflowType,
} from "../api/incomeTaxApi";
import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type FiledFormsPanelProps = {
  entityId?: string;
  workflowType: IncomeTaxWorkflowType;
  selectedApplicableAct: string;
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  onApplicableActChange: (value: string) => void;
  onNotifySuccess?: (message: string) => void;
  onNotifyError?: (message: string) => void;
};

type NoticeState = {
  type: "success" | "error" | "info";
  text: string;
};

const ACT_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "income_tax_act_2025", label: "Forms as per Income Tax Act 2025" },
  { value: "income_tax_act_1961", label: "Forms as per Income Tax Act 1961" },
  { value: "other_acts", label: "Forms as per Other Acts" },
];

const SESSION_INACTIVE_MESSAGE = "Income Tax session is inactive. Please login using Income TAX Session Manager.";
const ACTION_BUTTON_CLASS = "h-8 px-3 rounded-lg border text-xs border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5";
const DELETE_BUTTON_CLASS = "h-8 px-3 rounded-lg border text-xs border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-50 inline-flex items-center gap-1.5";

function parseApiError(error: any, fallback: string) {
  return String(error?.response?.data?.error || error?.response?.data?.detail || error?.message || fallback);
}

function parseApiCode(error: any) {
  return String(error?.response?.data?.code || "").trim();
}

function isSessionActiveStatus(status: string | null | undefined) {
  return String(status || "").trim().toLowerCase() === "active";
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
  const safeName = String(fileName || "").trim() || `income-tax-filed-forms-${Date.now()}`;
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = objectUrl;
  anchor.download = safeName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30_000);
}

function normalizeDisplayDate(value: string | null | undefined) {
  const token = String(value || "").trim();
  return token || "-";
}

function parseComparableDate(value: string | null | undefined) {
  const token = String(value || "").trim();
  if (!token) return Number.NEGATIVE_INFINITY;
  const direct = Date.parse(token);
  if (Number.isFinite(direct)) return direct;

  const ddMonYyyy = token.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
  if (ddMonYyyy) {
    const months: Record<string, number> = {
      jan: 0,
      feb: 1,
      mar: 2,
      apr: 3,
      may: 4,
      jun: 5,
      jul: 6,
      aug: 7,
      sep: 8,
      oct: 9,
      nov: 10,
      dec: 11,
    };
    const day = Number(ddMonYyyy[1]);
    const month = months[String(ddMonYyyy[2] || "").toLowerCase()];
    const year = Number(ddMonYyyy[3]);
    if (Number.isFinite(day) && Number.isFinite(month) && Number.isFinite(year)) {
      return new Date(year, month, day).getTime();
    }
  }

  return Number.NEGATIVE_INFINITY;
}

function sortDetailRows(rows: IncomeTaxFiledFormDetailRow[]) {
  return [...rows].sort((left, right) => {
    const filingDateDiff = parseComparableDate(right.filingDate) - parseComparableDate(left.filingDate);
    if (filingDateDiff !== 0) return filingDateDiff;
    const statusDateDiff = parseComparableDate(right.latestStatusDate) - parseComparableDate(left.latestStatusDate);
    if (statusDateDiff !== 0) return statusDateDiff;
    const downloadedDateDiff = parseComparableDate(right.downloadedAt) - parseComparableDate(left.downloadedAt);
    if (downloadedDateDiff !== 0) return downloadedDateDiff;
    const leftCard = Number(left.portalCardIndex || Number.MAX_SAFE_INTEGER);
    const rightCard = Number(right.portalCardIndex || Number.MAX_SAFE_INTEGER);
    return leftCard - rightCard;
  });
}

function normalizeDocumentType(value: string | null | undefined) {
  const token = String(value || "").trim().toLowerCase();
  if (token === "receipt") return "receipt";
  if (token === "attachments" || token === "attachment") return "attachments";
  return "form";
}

function normalizeDocumentLabel(value: string) {
  const token = normalizeDocumentType(value);
  if (token === "receipt") return "Receipt";
  if (token === "attachments") return "Attachments";
  return "Form";
}

export default function FiledFormsPanel({
  entityId = "",
  workflowType,
  selectedApplicableAct,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  onApplicableActChange,
  onNotifySuccess,
  onNotifyError,
}: FiledFormsPanelProps) {
  const isSessionActive = isSessionActiveStatus(sessionStatus);
  const [rows, setRows] = useState<IncomeTaxFiledFormRow[]>([]);
  const [rowsLoading, setRowsLoading] = useState(false);
  const [rowsError, setRowsError] = useState("");
  const [syncLoading, setSyncLoading] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [viewAllLoadingRowId, setViewAllLoadingRowId] = useState("");

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");
  const [detailsRows, setDetailsRows] = useState<IncomeTaxFiledFormDetailRow[]>([]);
  const [selectedFiledForm, setSelectedFiledForm] = useState<IncomeTaxFiledFormRow | null>(null);
  const [expandedAssessmentYears, setExpandedAssessmentYears] = useState<Record<string, boolean>>({});
  const [detailDocumentTypeByRowId, setDetailDocumentTypeByRowId] = useState<Record<string, string>>({});
  const [detailActionKey, setDetailActionKey] = useState("");

  const selectedActLabel = useMemo(() => {
    const selected = ACT_OPTIONS.find((item) => item.value === String(selectedApplicableAct || "").trim());
    return selected?.label || "";
  }, [selectedApplicableAct]);

  const emitSuccess = useCallback((message: string) => {
    setNotice({ type: "success", text: message });
    if (typeof onNotifySuccess === "function") onNotifySuccess(message);
  }, [onNotifySuccess]);

  const emitError = useCallback((message: string) => {
    setNotice({ type: "error", text: message });
    if (typeof onNotifyError === "function") onNotifyError(message);
  }, [onNotifyError]);

  const loadRowsFromDb = useCallback(async (actKey?: string) => {
    const targetActKey = String(actKey || selectedApplicableAct || "").trim();
    if (!entityId || !targetActKey) {
      setRows([]);
      setRowsError("");
      return [] as IncomeTaxFiledFormRow[];
    }
    setRowsLoading(true);
    setRowsError("");
    try {
      const data = await listFiledFormsRows(entityId, workflowType, targetActKey);
      const items = Array.isArray(data?.items) ? data.items : [];
      setRows(items);
      return items;
    } catch (error: any) {
      setRows([]);
      setRowsError(parseApiError(error, "Failed to load Filed Forms rows."));
      return [] as IncomeTaxFiledFormRow[];
    } finally {
      setRowsLoading(false);
    }
  }, [entityId, workflowType, selectedApplicableAct]);

  const loadDetailRowsFromDb = useCallback(async (filedFormId: string) => {
    if (!entityId || !filedFormId) return [];
    const data = await listFiledFormDetails(entityId, workflowType, filedFormId);
    return Array.isArray(data?.details) ? data.details : [];
  }, [entityId, workflowType]);

  useEffect(() => {
    setNotice(null);
    setRowsError("");
    setRows([]);
    setDetailsOpen(false);
    setDetailsRows([]);
    setSelectedFiledForm(null);
    setExpandedAssessmentYears({});
    setDetailDocumentTypeByRowId({});
  }, [entityId, workflowType]);

  useEffect(() => {
    if (!selectedApplicableAct || !entityId) {
      setRows([]);
      setRowsError("");
      return;
    }
    void loadRowsFromDb();
  }, [entityId, selectedApplicableAct, loadRowsFromDb]);

  const groupedDetailRows = useMemo(() => {
    const sorted = sortDetailRows(detailsRows);
    const grouped = new Map<string, { key: string; display: string; rows: IncomeTaxFiledFormDetailRow[] }>();

    for (const row of sorted) {
      const assessmentYearKey = String(row.assessmentYear || row.assessmentYearDisplay || "UNKNOWN").trim() || "UNKNOWN";
      if (!grouped.has(assessmentYearKey)) {
        grouped.set(assessmentYearKey, {
          key: assessmentYearKey,
          display: String(row.assessmentYearDisplay || row.assessmentYear || "N/A").trim() || "N/A",
          rows: [],
        });
      }
      grouped.get(assessmentYearKey)?.rows.push(row);
    }
    return Array.from(grouped.values());
  }, [detailsRows]);

  async function handleContinue() {
    if (!entityId) {
      emitError("Please select company and try again.");
      return;
    }
    const selectedActKey = String(selectedApplicableAct || "").trim();
    if (!selectedActKey) {
      emitError("Please select applicable Income Tax Act.");
      return;
    }

    setSyncLoading(true);
    setRowsError("");
    try {
      if (isSessionActive) {
        const data = await syncFiledFormsRows({
          company_id: entityId,
          workflowType,
          applicableFormActKey: selectedActKey,
          applicableFormActLabel: selectedActLabel || undefined,
        });
        const nextRows = Array.isArray(data?.rows) ? data.rows : [];
        setRows(nextRows);
        emitSuccess(
          Number(data?.tableSync?.rowsPersisted || 0) > 0
            ? `Filed Forms synced from portal (${Number(data?.tableSync?.rowsPersisted || 0)} row(s)).`
            : "Filed Forms synced from portal.",
        );
      } else {
        const cachedRows = await loadRowsFromDb(selectedActKey);
        if (cachedRows.length > 0) {
          emitSuccess("Showing saved Filed Forms data.");
        } else {
          emitError(SESSION_INACTIVE_MESSAGE);
        }
      }
    } catch (error: any) {
      const detail = parseApiError(error, "Failed to sync Filed Forms.");
      const code = parseApiCode(error);
      if (code === "SESSION_REQUIRED" || code === "SESSION_EXPIRED") {
        await loadRowsFromDb(selectedActKey);
      }
      setRowsError(detail);
      emitError(detail);
    } finally {
      setSyncLoading(false);
    }
  }

  async function handleViewAll(row: IncomeTaxFiledFormRow) {
    const filedFormId = String(row?.id || "").trim();
    if (!entityId || !filedFormId) {
      emitError("Unable to open details for this row.");
      return;
    }

    setViewAllLoadingRowId(filedFormId);
    setSelectedFiledForm(row);
    setDetailsOpen(true);
    setDetailsLoading(true);
    setDetailsError("");
    setExpandedAssessmentYears({});
    setDetailDocumentTypeByRowId({});
    try {
      let details: IncomeTaxFiledFormDetailRow[] = [];
      if (isSessionActive) {
        const data = await viewAllFiledFormRows({
          company_id: entityId,
          workflowType,
          filedFormId,
        });
        details = Array.isArray(data?.details) ? data.details : [];
      } else {
        details = await loadDetailRowsFromDb(filedFormId);
      }

      if (!details.length && !isSessionActive) {
        setDetailsError(SESSION_INACTIVE_MESSAGE);
      }
      setDetailsRows(details);
    } catch (error: any) {
      const detail = parseApiError(error, "Failed to fetch filed form details.");
      const code = parseApiCode(error);
      if (code === "SESSION_REQUIRED" || code === "SESSION_EXPIRED") {
        const fallback = await loadDetailRowsFromDb(filedFormId).catch(() => []);
        if (fallback.length > 0) {
          setDetailsRows(fallback);
          setDetailsError("");
        } else {
          setDetailsError(SESSION_INACTIVE_MESSAGE);
          emitError(SESSION_INACTIVE_MESSAGE);
        }
      } else {
        setDetailsError(detail);
        emitError(detail);
      }
    } finally {
      setDetailsLoading(false);
      setViewAllLoadingRowId("");
    }
  }

  function closeDetailsModal() {
    setDetailsOpen(false);
    setDetailsLoading(false);
    setDetailsError("");
    setSelectedFiledForm(null);
    setDetailsRows([]);
    setExpandedAssessmentYears({});
    setDetailDocumentTypeByRowId({});
    setDetailActionKey("");
  }

  function getRowSelectedDocumentType(row: IncomeTaxFiledFormDetailRow) {
    const available = (Array.isArray(row.availableDocuments) ? row.availableDocuments : [])
      .map((item) => normalizeDocumentType(String(item || "")))
      .filter(Boolean);
    const fallback = normalizeDocumentType(row.documentType);
    const current = normalizeDocumentType(detailDocumentTypeByRowId[String(row.id || "")]);

    if (current && available.includes(current)) return current;
    if (available.length > 0) return available[0];
    return fallback || "form";
  }

  async function handleViewDetailRow(row: IncomeTaxFiledFormDetailRow) {
    const fileId = String(row?.fileId || "").trim();
    if (!fileId) {
      emitError("No downloaded document is available. Please download it first.");
      return;
    }
    if (!isBrowserViewableMime(row?.mimeType)) {
      emitError("This file cannot be opened in your browser; please download it to access the contents.");
      return;
    }

    const actionKey = `${row.id}:view`;
    setDetailActionKey(actionKey);
    try {
      const file = await viewFile(fileId, entityId, workflowType);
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
      setDetailActionKey("");
    }
  }

  async function handleDownloadDetailRow(row: IncomeTaxFiledFormDetailRow) {
    const rowId = String(row?.id || "").trim();
    if (!rowId) return;

    const localFileId = String(row?.fileId || "").trim();
    const selectedDocumentType = getRowSelectedDocumentType(row);
    const actionKey = `${rowId}:download`;
    setDetailActionKey(actionKey);
    try {
      if (localFileId) {
        const file = await downloadFile(localFileId, entityId, workflowType);
        triggerBlobDownload(file.fileName, file.blob);
        return;
      }

      if (!isSessionActive) {
        emitError(SESSION_INACTIVE_MESSAGE);
        return;
      }

      await downloadFiledFormDetailRow({
        company_id: entityId,
        workflowType,
        detailRowId: rowId,
        documentType: selectedDocumentType,
      });
      emitSuccess(`Downloaded ${normalizeDocumentLabel(selectedDocumentType)} document successfully.`);

      const filedFormId = String(selectedFiledForm?.id || "").trim();
      if (filedFormId) {
        const refreshed = await loadDetailRowsFromDb(filedFormId).catch(() => []);
        if (refreshed.length > 0) {
          setDetailsRows(refreshed);
        }
      }
    } catch (error: any) {
      emitError(parseApiError(error, "Failed to download filed form document."));
    } finally {
      setDetailActionKey("");
    }
  }

  async function handleDeleteDetailRow(row: IncomeTaxFiledFormDetailRow) {
    const rowId = String(row?.id || "").trim();
    const fileId = String(row?.fileId || "").trim();
    if (!rowId || !fileId) {
      emitError("No local downloaded file is linked with this row.");
      return;
    }
    const confirmed = window.confirm("Delete local stored file for this detail row?");
    if (!confirmed) return;

    const actionKey = `${rowId}:delete`;
    setDetailActionKey(actionKey);
    try {
      await deleteFile(fileId, entityId, workflowType);
      emitSuccess("Local file deleted successfully.");

      const filedFormId = String(selectedFiledForm?.id || "").trim();
      if (filedFormId) {
        const refreshed = await loadDetailRowsFromDb(filedFormId).catch(() => []);
        setDetailsRows(refreshed);
      }
    } catch (error: any) {
      emitError(parseApiError(error, "Failed to delete local file."));
    } finally {
      setDetailActionKey("");
    }
  }

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Filed Forms</h2>
          <p className="text-sm text-slate-500 mt-1">Select applicable act and click Continue to sync forms. Cached DB rows remain available when session is inactive.</p>
        </div>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>

      {notice ? (
        <p className={`text-sm ${notice.type === "error" ? "text-rose-700" : notice.type === "success" ? "text-emerald-700" : "text-slate-600"}`}>
          {notice.text}
        </p>
      ) : null}
      {rowsError ? <p className="text-sm text-rose-700">{rowsError}</p> : null}

      <div className="max-w-md">
        <label className="block text-sm font-medium text-slate-700 mb-2">
          Select Applicable Income Tax Act
        </label>
        <select
          value={selectedApplicableAct}
          onChange={(event) => onApplicableActChange(String(event.target.value || ""))}
          className="w-full h-10 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-400/50"
        >
          <option value="">Select Applicable Income Tax Act</option>
          {ACT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => void handleContinue()}
          disabled={!selectedApplicableAct || syncLoading || loading}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          {syncLoading ? "Syncing..." : "Continue"}
        </button>
      </div>

      {!isSessionActive && selectedApplicableAct ? (
        <p className="text-xs text-slate-500">
          Showing saved Filed Forms data. Login to refresh from portal.
        </p>
      ) : null}

      <div className="overflow-x-auto rounded-xl border border-slate-200">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 text-left font-medium">Sl. No</th>
              <th className="px-3 py-2 text-left font-medium">Form Type</th>
              <th className="px-3 py-2 text-left font-medium">Form Name</th>
              <th className="px-3 py-2 text-left font-medium">Statement Description</th>
              <th className="px-3 py-2 text-left font-medium">Filings Till Date</th>
              <th className="px-3 py-2 text-left font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rowsLoading ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-slate-500">Loading rows...</td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-3 py-4 text-center text-slate-500">
                  {selectedApplicableAct
                    ? "No Filed Forms records found for selected applicable act."
                    : "Select applicable act and click Continue to load rows."}
                </td>
              </tr>
            ) : rows.map((row, index) => {
              const rowId = String(row?.id || "").trim();
              const viewAllBusy = viewAllLoadingRowId === rowId;
              return (
                <tr key={`${rowId || row.rowUid || index}`} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-700">{index + 1}</td>
                  <td className="px-3 py-2 text-slate-700">{row.formType || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.formName || "-"}</td>
                  <td className="px-3 py-2 text-slate-700 max-w-[420px]">
                    <span className="line-clamp-2">{row.statementDescription || "-"}</span>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{row.filingsTillDate || "0"}</td>
                  <td className="px-3 py-2 text-slate-700">
                    {row.hasViewAll ? (
                      <button
                        type="button"
                        onClick={() => void handleViewAll(row)}
                        disabled={viewAllBusy}
                        className={ACTION_BUTTON_CLASS}
                      >
                        {viewAllBusy ? "Loading..." : "View All"}
                      </button>
                    ) : (
                      "-"
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {detailsOpen ? (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-full max-w-[1200px] rounded-2xl bg-white border border-slate-200 shadow-xl">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Filed Form Details - {selectedFiledForm?.formName || selectedFiledForm?.formType || "Form"}
                </h3>
                <p className="mt-1 text-sm text-slate-500">
                  Shows all filings for selected form.
                </p>
              </div>
              <button
                type="button"
                onClick={closeDetailsModal}
                className="h-9 px-3 rounded-lg border border-slate-300 text-slate-700 text-sm hover:bg-slate-50"
              >
                Close
              </button>
            </div>

            <div className="px-5 py-4 space-y-3">
              {detailsError ? <p className="text-sm text-rose-700">{detailsError}</p> : null}

              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-[1450px] text-sm">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-3 text-left font-medium w-[70px]">Sl. No</th>
                      <th className="px-3 py-3 text-left font-medium w-[130px]">Assessment Year</th>
                      <th className="px-3 py-3 text-left font-medium w-[230px]">Filing Type</th>
                      <th className="px-3 py-3 text-left font-medium w-[330px]">Latest Status</th>
                      <th className="px-3 py-3 text-left font-medium w-[130px]">Status Date</th>
                      <th className="px-3 py-3 text-left font-medium w-[180px]">Acknowledgement No</th>
                      <th className="px-3 py-3 text-left font-medium w-[130px]">Filing Date</th>
                      <th className="px-3 py-3 text-left font-medium w-[130px]">Document Type</th>
                      <th className="px-3 py-3 text-left font-medium w-[175px]">Downloaded Date</th>
                      <th className="px-3 py-3 text-left font-medium w-[220px]">Actions</th>
                      <th className="px-3 py-3 text-left font-medium w-[110px]">More</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detailsLoading ? (
                      <tr>
                        <td colSpan={11} className="px-3 py-4 text-center text-slate-500">Loading details...</td>
                      </tr>
                    ) : groupedDetailRows.length === 0 ? (
                      <tr>
                        <td colSpan={11} className="px-3 py-4 text-center text-slate-500">No filed form details available.</td>
                      </tr>
                    ) : groupedDetailRows.map((group, groupIndex) => {
                      const latestRow = group.rows[0];
                      const remainingRows = group.rows.slice(1);
                      const expanded = Boolean(expandedAssessmentYears[group.key]);
                      const visibleRows = expanded ? group.rows : [latestRow];

                      return visibleRows.map((row, rowIndex) => {
                        const rowId = String(row.id || "");
                        const selectedDocumentType = getRowSelectedDocumentType(row);
                        const rowBusy = detailActionKey.startsWith(`${rowId}:`);
                        const canView = Boolean(row.fileId) && isBrowserViewableMime(row.mimeType);
                        const canDownload = Boolean(row.fileId) || isSessionActive;
                        const moreCell = rowIndex === 0
                          ? (
                            remainingRows.length > 0 ? (
                              <button
                                type="button"
                                className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 text-xs hover:bg-slate-50"
                                onClick={() => setExpandedAssessmentYears((current) => ({ ...current, [group.key]: !expanded }))}
                              >
                                {expanded ? "Show Less" : "See More"}
                              </button>
                            ) : "-"
                          )
                          : null;

                        return (
                          <tr key={`${group.key}-${rowId}-${rowIndex}`} className="border-t border-slate-100">
                            <td className="px-3 py-2 text-slate-700">{groupIndex + 1}{rowIndex > 0 ? `.${rowIndex + 1}` : ""}</td>
                            <td className="px-3 py-2 text-slate-700">{row.assessmentYearDisplay || row.assessmentYear || "-"}</td>
                            <td className="px-3 py-2 text-slate-700">{row.filingType || "-"}</td>
                            <td className="px-3 py-2 text-slate-700 max-w-[330px]">
                              <span className="line-clamp-2">{row.latestStatus || "-"}</span>
                            </td>
                            <td className="px-3 py-2 text-slate-700">{normalizeDisplayDate(row.latestStatusDate)}</td>
                            <td className="px-3 py-2 text-slate-700">{row.acknowledgementNo || "-"}</td>
                            <td className="px-3 py-2 text-slate-700">{normalizeDisplayDate(row.filingDate)}</td>
                            <td className="px-3 py-2 text-slate-700">
                              {Array.isArray(row.availableDocuments) && row.availableDocuments.length > 1 ? (
                                <select
                                  value={selectedDocumentType}
                                  onChange={(event) => setDetailDocumentTypeByRowId((current) => ({
                                    ...current,
                                    [rowId]: normalizeDocumentType(event.target.value),
                                  }))}
                                  className="h-8 rounded-md border border-slate-300 bg-white px-2 text-xs text-slate-700"
                                >
                                  {row.availableDocuments.map((doc) => {
                                    const value = normalizeDocumentType(String(doc || ""));
                                    return (
                                      <option key={`${rowId}-${value}`} value={value}>{normalizeDocumentLabel(value)}</option>
                                    );
                                  })}
                                </select>
                              ) : (
                                normalizeDocumentLabel(selectedDocumentType)
                              )}
                            </td>
                            <td className="px-3 py-2 text-slate-700">{normalizeDisplayDate(row.downloadedAt)}</td>
                            <td className="px-3 py-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <button type="button" disabled={!canView || rowBusy} onClick={() => void handleViewDetailRow(row)} className={ACTION_BUTTON_CLASS}>View</button>
                                <button type="button" disabled={!canDownload || rowBusy} onClick={() => void handleDownloadDetailRow(row)} className={ACTION_BUTTON_CLASS}>
                                  {detailActionKey === `${rowId}:download` ? "Downloading..." : "Download"}
                                </button>
                                <button type="button" disabled={!row.fileId || rowBusy} onClick={() => void handleDeleteDetailRow(row)} className={DELETE_BUTTON_CLASS}>Delete</button>
                              </div>
                            </td>
                            <td className="px-3 py-2 text-slate-700">{moreCell}</td>
                          </tr>
                        );
                      });
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
