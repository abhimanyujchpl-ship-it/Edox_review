import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { formatInr, fyDefaults, toErrorMessage } from "../lib/tdsHelpers";

type RecoRun = {
  id: string;
  status: string;
  createdAt: string;
  fromDate: string | null;
  toDate: string | null;
  tolerancePaise: number;
};

type RecoSummary = {
  panCount: number;
  leftTotalAmount: number;
  rightTotalAmount: number;
  differenceAmountTotal: number;
  leftTotalTds: number;
  rightTotalTds: number;
  differenceTdsTotal: number;
};

type RecoRow = {
  pan: string;
  deducteeName: string;
  differenceAmount: number;
  differenceTds: number;
  leftTotalTds: number;
  rightTotalTds: number;
};

export default function TdsRecoPage() {
  const toast = useToast();
  const defaults = useMemo(() => fyDefaults(new Date()), []);
  const [fromDate, setFromDate] = useState(defaults.fromDate);
  const [toDate, setToDate] = useState(defaults.toDate);
  const [toleranceRupees, setToleranceRupees] = useState(10);
  const [loading, setLoading] = useState(true);
  const [queueing, setQueueing] = useState(false);
  const [error, setError] = useState("");
  const [runs, setRuns] = useState<RecoRun[]>([]);
  const [summary, setSummary] = useState<RecoSummary | null>(null);
  const [rows, setRows] = useState<RecoRow[]>([]);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const [runsRes, recoRes] = await Promise.all([
        api.get<{ runs: RecoRun[] }>("/compliance/tds/reconcile/runs"),
        api.get<{ summary: RecoSummary; rows: RecoRow[] }>("/compliance/tds/tds/reco/pan-difference", {
          params: {
            leftSource: "BOOKS",
            rightSource: "TRACES_CONSO",
            fromDate,
            toDate,
            limit: 30,
          },
        }),
      ]);
      setRuns(runsRes.data?.runs || []);
      setSummary(recoRes.data?.summary || null);
      setRows(recoRes.data?.rows || []);
    } catch (err: unknown) {
      setRuns([]);
      setSummary(null);
      setRows([]);
      setError(toErrorMessage(err, "Failed to load reconciliation data."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadData();
  }, [fromDate, toDate]);

  async function queueReconciliation() {
    if (queueing) return;
    setQueueing(true);
    try {
      await api.post("/compliance/tds/reconcile", {
        toleranceRupees,
        fromDate,
        toDate,
      });
      toast.success("Reconciliation queued.");
      await loadData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to queue reconciliation."));
    } finally {
      setQueueing(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">TDS Reconciliation</h1>
        <p className="text-sm text-slate-600 mt-1">Live runs + PAN difference from sidecar reconciliation APIs.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-end">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">From</label>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">To</label>
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Tolerance (Rs)</label>
          <input
            type="number"
            value={toleranceRupees}
            min={0}
            max={100}
            onChange={(e) => setToleranceRupees(Number(e.target.value || 0))}
            className="h-9 w-28 px-3 rounded-lg border border-slate-200 text-sm"
          />
        </div>
        <button
          onClick={queueReconciliation}
          disabled={queueing}
          className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
        >
          {queueing ? "Queuing..." : "Queue Reconciliation"}
        </button>
        <button onClick={loadData} disabled={loading} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">
          Refresh
        </button>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <div className="grid md:grid-cols-4 gap-3">
        <Metric label="PAN Count" value={summary?.panCount ?? 0} />
        <Metric label="Books TDS" value={`Rs ${formatInr(summary?.leftTotalTds)}`} />
        <Metric label="Conso TDS" value={`Rs ${formatInr(summary?.rightTotalTds)}`} />
        <Metric label="TDS Diff" value={`Rs ${formatInr(summary?.differenceTdsTotal)}`} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Recent Runs</div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">Run ID</th>
                <th className="text-left px-4 py-2.5 font-semibold">Status</th>
                <th className="text-left px-4 py-2.5 font-semibold">Created</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400">Loading runs...</td></tr>
              ) : runs.length === 0 ? (
                <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-400">No runs available.</td></tr>
              ) : (
                runs.map((run) => (
                  <tr key={run.id} className="border-t border-slate-100">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-700">{run.id.slice(0, 8)}...</td>
                    <td className="px-4 py-2.5 text-slate-700">{run.status}</td>
                    <td className="px-4 py-2.5 text-slate-600">{new Date(run.createdAt).toLocaleString("en-IN")}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Top PAN Differences</div>
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-4 py-2.5 font-semibold">PAN</th>
                <th className="text-right px-4 py-2.5 font-semibold">Books TDS</th>
                <th className="text-right px-4 py-2.5 font-semibold">Conso TDS</th>
                <th className="text-right px-4 py-2.5 font-semibold">Diff</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">Loading differences...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">No differences found.</td></tr>
              ) : (
                rows.map((row) => (
                  <tr key={`${row.pan}-${row.deducteeName}`} className="border-t border-slate-100">
                    <td className="px-4 py-2.5 text-slate-700">{row.pan || "-"}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{formatInr(row.leftTotalTds)}</td>
                    <td className="px-4 py-2.5 text-right text-slate-700">{formatInr(row.rightTotalTds)}</td>
                    <td className={`px-4 py-2.5 text-right font-semibold ${row.differenceTds >= 0 ? "text-emerald-700" : "text-red-700"}`}>
                      {formatInr(row.differenceTds)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <p className="text-xs text-slate-500">{label}</p>
      <p className="text-base font-semibold text-slate-900 mt-1">{value}</p>
    </div>
  );
}

