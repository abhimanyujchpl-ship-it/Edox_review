// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link2, RefreshCw, Save } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  getMetalcoBranches,
  getMetalcoCostCentreMappings,
  getMetalcoCostCentres,
  getMetalcoLedgerMappings,
  getMetalcoLedgers,
  getMetalcoStructure,
  getMetalcoVoucherTypeMappings,
  getMetalcoVoucherTypes,
  replaceMetalcoCostCentreMappings,
  replaceMetalcoLedgerMappings,
  replaceMetalcoVoucherTypeMappings,
} from "../lib/metalcoMisApi";

type MappingTab = "cost-centre" | "voucher-type" | "ledger";

function normalizeKey(value: any) {
  return String(value || "").trim().toLowerCase();
}

export default function MetalcoMisMappingPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [activeTab, setActiveTab] = useState<MappingTab>("cost-centre");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");

  const [masters, setMasters] = useState<any[]>([]);
  const [identifiers, setIdentifiers] = useState<string[]>([]);
  const [branches, setBranches] = useState<any[]>([]);
  const [draftByName, setDraftByName] = useState<Record<string, string>>({});
  const [selectedRows, setSelectedRows] = useState<Record<string, boolean>>({});
  const [bulkValue, setBulkValue] = useState("");

  const loadData = useCallback(async () => {
    if (!selectedCompanyId) {
      setMasters([]);
      setIdentifiers([]);
      setBranches([]);
      setDraftByName({});
      setSelectedRows({});
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [structureRows, branchRows] = await Promise.all([
        getMetalcoStructure(selectedCompanyId),
        getMetalcoBranches(selectedCompanyId),
      ]);

      const ids = Array.from(
        new Set(
          (Array.isArray(structureRows) ? structureRows : [])
            .filter((row: any) => row?.is_active !== false)
            .map((row: any) => String(row.identifier || "").trim())
            .filter(Boolean)
        )
      ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
      setIdentifiers(ids);
      setBranches(Array.isArray(branchRows) ? branchRows : []);

      let masterRows: any[] = [];
      let mappingRows: any[] = [];
      if (activeTab === "cost-centre") {
        const [rows, mappings] = await Promise.all([
          getMetalcoCostCentres(selectedCompanyId),
          getMetalcoCostCentreMappings(selectedCompanyId),
        ]);
        masterRows = Array.isArray(rows) ? rows : [];
        mappingRows = Array.isArray(mappings) ? mappings : [];
      } else if (activeTab === "voucher-type") {
        const [rows, mappings] = await Promise.all([
          getMetalcoVoucherTypes(selectedCompanyId),
          getMetalcoVoucherTypeMappings(selectedCompanyId),
        ]);
        masterRows = Array.isArray(rows) ? rows : [];
        mappingRows = Array.isArray(mappings) ? mappings : [];
      } else {
        const [rows, mappings] = await Promise.all([
          getMetalcoLedgers(selectedCompanyId),
          getMetalcoLedgerMappings(selectedCompanyId),
        ]);
        masterRows = Array.isArray(rows) ? rows : [];
        mappingRows = Array.isArray(mappings) ? mappings : [];
      }

      masterRows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || ""), undefined, { sensitivity: "base" }));
      setMasters(masterRows);

      const nextDraft: Record<string, string> = {};
      mappingRows.forEach((row: any) => {
        const sourceName =
          row?.cost_centre_name ??
          row?.voucher_type_name ??
          row?.ledger_name ??
          "";
        const key = normalizeKey(sourceName);
        if (!key) return;
        if (activeTab === "voucher-type") {
          const branchId = Number(row?.branch_id || 0);
          nextDraft[key] = branchId > 0 ? String(branchId) : "";
        } else {
          nextDraft[key] = String(row?.identifier || "");
        }
      });
      setDraftByName(nextDraft);
      setSelectedRows({});
      setBulkValue("");
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load mapping data."));
      setMasters([]);
      setIdentifiers([]);
      setBranches([]);
      setDraftByName({});
      setSelectedRows({});
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId, activeTab]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return masters;
    return masters.filter((row) => String(row.name || "").toLowerCase().includes(q));
  }, [masters, search]);

  const mappingOptions = useMemo(() => {
    if (activeTab === "voucher-type") {
      return (branches || [])
        .filter((row: any) => row.is_active !== false)
        .map((row: any) => ({
          value: String(row.id),
          label: `${row.branch_name}${row.is_primary ? " (Primary)" : ""}`,
        }))
        .sort((a: any, b: any) => String(a.label).localeCompare(String(b.label), undefined, { sensitivity: "base" }));
    }
    return identifiers.map((id) => ({ value: id, label: id }));
  }, [activeTab, branches, identifiers]);

  const mappedCount = useMemo(
    () => masters.reduce((acc, row) => acc + (draftByName[normalizeKey(row.name)] ? 1 : 0), 0),
    [masters, draftByName]
  );
  const unmappedCount = Math.max(masters.length - mappedCount, 0);

  const filteredKeys = useMemo(
    () => filteredRows.map((row) => normalizeKey(row.name)).filter(Boolean),
    [filteredRows]
  );
  const selectedCount = useMemo(
    () => filteredKeys.reduce((acc, key) => acc + (selectedRows[key] ? 1 : 0), 0),
    [filteredKeys, selectedRows]
  );
  const allFilteredSelected = filteredKeys.length > 0 && selectedCount === filteredKeys.length;

  function toggleSelectAllFiltered() {
    if (filteredKeys.length === 0) return;
    setSelectedRows((prev) => {
      const next = { ...prev };
      if (allFilteredSelected) {
        filteredKeys.forEach((key) => delete next[key]);
      } else {
        filteredKeys.forEach((key) => {
          next[key] = true;
        });
      }
      return next;
    });
  }

  function applyBulk(keys: string[], value: string) {
    if (!value) {
      setError(activeTab === "voucher-type" ? "Select a branch for bulk mapping." : "Select an identifier for bulk mapping.");
      return;
    }
    if (keys.length === 0) {
      setError("No rows selected for bulk update.");
      return;
    }
    setError("");
    setMessage("");
    setDraftByName((prev) => {
      const next = { ...prev };
      keys.forEach((key) => {
        next[key] = value;
      });
      return next;
    });
    setMessage(`Applied mapping to ${keys.length} row(s).`);
  }

  function clearBulk(keys: string[]) {
    if (keys.length === 0) {
      setError("No rows selected for bulk clear.");
      return;
    }
    setError("");
    setMessage("");
    setDraftByName((prev) => {
      const next = { ...prev };
      keys.forEach((key) => {
        delete next[key];
      });
      return next;
    });
    setMessage(`Cleared mapping for ${keys.length} row(s).`);
  }

  async function saveMappings() {
    if (!selectedCompanyId) return;
    if (activeTab !== "voucher-type" && identifiers.length === 0) {
      setError("No structure identifiers found. Add structure rows before mapping.");
      return;
    }
    if (activeTab === "voucher-type" && mappingOptions.length === 0) {
      setError("No active branches found. Add branches in Companies & Branches first.");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");
    try {
      if (activeTab === "cost-centre") {
        const rows = masters
          .map((row) => ({
            cost_centre_name: String(row.name || "").trim(),
            identifier: String(draftByName[normalizeKey(row.name)] || "").trim(),
          }))
          .filter((row) => row.cost_centre_name && row.identifier);
        await replaceMetalcoCostCentreMappings(selectedCompanyId, rows);
        setMessage(`Saved ${rows.length} mapping(s).`);
      } else if (activeTab === "voucher-type") {
        const rows = masters
          .map((row) => ({
            voucher_type_name: String(row.name || "").trim(),
            branch_id: Number(draftByName[normalizeKey(row.name)] || 0),
          }))
          .filter((row) => row.voucher_type_name && row.branch_id > 0);
        await replaceMetalcoVoucherTypeMappings(selectedCompanyId, rows);
        setMessage(`Saved ${rows.length} mapping(s).`);
      } else {
        const rows = masters
          .map((row) => ({
            ledger_name: String(row.name || "").trim(),
            identifier: String(draftByName[normalizeKey(row.name)] || "").trim(),
          }))
          .filter((row) => row.ledger_name && row.identifier);
        await replaceMetalcoLedgerMappings(selectedCompanyId, rows);
        setMessage(`Saved ${rows.length} mapping(s).`);
      }
      await loadData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to save mappings."));
    } finally {
      setSaving(false);
    }
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <Link2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Metalco MIS Mapping</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to map cost centres, voucher types, and ledgers.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1350px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Metalco MIS - Mapping</h1>
          <p className="text-xs text-slate-500 mt-1">
            Map copied masters to structure identifiers and map voucher types to branches.
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void saveMappings()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
          >
            <Save className={`w-3.5 h-3.5 ${saving ? "animate-spin" : ""}`} />
            Save Mappings
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Total Rows</p>
          <p className="text-lg font-bold text-slate-800">{masters.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Mapped</p>
          <p className="text-lg font-bold text-emerald-700">{mappedCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Unmapped</p>
          <p className="text-lg font-bold text-rose-700">{unmappedCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">{activeTab === "voucher-type" ? "Active Branches" : "Identifiers"}</p>
          <p className="text-lg font-bold text-slate-800">{mappingOptions.length}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-1.5 inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => setActiveTab("cost-centre")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "cost-centre" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Cost Centre Mapping
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("voucher-type")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "voucher-type" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Voucher Type - Branch Mapping
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("ledger")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "ledger" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Ledger Mapping
        </button>
      </div>

      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</div>}
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      <div className="bg-white rounded-xl border border-slate-200 p-3 grid grid-cols-1 md:grid-cols-[1fr_auto_auto_auto_auto] gap-2 items-end">
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">Search Rows</label>
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search rows..."
            className="h-8 w-full rounded-lg border border-slate-200 px-3 text-xs"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-500 mb-1">
            {activeTab === "voucher-type" ? "Bulk Branch" : "Bulk Identifier"}
          </label>
          <select
            value={bulkValue}
            onChange={(e) => setBulkValue(e.target.value)}
            className="h-8 min-w-[260px] rounded-lg border border-slate-200 px-3 text-xs"
          >
            <option value="">Select</option>
            {mappingOptions.map((opt: any) => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </select>
        </div>
        <button
          type="button"
          onClick={() => applyBulk(filteredKeys.filter((key) => Boolean(selectedRows[key])), bulkValue)}
          className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
        >
          Apply To Selected ({selectedCount})
        </button>
        <button
          type="button"
          onClick={() => applyBulk(filteredKeys, bulkValue)}
          className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
        >
          Apply To Filtered ({filteredKeys.length})
        </button>
        <button
          type="button"
          onClick={() => clearBulk(filteredKeys.filter((key) => Boolean(selectedRows[key])))}
          className="h-8 px-3 rounded-lg border border-rose-200 text-xs text-rose-600 hover:bg-rose-50"
        >
          Clear Selected
        </button>
        <button
          type="button"
          onClick={() => clearBulk(filteredKeys)}
          className="h-8 px-3 rounded-lg border border-rose-200 text-xs text-rose-600 hover:bg-rose-50"
        >
          Clear Filtered
        </button>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="text-left px-3 py-2 font-semibold">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={allFilteredSelected} onChange={toggleSelectAllFiltered} />
                  <span>Select</span>
                </label>
              </th>
              <th className="text-left px-3 py-2 font-semibold">Name</th>
              <th className="text-left px-3 py-2 font-semibold">
                {activeTab === "voucher-type" ? "Branch Mapping" : "Identifier Mapping"}
              </th>
            </tr>
          </thead>
          <tbody>
            {loading && (
              <tr>
                <td colSpan={3} className="px-3 py-8 text-center text-slate-400">Loading...</td>
              </tr>
            )}
            {!loading && filteredRows.length === 0 && (
              <tr>
                <td colSpan={3} className="px-3 py-8 text-center text-slate-400">No rows found.</td>
              </tr>
            )}
            {!loading && filteredRows.map((row) => {
              const name = String(row.name || "");
              const key = normalizeKey(name);
              const selected = String(draftByName[key] || "");
              return (
                <tr key={row.id} className="border-b border-slate-100">
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      checked={Boolean(selectedRows[key])}
                      onChange={(e) =>
                        setSelectedRows((prev) => {
                          const next = { ...prev };
                          if (e.target.checked) next[key] = true;
                          else delete next[key];
                          return next;
                        })
                      }
                    />
                  </td>
                  <td className="px-3 py-2.5 text-slate-700">{name || "-"}</td>
                  <td className="px-3 py-2.5">
                    <select
                      value={selected}
                      onChange={(e) => setDraftByName((prev) => ({ ...prev, [key]: e.target.value }))}
                      className="h-8 min-w-[320px] rounded-lg border border-slate-200 px-3 text-xs"
                    >
                      <option value="">Not mapped</option>
                      {mappingOptions.map((opt: any) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
