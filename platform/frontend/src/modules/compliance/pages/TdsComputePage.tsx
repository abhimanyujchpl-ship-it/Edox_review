import { useEffect, useMemo, useState } from "react";

import api from "../../../lib/api";
import { formatInr, fyDefaults, toErrorMessage } from "../lib/tdsHelpers";

type ComputeSummary = {
  period: { fromDate: string | null; toDate: string | null; toleranceRupees: number };
  books: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    withinToleranceRows: number;
    overDeductRows: number;
    underDeductRows: number;
    matchPct: number;
  };
  conso: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    withinToleranceRows: number;
    overDeductRows: number;
    underDeductRows: number;
    matchPct: number;
  };
};

export default function TdsComputePage() {
  const defaults = useMemo(() => fyDefaults(new Date()), []);
  const [fromDate, setFromDate] = useState(defaults.fromDate);
  const [toDate, setToDate] = useState(defaults.toDate);
  const [tolerance, setTolerance] = useState(10);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<ComputeSummary | null>(null);

  async function loadSummary() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<ComputeSummary>("/compliance/tds/tds/applicable/summary", {
        params: { fromDate, toDate, toleranceRupees: tolerance },
      });
      setData(response.data || null);
    } catch (err: unknown) {
      setData(null);
      setError(toErrorMessage(err, "Failed to load computation summary."));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSummary();
  }, [fromDate, toDate, tolerance]);

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">TDS Computation</h1>
        <p className="text-sm text-slate-600 mt-1">Applicable TDS summary from rules and lower deduction logic.</p>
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
          <input type="number" min={0} max={1000} value={tolerance} onChange={(e) => setTolerance(Number(e.target.value || 0))} className="h-9 w-28 px-3 rounded-lg border border-slate-200 text-sm" />
        </div>
        <button onClick={loadSummary} className="h-9 px-4 rounded-lg border border-slate-200 text-sm hover:bg-slate-50">
          Refresh
        </button>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      {loading && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 text-center text-sm text-slate-400">
          Loading computation summary...
        </div>
      )}

      {!loading && data && (
        <div className="grid lg:grid-cols-2 gap-4">
          <SummaryCard title="Books" data={data.books} />
          <SummaryCard title="Conso" data={data.conso} />
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  title,
  data,
}: {
  title: string;
  data: {
    rows: number;
    totalActual: number;
    totalExpected: number;
    variance: number;
    noRuleRows: number;
    missingPanRows: number;
    withinToleranceRows: number;
    overDeductRows: number;
    underDeductRows: number;
    matchPct: number;
  };
}) {
  const metrics = [
    ["Rows", data.rows],
    ["Actual TDS", `Rs ${formatInr(data.totalActual)}`],
    ["Expected TDS", `Rs ${formatInr(data.totalExpected)}`],
    ["Variance", `Rs ${formatInr(data.variance)}`],
    ["No Rule Rows", data.noRuleRows],
    ["Missing PAN Rows", data.missingPanRows],
    ["Within Tolerance", data.withinToleranceRows],
    ["Over Deduct", data.overDeductRows],
    ["Under Deduct", data.underDeductRows],
    ["Match %", `${data.matchPct}%`],
  ] as const;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100">
        <p className="text-sm font-semibold text-slate-900">{title} Computation</p>
      </div>
      <div className="p-4 grid sm:grid-cols-2 gap-3">
        {metrics.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">{label}</p>
            <p className="text-sm font-semibold text-slate-800 mt-1">{value}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

