import { CSSProperties, useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { formatInr } from "../lib/currency";

type ComparisonType = "books_vs_traces" | "traces_vs_applicable" | "books_vs_applicable" | "traces_vs_tds_working";
type GroupBy = "pan" | "vendor" | "section";

const comparisonOptions: Array<{ value: ComparisonType; label: string; description: string }> = [
  { value: "books_vs_traces", label: "Books vs TRACES", description: "Books entries against TRACES deductions." },
  { value: "traces_vs_applicable", label: "TRACES vs Applicable TDS", description: "Portal values against rule-based TDS." },
  { value: "books_vs_applicable", label: "Books vs Applicable TDS", description: "Books values against expected deduction." },
  { value: "traces_vs_tds_working", label: "TRACES vs TDS Working", description: "TRACES posted values against working sheet." },
];

const groupByOptions: Array<{ value: GroupBy; label: string }> = [
  { value: "pan", label: "PAN" },
  { value: "vendor", label: "Vendor" },
  { value: "section", label: "Section" },
];

const controlsFieldClass =
  "w-full rounded-xl border border-cyan-100 bg-white/90 px-3 py-2 text-xs text-slate-700 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-200";

const comparisonButtonActiveClass: Record<ComparisonType, string> = {
  books_vs_traces: "border-cyan-300 bg-gradient-to-r from-cyan-500 to-sky-500 text-white shadow-cyan-200",
  traces_vs_applicable: "border-emerald-300 bg-gradient-to-r from-emerald-500 to-teal-500 text-white shadow-emerald-200",
  books_vs_applicable: "border-amber-300 bg-gradient-to-r from-amber-500 to-orange-500 text-white shadow-amber-200",
  traces_vs_tds_working: "border-rose-300 bg-gradient-to-r from-rose-500 to-pink-500 text-white shadow-rose-200",
};

export default function VarianceAnalysisPage() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<any>(null);
  const [groupBy, setGroupBy] = useState<GroupBy>("pan");
  const [selectedTx, setSelectedTx] = useState<any>(null);
  const [comparisonType, setComparisonType] = useState<ComparisonType>("books_vs_traces");
  const [pan, setPan] = useState("");
  const [vendor, setVendor] = useState("");
  const [section, setSection] = useState("");
  const [challan, setChallan] = useState("");
  const [financialYear, setFinancialYear] = useState("");
  const [varianceStatus, setVarianceStatus] = useState("");
  const [toleranceStatus, setToleranceStatus] = useState("");
  const [amountTolerance, setAmountTolerance] = useState("1");
  const [percentageTolerance, setPercentageTolerance] = useState("1");
  const [roundOffLimit, setRoundOffLimit] = useState("1");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.varianceAnalysis({
        comparison_type: comparisonType,
        financial_year: financialYear || undefined,
        pan: pan || undefined,
        vendor: vendor || undefined,
        section: section || undefined,
        challan: challan || undefined,
        variance_status: varianceStatus || undefined,
        tolerance_status: toleranceStatus || undefined,
        amount_tolerance: Number(amountTolerance),
        percentage_tolerance: Number(percentageTolerance),
        round_off_limit: Number(roundOffLimit),
      });
      setData(res || {});
      const rows = Array.isArray(res?.records) ? res.records : [];
      setSelectedTx(rows[0] || null);
      return true;
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load variance analysis");
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    (async () => {
      try {
        const cfg = await tdsApi.varianceTolerance();
        if (cfg) {
          setAmountTolerance(String(cfg.amount_tolerance ?? 1));
          setPercentageTolerance(String(cfg.percentage_tolerance ?? 1));
          setRoundOffLimit(String(cfg.round_off_limit ?? 1));
        }
      } catch (_e) {
        // no-op: defaults already present
      }
      await load();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const records = Array.isArray(data?.records) ? data.records : [];
  const groupedRows = Array.isArray(data?.grouped?.[groupBy]) ? data.grouped[groupBy] : [];
  const previewRows = Array.isArray(data?.round_off_preview) ? data.round_off_preview : [];
  const summary = data?.summary_cards || {};

  const groupedLabel = useMemo(() => (groupBy === "pan" ? "PAN" : groupBy === "vendor" ? "Vendor" : "Section"), [groupBy]);
  const groupedCount = groupedRows.length;

  async function applyFilters() {
    setBusy(true);
    setMessage("");
    const ok = await load();
    if (ok) setMessage("Variance analysis refreshed.");
    setBusy(false);
  }

  async function saveTolerance() {
    setBusy(true);
    setMessage("");
    try {
      await tdsApi.saveVarianceTolerance(Number(amountTolerance), Number(percentageTolerance), Number(roundOffLimit));
      setMessage("Tolerance configuration saved.");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to save tolerance");
    } finally {
      setBusy(false);
    }
  }

  async function saveRoundOff() {
    setBusy(true);
    setMessage("");
    try {
      const res = await tdsApi.applyVarianceRoundOff({
        comparison_type: comparisonType,
        financial_year: financialYear || undefined,
        amount_tolerance: Number(amountTolerance),
        percentage_tolerance: Number(percentageTolerance),
        round_off_limit: Number(roundOffLimit),
        pan: pan || undefined,
        vendor: vendor || undefined,
        section: section || undefined,
        challan: challan || undefined,
        variance_status: varianceStatus || undefined,
        tolerance_status: toleranceStatus || undefined,
      });
      setMessage(res?.detail ? `${res.detail} (${res.saved || 0})` : "Round-off adjustments saved.");
      await load();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to save round-off adjustments");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="relative isolate space-y-4 overflow-hidden pb-2 animate-fade-up">
      <div className="pointer-events-none absolute -right-20 -top-28 h-72 w-72 rounded-full bg-gradient-to-br from-cyan-300/35 via-sky-300/20 to-transparent blur-3xl animate-orb-float" />
      <div className="pointer-events-none absolute -left-20 top-80 h-64 w-64 rounded-full bg-gradient-to-br from-emerald-300/35 via-teal-300/20 to-transparent blur-3xl animate-orb-float-delayed" />
      <div className="pointer-events-none absolute -bottom-28 right-1/4 h-72 w-72 rounded-full bg-gradient-to-br from-amber-300/35 via-orange-300/20 to-transparent blur-3xl animate-orb-float-slow" />

      <PageCard
        title="Variance Analysis"
        subtitle="Comparison-aware, tolerance-aware variance management with grouped and drill-down views"
        actions={<StatusPill label={loading || busy ? "Refreshing" : "Live"} tone={loading || busy ? "amber" : "emerald"} />}
        className="relative border-white/70 bg-gradient-to-br from-white via-sky-50/80 to-cyan-100/70 shadow-xl shadow-cyan-100/90 backdrop-blur card-sheen animate-section-in"
        headerClassName="border-b border-white/70 bg-white/70 px-4 py-4 sm:px-5"
        contentClassName="px-4 pb-5 pt-4 sm:px-5"
      >
        {error ? (
          <div className="mb-4 rounded-xl border border-rose-200 bg-gradient-to-r from-rose-50 to-pink-50 p-3 text-xs text-rose-700 shadow-sm">
            {String(error)}
          </div>
        ) : null}
        {message ? (
          <div className="mb-4 rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-teal-50 p-3 text-xs text-emerald-700 shadow-sm">
            {typeof message === "string" ? message : JSON.stringify(message)}
          </div>
        ) : null}

        <div className="mb-4 grid gap-2 lg:grid-cols-2">
          {comparisonOptions.map((option, index) => (
            <button
              key={option.value}
              onClick={() => setComparisonType(option.value)}
              className={`rounded-xl border px-4 py-3 text-left text-xs font-medium transition duration-300 hover:-translate-y-0.5 hover:shadow-md animate-section-in ${
                comparisonType === option.value
                  ? `${comparisonButtonActiveClass[option.value]} shadow-lg`
                  : "border-cyan-100 bg-white/80 text-slate-700 hover:border-cyan-200 hover:bg-white"
              }`}
              style={{ animationDelay: `${index * 70}ms` }}
            >
              <p className="text-sm font-semibold">{option.label}</p>
              <p className={`mt-1 text-[11px] ${comparisonType === option.value ? "text-white/90" : "text-slate-500"}`}>{option.description}</p>
            </button>
          ))}
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          <QuickChip label="Transactions" value={records.length} tone="cyan" />
          <QuickChip label={`${groupedLabel} groups`} value={groupedCount} tone="emerald" />
          <QuickChip label="Round-off suggestions" value={previewRows.length} tone="amber" />
          <QuickChip label="Mode" value={comparisonOptions.find((item) => item.value === comparisonType)?.label || comparisonType} tone="slate" />
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} placeholder="FY/Tax Year (e.g. 2025-26)" className={controlsFieldClass} />
          <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="PAN" className={controlsFieldClass} />
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor" className={controlsFieldClass} />
          <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section" className={controlsFieldClass} />
          <input value={challan} onChange={(e) => setChallan(e.target.value)} placeholder="Challan" className={controlsFieldClass} />
          <select value={varianceStatus} onChange={(e) => setVarianceStatus(e.target.value)} className={controlsFieldClass}>
            <option value="">Variance status</option>
            <option value="acceptable_variance">Acceptable</option>
            <option value="mismatch">Mismatch</option>
          </select>
          <select value={toleranceStatus} onChange={(e) => setToleranceStatus(e.target.value)} className={controlsFieldClass}>
            <option value="">Tolerance status</option>
            <option value="within_tolerance">Within tolerance</option>
            <option value="outside_tolerance">Outside tolerance</option>
          </select>
          <input value={amountTolerance} onChange={(e) => setAmountTolerance(e.target.value)} placeholder="Amount tolerance" className={controlsFieldClass} />
          <input value={percentageTolerance} onChange={(e) => setPercentageTolerance(e.target.value)} placeholder="% tolerance" className={controlsFieldClass} />
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          <input value={roundOffLimit} onChange={(e) => setRoundOffLimit(e.target.value)} placeholder="Round-off limit" className="w-full rounded-xl border border-cyan-100 bg-white/90 px-3 py-2 text-xs text-slate-700 shadow-sm outline-none transition placeholder:text-slate-400 focus:border-cyan-300 focus:ring-2 focus:ring-cyan-200 sm:w-44" />
          <button disabled={busy} onClick={applyFilters} className="rounded-xl border border-cyan-300 bg-gradient-to-r from-cyan-600 to-sky-500 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-cyan-200 transition hover:-translate-y-0.5 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-60">
            {busy ? "Please wait..." : "Apply Filters"}
          </button>
          <button disabled={busy} onClick={saveTolerance} className="rounded-xl border border-emerald-300 bg-gradient-to-r from-emerald-500 to-teal-500 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-emerald-200 transition hover:-translate-y-0.5 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-60">
            Save Tolerance
          </button>
          <button disabled={busy || !previewRows.length} onClick={saveRoundOff} className="rounded-xl border border-amber-300 bg-gradient-to-r from-amber-500 to-orange-500 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-amber-200 transition hover:-translate-y-0.5 hover:shadow-lg disabled:cursor-not-allowed disabled:opacity-60">
            Save Round-Off Adjustments
          </button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Summary label="Total variance" value={formatInr(summary.total_variance || 0)} tone="amber" delay={0} />
          <Summary label="Acceptable variance" value={formatInr(summary.acceptable_variance || 0)} tone="emerald" delay={80} />
          <Summary label="Mismatches" value={summary.mismatches || 0} tone="rose" delay={160} />
          <Summary label="Round-off adjustments" value={formatInr(summary.round_off_adjustments || 0)} tone="slate" delay={240} />
          <Summary label="Unresolved items" value={summary.unresolved_items || 0} tone="rose" delay={320} />
        </div>
      </PageCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <PageCard
          title={`${groupedLabel}-Grouped Variance`}
          subtitle="Grouped variance totals, acceptable amounts, and mismatch counts"
          showAmountToggle={false}
          className="border-white/70 bg-gradient-to-br from-white to-cyan-50/70 shadow-lg shadow-cyan-100/70 animate-section-in"
          headerClassName="border-b border-cyan-100 bg-white/80 px-4 py-4"
        >
          <div className="mb-3 flex flex-wrap gap-2">
            {groupByOptions.map((option) => (
              <button
                key={option.value}
                onClick={() => setGroupBy(option.value)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                  groupBy === option.value
                    ? "border-cyan-300 bg-gradient-to-r from-cyan-500 to-sky-500 text-white shadow"
                    : "border-cyan-100 bg-white text-slate-600 hover:border-cyan-200 hover:bg-cyan-50"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
          {!groupedRows.length ? (
            <EmptyState text={loading ? "Loading grouped variance..." : "No grouped records available."} />
          ) : (
            <div className="overflow-auto rounded-2xl border border-cyan-100 bg-white/90 shadow-inner">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="bg-gradient-to-r from-cyan-50 to-sky-50 text-left text-slate-600">
                    <th className="px-3 py-2.5">{groupedLabel}</th>
                    <th className="px-3 py-2.5">Transactions</th>
                    <th className="px-3 py-2.5">Variance</th>
                    <th className="px-3 py-2.5">Acceptable</th>
                    <th className="px-3 py-2.5">Mismatches</th>
                  </tr>
                </thead>
                <tbody>
                  {groupedRows.map((row: any) => (
                    <tr key={row.group_key} className="border-t border-cyan-50 transition hover:bg-cyan-50/60">
                      <td className="px-3 py-2 font-semibold text-slate-800">{row.group_key}</td>
                      <td className="px-3 py-2 text-slate-700">{row.transactions}</td>
                      <td className="px-3 py-2 text-slate-700">{formatInr(row.variance || 0)}</td>
                      <td className="px-3 py-2 text-slate-700">{formatInr(row.acceptable || 0)}</td>
                      <td className="px-3 py-2 text-slate-700">{row.mismatch}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>

        <PageCard
          title="Round-Off Preview"
          subtitle="Minor differences suggested for round-off distribution before save"
          showAmountToggle={false}
          className="border-white/70 bg-gradient-to-br from-white to-amber-50/70 shadow-lg shadow-amber-100/80 animate-section-in"
          headerClassName="border-b border-amber-100 bg-white/80 px-4 py-4"
        >
          {!previewRows.length ? (
            <EmptyState text="No round-off suggestions for current filters/tolerance." />
          ) : (
            <div className="overflow-auto rounded-2xl border border-amber-100 bg-white/90 shadow-inner">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="bg-gradient-to-r from-amber-50 to-orange-50 text-left text-slate-600">
                    <th className="px-3 py-2.5">Transaction</th>
                    <th className="px-3 py-2.5">Existing</th>
                    <th className="px-3 py-2.5">Adjustment</th>
                    <th className="px-3 py-2.5">Adjusted</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row: any) => (
                    <tr key={row.transaction} className="border-t border-amber-50 bg-amber-50/35 transition hover:bg-amber-100/45">
                      <td className="px-3 py-2 font-semibold text-slate-800">{row.transaction}</td>
                      <td className="px-3 py-2 text-slate-700">{formatInr(row.existing_variance || 0)}</td>
                      <td className="px-3 py-2 text-slate-700">{formatInr(row.round_off_adjustment || 0)}</td>
                      <td className="px-3 py-2 text-slate-700">{formatInr(row.adjusted_variance || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      </div>

      <PageCard
        title="Transaction Drill-Down"
        subtitle="Variance classification, tolerance status, and comparison values at transaction level"
        showAmountToggle={false}
        className="border-white/70 bg-gradient-to-br from-white via-slate-50 to-cyan-50/60 shadow-lg shadow-cyan-100/75 animate-section-in"
        headerClassName="border-b border-slate-200 bg-white/85 px-4 py-4"
      >
        {!records.length ? (
          <EmptyState text={loading ? "Loading transaction variance..." : "No variance transaction records found."} />
        ) : (
          <div className="space-y-3">
            <div className="overflow-auto rounded-2xl border border-slate-200 bg-white/95 shadow-inner">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="bg-gradient-to-r from-slate-100 to-cyan-50 text-left text-slate-600">
                    <th className="px-3 py-2.5">Pick</th>
                    <th className="px-3 py-2.5">Transaction</th>
                    <th className="px-3 py-2.5">PAN</th>
                    <th className="px-3 py-2.5">Vendor</th>
                    <th className="px-3 py-2.5">Section</th>
                    <th className="px-3 py-2.5">Variance</th>
                    <th className="px-3 py-2.5">Tolerance</th>
                    <th className="px-3 py-2.5">Round-off</th>
                  </tr>
                </thead>
                <tbody>
                  {records.slice(0, 100).map((row: any) => {
                    const selected = selectedTx?.transaction === row.transaction;
                    const rowTone =
                      row.variance_status === "acceptable_variance"
                        ? "bg-emerald-50/60 hover:bg-emerald-100/50"
                        : row.round_off_status === "suggested"
                          ? "bg-amber-50/60 hover:bg-amber-100/50"
                          : "bg-rose-50/45 hover:bg-rose-100/45";
                    return (
                      <tr
                        key={row.transaction}
                        className={`border-t border-slate-100 transition ${rowTone} ${selected ? "outline outline-1 -outline-offset-1 outline-cyan-300" : ""}`}
                      >
                        <td className="px-3 py-2">
                          <input className="h-4 w-4 accent-cyan-600" type="radio" checked={selected} onChange={() => setSelectedTx(row)} />
                        </td>
                        <td className="px-3 py-2 font-semibold text-slate-800">{row.transaction}</td>
                        <td className="px-3 py-2 text-slate-700">{row.pan}</td>
                        <td className="px-3 py-2 text-slate-700">{row.vendor}</td>
                        <td className="px-3 py-2 text-slate-700">{row.section}</td>
                        <td className="px-3 py-2 text-slate-700">
                          {formatInr(row.variance_amount || 0)} ({Number(row.variance_pct || 0).toFixed(2)}%)
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill label={prettyLabel(row.tolerance_status)} tone={row.tolerance_status === "within_tolerance" ? "emerald" : "rose"} />
                        </td>
                        <td className="px-3 py-2">
                          <StatusPill label={prettyLabel(row.round_off_status || "none")} tone={row.round_off_status === "suggested" ? "amber" : "slate"} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {selectedTx ? (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <Detail label="Transaction" value={selectedTx.transaction} delay={0} />
                <Detail label="Comparison" value={prettyLabel(selectedTx.comparison_type)} delay={50} />
                <Detail label="Left amount" value={formatInr(selectedTx.left_amount || 0)} delay={100} />
                <Detail label="Right amount" value={formatInr(selectedTx.right_amount || 0)} delay={150} />
                <Detail label="Variance status" value={prettyLabel(selectedTx.variance_status)} delay={200} />
                <Detail label="Tolerance status" value={prettyLabel(selectedTx.tolerance_status)} delay={250} />
                <Detail label="Round-off suggestion" value={formatInr(selectedTx.round_off_suggestion || 0)} delay={300} />
                <Detail label="Unresolved" value={selectedTx.unresolved ? "Yes" : "No"} delay={350} />
              </div>
            ) : null}
          </div>
        )}
      </PageCard>
    </div>
  );
}

function Summary({ label, value, tone, delay = 0 }: { label: string; value: string | number; tone: "slate" | "emerald" | "amber" | "rose"; delay?: number }) {
  const map = {
    slate: "border-slate-200 bg-gradient-to-br from-slate-50 to-slate-100/80 text-slate-900",
    emerald: "border-emerald-200 bg-gradient-to-br from-emerald-50 to-teal-100/70 text-emerald-900",
    amber: "border-amber-200 bg-gradient-to-br from-amber-50 to-orange-100/70 text-amber-900",
    rose: "border-rose-200 bg-gradient-to-br from-rose-50 to-pink-100/70 text-rose-900",
  };
  return (
    <div className={`rounded-2xl border p-3 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md animate-section-in ${map[tone]}`} style={{ animationDelay: `${delay}ms` }}>
      <p className="text-[11px] uppercase tracking-wider opacity-80">{label}</p>
      <p className="mt-1 text-lg font-semibold">{value}</p>
    </div>
  );
}

function Detail({ label, value, delay = 0 }: { label: string; value: string | number; delay?: number }) {
  const style = { animationDelay: `${delay}ms` } as CSSProperties;
  return (
    <div className="rounded-2xl border border-cyan-100 bg-gradient-to-br from-white to-cyan-50/60 p-3 shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md animate-section-in" style={style}>
      <p className="text-[11px] uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1 text-sm font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function QuickChip({ label, value, tone }: { label: string; value: string | number; tone: "slate" | "cyan" | "emerald" | "amber" }) {
  const map = {
    slate: "border-slate-200 bg-slate-50/90 text-slate-700",
    cyan: "border-cyan-200 bg-cyan-50/90 text-cyan-700",
    emerald: "border-emerald-200 bg-emerald-50/90 text-emerald-700",
    amber: "border-amber-200 bg-amber-50/90 text-amber-700",
  };
  return (
    <div className={`rounded-full border px-3 py-1 text-[11px] shadow-sm ${map[tone]}`}>
      <span className="font-semibold">{label}:</span> {value}
    </div>
  );
}

function prettyLabel(value?: string) {
  return String(value || "").replace(/_/g, " ");
}

