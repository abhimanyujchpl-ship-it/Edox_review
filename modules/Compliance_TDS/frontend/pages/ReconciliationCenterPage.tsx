import { useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type TxRow = {
  transaction: string;
  vendor: string;
  pan: string;
  section: string;
  challan: string;
  books_tds: number;
  applicable_tds: number;
  traces_tds: number;
  books_vs_applicable: number;
  books_vs_traces: number;
  traces_vs_applicable: number;
  status: "matched" | "unmatched" | "partially_matched";
  variance_type: string;
  variance_amount: number;
  flagged: boolean;
};

export default function ReconciliationCenterPage() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [data, setData] = useState<any>(null);
  const [selectedTx, setSelectedTx] = useState<TxRow | null>(null);
  const [drilldown, setDrilldown] = useState<"transactions" | "pan" | "challan">("transactions");

  const [pan, setPan] = useState("");
  const [vendor, setVendor] = useState("");
  const [section, setSection] = useState("");
  const [challan, setChallan] = useState("");
  const [status, setStatus] = useState("");
  const [varianceType, setVarianceType] = useState("");
  const formatNumber = (value: unknown, digits = 2) => {
    const num = Number(value);
    return Number.isFinite(num) ? num.toFixed(digits) : "0.00";
  };

  const getErrorMessage = (e: any): string => {
    const detail = e?.response?.data?.detail;
    if (typeof detail === "string") return detail;
    if (detail && typeof detail === "object" && typeof detail.message === "string") return detail.message;
    return e?.message || "Failed to load reconciliation data";
  };

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.reconciliation({
        pan: pan || undefined,
        vendor: vendor || undefined,
        section: section || undefined,
        challan: challan || undefined,
        reconciliation_status: status || undefined,
        variance_type: varianceType || undefined,
      });
      setData(res || {});
      const safeRows = Array.isArray(res?.rows) ? res.rows : [];
      setSelectedTx(safeRows[0] || null);
      if (!safeRows.length) {
        setMessage("No records found for the selected filters.");
      }
      return true;
    } catch (e: any) {
      console.error("TDS reconciliation API failed", {
        status: e?.response?.status,
        url: e?.config?.url,
        params: e?.config?.params,
        data: e?.response?.data,
      });
      setError(getErrorMessage(e));
      setData({});
      setSelectedTx(null);
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows: TxRow[] = Array.isArray(data?.rows) ? data.rows : [];
  const panRows = Array.isArray(data?.pan_level?.rows) ? data.pan_level.rows : [];
  const challanRows = Array.isArray(data?.challan_level?.rows) ? data.challan_level.rows : [];

  const statusTone = (value: string) => {
    if (value === "matched") return "emerald";
    if (value === "partially_matched") return "amber";
    return "rose";
  };

  const comparisonRows = useMemo(() => rows.slice(0, 12), [rows]);

  async function applyFilters() {
    setBusy(true);
    setMessage("");
    const ok = await load();
    if (ok) {
      setMessage("Reconciliation refreshed successfully.");
    }
    setBusy(false);
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard title="Reconciliation Center" subtitle="Multi-level, PAN-level, and challan-level reconciliation" actions={<StatusPill label={loading || busy ? "Refreshing" : "Live"} tone={loading || busy ? "amber" : "emerald"} />}>
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="Filter PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Filter vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Filter section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={challan} onChange={(e) => setChallan(e.target.value)} placeholder="Filter challan" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={status} onChange={(e) => setStatus(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">Any status</option><option value="matched">Matched</option><option value="partially_matched">Partially matched</option><option value="unmatched">Unmatched</option>
          </select>
          <select value={varianceType} onChange={(e) => setVarianceType(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">Any variance</option><option value="books_vs_applicable">Books vs Applicable</option><option value="books_vs_traces">Books vs TRACES</option><option value="traces_vs_applicable">TRACES vs Applicable</option><option value="none">No variance</option>
          </select>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          <button disabled={busy} onClick={applyFilters} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Apply Filters</button>
          <button disabled={busy} onClick={() => { setPan(""); setVendor(""); setSection(""); setChallan(""); setStatus(""); setVarianceType(""); }} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Clear Filters</button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <Summary label="Total records" value={data?.summary_cards?.total_records || 0} tone="slate" onClick={() => setDrilldown("transactions")} />
          <Summary label="Matched records" value={data?.summary_cards?.matched_records || 0} tone="emerald" onClick={() => setDrilldown("transactions")} />
          <Summary label="Unmatched records" value={data?.summary_cards?.unmatched_records || 0} tone="rose" onClick={() => setDrilldown("transactions")} />
          <Summary label="Variance amount" value={data?.summary_cards?.variance_amount || 0} tone="amber" onClick={() => setDrilldown("transactions")} />
          <Summary label="Challan utilization" value={data?.summary_cards?.challan_utilization_status || "n/a"} tone={(data?.summary_cards?.challan_utilization_status === "healthy" ? "emerald" : "amber")} onClick={() => setDrilldown("challan")} />
        </div>
      </PageCard>

      <PageCard title="Multi-Level Reconciliation" subtitle="Books vs Applicable, Books vs TRACES, and TRACES vs Applicable transaction comparisons">
        {!comparisonRows.length ? <EmptyState text={loading ? "Loading reconciliation records..." : "No reconciliation records available."} /> : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Pick</th><th className="px-2 py-2">Transaction</th><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Books vs Applicable</th><th className="px-2 py-2">Books vs TRACES</th><th className="px-2 py-2">TRACES vs Applicable</th><th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {comparisonRows.map((row) => (
                  <tr key={row.transaction} className={`border-t border-slate-100 transition-all duration-200 hover:bg-slate-50 ${row.status === "matched" ? "bg-emerald-50/40" : row.status === "partially_matched" ? "bg-amber-50/40" : "bg-rose-50/30"}`}>
                    <td className="px-2 py-2"><input type="radio" checked={selectedTx?.transaction === row.transaction} onChange={() => { setSelectedTx(row); setDrilldown("transactions"); }} /></td>
                    <td className="px-2 py-2 font-medium">{row.transaction}</td>
                    <td className="px-2 py-2">{row.pan}</td>
                    <td className="px-2 py-2">{formatNumber(row.books_vs_applicable)}</td>
                    <td className="px-2 py-2">{formatNumber(row.books_vs_traces)}</td>
                    <td className="px-2 py-2">{formatNumber(row.traces_vs_applicable)}</td>
                    <td className="px-2 py-2"><StatusPill label={String(row.status || "unmatched").replace(/_/g, " ")} tone={statusTone(String(row.status || "unmatched")) as any} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageCard>

      <div className="grid gap-4 xl:grid-cols-2">
        <PageCard title="PAN-Level Reconciliation" subtitle="Aggregate TDS and PAN-wise matching with TRACES records">
          {!panRows.length ? <EmptyState text="No PAN-level records for current filters." /> : (
            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Books</th><th className="px-2 py-2">Applicable</th><th className="px-2 py-2">TRACES</th><th className="px-2 py-2">Variance</th><th className="px-2 py-2">Status</th></tr></thead>
                <tbody>
                  {panRows.map((row: any) => (
                    <tr key={row.pan} className="border-t border-slate-100 cursor-pointer hover:bg-slate-50" onClick={() => { setPan(row.pan); setDrilldown("pan"); }}>
                      <td className="px-2 py-2 font-medium">{row.pan || "UNKNOWN"}</td><td className="px-2 py-2">{formatNumber(row.books_tds)}</td><td className="px-2 py-2">{formatNumber(row.applicable_tds)}</td><td className="px-2 py-2">{formatNumber(row.traces_tds)}</td><td className="px-2 py-2">{formatNumber(row.variance_amount)}</td><td className="px-2 py-2"><StatusPill label={String(row.status || "unmatched").replace(/_/g, " ")} tone={statusTone(String(row.status || "unmatched")) as any} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>

        <PageCard title="Challan-Level Reconciliation" subtitle="Mapped deductions and challan utilization validation">
          {!challanRows.length ? <EmptyState text="No challan-level records for current filters." /> : (
            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead><tr className="bg-slate-50 text-left text-slate-500"><th className="px-2 py-2">Challan</th><th className="px-2 py-2">Paid</th><th className="px-2 py-2">Utilized</th><th className="px-2 py-2">Balance</th><th className="px-2 py-2">Mapped deductions</th><th className="px-2 py-2">Status</th></tr></thead>
                <tbody>
                  {challanRows.map((row: any) => (
                    <tr key={row.challan} className="border-t border-slate-100 cursor-pointer hover:bg-slate-50" onClick={() => { setChallan(row.challan); setDrilldown("challan"); }}>
                      <td className="px-2 py-2 font-medium">{row.challan || "UNASSIGNED"}</td><td className="px-2 py-2">{formatNumber(row.amount_paid)}</td><td className="px-2 py-2">{formatNumber(row.utilized)}</td><td className="px-2 py-2">{formatNumber(row.balance)}</td><td className="px-2 py-2">{Number.isFinite(Number(row.mapped_deductions)) ? String(row.mapped_deductions) : "0"}</td><td className="px-2 py-2"><StatusPill label={String(row.utilization_status || "unmatched").replace(/_/g, " ")} tone={statusTone(String(row.utilization_status || "unmatched")) as any} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      </div>

      <PageCard title="Drill-Down" subtitle="Detailed transaction, PAN, or challan-level reconciliation details">
        {drilldown === "transactions" && selectedTx ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Detail label="Transaction" value={selectedTx.transaction} />
            <Detail label="Vendor" value={selectedTx.vendor} />
            <Detail label="Section" value={selectedTx.section} />
            <Detail label="Variance Type" value={selectedTx.variance_type} />
            <Detail label="Books TDS" value={formatNumber(selectedTx.books_tds)} />
            <Detail label="Applicable TDS" value={formatNumber(selectedTx.applicable_tds)} />
            <Detail label="TRACES TDS" value={formatNumber(selectedTx.traces_tds)} />
            <Detail label="Status" value={String(selectedTx.status || "unmatched").replace(/_/g, " ")} />
          </div>
        ) : drilldown === "pan" ? (
          <p className="text-xs text-slate-600">PAN drill-down ready. Click "Apply Filters" to load only selected PAN records.</p>
        ) : (
          <p className="text-xs text-slate-600">Challan drill-down ready. Click "Apply Filters" to load selected challan utilization records.</p>
        )}
      </PageCard>
    </div>
  );
}

function Summary({ label, value, tone, onClick }: { label: string; value: string | number; tone: "slate" | "emerald" | "amber" | "rose"; onClick: () => void }) {
  const map = {
    slate: "border-slate-200 bg-slate-50 text-slate-900",
    emerald: "border-emerald-200 bg-emerald-50 text-emerald-900",
    amber: "border-amber-200 bg-amber-50 text-amber-900",
    rose: "border-rose-200 bg-rose-50 text-rose-900",
  };
  return <button onClick={onClick} className={`rounded-xl border p-3 text-left transition hover:-translate-y-0.5 ${map[tone]}`}><p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p><p className="mt-1 text-lg font-semibold">{value}</p></button>;
}

function Detail({ label, value }: { label: string; value: string }) {
  return <div className="rounded-xl border border-slate-200 bg-white p-3"><p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p><p className="mt-1 text-sm font-semibold text-slate-900">{value}</p></div>;
}


