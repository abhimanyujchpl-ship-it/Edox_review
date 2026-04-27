import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { toErrorMessage } from "../lib/tdsHelpers";

type RecoRun = {
  id: string;
  status: string;
  createdAt: string;
};

type RunSummary = {
  run: RecoRun;
  counts: Record<string, number>;
};

type ResultItem = {
  id: string;
  status: string;
  resolved: boolean;
  amountDiff: number | null;
  reason: string | null;
  books?: { pan?: string | null; section?: string | null; amountPaid?: string | number | null; tdsDeducted?: string | number | null } | null;
  form26as?: { pan?: string | null; section?: string | null; amountPaid?: string | number | null; tdsDeducted?: string | number | null } | null;
};

export default function TdsResultsPage() {
  const toast = useToast();
  const [loadingRuns, setLoadingRuns] = useState(true);
  const [loadingResults, setLoadingResults] = useState(false);
  const [runs, setRuns] = useState<RecoRun[]>([]);
  const [selectedRunId, setSelectedRunId] = useState("");
  const [summary, setSummary] = useState<RunSummary | null>(null);
  const [items, setItems] = useState<ResultItem[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [resolvedFilter, setResolvedFilter] = useState("all");
  const [error, setError] = useState("");

  const counts = useMemo(() => summary?.counts || {}, [summary]);

  async function loadRuns() {
    setLoadingRuns(true);
    setError("");
    try {
      const response = await api.get<{ runs: RecoRun[] }>("/compliance/tds/results/runs");
      const nextRuns = response.data?.runs || [];
      setRuns(nextRuns);
      if (!selectedRunId && nextRuns[0]?.id) setSelectedRunId(nextRuns[0].id);
    } catch (err: unknown) {
      setRuns([]);
      setError(toErrorMessage(err, "Failed to load result runs."));
    } finally {
      setLoadingRuns(false);
    }
  }

  async function loadResults(runId: string) {
    if (!runId) return;
    setLoadingResults(true);
    setError("");
    try {
      const [summaryRes, itemsRes] = await Promise.all([
        api.get<RunSummary>(`/compliance/tds/results/${runId}/summary`),
        api.get<{ items: ResultItem[] }>(`/compliance/tds/results/${runId}`, {
          params: {
            page: 1,
            pageSize: 50,
            status: statusFilter || undefined,
            resolved: resolvedFilter === "all" ? undefined : resolvedFilter,
          },
        }),
      ]);
      setSummary(summaryRes.data);
      setItems(itemsRes.data?.items || []);
    } catch (err: unknown) {
      setSummary(null);
      setItems([]);
      setError(toErrorMessage(err, "Failed to load result details."));
    } finally {
      setLoadingResults(false);
    }
  }

  useEffect(() => {
    loadRuns();
  }, []);

  useEffect(() => {
    if (selectedRunId) {
      loadResults(selectedRunId);
    }
  }, [selectedRunId, statusFilter, resolvedFilter]);

  async function markResolved(resultId: string, resolved: boolean) {
    try {
      await api.post(`/compliance/tds/results/${resultId}/resolve`, {
        resolved,
        comment: resolved ? "Resolved from Compliance Results tab" : "Re-opened from Compliance Results tab",
        followUpRequired: false,
      });
      toast.success(resolved ? "Marked as resolved." : "Marked as open.");
      if (selectedRunId) {
        await loadResults(selectedRunId);
      }
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to update result state."));
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">TDS Results</h1>
        <p className="text-sm text-slate-600 mt-1">Review reconciliation output and resolve exceptions.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Run</label>
          <select value={selectedRunId} onChange={(e) => setSelectedRunId(e.target.value)} className="h-9 min-w-[340px] px-3 rounded-lg border border-slate-200 text-sm" disabled={loadingRuns}>
            {runs.length === 0 ? <option value="">{loadingRuns ? "Loading runs..." : "No runs"}</option> : runs.map((run) => (
              <option key={run.id} value={run.id}>{run.id} ({run.status})</option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Status</label>
          <input value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} placeholder="MATCHED / PAN_MISMATCH" className="h-9 w-56 px-3 rounded-lg border border-slate-200 text-sm" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Resolved</label>
          <select value={resolvedFilter} onChange={(e) => setResolvedFilter(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-sm">
            <option value="all">All</option>
            <option value="true">Resolved</option>
            <option value="false">Open</option>
          </select>
        </div>
        <button onClick={() => selectedRunId && loadResults(selectedRunId)} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">
          Refresh
        </button>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <div className="grid md:grid-cols-5 gap-3">
        {Object.entries(counts).length === 0 ? (
          <div className="md:col-span-5 bg-white border border-slate-200 rounded-xl p-4 text-sm text-slate-500">
            {loadingResults ? "Loading summary..." : "No summary counts for selected run."}
          </div>
        ) : (
          Object.entries(counts).map(([key, value]) => (
            <div key={key} className="bg-white border border-slate-200 rounded-xl p-4">
              <p className="text-xs text-slate-500">{key}</p>
              <p className="text-base font-semibold text-slate-900 mt-1">{value}</p>
            </div>
          ))
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Result Rows</div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Status</th>
              <th className="text-left px-4 py-2.5 font-semibold">Books PAN</th>
              <th className="text-left px-4 py-2.5 font-semibold">26AS PAN</th>
              <th className="text-right px-4 py-2.5 font-semibold">Diff</th>
              <th className="text-left px-4 py-2.5 font-semibold">Resolved</th>
              <th className="text-right px-4 py-2.5 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {loadingResults ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Loading results...</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No rows for selected filters.</td></tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-800">{item.status}</td>
                  <td className="px-4 py-2.5 text-slate-700">{item.books?.pan || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-700">{item.form26as?.pan || "-"}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{item.amountDiff ?? "-"}</td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-flex px-2 py-0.5 rounded-full text-xs font-medium ${item.resolved ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                      {item.resolved ? "Resolved" : "Open"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      onClick={() => markResolved(item.id, !item.resolved)}
                      className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {item.resolved ? "Re-open" : "Resolve"}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

