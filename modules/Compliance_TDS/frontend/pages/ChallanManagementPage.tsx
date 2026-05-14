import { useEffect, useMemo, useState } from "react";
import { EmptyState, PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import { formatInr } from "../lib/currency";

type ChallanRow = {
  challan: string;
  challan_number: string;
  bsr_code: string;
  deposit_date: string;
  amount_paid: number;
  amount_utilized: number;
  balance_amount: number;
  source: string;
  status: string;
  is_duplicate: boolean;
  zero_utilization: boolean;
  excess_utilization: boolean;
};

export default function ChallanManagementPage() {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [rows, setRows] = useState<ChallanRow[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [selectedChallan, setSelectedChallan] = useState("");
  const [mappingRows, setMappingRows] = useState<any[]>([]);
  const [selectedTx, setSelectedTx] = useState<Record<string, boolean>>({});
  const [targetChallan, setTargetChallan] = useState("");

  const [utilized, setUtilized] = useState(false);
  const [partiallyUtilized, setPartiallyUtilized] = useState(false);
  const [unutilized, setUnutilized] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [tracesCreated, setTracesCreated] = useState(false);
  const [manualCreated, setManualCreated] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.challanManagement({
        utilized: utilized || undefined,
        partially_utilized: partiallyUtilized || undefined,
        unutilized: unutilized || undefined,
        duplicate: duplicate || undefined,
        traces_created: tracesCreated || undefined,
        manual_created: manualCreated || undefined,
      });
      setRows(res.rows || []);
      setSummary(res.summary || null);
      if (!selectedChallan && res.rows?.length) {
        setSelectedChallan(res.rows[0].challan);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load challans");
    } finally {
      setLoading(false);
    }
  }

  async function loadMappings(challanKey: string) {
    if (!challanKey) return;
    try {
      const res = await tdsApi.challanMappings(challanKey);
      setMappingRows(res.rows || []);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Failed to load deduction mappings");
      setMappingRows([]);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedChallan) {
      loadMappings(selectedChallan);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedChallan]);

  const duplicateCandidates = useMemo(() => rows.filter((x) => x.is_duplicate && x.challan !== selectedChallan), [rows, selectedChallan]);

  function pickedTransactions() {
    return Object.entries(selectedTx).filter(([, v]) => v).map(([k]) => k);
  }

  async function runAutoTag() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanAutoTag();
      setMessage(`${res.detail}. Tagged ${res.tagged || 0} deduction(s).`);
      await load();
      if (selectedChallan) {
        await loadMappings(selectedChallan);
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Auto tagging failed");
    } finally {
      setBusy(false);
    }
  }

  async function mapManual() {
    const txKeys = pickedTransactions();
    if (!selectedChallan) {
      setError("Select a challan for mapping");
      return;
    }
    if (!txKeys.length) {
      setError("Select at least one deduction record");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanMap(selectedChallan, txKeys, true);
      setMessage(`${res.detail}. Updated ${res.updated || 0} mapping(s).`);
      setSelectedTx({});
      await load();
      await loadMappings(selectedChallan);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Manual mapping failed");
    } finally {
      setBusy(false);
    }
  }

  async function remapSelected() {
    const txKeys = pickedTransactions();
    if (!targetChallan.trim()) {
      setError("Select target challan for remap");
      return;
    }
    if (!txKeys.length) {
      setError("Select at least one deduction record for remap");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanMap(targetChallan.trim(), txKeys, true);
      setMessage(`${res.detail}. Remapped ${res.updated || 0} deduction(s).`);
      setSelectedTx({});
      setTargetChallan("");
      await load();
      await loadMappings(selectedChallan);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Remap failed");
    } finally {
      setBusy(false);
    }
  }

  async function mergeIntoCurrent(duplicateChallan: string) {
    if (!selectedChallan) {
      setError("Select primary challan first");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.challanMerge(selectedChallan, duplicateChallan);
      setMessage(`${res.detail}. Moved mappings: ${res.moved_mappings || 0}`);
      await load();
      await loadMappings(selectedChallan);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Merge failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Challan Management"
        subtitle="Master, mapping, and balance tracking for TDS challans"
        actions={<StatusPill label={loading || busy ? "Processing" : "Ready"} tone={loading || busy ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3"><p className="text-xs text-cyan-700">Total Challan Amount</p><p className="text-lg font-semibold text-cyan-900">{formatInr(summary?.total_challan_amount || 0)}</p></div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3"><p className="text-xs text-emerald-700">Utilized Amount</p><p className="text-lg font-semibold text-emerald-900">{formatInr(summary?.utilized_amount || 0)}</p></div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3"><p className="text-xs text-amber-700">Balance Amount</p><p className="text-lg font-semibold text-amber-900">{formatInr(summary?.balance_amount || 0)}</p></div>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3"><p className="text-xs text-slate-700">Unutilized Challans</p><p className="text-lg font-semibold text-slate-900">{summary?.unutilized_challans || 0}</p></div>
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3"><p className="text-xs text-rose-700">Duplicate Challans</p><p className="text-lg font-semibold text-rose-900">{summary?.duplicate_challans || 0}</p></div>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={utilized} onChange={(e) => setUtilized(e.target.checked)} />Utilized</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={partiallyUtilized} onChange={(e) => setPartiallyUtilized(e.target.checked)} />Partially utilized</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={unutilized} onChange={(e) => setUnutilized(e.target.checked)} />Unutilized</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={duplicate} onChange={(e) => setDuplicate(e.target.checked)} />Duplicate</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={tracesCreated} onChange={(e) => setTracesCreated(e.target.checked)} />TRACES-created</label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"><input type="checkbox" checked={manualCreated} onChange={(e) => setManualCreated(e.target.checked)} />Manually created</label>
        </div>

        <div className="mb-3 flex flex-wrap gap-2">
          <button onClick={load} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50">Apply Filters</button>
          <button disabled={busy} onClick={runAutoTag} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Auto Tag Deductions</button>
        </div>

        {!rows.length ? <EmptyState text={loading ? "Loading challans..." : "No challans available for selected filters."} /> : (
          <div className="overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-left text-slate-500">
                  <th className="px-2 py-2">Pick</th><th className="px-2 py-2">Challan Number</th><th className="px-2 py-2">BSR</th><th className="px-2 py-2">Deposit Date</th>
                  <th className="px-2 py-2">Amount Paid</th><th className="px-2 py-2">Utilized</th><th className="px-2 py-2">Balance</th><th className="px-2 py-2">Source</th><th className="px-2 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.challan} className={`border-t border-slate-100 transition-all duration-200 hover:bg-slate-50 ${row.excess_utilization ? "bg-rose-50" : row.zero_utilization ? "bg-amber-50" : ""}`}>
                    <td className="px-2 py-2"><input type="radio" checked={selectedChallan === row.challan} onChange={() => setSelectedChallan(row.challan)} /></td>
                    <td className="px-2 py-2 font-medium">{row.challan_number}</td>
                    <td className="px-2 py-2">{row.bsr_code || "-"}</td>
                    <td className="px-2 py-2">{row.deposit_date || "-"}</td>
                    <td className="px-2 py-2">{formatInr(row.amount_paid)}</td>
                    <td className="px-2 py-2">{formatInr(row.amount_utilized)}</td>
                    <td className="px-2 py-2">{formatInr(row.balance_amount)}</td>
                    <td className="px-2 py-2">{row.source}</td>
                    <td className="px-2 py-2"><StatusPill label={row.status.replace(/_/g, " ")} tone={row.is_duplicate || row.excess_utilization ? "rose" : row.zero_utilization ? "amber" : "emerald"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </PageCard>

      <PageCard title="Deduction Mapping View" subtitle="View, tag, map, and remap deductions against selected challan">
        {!selectedChallan ? <EmptyState text="Select a challan from the table to view mapping details." /> : (
          <>
            {!!duplicateCandidates.length && (
              <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                Duplicate warning: {duplicateCandidates.length} potential duplicate challan(s) found.
                <div className="mt-2 flex flex-wrap gap-2">
                  {duplicateCandidates.map((x) => (
                    <button key={x.challan} onClick={() => mergeIntoCurrent(x.challan)} className="rounded-lg border border-rose-300 bg-white px-2 py-1 text-xs text-rose-700 hover:bg-rose-100">
                      Merge {x.challan} into {selectedChallan}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="mb-3 flex flex-wrap gap-2">
              <button disabled={busy} onClick={mapManual} className="rounded-lg bg-cyan-700 px-3 py-2 text-xs text-white hover:bg-cyan-600 disabled:opacity-60">Manual Map Selected</button>
              <select value={targetChallan} onChange={(e) => setTargetChallan(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                <option value="">Select challan for remap</option>
                {rows.map((x) => <option key={x.challan} value={x.challan}>{x.challan}</option>)}
              </select>
              <button disabled={busy} onClick={remapSelected} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs hover:bg-slate-50 disabled:opacity-60">Remap Selected</button>
            </div>

            <div className="overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-left text-slate-500">
                    <th className="px-2 py-2">Select</th><th className="px-2 py-2">Transaction</th><th className="px-2 py-2">Amount</th><th className="px-2 py-2">Vendor</th><th className="px-2 py-2">Section</th><th className="px-2 py-2">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {mappingRows.map((row) => (
                    <tr key={row.transaction_key} className="border-t border-slate-100">
                      <td className="px-2 py-2"><input type="checkbox" checked={!!selectedTx[row.transaction_key]} onChange={(e) => setSelectedTx((prev) => ({ ...prev, [row.transaction_key]: e.target.checked }))} /></td>
                      <td className="px-2 py-2">{row.transaction_key}</td><td className="px-2 py-2">{formatInr(row.amount)}</td><td className="px-2 py-2">{row.vendor || "-"}</td><td className="px-2 py-2">{row.section || "-"}</td><td className="px-2 py-2">{row.source || "-"}</td>
                    </tr>
                  ))}
                  {!mappingRows.length ? <tr><td colSpan={6} className="px-2 py-5 text-center text-slate-500">No deduction mappings found for this challan.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </>
        )}
      </PageCard>
    </div>
  );
}


