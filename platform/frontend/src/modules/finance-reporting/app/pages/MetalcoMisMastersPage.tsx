// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Database, Download, RefreshCw } from "lucide-react";

import { useCompany } from "../contexts/CompanyContext";
import {
  copyMetalcoCostCentresFromConnectors,
  copyMetalcoLedgersFromConnectors,
  copyMetalcoVoucherTypesFromConnectors,
  getMetalcoCostCentres,
  getMetalcoLedgers,
  getMetalcoVoucherTypes,
} from "../lib/metalcoMisApi";

type MasterTab = "ledgers" | "voucher-types" | "cost-centres";

function fmtNumber(value: any) {
  const n = Number(value || 0);
  if (!Number.isFinite(n)) return "0.00";
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n);
}

export default function MetalcoMisMastersPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const [activeTab, setActiveTab] = useState<MasterTab>("ledgers");
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [voucherTypes, setVoucherTypes] = useState<any[]>([]);
  const [costCentres, setCostCentres] = useState<any[]>([]);

  const loadAllData = useCallback(async () => {
    if (!selectedCompanyId) {
      setLedgers([]);
      setVoucherTypes([]);
      setCostCentres([]);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const [ledgerRows, voucherRows, costCentreRows] = await Promise.all([
        getMetalcoLedgers(selectedCompanyId),
        getMetalcoVoucherTypes(selectedCompanyId),
        getMetalcoCostCentres(selectedCompanyId),
      ]);
      setLedgers(Array.isArray(ledgerRows) ? ledgerRows : []);
      setVoucherTypes(Array.isArray(voucherRows) ? voucherRows : []);
      setCostCentres(Array.isArray(costCentreRows) ? costCentreRows : []);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load Metalco MIS masters."));
      setLedgers([]);
      setVoucherTypes([]);
      setCostCentres([]);
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  async function syncFromConnectors() {
    if (!selectedCompanyId) return;
    setSyncing(true);
    setError("");
    setMessage("");
    try {
      if (activeTab === "ledgers") {
        const res = await copyMetalcoLedgersFromConnectors(selectedCompanyId);
        setMessage(`Copied ${Number(res?.count || 0)} ledger(s) into Metalco MIS.`);
      } else if (activeTab === "voucher-types") {
        const res = await copyMetalcoVoucherTypesFromConnectors(selectedCompanyId);
        setMessage(`Copied ${Number(res?.count || 0)} voucher type(s) into Metalco MIS.`);
      } else {
        const res = await copyMetalcoCostCentresFromConnectors(selectedCompanyId);
        setMessage(`Copied ${Number(res?.count || 0)} cost centre(s) into Metalco MIS.`);
      }
      await loadAllData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to copy data from connectors."));
    } finally {
      setSyncing(false);
    }
  }

  const filteredLedgers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return ledgers;
    return ledgers.filter((row) =>
      [row.name, row.parent, row.primary_group].some((value) => String(value || "").toLowerCase().includes(q))
    );
  }, [ledgers, search]);

  const filteredVoucherTypes = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return voucherTypes;
    return voucherTypes.filter((row) =>
      [row.name, row.parent, row.numbering_method].some((value) => String(value || "").toLowerCase().includes(q))
    );
  }, [voucherTypes, search]);

  const filteredCostCentres = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return costCentres;
    return costCentres.filter((row) =>
      [row.name, row.parent, row.category].some((value) => String(value || "").toLowerCase().includes(q))
    );
  }, [costCentres, search]);

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <Database className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Metalco MIS Masters</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to manage copied master data for Metalco MIS.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5 max-w-[1300px] mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Metalco MIS - Masters</h1>
          <p className="text-xs text-slate-500 mt-1">
            This data is copied from connectors into Metalco MIS tables and used independently.
          </p>
          <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadAllData()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void syncFromConnectors()}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
          >
            <Download className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            Fetch And Copy
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Ledgers</p>
          <p className="text-lg font-bold text-slate-800">{ledgers.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Voucher Types</p>
          <p className="text-lg font-bold text-slate-800">{voucherTypes.length}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-3">
          <p className="text-[11px] text-slate-500">Cost Centres</p>
          <p className="text-lg font-bold text-slate-800">{costCentres.length}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-1.5 inline-flex items-center gap-1">
        <button
          type="button"
          onClick={() => setActiveTab("ledgers")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "ledgers" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Ledgers
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("voucher-types")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "voucher-types" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Voucher Types
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("cost-centres")}
          className={`h-8 px-3 rounded-lg text-xs border ${activeTab === "cost-centres" ? "bg-slate-900 text-white border-slate-900" : "bg-white text-slate-600 border-transparent hover:bg-slate-50"}`}
        >
          Cost Centres
        </button>
      </div>

      {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</div>}
      {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

      <div className="bg-white rounded-xl border border-slate-200">
        <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-800">
            {activeTab === "ledgers" ? "Ledger Master" : activeTab === "voucher-types" ? "Voucher Type Master" : "Cost Centre Master"}
          </h2>
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search..."
            className="h-8 w-72 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
          />
        </div>

        <div className="overflow-x-auto">
          {activeTab === "ledgers" && (
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-3 py-2 font-semibold">Ledger</th>
                  <th className="text-left px-3 py-2 font-semibold">Group</th>
                  <th className="text-left px-3 py-2 font-semibold">Primary Group</th>
                  <th className="text-right px-3 py-2 font-semibold">Opening</th>
                  <th className="text-right px-3 py-2 font-semibold">Closing</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                  </tr>
                )}
                {!loading && filteredLedgers.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-3 py-8 text-center text-slate-400">No ledgers found.</td>
                  </tr>
                )}
                {!loading && filteredLedgers.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2.5 text-slate-700">{row.name}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.parent || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.primary_group || "-"}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.opening_balance)}</td>
                    <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.closing_balance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === "voucher-types" && (
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-3 py-2 font-semibold">Voucher Type</th>
                  <th className="text-left px-3 py-2 font-semibold">Parent</th>
                  <th className="text-left px-3 py-2 font-semibold">Numbering Method</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={4} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                  </tr>
                )}
                {!loading && filteredVoucherTypes.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-8 text-center text-slate-400">No voucher types found.</td>
                  </tr>
                )}
                {!loading && filteredVoucherTypes.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2.5 text-slate-700">{row.name}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.parent || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.numbering_method || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.is_active ? "Active" : "Inactive"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {activeTab === "cost-centres" && (
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200">
                  <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                  <th className="text-left px-3 py-2 font-semibold">Parent</th>
                  <th className="text-left px-3 py-2 font-semibold">Category</th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr>
                    <td colSpan={3} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                  </tr>
                )}
                {!loading && filteredCostCentres.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-3 py-8 text-center text-slate-400">No cost centres found.</td>
                  </tr>
                )}
                {!loading && filteredCostCentres.map((row) => (
                  <tr key={row.id} className="border-b border-slate-100">
                    <td className="px-3 py-2.5 text-slate-700">{row.name}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.parent || "-"}</td>
                    <td className="px-3 py-2.5 text-slate-600">{row.category || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600 inline-flex items-start gap-2">
        <Building2 className="w-4 h-4 mt-0.5 text-slate-500" />
        <p>
          Masters are copied into Metalco MIS. Reports and mappings will use this copied data, not live connector tables.
        </p>
      </div>
    </div>
  );
}
