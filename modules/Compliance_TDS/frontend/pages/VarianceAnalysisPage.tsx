import { useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { formatInr } from "../lib/currency";

type ComparisonType = "books_vs_traces" | "traces_vs_applicable" | "books_vs_applicable" | "traces_vs_tds_working";

export default function VarianceAnalysisPage() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<any>(null);
  const [groupBy, setGroupBy] = useState<"pan" | "vendor" | "section">("pan");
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
    <div className="space-y-4 animate-fade-up">
      <PageCard title="Variance Analysis" subtitle="Comparison-aware, tolerance-aware variance management with grouped and drill-down views" actions={<StatusPill label={loading || busy ? "Refreshing" : "Live"} tone={loading || busy ? "amber" : "emerald"} />}>
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{String(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}
        <div className="mb-3 flex flex-wrap gap-2">
          <button onClick={() => setComparisonType("books_vs_traces")} className={`rounded-lg px-3 py-2 text-xs ${comparisonType === "books_vs_traces" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>Books vs TRACES</button>
          <button onClick={() => setComparisonType("traces_vs_applicable")} className={`rounded-lg px-3 py-2 text-xs ${comparisonType === "traces_vs_applicable" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>TRACES vs Applicable TDS</button>
          <button onClick={() => setComparisonType("books_vs_applicable")} className={`rounded-lg px-3 py-2 text-xs ${comparisonType === "books_vs_applicable" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>Books vs Applicable TDS</button>
          <button onClick={() => setComparisonType("traces_vs_tds_working")} className={`rounded-lg px-3 py-2 text-xs ${comparisonType === "traces_vs_tds_working" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>TRACES vs TDS Working</button>
        </div>
        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <input value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} placeholder="FY/Tax Year (e.g. 2025-26)" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={challan} onChange={(e) => setChallan(e.target.value)} placeholder="Challan" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={varianceStatus} onChange={(e) => setVarianceStatus(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">Variance status</option><option value="acceptable_variance">Acceptable</option><option value="mismatch">Mismatch</option></select>
          <select value={toleranceStatus} onChange={(e) => setToleranceStatus(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">Tolerance status</option><option value="within_tolerance">Within tolerance</option><option value="outside_tolerance">Outside tolerance</option></select>
          <input value={amountTolerance} onChange={(e) => setAmountTolerance(e.target.value)} placeholder="Amount tolerance" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={percentageTolerance} onChange={(e) => setPercentageTolerance(e.target.value)} placeholder="% tolerance" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <input value={roundOffLimit} onChange={(e) => setRoundOffLimit(e.target.value)} placeholder="Round-off limit" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <button disabled={busy} onClick={applyFilters} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60">{busy ? "Please wait..." : "Apply Filters"}</button>
          <button disabled={busy} onClick={saveTolerance} className="rounded-lg border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs text-cyan-900 disabled:opacity-60">Save Tolerance</button>
          <button disabled={busy || !previewRows.length} onClick={saveRoundOff} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 disabled:opacity-60">Save Round-Off Adjustments</button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Summary label="Total variance" value={formatInr(summary.total_variance || 0)} tone="amber" />
          <Summary label="Acceptable variance" value={formatInr(summary.acceptable_variance || 0)} tone="emerald" />
          <Summary label="Mismatches" value={summary.mismatches || 0} tone="rose" />
          <Summary label="Round-off adjustments" value={formatInr(summary.round_off_adjustments || 0)} tone="slate" />
          <Summary label="Unresolved items" value={summary.unresolved_items || 0} tone="rose" />
        </div>
      </PageCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <PageCard title={`${groupedLabel}-Grouped Variance`} subtitle="Grouped variance totals, acceptable amounts, and mismatch counts">
          <div className="mb-2 flex gap-2">
            <button onClick={() => setGroupBy("pan")} className={`rounded-lg px-3 py-1 text-xs ${groupBy === "pan" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>PAN</button>
            <button onClick={() => setGroupBy("vendor")} className={`rounded-lg px-3 py-1 text-xs ${groupBy === "vendor" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>Vendor</button>
            <button onClick={() => setGroupBy("section")} className={`rounded-lg px-3 py-1 text-xs ${groupBy === "section" ? "bg-slate-900 text-white" : "border border-slate-300 bg-white"}`}>Section</button>
          </div>
          {!groupedRows.length ? <EmptyState text={loading ? "Loading grouped variance..." : "No grouped records available."} /> : (
            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">{groupedLabel}</th><th className="px-2 py-2">Transactions</th><th className="px-2 py-2">Variance</th><th className="px-2 py-2">Acceptable</th><th className="px-2 py-2">Mismatches</th></tr></thead>
                <tbody>
                  {groupedRows.map((row: any) => (
                    <tr key={row.group_key} className="border-t border-slate-100 hover:bg-slate-50">
                      <td className="px-2 py-2 font-medium">{row.group_key}</td><td className="px-2 py-2">{row.transactions}</td><td className="px-2 py-2">{formatInr(row.variance || 0)}</td><td className="px-2 py-2">{formatInr(row.acceptable || 0)}</td><td className="px-2 py-2">{row.mismatch}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>

        <PageCard title="Round-Off Preview" subtitle="Minor differences suggested for round-off distribution before save">
          {!previewRows.length ? <EmptyState text="No round-off suggestions for current filters/tolerance." /> : (
            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Transaction</th><th className="px-2 py-2">Existing</th><th className="px-2 py-2">Adjustment</th><th className="px-2 py-2">Adjusted</th></tr></thead>
                <tbody>
                  {previewRows.map((row: any) => (
                    <tr key={row.transaction} className="border-t border-slate-100 bg-amber-50/40">
                      <td className="px-2 py-2 font-medium">{row.transaction}</td><td className="px-2 py-2">{formatInr(row.existing_variance || 0)}</td><td className="px-2 py-2">{formatInr(row.round_off_adjustment || 0)}</td><td className="px-2 py-2">{formatInr(row.adjusted_variance || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      </div>

      <PageCard title="Transaction Drill-Down" subtitle="Variance classification, tolerance status, and comparison values at transaction level">
        {!records.length ? <EmptyState text={loading ? "Loading transaction variance..." : "No variance transaction records found."} /> : (
          <div className="space-y-3">
            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Pick</th><th className="px-2 py-2">Transaction</th><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Section</th><th className="px-2 py-2">Variance</th><th className="px-2 py-2">Tolerance</th><th className="px-2 py-2">Round-off</th></tr></thead>
                <tbody>
                  {records.slice(0, 100).map((row: any) => (
                    <tr key={row.transaction} className={`border-t border-slate-100 transition ${row.variance_status === "acceptable_variance" ? "bg-emerald-50/40" : row.round_off_status === "suggested" ? "bg-amber-50/40" : "bg-rose-50/30"}`}>
                      <td className="px-2 py-2"><input type="radio" checked={selectedTx?.transaction === row.transaction} onChange={() => setSelectedTx(row)} /></td>
                      <td className="px-2 py-2 font-medium">{row.transaction}</td><td className="px-2 py-2">{row.pan}</td><td className="px-2 py-2">{row.vendor}</td><td className="px-2 py-2">{row.section}</td><td className="px-2 py-2">{formatInr(row.variance_amount || 0)} ({Number(row.variance_pct || 0).toFixed(2)}%)</td>
                      <td className="px-2 py-2"><StatusPill label={String(row.tolerance_status || "").replace(/_/g, " ")} tone={row.tolerance_status === "within_tolerance" ? "emerald" : "rose"} /></td>
                      <td className="px-2 py-2"><StatusPill label={String(row.round_off_status || "none")} tone={row.round_off_status === "suggested" ? "amber" : "slate"} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {selectedTx ? (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <Detail label="Transaction" value={selectedTx.transaction} />
                <Detail label="Comparison" value={selectedTx.comparison_type} />
                <Detail label="Left amount" value={formatInr(selectedTx.left_amount || 0)} />
                <Detail label="Right amount" value={formatInr(selectedTx.right_amount || 0)} />
                <Detail label="Variance status" value={String(selectedTx.variance_status || "").replace(/_/g, " ")} />
                <Detail label="Tolerance status" value={String(selectedTx.tolerance_status || "").replace(/_/g, " ")} />
                <Detail label="Round-off suggestion" value={formatInr(selectedTx.round_off_suggestion || 0)} />
                <Detail label="Unresolved" value={selectedTx.unresolved ? "Yes" : "No"} />
              </div>
            ) : null}
          </div>
        )}
      </PageCard>
    </div>
  );
}

function Summary({ label, value, tone }: { label: string; value: string | number; tone: "slate" | "emerald" | "amber" | "rose" }) {
  const map = {
    slate: "border-slate-200 bg-slate-50 text-slate-900",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    rose: "border-rose-200 bg-rose-50 text-rose-900",
  };
  return <div className={`rounded-xl border p-3 ${map[tone]}`}><p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></div>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-sm font-semibold text-slate-900">{value}</p></div>;
}

