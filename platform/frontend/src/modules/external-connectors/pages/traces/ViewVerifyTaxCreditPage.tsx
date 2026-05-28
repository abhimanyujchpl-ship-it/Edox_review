import { useEffect, useMemo, useState } from "react";
import { FileCheck2, Loader2, Trash2 } from "lucide-react";
import {
  cancelTaxpayerForm26asRequest,
  confirmTaxpayerForm26asRequest,
  deleteTaxpayerTaxCreditHistoryDocument,
  downloadTaxpayerTaxCreditHistoryFile,
  fetchTaxpayerTaxCreditHistory,
  requestTaxpayerTaxCredit,
} from "../../services/tracesApi";
import { useSelectedCompanyId } from "../../components/traces/useSelectedCompanyId";
import { useTracesSessionStatus } from "../../components/traces/useTracesSessionStatus";
import { useTracesToast } from "../../components/traces/useTracesToast";
import { useTracesModuleContext } from "../../components/traces/TracesModuleContext";

const ASSESSMENT_YEARS = Array.from({ length: 18 }, (_, index) => {
  const startYear = 2026 - index;
  const endYear = String((startYear + 1) % 100).padStart(2, "0");
  return { value: String(startYear), label: `${startYear}-${endYear}` };
});

const VIEW_TYPES = ["HTML", "Text", "PDF", "Excel"];

function assessmentYearLabel(value: string | null | undefined) {
  const text = String(value || "").trim();
  if (!text) return "-";
  const exact = ASSESSMENT_YEARS.find((year) => year.value === text || year.label === text);
  if (exact) return exact.label;
  const numericYear = Number(text);
  if (Number.isFinite(numericYear) && text.length === 4) {
    return `${text}-${String((numericYear + 1) % 100).padStart(2, "0")}`;
  }
  return text;
}

type TaxCreditHistoryRow = {
  id: string;
  assessment_year: string | null;
  view_type: string | null;
  file_format?: string | null;
  file_name?: string | null;
  downloaded_at?: string | null;
  has_file?: boolean | null;
  file_available?: boolean | null;
};

type Form26AsConfirmation = {
  title: string;
  message: string;
  dialogType: string;
  assessmentYear: string;
  assessmentYearLabel: string;
  viewType: string;
};

export default function ViewVerifyTaxCreditPage() {
  const currentEntityId = useSelectedCompanyId();
  const { isTraceActive, refreshStatus } = useTracesSessionStatus(currentEntityId, 30000, "taxpayer");
  const tracesModule = useTracesModuleContext();
  const { showSuccess, showError } = useTracesToast();
  const [assessmentYear, setAssessmentYear] = useState("");
  const [viewType, setViewType] = useState("HTML");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [rawPayload, setRawPayload] = useState<any>(null);
  const [historyRows, setHistoryRows] = useState<TaxCreditHistoryRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<TaxCreditHistoryRow | null>(null);
  const [form26AsConfirmation, setForm26AsConfirmation] = useState<Form26AsConfirmation | null>(null);
  const [confirmingRequest, setConfirmingRequest] = useState(false);
  const [historyDownloadingId, setHistoryDownloadingId] = useState<string | null>(null);
  const [historyDeletingId, setHistoryDeletingId] = useState<string | null>(null);
  const [confirmDeleteLoading, setConfirmDeleteLoading] = useState(false);

  const tables = useMemo(() => (
    Array.isArray(rawPayload?.tables) ? rawPayload.tables.filter((table: any) => Array.isArray(table?.rows) && table.rows.length > 0) : []
  ), [rawPayload]);
  const selectedAssessmentYearLabel = assessmentYearLabel(assessmentYear);

  useEffect(() => {
    void loadHistory(true);
  }, [currentEntityId]);

  async function loadHistory(silent = false) {
    if (!currentEntityId) return;
    setHistoryLoading(true);
    try {
      const result = await fetchTaxpayerTaxCreditHistory();
      setHistoryRows(Array.isArray(result?.rows) ? result.rows : []);
    } catch {
      if (!silent) showError("Failed to load saved tax credit documents.");
    } finally {
      setHistoryLoading(false);
    }
  }

  async function handleDownloadSaved(row: TaxCreditHistoryRow) {
    try {
      setHistoryDownloadingId(row.id);
      await downloadTaxpayerTaxCreditHistoryFile(row.id);
      showSuccess("Saved tax credit document downloaded successfully.");
    } catch (requestError: any) {
      const nextMessage = requestError?.response?.data?.message || requestError?.message || "Saved tax credit document not found.";
      setError(nextMessage);
      showError("Saved tax credit document not found.");
    } finally {
      setHistoryDownloadingId(null);
    }
  }

  async function handleDeleteSaved(row: TaxCreditHistoryRow) {
    try {
      setHistoryDeletingId(row.id);
      await deleteTaxpayerTaxCreditHistoryDocument(row.id);
      setHistoryRows((current) => current.filter((item) => item.id !== row.id));
      showSuccess("Tax credit document deleted successfully.");
    } catch (requestError: any) {
      const nextMessage = requestError?.response?.data?.detail || requestError?.message || "Failed to delete tax credit document.";
      setError(nextMessage);
      showError("Failed to delete tax credit document.");
    } finally {
      setHistoryDeletingId(null);
    }
  }

  async function handleViewDownload() {
    if (!assessmentYear) {
      const validationMessage = "Please select Assessment Year.";
      setError(validationMessage);
      setMessage("");
      showError(validationMessage);
      return;
    }

    setLoading(true);
    setError("");
    setMessage("");
    setRawPayload(null);

    try {
      const result = await (tracesModule?.runOperation(() => requestTaxpayerTaxCredit({
        assessmentYear,
        assessmentYearLabel: selectedAssessmentYearLabel,
        viewType,
      }))
        || requestTaxpayerTaxCredit({
          assessmentYear,
          assessmentYearLabel: selectedAssessmentYearLabel,
          viewType,
        }));
      await refreshStatus();
      if (result?.requiresConfirmation && result?.dialogType === "FORM_26AS_ON_DEMAND_REQUEST") {
        setForm26AsConfirmation({
          title: result.title || "Submit Form 26AS/Annual Tax Statement Download Request",
          message: result.message || "This request can only be processed on-demand. Please submit download request for the selected Assessment Year.",
          dialogType: result.dialogType || "FORM_26AS_ON_DEMAND_REQUEST",
          assessmentYear,
          assessmentYearLabel: selectedAssessmentYearLabel,
          viewType,
        });
        setMessage("");
        return;
      }
      if (result?.requiresConfirmation) {
        const nextMessage = result?.message || "TRACES requires confirmation for this request, but the dialog type is unsupported.";
        setError(nextMessage);
        showError(nextMessage);
        return;
      }
      await loadHistory(true);
      if (result?.downloaded) {
        setMessage("Tax credit file downloaded successfully.");
        showSuccess("Tax credit file downloaded successfully.");
        return;
      }
      setRawPayload(result?.rawPayload || null);
      setMessage("Form 26AS request completed successfully.");
      showSuccess("Form 26AS request completed successfully.");
    } catch (requestError: any) {
      const nextMessage = requestError?.response?.data?.detail || requestError?.response?.data?.message || requestError?.message || "Failed to fetch/download Form 26AS.";
      setError(nextMessage);
      if (String(nextMessage).toLowerCase().includes("session inactive")) {
        showError("TAX PAYER session inactive. Please login again.");
      } else {
        showError("Failed to fetch/download Form 26AS.");
      }
      await refreshStatus();
      await loadHistory(true);
    } finally {
      setLoading(false);
    }
  }

  async function handleConfirmForm26AsRequest() {
    if (!form26AsConfirmation) return;
    setConfirmingRequest(true);
    setError("");
    try {
      const result = await (tracesModule?.runOperation(() => confirmTaxpayerForm26asRequest({
        assessmentYear: form26AsConfirmation.assessmentYear,
        assessmentYearLabel: form26AsConfirmation.assessmentYearLabel,
        viewType: form26AsConfirmation.viewType,
      })) || confirmTaxpayerForm26asRequest({
        assessmentYear: form26AsConfirmation.assessmentYear,
        assessmentYearLabel: form26AsConfirmation.assessmentYearLabel,
        viewType: form26AsConfirmation.viewType,
      }));
      const requestNumber = String(result?.requestNumber || "").trim();
      const successMessage = requestNumber
        ? `Form 26AS request submitted successfully. Request Number: ${requestNumber}. File will be available in Downloads PAN.`
        : "Form 26AS request submitted successfully. File will be available in Downloads PAN.";
      setForm26AsConfirmation(null);
      setMessage(successMessage);
      showSuccess(successMessage);
    } catch (requestError: any) {
      const nextMessage = requestError?.response?.data?.detail || requestError?.message || "Failed to submit Form 26AS request.";
      setError(nextMessage);
      showError("Failed to submit Form 26AS request.");
    } finally {
      setConfirmingRequest(false);
    }
  }

  function handleCancelForm26AsRequest() {
    const pendingConfirmation = form26AsConfirmation;
    setForm26AsConfirmation(null);
    if (!pendingConfirmation) return;
    void cancelTaxpayerForm26asRequest({
      assessmentYear: pendingConfirmation.assessmentYear,
      assessmentYearLabel: pendingConfirmation.assessmentYearLabel,
      viewType: pendingConfirmation.viewType,
    }).catch(() => {});
  }

  return (
    <div className="space-y-4">
      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold text-slate-900">View/Verify TaxCredit</h1>
            <p className="text-sm text-slate-500 mt-1">Fetch Form 26AS / Annual Tax Statement using the active TAX PAYER session.</p>
          </div>
          <span className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${isTraceActive ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
            {isTraceActive ? "Active" : "Inactive"}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="space-y-1 text-xs font-medium text-slate-600" htmlFor="AssessmentYearDropDown">
            <span>Assessment Year</span>
            <select
              id="AssessmentYearDropDown"
              name="AssessmentYearDropDown"
              size={1}
              value={assessmentYear}
              onChange={(event) => setAssessmentYear(event.target.value)}
              className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
            >
              <option value="">--Select--</option>
              {ASSESSMENT_YEARS.map((year) => <option key={year.value} value={year.value}>{year.label}</option>)}
            </select>
          </label>

          <label className="space-y-1 text-xs font-medium text-slate-600" htmlFor="viewType">
            <span>View As</span>
            <select
              id="viewType"
              name="viewType"
              size={1}
              value={viewType}
              onChange={(event) => setViewType(event.target.value)}
              className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
            >
              {VIEW_TYPES.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
        </div>

        <button
          id="btnSubmit"
          type="button"
          onClick={handleViewDownload}
          disabled={loading}
          className="mt-4 h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 transition disabled:opacity-60 disabled:cursor-not-allowed inline-flex items-center gap-2"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          {loading ? "Processing..." : "View / Download"}
        </button>

        {message ? <p className="mt-3 text-sm text-emerald-700">{message}</p> : null}
        {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      </section>

      <section className="bg-white border border-slate-200 rounded-2xl p-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Downloaded Documents</h2>
            <p className="text-xs text-slate-500 mt-1">Saved Form 26AS / Annual Tax Statement files are available even when TRACES is inactive.</p>
          </div>
          {historyLoading ? (
            <span className="text-xs text-slate-500 inline-flex items-center gap-1">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading...
            </span>
          ) : null}
        </div>

        <div className="mt-4 overflow-x-auto border border-slate-200 rounded-xl">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2 font-medium whitespace-nowrap">Assessment Year</th>
                <th className="text-left px-3 py-2 font-medium whitespace-nowrap">File format</th>
                <th className="text-left px-3 py-2 font-medium whitespace-nowrap">Action</th>
              </tr>
            </thead>
            <tbody>
              {historyRows.length === 0 && !historyLoading ? (
                <tr>
                  <td className="px-3 py-8 text-center text-slate-500" colSpan={3}>No downloaded documents found.</td>
                </tr>
              ) : null}
              {historyRows.map((row) => {
                const hasSavedFile = row.has_file === true || row.file_available === true;
                return (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2">{assessmentYearLabel(row.assessment_year)}</td>
                    <td className="px-3 py-2">{row.file_format || row.view_type || "-"}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={!hasSavedFile || Boolean(historyDownloadingId || historyDeletingId)}
                          onClick={() => void handleDownloadSaved(row)}
                          className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-600 disabled:opacity-40 flex items-center justify-center"
                          title="Download saved document"
                        >
                          {historyDownloadingId === row.id
                            ? <Loader2 className="w-4 h-4 animate-spin" />
                            : <FileCheck2 className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(historyDownloadingId || historyDeletingId)}
                          onClick={() => setConfirmDelete(row)}
                          className="h-10 w-10 rounded-xl bg-rose-100 text-rose-600 disabled:opacity-40 flex items-center justify-center"
                          title="Delete saved document"
                        >
                          {historyDeletingId === row.id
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
      </section>

      {rawPayload ? (
        <section className="bg-white border border-slate-200 rounded-2xl p-5">
          <h2 className="text-sm font-semibold text-slate-900">HTML Result</h2>
          {tables.length ? (
            <div className="mt-3 space-y-4">
              {tables.slice(0, 3).map((table: any, tableIndex: number) => (
                <div key={tableIndex} className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="min-w-full text-xs">
                    <tbody>
                      {table.rows.slice(0, 20).map((row: string[], rowIndex: number) => (
                        <tr key={rowIndex} className="border-t border-slate-100 first:border-t-0">
                          {row.map((cell, cellIndex) => <td key={cellIndex} className="px-3 py-2 whitespace-nowrap">{cell || "-"}</td>)}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          ) : (
            <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-slate-50 p-3 text-xs text-slate-700 whitespace-pre-wrap">
              {rawPayload.text || "No HTML table content returned."}
            </pre>
          )}
        </section>
      ) : null}

      {confirmDelete ? (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Delete Tax Credit Document</h3>
            <p className="mt-2 text-sm text-slate-600">
              Are you sure you want to delete this saved document from the database?
            </p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={confirmDeleteLoading}
                onClick={() => setConfirmDelete(null)}
                className="h-10 px-4 rounded-xl border border-slate-300 text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  const row = confirmDelete;
                  if (!row) return;
                  setConfirmDeleteLoading(true);
                  try {
                    await handleDeleteSaved(row);
                    setConfirmDelete(null);
                  } finally {
                    setConfirmDeleteLoading(false);
                  }
                }}
                disabled={confirmDeleteLoading}
                className="h-10 px-4 rounded-xl bg-rose-600 text-white disabled:opacity-50 inline-flex items-center gap-2"
              >
                {confirmDeleteLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {form26AsConfirmation ? (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 p-5 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">{form26AsConfirmation.title}</h3>
            <p className="mt-2 text-sm text-slate-600">{form26AsConfirmation.message}</p>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={confirmingRequest}
                onClick={handleCancelForm26AsRequest}
                className="h-10 px-4 rounded-xl border border-slate-300 text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmingRequest}
                onClick={() => void handleConfirmForm26AsRequest()}
                className="h-10 px-4 rounded-xl bg-blue-600 text-white disabled:opacity-50 inline-flex items-center gap-2"
              >
                {confirmingRequest ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                {confirmingRequest ? "Submitting..." : "Proceed"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
