import { useEffect, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import type { TdsLedgerRecord, TdsLedgerSummary } from "../lib/types";
import { formatInr } from "../lib/currency";

type Filters = {
  classification: string;
  from_date: string;
  to_date: string;
  voucher: string;
  pan: string;
  vendor: string;
  section: string;
  reconciliation_status: string;
};

const initialFilters: Filters = {
  classification: "",
  from_date: "",
  to_date: "",
  voucher: "",
  pan: "",
  vendor: "",
  section: "",
  reconciliation_status: "",
};

export default function LedgerReconciliationPage() {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [data, setData] = useState<TdsLedgerSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [overrideReason, setOverrideReason] = useState<Record<string, string>>({});
  const [overrideClass, setOverrideClass] = useState<Record<string, string>>({});

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.ledger(filters);
      setData(res);
      return true;
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load ledger reconciliation");
      return false;
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function applyFilters() {
    setBusy(true);
    setMessage("");
    const ok = await load();
    if (ok) {
      setMessage("Ledger reconciliation refreshed.");
    }
    setBusy(false);
  }

  async function saveOverride(row: TdsLedgerRecord) {
    const selectedClass = overrideClass[row.record_key] || row.classification;
    const reason = (overrideReason[row.record_key] || "").trim();
    if (!selectedClass) {
      setError("Select classification before override.");
      return;
    }
    if (reason.length < 3) {
      setError("Override reason must be at least 3 characters.");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await tdsApi.ledgerOverrideClassification(row.record_key, selectedClass as any, reason);
      await load();
      setMessage(`Classification updated for voucher ${row.voucher_no}.`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to save classification override.");
    } finally {
      setBusy(false);
    }
  }

  const rows = data?.records || [];
  const summaries = data?.summary_cards;
  const validationErrors = data?.validation_errors || [];

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Ledger Reconciliation"
        subtitle="Auto classification, manual override, and opening/closing balance checks"
        actions={<StatusPill label={loading || busy ? "Refreshing" : "Live"} tone={loading || busy ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <select value={filters.classification} onChange={(e) => setFilters((s) => ({ ...s, classification: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">All classifications</option><option value="opening">Opening</option><option value="deduction">Deduction</option><option value="payment">Payment</option><option value="transfer">Transfer</option><option value="adjustment">Adjustment</option><option value="others">Others</option>
          </select>
          <input type="date" value={filters.from_date} onChange={(e) => setFilters((s) => ({ ...s, from_date: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input type="date" value={filters.to_date} onChange={(e) => setFilters((s) => ({ ...s, to_date: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={filters.voucher} onChange={(e) => setFilters((s) => ({ ...s, voucher: e.target.value }))} placeholder="Voucher number" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={filters.pan} onChange={(e) => setFilters((s) => ({ ...s, pan: e.target.value.toUpperCase() }))} placeholder="PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={filters.vendor} onChange={(e) => setFilters((s) => ({ ...s, vendor: e.target.value }))} placeholder="Vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={filters.section} onChange={(e) => setFilters((s) => ({ ...s, section: e.target.value }))} placeholder="Section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={filters.reconciliation_status} onChange={(e) => setFilters((s) => ({ ...s, reconciliation_status: e.target.value }))} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">Any reconciliation status</option><option value="reconciled">Reconciled</option><option value="unreconciled">Unreconciled</option>
          </select>
        </div>

        <div className="mb-4 flex flex-wrap gap-2">
          <button disabled={busy} onClick={applyFilters} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60">Apply Filters</button>
          <button disabled={busy} onClick={() => setFilters(initialFilters)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Reset Filters</button>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Opening Balance" value={summaries?.opening_balance ?? 0} currency />
          <Metric label="Total Deductions" value={summaries?.total_deductions ?? 0} currency />
          <Metric label="Total Payments" value={summaries?.total_payments ?? 0} currency />
          <Metric label="Total Transfers" value={summaries?.total_transfers ?? 0} currency />
          <Metric label="Total Adjustments" value={summaries?.total_adjustments ?? 0} currency />
          <Metric label="Closing Balance" value={summaries?.closing_balance ?? 0} currency />
          <Metric label="Unreconciled Amount" value={summaries?.unreconciled_amount ?? 0} currency tone={(summaries?.unreconciled_amount || 0) > 0 ? "rose" : "emerald"} />
          <Metric label="Records" value={data?.count ?? 0} />
        </div>
      </PageCard>

      {!!validationErrors.length && (
        <PageCard title="Validation Issues" subtitle="Balance and reconciliation checks">
          <div className="space-y-2">
            {validationErrors.map((item, idx) => (
              <div key={`${item.code}-${idx}`} className="rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                <span className="font-semibold">{item.code}:</span> {item.message} {Number.isFinite(item.difference) ? `(${formatInr(item.difference)})` : ""}
              </div>
            ))}
          </div>
        </PageCard>
      )}

      <PageCard title="Ledger Entries" subtitle="Voucher-level reconciliation, status, and manual classification overrides">
        {!rows.length ? (
          <EmptyState text={loading ? "Loading ledger entries..." : "No ledger entries found for selected filters."} />
        ) : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-[1400px] text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Voucher</th><th className="px-2 py-2">Date</th><th className="px-2 py-2">Narration</th><th className="px-2 py-2">Amount</th><th className="px-2 py-2">Classification</th><th className="px-2 py-2">Auto</th><th className="px-2 py-2">Matching</th><th className="px-2 py-2">Adjustment</th><th className="px-2 py-2">Reconciliation</th><th className="px-2 py-2">Override Reason</th><th className="px-2 py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.record_key} className={`border-t border-slate-100 transition-colors ${row.reconciliation_status === "unreconciled" ? "bg-rose-50/40 hover:bg-rose-50/70" : "hover:bg-slate-50"}`}>
                    <td className="px-2 py-2 font-medium">{row.voucher_no}</td>
                    <td className="px-2 py-2">{row.voucher_date || "-"}</td>
                    <td className="px-2 py-2 max-w-[300px] truncate">{row.narration || "-"}</td>
                    <td className="px-2 py-2">{formatInr(row.amount || 0)}</td>
                    <td className="px-2 py-2">
                      <select value={overrideClass[row.record_key] ?? row.classification} onChange={(e) => setOverrideClass((s) => ({ ...s, [row.record_key]: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-xs">
                        <option value="opening">Opening</option><option value="deduction">Deduction</option><option value="payment">Payment</option><option value="transfer">Transfer</option><option value="adjustment">Adjustment</option><option value="others">Others</option>
                      </select>
                    </td>
                    <td className="px-2 py-2">
                      <StatusPill label={row.auto_classification} tone={row.auto_classification === row.classification ? "emerald" : "amber"} />
                    </td>
                    <td className="px-2 py-2"><StatusPill label={row.matching_status} tone={row.matching_status === "matched" ? "emerald" : "rose"} /></td>
                    <td className="px-2 py-2"><StatusPill label={row.adjustment_status} tone={row.adjustment_status === "adjusted" ? "amber" : "slate"} /></td>
                    <td className="px-2 py-2"><StatusPill label={row.reconciliation_status} tone={row.reconciliation_status === "reconciled" ? "emerald" : "rose"} /></td>
                    <td className="px-2 py-2">
                      <input value={overrideReason[row.record_key] ?? row.override_reason ?? ""} onChange={(e) => setOverrideReason((s) => ({ ...s, [row.record_key]: e.target.value }))} placeholder="Reason for override" className="w-[220px] rounded border border-slate-300 px-2 py-1 text-xs" />
                    </td>
                    <td className="px-2 py-2">
                      <button disabled={busy} onClick={() => saveOverride(row)} className="rounded bg-cyan-600 px-2 py-1 text-[11px] text-white disabled:opacity-60">Save Override</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageCard>
    </div>
  );
}

function Metric({ label, value, tone = "slate", currency = false }: { label: string; value: string | number; tone?: "slate" | "emerald" | "rose"; currency?: boolean }) {
  const style = tone === "emerald" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : tone === "rose" ? "border-rose-200 bg-rose-50 text-rose-900" : "border-slate-200 bg-slate-50 text-slate-900";
  const display = currency ? formatInr(value) : value;
  return <div className={`rounded-xl border p-3 ${style}`}><p className="text-[11px] uppercase tracking-wide opacity-80">{label}</p><p className="mt-1 text-lg font-semibold">{display}</p></div>;
}


