import { useEffect, useMemo, useState } from "react";

import api from "../../../lib/api";

type ApplicableSummary = {
  books: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    matchPct: number;
  };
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
  leftTotalAmount: number;
  rightTotalAmount: number;
  differenceAmount: number;
  leftTotalTds: number;
  rightTotalTds: number;
  differenceTds: number;
};

function toErrorMessage(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
  return detail?.detail || detail?.message || "Failed to load dashboard data.";
}

function fyWindow(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth();
  const startYear = month >= 3 ? year : year - 1;
  const from = `${startYear}-04-01`;
  const to = `${startYear + 1}-03-31`;
  return { from, to };
}

function formatINR(value: number) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value || 0);
}

export default function TdsDashboardPage() {
  const defaults = useMemo(() => fyWindow(new Date()), []);
  const [fromDate, setFromDate] = useState(defaults.from);
  const [toDate, setToDate] = useState(defaults.to);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [summary, setSummary] = useState<RecoSummary | null>(null);
  const [rows, setRows] = useState<RecoRow[]>([]);
  const [applicable, setApplicable] = useState<ApplicableSummary | null>(null);

  async function loadDashboard() {
    setLoading(true);
    setError("");
    try {
      const [recoRes, applicableRes] = await Promise.all([
        api.get<{ summary: RecoSummary; rows: RecoRow[] }>("/compliance/tds/tds/reco/pan-difference", {
          params: {
            leftSource: "BOOKS",
            rightSource: "TRACES_CONSO",
            limit: 8,
            fromDate,
            toDate,
          },
        }),
        api.get<ApplicableSummary>("/compliance/tds/tds/applicable/summary", {
          params: { fromDate, toDate, toleranceRupees: 10 },
        }),
      ]);
      setSummary(recoRes.data?.summary || null);
      setRows(recoRes.data?.rows || []);
      setApplicable(applicableRes.data || null);
    } catch (err: unknown) {
      setSummary(null);
      setRows([]);
      setApplicable(null);
      setError(toErrorMessage(err));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadDashboard();
  }, [fromDate, toDate]);

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">TDS Dashboard</h1>
          <p className="text-sm text-slate-600 mt-1">Live summary from TDS sidecar (Reco + Applicable TDS).</p>
        </div>

        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">From</label>
            <input
              type="date"
              value={fromDate}
              onChange={(event) => setFromDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">To</label>
            <input
              type="date"
              value={toDate}
              onChange={(event) => setToDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </div>
          <button
            onClick={loadDashboard}
            disabled={loading}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
        </div>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3">
        <MetricCard label="PAN Count" value={summary?.panCount ?? 0} />
        <MetricCard label="Books Amount" value={`Rs ${formatINR(summary?.leftTotalAmount ?? 0)}`} />
        <MetricCard label="Conso Amount" value={`Rs ${formatINR(summary?.rightTotalAmount ?? 0)}`} />
        <MetricCard label="Amount Diff" value={`Rs ${formatINR(summary?.differenceAmountTotal ?? 0)}`} />
      </div>

      <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-3">
        <MetricCard label="Books TDS" value={`Rs ${formatINR(summary?.leftTotalTds ?? 0)}`} />
        <MetricCard label="Conso TDS" value={`Rs ${formatINR(summary?.rightTotalTds ?? 0)}`} />
        <MetricCard label="TDS Diff" value={`Rs ${formatINR(summary?.differenceTdsTotal ?? 0)}`} />
        <MetricCard label="Match %" value={`${applicable?.books.matchPct ?? 0}%`} />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100">
          <p className="text-sm font-semibold text-slate-900">PAN Difference Snapshot</p>
          <p className="text-xs text-slate-500">Top differences between Books and TRACES/Conso.</p>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">PAN</th>
              <th className="text-left px-4 py-2.5 font-semibold">Deductee</th>
              <th className="text-right px-4 py-2.5 font-semibold">Books TDS</th>
              <th className="text-right px-4 py-2.5 font-semibold">Conso TDS</th>
              <th className="text-right px-4 py-2.5 font-semibold">Diff</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  Loading dashboard...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  No reconciliation rows available for selected period.
                </td>
              </tr>
            ) : (
              rows.map((item) => (
                <tr key={`${item.pan}-${item.deducteeName}`} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 font-medium text-slate-800">{item.pan || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-700">{item.deducteeName || "-"}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{formatINR(item.leftTotalTds)}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{formatINR(item.rightTotalTds)}</td>
                  <td
                    className={`px-4 py-2.5 text-right font-semibold ${
                      item.differenceTds >= 0 ? "text-emerald-700" : "text-red-700"
                    }`}
                  >
                    {formatINR(item.differenceTds)}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <MetricBlock title="Books Rows Evaluated" value={applicable?.books.rows ?? 0} />
        <MetricBlock title="Actual TDS" value={`Rs ${formatINR(applicable?.books.totalActual ?? 0)}`} />
        <MetricBlock title="Expected TDS" value={`Rs ${formatINR(applicable?.books.totalExpected ?? 0)}`} />
        <MetricBlock title="Variance" value={`Rs ${formatINR(applicable?.books.variance ?? 0)}`} />
      </div>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-4">
      <p className="text-xs font-medium text-slate-500">{label}</p>
      <p className="text-lg font-bold text-slate-900 mt-1">{value}</p>
    </div>
  );
}

function MetricBlock({ title, value }: { title: string; value: string | number }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
      <p className="text-xs text-slate-500">{title}</p>
      <p className="text-sm font-semibold text-slate-800 mt-1">{value}</p>
    </div>
  );
}
