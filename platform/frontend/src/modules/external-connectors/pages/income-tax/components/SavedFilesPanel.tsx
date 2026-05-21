import type { IncomeTaxFileItem } from "../api/incomeTaxApi";
import IncomeTaxEmptyState from "./IncomeTaxEmptyState";
import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type SavedFilesPanelProps = {
  files: IncomeTaxFileItem[];
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  onView: (fileId: string) => void;
  onDownload: (fileId: string) => void;
  onDelete: (fileId: string) => void;
};

function formatDate(value?: string) {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString();
}

function formatSize(value?: number) {
  if (!value || value <= 0) return "-";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function documentType(file: IncomeTaxFileItem) {
  return file.documentKind || file.documentType || file.viewAs || "-";
}

function periodLabel(file: IncomeTaxFileItem) {
  return file.assessmentYear || file.financialYear || "-";
}

export default function SavedFilesPanel({
  files,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  onView,
  onDownload,
  onDelete,
}: SavedFilesPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Saved Files</h2>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>
      {files.length === 0 ? (
        <IncomeTaxEmptyState
          title={loading ? "Loading files..." : "No saved files yet"}
          description="Downloaded files for the selected company will appear here."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Sl.No</th>
                <th className="px-3 py-2 text-left font-medium">Type</th>
                <th className="px-3 py-2 text-left font-medium">Assessment/Financial Year</th>
                <th className="px-3 py-2 text-left font-medium">Document</th>
                <th className="px-3 py-2 text-left font-medium">File Name</th>
                <th className="px-3 py-2 text-left font-medium">Downloaded At</th>
                <th className="px-3 py-2 text-left font-medium">Size</th>
                <th className="px-3 py-2 text-left font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {files.map((file, index) => {
                const fileId = String(file.fileId || file.id || "");
                return (
                  <tr key={fileId || `${index}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-700">{index + 1}</td>
                    <td className="px-3 py-2 text-slate-700">{file.category || file.source || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{periodLabel(file)}</td>
                    <td className="px-3 py-2 text-slate-700">{documentType(file)}</td>
                    <td className="px-3 py-2 text-slate-700">{file.originalFileName || file.fileName || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(file.downloadedAt || file.createdAt)}</td>
                    <td className="px-3 py-2 text-slate-700">{formatSize(file.fileSize || file.size)}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => onView(fileId)} className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50">
                          View
                        </button>
                        <button type="button" onClick={() => onDownload(fileId)} className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50">
                          Download
                        </button>
                        <button type="button" onClick={() => onDelete(fileId)} className="h-8 px-3 rounded-lg border border-rose-300 text-rose-700 hover:bg-rose-50">
                          Delete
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
    </section>
  );
}
