import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";
import type { IncomeTaxFileItem, IncomeTaxForm26AsOption } from "../api/incomeTaxApi";
import IncomeTaxEmptyState from "./IncomeTaxEmptyState";

type Form26ASPanelProps = {
  assessmentYearOptions: IncomeTaxForm26AsOption[];
  viewTypeOptions: IncomeTaxForm26AsOption[];
  assessmentYearValue: string;
  viewAs: "HTML" | "TEXT";
  files: IncomeTaxFileItem[];
  loading?: boolean;
  preparing?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  step?: string;
  error?: string;
  viewLoadingFileId?: string | null;
  downloadLoadingFileId?: string | null;
  deleteLoadingFileId?: string | null;
  onAssessmentYearChange: (yearValue: string) => void;
  onViewAsChange: (value: "HTML" | "TEXT") => void;
  onDownload: () => void;
  onView: (fileId: string) => void;
  onFileDownload: (fileId: string) => void;
  onDelete: (fileId: string) => void;
};

function formatDate(value?: string) {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString();
}

function normalizeAssessmentYearLabel(value?: string) {
  const token = String(value || "").trim().replace(/\s+/g, " ");
  if (!token) return "-";
  const match = token.match(/(20\d{2})\s*-\s*(\d{2})/);
  if (match) return `${match[1]}-${match[2]}`;
  return token.replace(/^A\.?\s*Y\.?\s*/i, "").trim();
}

function resolveAssessmentYear(file: IncomeTaxFileItem) {
  const display = String(file.assessmentYearLabel || "").trim();
  if (display) return normalizeAssessmentYearLabel(display);
  const normalized = String(file.assessmentYear || "").trim();
  if (normalized) return normalizeAssessmentYearLabel(normalized);
  const fallbackDisplay = String(file.assessmentYearDisplay || "").trim();
  if (fallbackDisplay) return normalizeAssessmentYearLabel(fallbackDisplay);
  return "-";
}

function resolveViewAs(file: IncomeTaxFileItem) {
  const token = String(file.viewAs || file.documentKind || "").trim().toUpperCase();
  if (token === "PDF") return "HTML";
  if (token === "TEXT") return "TEXT";
  return token === "HTML" ? "HTML" : "-";
}

function resolveFileType(file: IncomeTaxFileItem) {
  const fileName = String(file.fileName || file.originalFileName || "").trim().toLowerCase();
  if (fileName.endsWith(".pdf")) return "PDF";
  if (fileName.endsWith(".zip")) return "ZIP";
  const mime = String(file.mimeType || "").toLowerCase();
  if (mime.includes("pdf")) return "PDF";
  if (mime.includes("zip")) return "ZIP";
  const kind = String(file.documentType || file.documentKind || "").trim();
  return kind ? kind.toUpperCase() : "-";
}

function resolveStatus(file: IncomeTaxFileItem) {
  const token = String(file.downloadStatus || "").trim();
  if (!token) return "DOWNLOADED";
  return token.replace(/_/g, " ").toUpperCase();
}

export default function Form26ASPanel({
  assessmentYearOptions,
  viewTypeOptions,
  assessmentYearValue,
  viewAs,
  files,
  loading = false,
  preparing = false,
  sessionStatus = "inactive",
  sessionTime = null,
  step = "",
  error = "",
  viewLoadingFileId = null,
  downloadLoadingFileId = null,
  deleteLoadingFileId = null,
  onAssessmentYearChange,
  onViewAsChange,
  onDownload,
  onView,
  onFileDownload,
  onDelete,
}: Form26ASPanelProps) {
  const hasValidSelectionOptions = assessmentYearOptions.length > 0 && viewTypeOptions.length > 0;

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Form 26AS Download</h2>
          <p className="text-sm text-slate-500 mt-1">Download Form 26AS from TRACES and keep files available for offline access.</p>
        </div>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="block space-y-1">
          <span className="text-sm text-slate-700">Assessment Year</span>
          <select
            value={assessmentYearValue}
            onChange={(event) => onAssessmentYearChange(event.target.value)}
            disabled={preparing || loading || assessmentYearOptions.length === 0}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 bg-white disabled:bg-slate-50 disabled:text-slate-500"
          >
            <option value="">Select assessment year</option>
            {assessmentYearOptions.map((option) => (
              <option key={`${option.value}-${option.label}`} value={option.value}>
                {normalizeAssessmentYearLabel(option.label)}
              </option>
            ))}
          </select>
        </label>

        <label className="block space-y-1">
          <span className="text-sm text-slate-700">View As</span>
          <select
            value={viewAs}
            onChange={(event) => onViewAsChange(String(event.target.value).toUpperCase() as "HTML" | "TEXT")}
            disabled={preparing || loading || viewTypeOptions.length === 0}
            className="w-full h-11 rounded-lg border border-slate-300 px-3 text-sm text-slate-800 bg-white disabled:bg-slate-50 disabled:text-slate-500"
          >
            {viewTypeOptions.map((option) => (
              <option key={`${option.value}-${option.label}`} value={String(option.value || "").toUpperCase()}>
                {String(option.label || option.value || "").trim()}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <p className="text-xs text-slate-500">
          TRACES options are loaded from active Income Tax session and reused for download.
        </p>
        <button
          type="button"
          onClick={onDownload}
          disabled={!assessmentYearValue || loading || preparing || !hasValidSelectionOptions}
          className="h-10 px-4 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700 disabled:opacity-60"
        >
          {loading ? "Downloading..." : (preparing ? "Preparing..." : "Download")}
        </button>
      </div>

      {step ? <p className="text-sm text-blue-700">Step: {step}</p> : null}
      {error ? <p className="text-sm text-rose-700">{error}</p> : null}

      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-slate-900">Downloaded Form 26AS Files</h3>
        {files.length === 0 ? (
          <IncomeTaxEmptyState
            title="No downloaded Form 26AS files yet"
            description="Downloaded Form 26AS files will appear here and remain available even when session is inactive or expired."
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Sl. No</th>
                  <th className="px-3 py-2 text-left font-medium">Assessment Year</th>
                  <th className="px-3 py-2 text-left font-medium">View As</th>
                  <th className="px-3 py-2 text-left font-medium">File Type</th>
                  <th className="px-3 py-2 text-left font-medium">Downloaded Date</th>
                  <th className="px-3 py-2 text-left font-medium">Status</th>
                  <th className="px-3 py-2 text-left font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file, index) => {
                  const fileId = String(file.fileId || file.id || "");
                  const isViewing = Boolean(fileId) && fileId === String(viewLoadingFileId || "");
                  const isDownloading = Boolean(fileId) && fileId === String(downloadLoadingFileId || "");
                  const isDeleting = Boolean(fileId) && fileId === String(deleteLoadingFileId || "");
                  const isBusy = isViewing || isDownloading || isDeleting;
                  return (
                    <tr key={fileId || `${index}`} className="border-t border-slate-100">
                      <td className="px-3 py-2 text-slate-700">{index + 1}</td>
                      <td className="px-3 py-2 text-slate-700">{resolveAssessmentYear(file)}</td>
                      <td className="px-3 py-2 text-slate-700">{resolveViewAs(file)}</td>
                      <td className="px-3 py-2 text-slate-700">{resolveFileType(file)}</td>
                      <td className="px-3 py-2 text-slate-700">{formatDate(file.downloadedAt || file.createdAt)}</td>
                      <td className="px-3 py-2 text-slate-700">{resolveStatus(file)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <button type="button" disabled={!fileId || isBusy} onClick={() => onView(fileId)} className="h-8 px-3 rounded-lg border text-xs border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5">
                            {isViewing ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
                            {isViewing ? "Opening..." : "View"}
                          </button>
                          <button type="button" disabled={!fileId || isBusy} onClick={() => onFileDownload(fileId)} className="h-8 px-3 rounded-lg border text-xs border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-1.5">
                            {isDownloading ? <span className="inline-block h-3.5 w-3.5 rounded-full border-2 border-slate-400/40 border-t-slate-600 animate-spin" aria-hidden="true" /> : null}
                            {isDownloading ? "Downloading..." : "Download"}
                          </button>
                          <button type="button" disabled={!fileId || isBusy} onClick={() => onDelete(fileId)} className="h-8 px-3 rounded-lg border text-xs border-rose-300 text-rose-700 hover:bg-rose-50 disabled:opacity-50 inline-flex items-center gap-1.5">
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
        )}
      </div>
    </section>
  );
}
