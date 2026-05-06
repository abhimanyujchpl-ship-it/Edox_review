import { useEffect, useMemo, useState } from "react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type TxRow = {
  transaction: string;
  vendor: string;
  pan: string;
  section: string;
  threshold_status: string;
  applied_rate: number;
  computed_amount: number;
  calculated_tds: number;
  final_status: string;
  special_flags: string[];
  errors: string[];
  audit?: Record<string, unknown>;
};

export default function ComputationEnginePage() {
  const [rows, setRows] = useState<TxRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  const [vendor, setVendor] = useState("");
  const [pan, setPan] = useState("");
  const [section, setSection] = useState("");
  const [thresholdStatus, setThresholdStatus] = useState("");
  const [computationStatus, setComputationStatus] = useState("");
  const [tolerance, setTolerance] = useState("1");
  const [roundOff, setRoundOff] = useState("0");

  async function loadRows() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.computedTransactions({
        vendor: vendor || undefined,
        pan: pan || undefined,
        section: section || undefined,
        threshold_status: thresholdStatus || undefined,
        computation_status: computationStatus || undefined,
      });
      setRows(res.rows || []);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load computed transactions");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const summary = useMemo(() => {
    return {
      total: rows.length,
      taxable: rows.reduce((acc, row) => acc + Number(row.computed_amount || 0), 0),
      computedTds: rows.reduce((acc, row) => acc + Number(row.calculated_tds || 0), 0),
      exceptions: rows.filter((row) => row.final_status === "error").length,
      skipped: rows.filter((row) => row.final_status === "skipped").length,
    };
  }, [rows]);

  function selectedKeys() {
    return Object.entries(selected)
      .filter(([, checked]) => checked)
      .map(([key]) => key);
  }

  async function recompute(all: boolean) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const txKeys = all ? [] : selectedKeys();
      if (!all && !txKeys.length) {
        setError("Select at least one transaction to recompute");
        setBusy(false);
        return;
      }
      const res = await tdsApi.recompute(Number(tolerance || 1), Number(roundOff || 0), txKeys);
      setMessage(`Computation completed for ${res.count} transactions`);
      await loadRows();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Computation failed");
    } finally {
      setBusy(false);
    }
  }

  function toggleAll(checked: boolean) {
    const next: Record<string, boolean> = {};
    if (checked) {
      rows.forEach((row) => {
        next[row.transaction] = true;
      });
    }
    setSelected(next);
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="TDS Computation Engine"
        subtitle="Compute transaction-level TDS using section rules, thresholds, PAN mapping, and special-case logic"
        actions={<StatusPill label={loading || busy ? "Processing" : "Ready"} tone={loading || busy ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Total Transactions</p>
            <p className="text-lg font-semibold text-slate-900">{summary.total}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Taxable Amount</p>
            <p className="text-lg font-semibold text-slate-900">{summary.taxable.toFixed(2)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Computed TDS</p>
            <p className="text-lg font-semibold text-slate-900">{summary.computedTds.toFixed(2)}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Exceptions</p>
            <p className="text-lg font-semibold text-rose-700">{summary.exceptions}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Skipped Records</p>
            <p className="text-lg font-semibold text-amber-700">{summary.skipped}</p>
          </div>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={pan} onChange={(e) => setPan(e.target.value)} placeholder="PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={thresholdStatus} onChange={(e) => setThresholdStatus(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">Threshold Status</option>
            <option value="passed">Passed</option>
            <option value="not_passed">Not Passed</option>
          </select>
          <select value={computationStatus} onChange={(e) => setComputationStatus(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">Computation Status</option>
            <option value="computed">Computed</option>
            <option value="skipped">Skipped</option>
            <option value="error">Error</option>
          </select>
          <button onClick={loadRows} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Apply Filters</button>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <input value={tolerance} onChange={(e) => setTolerance(e.target.value)} placeholder="Tolerance" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={roundOff} onChange={(e) => setRoundOff(e.target.value)} placeholder="Round Off" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <button disabled={busy} onClick={() => recompute(true)} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Recompute All</button>
          <button disabled={busy} onClick={() => recompute(false)} className="rounded-lg bg-cyan-700 px-3 py-2 text-xs text-white hover:bg-cyan-600 disabled:opacity-60">Recompute Selected</button>
          <button onClick={() => toggleAll(true)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Select All</button>
          <button onClick={() => toggleAll(false)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Clear Selection</button>
        </div>

        <div className="overflow-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-slate-500">
                <th className="px-2 py-2">Select</th>
                <th className="px-2 py-2">Transaction</th>
                <th className="px-2 py-2">Vendor</th>
                <th className="px-2 py-2">PAN</th>
                <th className="px-2 py-2">Section</th>
                <th className="px-2 py-2">Threshold</th>
                <th className="px-2 py-2">Applied Rate</th>
                <th className="px-2 py-2">Computed Amount</th>
                <th className="px-2 py-2">Computed TDS</th>
                <th className="px-2 py-2">Special Cases</th>
                <th className="px-2 py-2">Final Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.transaction} className="border-t border-slate-100 transition hover:bg-slate-50">
                  <td className="px-2 py-2">
                    <input
                      type="checkbox"
                      checked={!!selected[row.transaction]}
                      onChange={(e) => setSelected((prev) => ({ ...prev, [row.transaction]: e.target.checked }))}
                    />
                  </td>
                  <td className="px-2 py-2 font-medium text-slate-800">{row.transaction}</td>
                  <td className="px-2 py-2">{row.vendor || "-"}</td>
                  <td className="px-2 py-2">{row.pan || "-"}</td>
                  <td className="px-2 py-2">{row.section}</td>
                  <td className="px-2 py-2">{row.threshold_status}</td>
                  <td className="px-2 py-2">{Number(row.applied_rate || 0).toFixed(4)}</td>
                  <td className="px-2 py-2">{Number(row.computed_amount || 0).toFixed(2)}</td>
                  <td className="px-2 py-2">{Number(row.calculated_tds || 0).toFixed(2)}</td>
                  <td className="px-2 py-2">
                    <div className="flex flex-wrap gap-1">
                      {(row.special_flags || []).map((flag) => (
                        <StatusPill key={flag} label={flag.replace(/_/g, " ")} tone={flag === "missing_pan" ? "rose" : "amber"} />
                      ))}
                    </div>
                  </td>
                  <td className="px-2 py-2">
                    <StatusPill
                      label={row.final_status}
                      tone={row.final_status === "error" ? "rose" : row.final_status === "skipped" ? "amber" : "emerald"}
                    />
                    {!!row.errors?.length && (
                      <div className="mt-1 text-[11px] text-rose-600">{row.errors.join("; ")}</div>
                    )}
                  </td>
                </tr>
              ))}
              {!rows.length ? (
                <tr>
                  <td colSpan={11} className="px-2 py-5 text-center text-slate-500">No transactions found for current filters.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </PageCard>
    </div>
  );
}


