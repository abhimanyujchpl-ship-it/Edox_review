import { useEffect, useState } from "react";
import type { IncomeTaxFileItem } from "../api/incomeTaxApi";
import IncomeTaxEmptyState from "./IncomeTaxEmptyState";

const ROWS_PER_PAGE = 10;

function formatDate(value?: string) {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString();
}

function resolveAssessmentYear(file: IncomeTaxFileItem) {
  return file.assessmentYear || file.financialYear || "-";
}

function resolveDocumentType(file: IncomeTaxFileItem) {
  return file.documentType || file.documentKind || file.viewAs || file.category || "-";
}

type InactiveOfflineFilesTableProps = {
  files: IncomeTaxFileItem[];
  loading?: boolean;
  sessionStatus?: string;
  onDownload: (fileId: string) => void;
  onDelete: (fileId: string) => void;
};

export default function InactiveOfflineFilesTable({
  files = [],
  loading = false,
  sessionStatus = "inactive",
  onDownload,
  onDelete,
}: InactiveOfflineFilesTableProps) {
  const [page, setPage] = useState(1);
  void sessionStatus;

  useEffect(() => {
    setPage(1);
  }, [files.length]);

  const totalPages = Math.max(1, Math.ceil(files.length / ROWS_PER_PAGE));
  const currentPage = Math.min(Math.max(page, 1), totalPages);

  const pagedFiles = files.slice((currentPage - 1) * ROWS_PER_PAGE, currentPage * ROWS_PER_PAGE);

  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Offline Downloaded Documents</h2>
          <p className="text-sm text-slate-500 mt-1">Available any time for offline download and delete.</p>
        </div>
      </div>

      {pagedFiles.length === 0 ? (
        <IncomeTaxEmptyState
          title={loading ? "Loading offline files..." : "No offline documents yet"}
          description="Downloaded files will appear here for offline download and delete."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Sl. No</th>
                <th className="px-3 py-2 text-left font-medium">Assessment year</th>
                <th className="px-3 py-2 text-left font-medium">document type</th>
                <th className="px-3 py-2 text-left font-medium">Downloaded date</th>
                <th className="px-3 py-2 text-left font-medium">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pagedFiles.map((file, index) => {
                const fileId = String(file.fileId || file.id || "");
                const serial = ((currentPage - 1) * ROWS_PER_PAGE) + index + 1;
                return (
                  <tr key={fileId || `${serial}`} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-700">{serial}</td>
                    <td className="px-3 py-2 text-slate-700">{resolveAssessmentYear(file)}</td>
                    <td className="px-3 py-2 text-slate-700">{resolveDocumentType(file)}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(file.downloadedAt || file.createdAt)}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          title="Download"
                          disabled={!fileId}
                          onClick={() => onDownload(fileId)}
                          className="h-10 w-10 rounded-xl bg-emerald-100 text-emerald-600 disabled:opacity-40 flex items-center justify-center"
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-file-check-corner w-4 h-4" aria-hidden="true">
                            <path d="M10.5 22H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.706.706l3.588 3.588A2.4 2.4 0 0 1 20 8v6"></path>
                            <path d="M14 2v5a1 1 0 0 0 1 1h5"></path>
                            <path d="m14 20 2 2 4-4"></path>
                          </svg>
                        </button>
                        <button
                          type="button"
                          title="Delete"
                          disabled={!fileId}
                          onClick={() => onDelete(fileId)}
                          className="h-10 w-10 rounded-xl bg-rose-100 text-rose-600 disabled:opacity-40 flex items-center justify-center"
                        >
                          <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="lucide lucide-trash2 lucide-trash-2 w-3.5 h-3.5" aria-hidden="true">
                            <path d="M10 11v6"></path>
                            <path d="M14 11v6"></path>
                            <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"></path>
                            <path d="M3 6h18"></path>
                            <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
                          </svg>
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

      {files.length > ROWS_PER_PAGE ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-slate-500">
            Page {currentPage} of {totalPages}
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((prev) => Math.max(prev - 1, 1))}
              className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 text-xs hover:bg-slate-50 disabled:opacity-50"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((prev) => Math.min(prev + 1, totalPages))}
              className="h-8 px-3 rounded-lg border border-slate-300 text-slate-700 text-xs hover:bg-slate-50 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
