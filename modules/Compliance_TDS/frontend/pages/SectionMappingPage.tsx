import { useEffect, useMemo, useState } from "react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type MappingRow = {
  transaction_key: string;
  expense_category: string;
  vendor: string;
  pan: string;
  suggested_section: string;
  applicable_sections: string[];
  selected_section: string;
  mapping_status: string;
  override_status: string;
  is_unmapped: boolean;
  is_multi_section: boolean;
  is_override: boolean;
};

type MappingResponse = {
  count: number;
  rows: MappingRow[];
  summary: {
    mapped_transactions: number;
    unmapped_transactions: number;
    manual_overrides: number;
    multi_section_cases: number;
  };
  validation_errors: Array<{ transaction_key: string; error_code: string; message: string }>;
};

export default function SectionMappingPage() {
  const [data, setData] = useState<MappingResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [inlineSection, setInlineSection] = useState<Record<string, string>>({});
  const [bulkSection, setBulkSection] = useState("");

  const [unmappedOnly, setUnmappedOnly] = useState(false);
  const [multiOnly, setMultiOnly] = useState(false);
  const [overriddenOnly, setOverriddenOnly] = useState(false);
  const [vendor, setVendor] = useState("");
  const [pan, setPan] = useState("");
  const [section, setSection] = useState("");

  async function loadRows() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.sectionMappingTransactions({
        unmapped_only: unmappedOnly || undefined,
        multi_only: multiOnly || undefined,
        overridden_only: overriddenOnly || undefined,
        vendor: vendor || undefined,
        pan: pan || undefined,
        section: section || undefined,
      });
      setData(res);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load section mapping transactions");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const validationByTx = useMemo(() => {
    const map: Record<string, string[]> = {};
    for (const row of data?.validation_errors || []) {
      if (!map[row.transaction_key]) {
        map[row.transaction_key] = [];
      }
      map[row.transaction_key].push(row.message);
    }
    return map;
  }, [data]);

  function selectedKeys() {
    return Object.entries(selected).filter(([, checked]) => checked).map(([key]) => key);
  }

  function toggleAll(checked: boolean) {
    const next: Record<string, boolean> = {};
    if (checked) {
      for (const row of data?.rows || []) {
        next[row.transaction_key] = true;
      }
    }
    setSelected(next);
  }

  async function autoApply() {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.autoApplySectionMapping();
      setMessage(`${res.detail}. Auto-mapped: ${res.auto_mapped || 0}, Multi-section: ${res.multi_section_cases || 0}`);
      await loadRows();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Auto mapping failed");
    } finally {
      setBusy(false);
    }
  }

  async function assignSingle(transactionKey: string) {
    const value = (inlineSection[transactionKey] || "").trim();
    if (!value) {
      setError("Select a section before saving manual override");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.sectionOverride(transactionKey, value);
      setMessage(res?.detail || "Manual override saved");
      await loadRows();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Manual override failed");
    } finally {
      setBusy(false);
    }
  }

  async function bulkAssign() {
    const keys = selectedKeys();
    if (!keys.length) {
      setError("Select at least one transaction for bulk assignment");
      return;
    }
    if (!bulkSection.trim()) {
      setError("Select a section for bulk assignment");
      return;
    }
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await tdsApi.bulkAssignSection(keys, bulkSection);
      setMessage(`${res.detail}. Updated: ${res.updated || 0}`);
      setSelected({});
      await loadRows();
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Bulk assignment failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Section Mapping & Rule Application"
        subtitle="Map expense categories to TDS sections, resolve multi-section cases, and track transaction-level overrides"
        actions={<StatusPill label={loading || busy ? "Processing" : "Ready"} tone={loading || busy ? "amber" : "emerald"} />}
      >
        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        {!!data?.validation_errors?.length && (
          <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
            Validation before save: {data.validation_errors.length} section tagging issue(s) detected.
          </div>
        )}

        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 transition-all duration-300">
            <p className="text-xs text-emerald-700">Mapped Transactions</p>
            <p className="text-lg font-semibold text-emerald-900">{data?.summary?.mapped_transactions || 0}</p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 transition-all duration-300">
            <p className="text-xs text-rose-700">Unmapped Transactions</p>
            <p className="text-lg font-semibold text-rose-900">{data?.summary?.unmapped_transactions || 0}</p>
          </div>
          <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3 transition-all duration-300">
            <p className="text-xs text-cyan-700">Manual Overrides</p>
            <p className="text-lg font-semibold text-cyan-900">{data?.summary?.manual_overrides || 0}</p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 transition-all duration-300">
            <p className="text-xs text-amber-700">Multi-Section Cases</p>
            <p className="text-lg font-semibold text-amber-900">{data?.summary?.multi_section_cases || 0}</p>
          </div>
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">
            <input type="checkbox" checked={unmappedOnly} onChange={(e) => setUnmappedOnly(e.target.checked)} />
            Unmapped only
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">
            <input type="checkbox" checked={multiOnly} onChange={(e) => setMultiOnly(e.target.checked)} />
            Multiple-section cases
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">
            <input type="checkbox" checked={overriddenOnly} onChange={(e) => setOverriddenOnly(e.target.checked)} />
            Manual overrides
          </label>
          <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Vendor" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={pan} onChange={(e) => setPan(e.target.value)} placeholder="PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <input value={section} onChange={(e) => setSection(e.target.value)} placeholder="Section" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
        </div>

        <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-6">
          <button onClick={loadRows} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Apply Filters</button>
          <button disabled={busy} onClick={autoApply} className="rounded-lg bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Run Auto Mapping</button>
          <input
            value={bulkSection}
            onChange={(e) => setBulkSection(e.target.value)}
            placeholder="Bulk section (e.g. 194C)"
            className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
          />
          <button disabled={busy} onClick={bulkAssign} className="rounded-lg bg-cyan-700 px-3 py-2 text-xs text-white hover:bg-cyan-600 disabled:opacity-60">Bulk Assign Selected</button>
          <button onClick={() => toggleAll(true)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Select All</button>
          <button onClick={() => toggleAll(false)} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Clear Selection</button>
        </div>

        <div className="overflow-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-xs">
            <thead>
              <tr className="bg-slate-50 text-left text-slate-500">
                <th className="px-2 py-2">Select</th>
                <th className="px-2 py-2">Transaction</th>
                <th className="px-2 py-2">Expense Category</th>
                <th className="px-2 py-2">Suggested Section</th>
                <th className="px-2 py-2">Selected Section</th>
                <th className="px-2 py-2">Mapping Status</th>
                <th className="px-2 py-2">Override Status</th>
                <th className="px-2 py-2">Vendor</th>
                <th className="px-2 py-2">PAN</th>
                <th className="px-2 py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {(data?.rows || []).map((row) => {
                const tags = validationByTx[row.transaction_key] || [];
                const currentValue = inlineSection[row.transaction_key] || row.selected_section || "";
                const applicableSections = Array.isArray(row.applicable_sections) ? row.applicable_sections : [];
                const canPickFromRules = applicableSections.length > 0;
                const options = canPickFromRules ? applicableSections : [currentValue || ""].filter(Boolean);
                return (
                  <tr key={row.transaction_key} className={`border-t border-slate-100 transition-all duration-200 hover:bg-slate-50 ${row.is_unmapped ? "bg-rose-50/50" : ""}`}>
                    <td className="px-2 py-2">
                      <input
                        type="checkbox"
                        checked={!!selected[row.transaction_key]}
                        onChange={(e) => setSelected((prev) => ({ ...prev, [row.transaction_key]: e.target.checked }))}
                      />
                    </td>
                    <td className="px-2 py-2 font-medium text-slate-800">{row.transaction_key}</td>
                    <td className="px-2 py-2">{row.expense_category}</td>
                    <td className="px-2 py-2">{row.suggested_section || "-"}</td>
                    <td className="px-2 py-2">
                      <select
                        value={currentValue}
                        onChange={(e) => setInlineSection((prev) => ({ ...prev, [row.transaction_key]: e.target.value }))}
                        className={`w-[120px] rounded-lg border px-2 py-1 text-xs ${row.is_unmapped ? "border-rose-300 bg-rose-50" : "border-slate-300"}`}
                      >
                        <option value="">Select</option>
                        {options.map((sec) => (
                          <option key={sec} value={sec}>
                            {sec}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-2 py-2">
                      <StatusPill
                        label={String(row.mapping_status || (row.is_unmapped ? "unmapped" : row.is_multi_section ? "multi_section" : "mapped")).replace(/_/g, " ")}
                        tone={row.is_unmapped ? "rose" : row.is_multi_section ? "amber" : "emerald"}
                      />
                    </td>
                    <td className="px-2 py-2">
                      <StatusPill label={String(row.override_status || (row.is_override ? "manual_override" : "system")).replace(/_/g, " ")} tone={row.is_override ? "amber" : "slate"} />
                    </td>
                    <td className="px-2 py-2">{row.vendor || "-"}</td>
                    <td className="px-2 py-2">{row.pan || "-"}</td>
                    <td className="px-2 py-2">
                      <button
                        disabled={busy}
                        onClick={() => assignSingle(row.transaction_key)}
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Save Override
                      </button>
                      {!!tags.length && <div className="mt-1 text-[11px] text-rose-700">{tags.join("; ")}</div>}
                    </td>
                  </tr>
                );
              })}
              {!data?.rows?.length ? (
                <tr>
                  <td colSpan={10} className="px-2 py-5 text-center text-slate-500">No transactions found for current filters.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </PageCard>
    </div>
  );
}


