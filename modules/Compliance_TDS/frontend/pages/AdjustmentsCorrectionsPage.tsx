import { useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { useAsyncData } from "../lib/useAsyncData";
import { formatInr } from "../lib/currency";

type FormState = {
  quarter: string;
  pan: string;
  vendor: string;
  section: string;
  adjustment_amount: string;
  reason: string;
  remarks: string;
  adjustment_type: "manual" | "system";
};

const initialForm: FormState = { quarter: "Q1", pan: "", vendor: "", section: "", adjustment_amount: "", reason: "", remarks: "", adjustment_type: "manual" };

export default function AdjustmentsCorrectionsPage() {
  const [form, setForm] = useState<FormState>(initialForm);
  const [draftRows, setDraftRows] = useState<FormState[]>([]);
  const [filters, setFilters] = useState({ quarter: "", pan: "", vendor: "", section: "", status: "", adjustment_type: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");

  const { loading, error: loadError, data, setData } = useAsyncData(() => tdsApi.adjustmentsRecords(filters), [filters.quarter, filters.pan, filters.vendor, filters.section, filters.status, filters.adjustment_type]);

  const runningTotal = useMemo(() => draftRows.reduce((sum, row) => sum + Number(row.adjustment_amount || 0), 0), [draftRows]);
  const runningBalanced = Math.abs(runningTotal) < 0.001;
  const selectedQuarter = form.quarter.trim().toUpperCase();
  const quarterNet = useMemo(() => (data?.rows || []).filter((x) => x.quarter === selectedQuarter).reduce((sum, x) => sum + Number(x.adjustment_amount || 0), 0), [data?.rows, selectedQuarter]);
  const quarterBalanced = Math.abs(quarterNet) < 0.001;

  function addDraftRow() {
    if (!form.quarter || !form.pan || !form.vendor || !form.section || !form.adjustment_amount || !form.reason) {
      setError("Quarter, PAN, vendor, section, amount, and reason are required.");
      return;
    }
    setError("");
    setDraftRows((prev) => [...prev, { ...form, quarter: form.quarter.toUpperCase(), pan: form.pan.toUpperCase() }]);
    setForm((prev) => ({ ...prev, pan: "", vendor: "", section: "", adjustment_amount: "", reason: "", remarks: "" }));
  }

  async function saveAdjustments() {
    if (!draftRows.length) {
      setError("Add at least one adjustment line before save.");
      return;
    }
    if (!runningBalanced) {
      setError("Save blocked: running adjustment total must be zero.");
      return;
    }
    setBusy(true);
    setMsg("");
    setError("");
    try {
      await tdsApi.adjustmentsSave(
        draftRows.map((x) => ({
          quarter: x.quarter,
          pan: x.pan,
          vendor: x.vendor,
          section: x.section,
          adjustment_amount: Number(x.adjustment_amount),
          reason: x.reason,
          remarks: x.remarks,
          adjustment_type: x.adjustment_type,
        })),
      );
      const fresh = await tdsApi.adjustmentsRecords(filters);
      setData(fresh);
      setDraftRows([]);
      setMsg("Adjustments saved successfully.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to save adjustments.");
    } finally {
      setBusy(false);
    }
  }

  async function doQuarterAction(action: "approve" | "finalize") {
    if (!selectedQuarter) {
      setError("Select a quarter.");
      return;
    }
    if (!quarterBalanced) {
      setError(`${action === "approve" ? "Approval" : "Finalization"} blocked: selected quarter net adjustment must be zero.`);
      return;
    }
    setBusy(true);
    setMsg("");
    setError("");
    try {
      if (action === "approve") await tdsApi.adjustmentsApprove(selectedQuarter);
      else await tdsApi.adjustmentsFinalize(selectedQuarter);
      const fresh = await tdsApi.adjustmentsRecords(filters);
      setData(fresh);
      setMsg(`Quarter ${selectedQuarter} ${action}d successfully.`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || `Failed to ${action} adjustments.`);
    } finally {
      setBusy(false);
    }
  }

  const summary = data?.summary;

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard title="Adjustments & Corrections" subtitle="Quarter-wise manual entries with zero-balance validation and audit-safe actions" actions={<StatusPill label={loading ? "Loading" : "Ready"} tone={loading ? "amber" : "emerald"} />}>
        {loadError ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{loadError}</div> : null}
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {msg ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{msg}</div> : null}

        <div className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-5">
          <Metric label="Debit" value={formatInr(summary?.total_debit_adjustment ?? 0)} />
          <Metric label="Credit" value={formatInr(summary?.total_credit_adjustment ?? 0)} />
          <Metric label="Net" value={formatInr(summary?.net_adjustment ?? 0)} />
          <Metric label="Balanced" value={summary?.balanced ? "Yes" : "No"} tone={summary?.balanced ? "emerald" : "rose"} />
          <Metric label="Pending" value={summary?.pending_adjustments ?? 0} />
        </div>

        <div className="mb-4 grid grid-cols-1 gap-2 md:grid-cols-6">
          <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Quarter" value={filters.quarter} onChange={(e) => setFilters((s) => ({ ...s, quarter: e.target.value }))} />
          <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="PAN" value={filters.pan} onChange={(e) => setFilters((s) => ({ ...s, pan: e.target.value }))} />
          <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Vendor" value={filters.vendor} onChange={(e) => setFilters((s) => ({ ...s, vendor: e.target.value }))} />
          <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Section" value={filters.section} onChange={(e) => setFilters((s) => ({ ...s, section: e.target.value }))} />
          <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Status" value={filters.status} onChange={(e) => setFilters((s) => ({ ...s, status: e.target.value }))} />
          <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Type" value={filters.adjustment_type} onChange={(e) => setFilters((s) => ({ ...s, adjustment_type: e.target.value }))} />
        </div>

        <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3 transition-all">
          <div className="mb-2 text-xs font-semibold text-slate-700">Manual Adjustment Entry</div>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-4">
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Quarter (Q1..Q4)" value={form.quarter} onChange={(e) => setForm((s) => ({ ...s, quarter: e.target.value }))} />
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="PAN" value={form.pan} onChange={(e) => setForm((s) => ({ ...s, pan: e.target.value }))} />
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Vendor" value={form.vendor} onChange={(e) => setForm((s) => ({ ...s, vendor: e.target.value }))} />
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Section" value={form.section} onChange={(e) => setForm((s) => ({ ...s, section: e.target.value }))} />
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Adjustment Amount" value={form.adjustment_amount} onChange={(e) => setForm((s) => ({ ...s, adjustment_amount: e.target.value }))} />
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Reason" value={form.reason} onChange={(e) => setForm((s) => ({ ...s, reason: e.target.value }))} />
            <input className="rounded-lg border border-slate-200 px-2 py-1 text-xs" placeholder="Remarks" value={form.remarks} onChange={(e) => setForm((s) => ({ ...s, remarks: e.target.value }))} />
            <select className="rounded-lg border border-slate-200 px-2 py-1 text-xs" value={form.adjustment_type} onChange={(e) => setForm((s) => ({ ...s, adjustment_type: e.target.value as "manual" | "system" }))}>
              <option value="manual">manual</option>
              <option value="system">system</option>
            </select>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button className="rounded-lg bg-slate-900 px-3 py-1 text-xs text-white" onClick={addDraftRow}>Add line</button>
            <span className={`text-xs font-medium ${runningBalanced ? "text-emerald-600" : "text-rose-600"}`}>Running Total: {formatInr(runningTotal)} ({runningBalanced ? "Balanced" : "Unbalanced"})</span>
          </div>
        </div>

        {!!draftRows.length && (
          <div className="mb-3 overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-100"><tr><th className="px-2 py-1 text-left">Quarter</th><th className="px-2 py-1 text-left">PAN</th><th className="px-2 py-1 text-left">Vendor</th><th className="px-2 py-1 text-left">Section</th><th className="px-2 py-1 text-left">Amount</th><th className="px-2 py-1 text-left">Reason</th></tr></thead>
              <tbody>{draftRows.map((row, idx) => <tr key={idx} className="border-t border-slate-100"><td className="px-2 py-1">{row.quarter}</td><td className="px-2 py-1">{row.pan}</td><td className="px-2 py-1">{row.vendor}</td><td className="px-2 py-1">{row.section}</td><td className="px-2 py-1">{formatInr(row.adjustment_amount)}</td><td className="px-2 py-1">{row.reason}</td></tr>)}</tbody>
            </table>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <button disabled={busy || !runningBalanced} onClick={saveAdjustments} className="rounded-lg bg-cyan-600 px-3 py-2 text-xs text-white disabled:opacity-50">{busy ? "Saving..." : "Save adjustments"}</button>
          <button disabled={busy || !quarterBalanced} onClick={() => doQuarterAction("approve")} className="rounded-lg bg-amber-600 px-3 py-2 text-xs text-white disabled:opacity-50">Approve quarter</button>
          <button disabled={busy || !quarterBalanced} onClick={() => doQuarterAction("finalize")} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs text-white disabled:opacity-50">Finalize quarter</button>
          <span className={`self-center text-xs ${quarterBalanced ? "text-emerald-700" : "text-rose-700"}`}>Selected quarter {selectedQuarter || "-"} net: {formatInr(quarterNet)}</span>
        </div>
      </PageCard>

      <PageCard title="Quarter-wise Records" subtitle="All saved adjustments with quarter-level tracking and status">
        {!data?.rows?.length ? (
          <EmptyState text={loading ? "Loading adjustment records..." : "No adjustment records found for selected filters."} />
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-100"><tr><th className="px-2 py-1 text-left">Quarter</th><th className="px-2 py-1 text-left">PAN</th><th className="px-2 py-1 text-left">Vendor</th><th className="px-2 py-1 text-left">Section</th><th className="px-2 py-1 text-left">Amount</th><th className="px-2 py-1 text-left">Status</th><th className="px-2 py-1 text-left">Type</th><th className="px-2 py-1 text-left">Reason</th><th className="px-2 py-1 text-left">Remarks</th></tr></thead>
              <tbody>{data.rows.map((row) => <tr key={row.record_key} className="border-t border-slate-100 transition-colors hover:bg-slate-50"><td className="px-2 py-1">{row.quarter}</td><td className="px-2 py-1">{row.pan}</td><td className="px-2 py-1">{row.vendor}</td><td className="px-2 py-1">{row.section}</td><td className="px-2 py-1">{formatInr(row.adjustment_amount)}</td><td className="px-2 py-1">{row.status}</td><td className="px-2 py-1">{row.adjustment_type}</td><td className="px-2 py-1">{row.reason}</td><td className="px-2 py-1">{row.remarks}</td></tr>)}</tbody>
            </table>
          </div>
        )}
      </PageCard>
    </div>
  );
}

function Metric({ label, value, tone = "slate" }: { label: string; value: string | number; tone?: "slate" | "emerald" | "rose" }) {
  const color = tone === "emerald" ? "text-emerald-700" : tone === "rose" ? "text-rose-700" : "text-slate-800";
  return <div className="rounded-lg border border-slate-200 bg-white p-2"><div className="text-[11px] text-slate-500">{label}</div><div className={`text-sm font-semibold ${color}`}>{value}</div></div>;
}

