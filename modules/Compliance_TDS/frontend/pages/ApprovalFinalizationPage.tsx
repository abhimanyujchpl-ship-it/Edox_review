import { useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import type { TdsApprovalResponse, TdsApprovalRow } from "../lib/types";
import { formatInr } from "../lib/currency";

type ApprovalLevel = "transaction" | "pan" | "section";
type FilterStatus = "all" | "pending" | "approved" | "overridden" | "locked";

export default function ApprovalFinalizationPage() {
  const [data, setData] = useState<TdsApprovalResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  const [transaction, setTransaction] = useState("");
  const [pan, setPan] = useState("");
  const [section, setSection] = useState("");
  const [vendor, setVendor] = useState("");
  const [status, setStatus] = useState<FilterStatus>("all");
  const [overrideOnly, setOverrideOnly] = useState(false);

  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [approvalLevel, setApprovalLevel] = useState<ApprovalLevel>("transaction");
  const [overrideValueByTx, setOverrideValueByTx] = useState<Record<string, string>>({});
  const [overrideReasonByTx, setOverrideReasonByTx] = useState<Record<string, string>>({});

  async function loadRows() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.approvalRecords({
        transaction: transaction || undefined,
        pan: pan || undefined,
        section: section || undefined,
        vendor: vendor || undefined,
        status,
        override_only: overrideOnly || undefined,
      });
      setData(res);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load approval records");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedRows = useMemo(
    () => (data?.rows || []).filter((row) => selected[row.transaction_key]),
    [data?.rows, selected],
  );

  function toggleAll(checked: boolean) {
    const next: Record<string, boolean> = {};
    if (checked) {
      for (const row of data?.rows || []) {
        if (!row.locked) {
          next[row.transaction_key] = true;
        }
      }
    }
    setSelected(next);
  }

  async function saveOverride(row: TdsApprovalRow) {
    if (row.locked) {
      setError("Locked records cannot be overridden");
      return;
    }
    const valueRaw = (overrideValueByTx[row.transaction_key] || "").trim();
    const reason = (overrideReasonByTx[row.transaction_key] || "").trim();
    const value = Number(valueRaw);
    if (!Number.isFinite(value) || value < 0) {
      setError("Override value must be a valid non-negative number");
      return;
    }
    if (reason.length < 3) {
      setError("Override reason is mandatory and must be at least 3 characters");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.approvalOverride(row.transaction_key, value, reason);
      setMessage(res?.detail || "Manual override saved");
      await loadRows();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Manual override failed");
    } finally {
      setBusy(false);
    }
  }

  async function applyApproval() {
    if (!selectedRows.length) {
      setError("Select at least one record to approve");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const values =
        approvalLevel === "transaction"
          ? selectedRows.map((x) => x.transaction_key)
          : Array.from(new Set(selectedRows.map((x) => (approvalLevel === "pan" ? x.pan : x.section)).filter(Boolean)));
      const res = await tdsApi.approvalApply(approvalLevel, values, true);
      setMessage(`${res?.detail || "Approval applied"}. Approved: ${res?.approved || 0}, Locked skipped: ${res?.skipped_locked || 0}`);
      setSelected({});
      await loadRows();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Approval failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Approval & Finalization"
        subtitle="Select reportable TDS, capture manual overrides, approve at transaction/PAN/section level, and lock final values"
        actions={<StatusPill label={loading || busy ? "Processing" : "Ready"} tone={loading || busy ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 transition-all duration-300">
            <p className="text-xs text-amber-700">Pending Approvals</p>
            <p className="text-lg font-semibold text-amber-900">{data?.summary?.pending_approvals || 0}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 transition-all duration-300">
            <p className="text-xs text-emerald-700">Approved Values</p>
            <p className="text-lg font-semibold text-emerald-900">{data?.summary?.approved_values || 0}</p>
          </div>
          <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3 transition-all duration-300">
            <p className="text-xs text-cyan-700">Manual Overrides</p>
            <p className="text-lg font-semibold text-cyan-900">{data?.summary?.manual_overrides || 0}</p>
          </div>
          <div className="rounded-xl border border-slate-300 bg-slate-50 p-3 transition-all duration-300">
            <p className="text-xs text-slate-700">Locked Records</p>
            <p className="text-lg font-semibold text-slate-900">{data?.summary?.locked_records || 0}</p>
          </div>
          <div className="rounded-xl border border-violet-200 bg-violet-50 p-3 transition-all duration-300">
            <p className="text-xs text-violet-700">Total Reportable TDS</p>
            <p className="text-lg font-semibold text-violet-900">{formatInr(data?.summary?.total_reportable_tds || 0)}</p>
          </div>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-7">
          <input value={transaction} onChange={(e) => setTransaction(e.target.value)} placeholder="Transaction" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={status} onChange={(e) => setStatus(e.target.value as FilterStatus)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="all">All status</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="overridden">Overridden</option>
            <option value="locked">Locked</option>
          </select>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">
            <input type="checkbox" checked={overrideOnly} onChange={(e) => setOverrideOnly(e.target.checked)} />
            Override only
          </label>
          <button onClick={loadRows} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Apply Filters</button>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <button onClick={() => toggleAll(true)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Select All Unlocked</button>
          <button onClick={() => toggleAll(false)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Clear Selection</button>
          <select value={approvalLevel} onChange={(e) => setApprovalLevel(e.target.value as ApprovalLevel)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="transaction">Approve by Transaction</option>
            <option value="pan">Approve by PAN</option>
            <option value="section">Approve by Section</option>
          </select>
          <button disabled={busy} onClick={applyApproval} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Approve Selected & Lock</button>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Selected rows: {selectedRows.length}</div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">Bulk approval valid for unlocked records only</div>
        </div>

        {!loading && !(data?.rows?.length || 0) ? (
          <EmptyState text="No approval records found for the current filters." />
        ) : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Select</th>
                  <th className="px-2 py-2">Transaction</th>
                  <th className="px-2 py-2">Vendor</th>
                  <th className="px-2 py-2">PAN</th>
                  <th className="px-2 py-2">Section</th>
                  <th className="px-2 py-2">Books TDS</th>
                  <th className="px-2 py-2">Applicable TDS</th>
                  <th className="px-2 py-2">Selected Reportable</th>
                  <th className="px-2 py-2">Approval Level</th>
                  <th className="px-2 py-2">Approval Status</th>
                  <th className="px-2 py-2">Override Reason</th>
                  <th className="px-2 py-2">Manual Override</th>
                </tr>
              </thead>
              <tbody>
                {(data?.rows || []).map((row) => (
                  <tr key={row.transaction_key} className={`border-t border-slate-100 transition-all duration-200 hover:bg-slate-50 ${row.locked ? "bg-slate-100/80" : ""}`}>
                    <td className="px-2 py-2">
                      <input
                        type="checkbox"
                        checked={!!selected[row.transaction_key]}
                        disabled={row.locked}
                        onChange={(e) => setSelected((prev) => ({ ...prev, [row.transaction_key]: e.target.checked }))}
                      />
                    </td>
                    <td className="px-2 py-2 font-medium text-slate-800">{row.transaction_key}</td>
                    <td className="px-2 py-2">{row.vendor || "-"}</td>
                    <td className="px-2 py-2">{row.pan || "-"}</td>
                    <td className="px-2 py-2">{row.section || "-"}</td>
                    <td className="px-2 py-2">{formatInr(row.books_tds || 0)}</td>
                    <td className="px-2 py-2">{formatInr(row.applicable_tds || 0)}</td>
                    <td className="px-2 py-2">
                      <div className="font-medium">{formatInr(row.selected_reportable_value || 0)}</div>
                      <div className="text-[11px] text-slate-500">Default: {formatInr(row.default_reportable_value || 0)}</div>
                    </td>
                    <td className="px-2 py-2">{row.approval_level || "-"}</td>
                    <td className="px-2 py-2">
                      <StatusPill
                        label={String(row.approval_status || (row.approved ? "approved" : row.is_override ? "overridden" : "pending")).replace(/_/g, " ")}
                        tone={row.locked ? "slate" : row.approved ? "emerald" : row.is_override ? "amber" : "rose"}
                      />
                    </td>
                    <td className="px-2 py-2">{row.override_reason || "-"}</td>
                    <td className="px-2 py-2">
                      <div className="flex min-w-[260px] gap-2">
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          disabled={row.locked}
                          value={overrideValueByTx[row.transaction_key] ?? String(row.selected_reportable_value ?? row.default_reportable_value ?? "")}
                          onChange={(e) => setOverrideValueByTx((prev) => ({ ...prev, [row.transaction_key]: e.target.value }))}
                          className="w-24 rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-100"
                        />
                        <input
                          type="text"
                          disabled={row.locked}
                          value={overrideReasonByTx[row.transaction_key] ?? row.override_reason ?? ""}
                          onChange={(e) => setOverrideReasonByTx((prev) => ({ ...prev, [row.transaction_key]: e.target.value }))}
                          placeholder="Override reason (required)"
                          className="w-40 rounded-lg border border-slate-300 px-2 py-1 text-xs disabled:bg-slate-100"
                        />
                        <button
                          disabled={busy || row.locked}
                          onClick={() => saveOverride(row)}
                          className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                        >
                          Save
                        </button>
                      </div>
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


