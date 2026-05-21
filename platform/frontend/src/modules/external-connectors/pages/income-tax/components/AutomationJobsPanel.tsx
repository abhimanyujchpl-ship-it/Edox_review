import type { IncomeTaxJobItem } from "../api/incomeTaxApi";
import IncomeTaxEmptyState from "./IncomeTaxEmptyState";
import IncomeTaxStatusBadge from "./IncomeTaxStatusBadge";

type AutomationJobsPanelProps = {
  jobs: IncomeTaxJobItem[];
  loading?: boolean;
  sessionStatus?: string;
  sessionTime?: string | null;
  onOpenFile?: (fileId: string) => void;
};

function formatDate(value?: string) {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString();
}

function statusClass(status: string) {
  const normalized = String(status || "").toLowerCase();
  if (normalized === "completed") return "bg-emerald-100 text-emerald-700 border border-emerald-200";
  if (normalized === "running" || normalized === "queued") return "bg-blue-100 text-blue-700 border border-blue-200";
  if (normalized === "waiting_for_user") return "bg-amber-100 text-amber-700 border border-amber-200";
  if (normalized === "failed") return "bg-rose-100 text-rose-700 border border-rose-200";
  return "bg-slate-100 text-slate-700 border border-slate-200";
}

function resolveFileId(job: IncomeTaxJobItem) {
  const result = (job.result || {}) as Record<string, unknown>;
  const file = result.file as Record<string, unknown> | undefined;
  return String(file?.fileId || file?.id || "");
}

export default function AutomationJobsPanel({
  jobs,
  loading = false,
  sessionStatus = "inactive",
  sessionTime = null,
  onOpenFile,
}: AutomationJobsPanelProps) {
  return (
    <section className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-semibold text-slate-900">Jobs / Logs</h2>
        <IncomeTaxStatusBadge status={sessionStatus} sessionTime={sessionTime} />
      </div>
      {jobs.length === 0 ? (
        <IncomeTaxEmptyState
          title={loading ? "Loading jobs..." : "No jobs yet"}
          description="Queued and completed automation jobs will appear here."
        />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Job Id</th>
                <th className="px-3 py-2 text-left font-medium">Type</th>
                <th className="px-3 py-2 text-left font-medium">Status</th>
                <th className="px-3 py-2 text-left font-medium">Step</th>
                <th className="px-3 py-2 text-left font-medium">Error</th>
                <th className="px-3 py-2 text-left font-medium">Created</th>
                <th className="px-3 py-2 text-left font-medium">Completed</th>
                <th className="px-3 py-2 text-left font-medium">File</th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const status = String(job.status || "");
                const fileId = resolveFileId(job);
                return (
                  <tr key={job.jobId} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-700">{job.jobId}</td>
                    <td className="px-3 py-2 text-slate-700">{job.type || "-"}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(status)}`}>
                        {status || "-"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-700">{job.progressStep || "-"}</td>
                    <td className="px-3 py-2 text-rose-700">{job.error || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(job.createdAt)}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(job.completedAt)}</td>
                    <td className="px-3 py-2 text-slate-700">
                      {fileId && onOpenFile ? (
                        <button type="button" onClick={() => onOpenFile(fileId)} className="h-8 px-3 rounded-lg border border-slate-300 hover:bg-slate-50">
                          Open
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
      )}
    </section>
  );
}
