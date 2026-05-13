// @ts-nocheck
import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Link2, Plus, RefreshCw, X } from "lucide-react";

import api from "../lib/api";
import { useCompany } from "../contexts/CompanyContext";
import {
  createRetailMisCostCentre,
  createRetailMisImportAudit,
  deleteRetailMisLedgerMapping,
  getRetailMisConnectorSnapshot,
  getRetailMisCostCentres,
  getRetailMisDependencyCheck,
  getRetailMisLedgerMappings,
  getRetailMisLedgers,
  getRetailMisMappings,
  getRetailMisMasters,
  getRetailMisStructure,
  replaceRetailMisConnectorSnapshot,
  replaceRetailMisCostCentres,
  upsertRetailMisLedgerMapping,
  upsertRetailMisMapping,
  deleteRetailMisMapping,
} from "../lib/retailMisApi";

type ConnectorCostCentreRow = {
  name: string;
  drAmount: number;
  crAmount: number;
  netAmount: number;
  lineCount: number;
  voucherCount: number;
  fetchedAt: string;
};

type CompareKind = "new" | "mismatch" | "matched" | "excess";

type CompareRow = {
  name: string;
  kind: CompareKind;
  previous: ConnectorCostCentreRow | null;
  current: ConnectorCostCentreRow | null;
};

const ALLOCABLE_VALUE = "__ALLOCABLE__";

function fmtNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function normalizeName(row: any): string {
  return String(row?.cost_centre_name || row?.cost_center_name || row?.costcentre_name || row?.name || "").trim();
}

function toConnectorRows(items: any[], fetchedAt: string): ConnectorCostCentreRow[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const name = normalizeName(item);
      if (!name) return null;
      return {
        name,
        drAmount: Number(item?.dr_amount || 0),
        crAmount: Number(item?.cr_amount || 0),
        netAmount: Number(item?.net_amount || 0),
        lineCount: Number(item?.line_count || 0),
        voucherCount: Number(item?.voucher_count || 0),
        fetchedAt,
      };
    })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function rowEquals(a?: ConnectorCostCentreRow | null, b?: ConnectorCostCentreRow | null): boolean {
  if (!a || !b) return false;
  return (
    a.name === b.name &&
    Number(a.drAmount || 0) === Number(b.drAmount || 0) &&
    Number(a.crAmount || 0) === Number(b.crAmount || 0) &&
    Number(a.netAmount || 0) === Number(b.netAmount || 0) &&
    Number(a.lineCount || 0) === Number(b.lineCount || 0) &&
    Number(a.voucherCount || 0) === Number(b.voucherCount || 0)
  );
}

function buildCompareRows(previousRows: ConnectorCostCentreRow[], currentRows: ConnectorCostCentreRow[]): CompareRow[] {
  const prevMap = new Map(previousRows.map((row) => [row.name, row]));
  const currentMap = new Map(currentRows.map((row) => [row.name, row]));
  const allNames = new Set([...prevMap.keys(), ...currentMap.keys()]);
  const rows: CompareRow[] = [];

  for (const name of allNames) {
    const previous = prevMap.get(name) || null;
    const current = currentMap.get(name) || null;
    let kind: CompareKind;
    if (!previous && current) kind = "new";
    else if (previous && !current) kind = "excess";
    else if (rowEquals(previous, current)) kind = "matched";
    else kind = "mismatch";
    rows.push({ name, kind, previous, current });
  }

  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export default function RetailMisMappingPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();

  const [costCentreRows, setCostCentreRows] = useState<any[]>([]);
  const [masters, setMasters] = useState<any[]>([]);
  const [mappingByCostCentre, setMappingByCostCentre] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "mapped" | "unmapped" | "allocable">("all");
  const [dependency, setDependency] = useState<any>(null);

  const [addCostCentreModalOpen, setAddCostCentreModalOpen] = useState(false);
  const [newCostCentreName, setNewCostCentreName] = useState("");

  const [fetchModalOpen, setFetchModalOpen] = useState(false);
  const [fetchingConnectorData, setFetchingConnectorData] = useState(false);
  const [fetchCompareRows, setFetchCompareRows] = useState<CompareRow[]>([]);
  const [fetchedConnectorRows, setFetchedConnectorRows] = useState<ConnectorCostCentreRow[]>([]);
  const [selectedCompareKinds, setSelectedCompareKinds] = useState<Record<CompareKind, boolean>>({
    new: true,
    mismatch: true,
    matched: false,
    excess: false,
  });
  const [selectedCompareRows, setSelectedCompareRows] = useState<Record<string, boolean>>({});
  const [excessAction, setExcessAction] = useState<"remove" | "keep">("keep");
  const [activeTab, setActiveTab] = useState<"cost-centre" | "ledger" | "other">("cost-centre");

  const [structureRows, setStructureRows] = useState<any[]>([]);
  const [ledgerMappingsByLedger, setLedgerMappingsByLedger] = useState<Record<string, any>>({});
  const [ledgerRows, setLedgerRows] = useState<any[]>([]);
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [ledgerStatusFilter, setLedgerStatusFilter] = useState<"all" | "mapped" | "unmapped">("all");
  const [loadingLedgers, setLoadingLedgers] = useState(false);
  const isAnyModalOpen = addCostCentreModalOpen || fetchModalOpen;

  useEffect(() => {
    if (typeof document === "undefined" || !isAnyModalOpen) return undefined;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isAnyModalOpen]);

  const loadAllData = useCallback(async () => {
    if (!selectedCompanyId) {
      setMasters([]);
      setCostCentreRows([]);
      setMappingByCostCentre({});
      setDependency(null);
      return;
    }

    setLoading(true);
    setError("");
    try {
      const [mastersData, costCentresData, mappingsData, dependencyData, structureData, ledgerMappingsData] = await Promise.all([
        getRetailMisMasters(selectedCompanyId),
        getRetailMisCostCentres(selectedCompanyId),
        getRetailMisMappings(selectedCompanyId),
        getRetailMisDependencyCheck(selectedCompanyId),
        getRetailMisStructure(selectedCompanyId),
        getRetailMisLedgerMappings(selectedCompanyId),
      ]);

      const nextMap: Record<string, any> = {};
      mappingsData.forEach((row: any) => {
        nextMap[row.cost_centre_name] = row;
      });
      const nextLedgerMap: Record<string, any> = {};
      ledgerMappingsData.forEach((row: any) => {
        nextLedgerMap[String(row.ledger_name || "").toLowerCase()] = row;
      });

      setMasters(mastersData);
      setCostCentreRows(costCentresData);
      setMappingByCostCentre(nextMap);
      setDependency(dependencyData || null);
      setStructureRows(Array.isArray(structureData) ? structureData : []);
      setLedgerMappingsByLedger(nextLedgerMap);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load Retail MIS mapping data."));
    } finally {
      setLoading(false);
    }
  }, [selectedCompanyId]);

  useEffect(() => {
    void loadAllData();
  }, [loadAllData]);

  const loadLedgers = useCallback(async () => {
    if (!selectedCompanyId) {
      setLedgerRows([]);
      return;
    }
    setLoadingLedgers(true);
    try {
      const data = await getRetailMisLedgers(selectedCompanyId, ledgerSearch, 1, 800);
      setLedgerRows(Array.isArray(data?.items) ? data.items : []);
    } catch (err: any) {
      setLedgerRows([]);
      setError(String(err?.response?.data?.detail || err?.message || "Failed to load ledgers."));
    } finally {
      setLoadingLedgers(false);
    }
  }, [selectedCompanyId, ledgerSearch]);

  useEffect(() => {
    if (activeTab !== "ledger") return;
    void loadLedgers();
  }, [activeTab, loadLedgers]);

  const identifierOptions = useMemo(
    () =>
      structureRows
        .filter((row: any) => !row.is_calculated)
        .map((row: any) => ({
          identifier: row.identifier,
          label: `${row.identifier} (${row.statement_type === "profit_loss" ? "P&L" : "BS"})`,
          statement_type: row.statement_type,
        })),
    [structureRows]
  );

  const identifierOptionsByStatement = useMemo(() => {
    const pl = identifierOptions.filter((option) => option.statement_type === "profit_loss");
    const bs = identifierOptions.filter((option) => option.statement_type === "balance_sheet");
    return { pl, bs };
  }, [identifierOptions]);

  const ledgerCounts = useMemo(() => {
    let mapped = 0;
    ledgerRows.forEach((row: any) => {
      if (ledgerMappingsByLedger[String(row.name || "").toLowerCase()]) mapped += 1;
    });
    return {
      total: ledgerRows.length,
      mapped,
      unmapped: Math.max(ledgerRows.length - mapped, 0),
    };
  }, [ledgerRows, ledgerMappingsByLedger]);

  const filteredLedgerRows = useMemo(() => {
    if (ledgerStatusFilter === "all") return ledgerRows;
    return ledgerRows.filter((row: any) => {
      const mapped = Boolean(ledgerMappingsByLedger[String(row.name || "").toLowerCase()]);
      return ledgerStatusFilter === "mapped" ? mapped : !mapped;
    });
  }, [ledgerRows, ledgerMappingsByLedger, ledgerStatusFilter]);

  async function setLedgerMapping(ledgerName: string, identifier: string) {
    if (!selectedCompanyId) return;
    try {
      if (!identifier) {
        await deleteRetailMisLedgerMapping(selectedCompanyId, ledgerName);
      } else {
        await upsertRetailMisLedgerMapping(selectedCompanyId, ledgerName, identifier);
      }
      await loadAllData();
      setMessage("Ledger mapping updated.");
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to update ledger mapping."));
    }
  }

  const masterById = useMemo(() => {
    const map = new Map<string, any>();
    masters.forEach((row) => map.set(String(row.id), row));
    return map;
  }, [masters]);

  const rows = useMemo(() => {
    let list = costCentreRows;
    const q = search.trim().toLowerCase();
    if (q) {
      list = list.filter((row) => String(row.name || "").toLowerCase().includes(q));
    }
    if (statusFilter === "mapped") {
      list = list.filter((row) => {
        const mapping = mappingByCostCentre[row.name];
        return mapping?.mode === "master" && mapping?.master_id;
      });
    } else if (statusFilter === "unmapped") {
      list = list.filter((row) => !mappingByCostCentre[row.name]);
    } else if (statusFilter === "allocable") {
      list = list.filter((row) => mappingByCostCentre[row.name]?.mode === "allocable");
    }
    return list;
  }, [costCentreRows, mappingByCostCentre, search, statusFilter]);

  const counts = useMemo(() => {
    let mapped = 0;
    let allocable = 0;
    costCentreRows.forEach((row) => {
      const mapping = mappingByCostCentre[row.name];
      if (!mapping) return;
      if (mapping.mode === "allocable") allocable += 1;
      else if (mapping.mode === "master" && mapping.master_id) mapped += 1;
    });
    const total = costCentreRows.length;
    return { total, mapped, allocable, unmapped: Math.max(total - mapped - allocable, 0) };
  }, [costCentreRows, mappingByCostCentre]);

  const compareCounts = useMemo(() => {
    const out: Record<CompareKind, number> = { new: 0, mismatch: 0, matched: 0, excess: 0 };
    fetchCompareRows.forEach((row) => {
      out[row.kind] += 1;
    });
    return out;
  }, [fetchCompareRows]);

  const selectedRowsList = useMemo(
    () => fetchCompareRows.filter((row) => selectedCompareRows[row.name]),
    [fetchCompareRows, selectedCompareRows]
  );

  const importPreview = useMemo(() => {
    const existingByName = new Map(costCentreRows.map((row) => [String(row.name), row]));
    let importedCount = 0;
    let updatedCount = 0;
    let removedCount = 0;
    let matchedKeptCount = 0;

    for (const row of selectedRowsList) {
      if (row.kind === "new") {
        if (existingByName.has(row.name)) updatedCount += 1;
        else importedCount += 1;
      } else if (row.kind === "mismatch") {
        if (existingByName.has(row.name)) updatedCount += 1;
        else importedCount += 1;
      } else if (row.kind === "matched") {
        matchedKeptCount += 1;
      } else if (row.kind === "excess" && excessAction === "remove") {
        const existing = existingByName.get(row.name);
        if (existing && existing.source_kind === "connector") removedCount += 1;
      }
    }

    return {
      importedCount,
      updatedCount,
      removedCount,
      matchedKeptCount,
      selectedRowsCount: selectedRowsList.length,
    };
  }, [selectedRowsList, costCentreRows, excessAction]);

  async function setMapping(costCentreName: string, selectedValue: string) {
    if (!selectedCompanyId) return;
    try {
      if (!selectedValue) {
        await deleteRetailMisMapping(selectedCompanyId, costCentreName);
      } else if (selectedValue === ALLOCABLE_VALUE) {
        await upsertRetailMisMapping(selectedCompanyId, costCentreName, "allocable", null);
      } else {
        await upsertRetailMisMapping(selectedCompanyId, costCentreName, "master", Number(selectedValue));
      }
      setError("");
      setMessage("Mapping updated.");
      await loadAllData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to update mapping."));
    }
  }

  async function addCostCentre() {
    if (!selectedCompanyId) return;
    const name = newCostCentreName.trim();
    if (!name) return;
    try {
      await createRetailMisCostCentre(selectedCompanyId, {
        name,
        dr_amount: 0,
        cr_amount: 0,
        net_amount: 0,
        line_count: 0,
        voucher_count: 0,
        source_kind: "manual",
      });
      setAddCostCentreModalOpen(false);
      setNewCostCentreName("");
      setError("");
      setMessage("Cost centre added.");
      await loadAllData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to add cost centre."));
    }
  }

  function applyKindSelectionDefaults(rowsInput: CompareRow[], kinds: Record<CompareKind, boolean>) {
    const selected: Record<string, boolean> = {};
    rowsInput.forEach((row) => {
      if (kinds[row.kind]) selected[row.name] = true;
    });
    setSelectedCompareRows(selected);
  }

  function onToggleKind(kind: CompareKind, checked: boolean) {
    setSelectedCompareKinds((prev) => ({ ...prev, [kind]: checked }));
    setSelectedCompareRows((prev) => {
      const next = { ...prev };
      fetchCompareRows.forEach((row) => {
        if (row.kind !== kind) return;
        if (checked) next[row.name] = true;
        else delete next[row.name];
      });
      return next;
    });
  }

  async function fetchConnectorCostCentresForCompare() {
    if (!selectedCompanyId) return;
    setFetchingConnectorData(true);
    setError("");
    setMessage("");
    try {
      const fetchedAt = new Date().toISOString();
      let response;
      try {
        response = await api.get("/cost-centres/summary", { params: { company_id: selectedCompanyId } });
      } catch (firstErr) {
        const periods = await api.get("/financials/periods", { params: { company_id: selectedCompanyId } });
        const firstPeriodId = periods.data?.[0]?.id;
        if (!firstPeriodId) throw firstErr;
        response = await api.get("/cost-centres/summary", {
          params: { company_id: selectedCompanyId, period_id: firstPeriodId },
        });
      }

      const currentRows = toConnectorRows(response?.data?.items || [], fetchedAt);
      const previousRowsRaw = await getRetailMisConnectorSnapshot(selectedCompanyId);
      const previousRows = (previousRowsRaw || []).map((row: any) => ({
        name: row.name,
        drAmount: Number(row.dr_amount || 0),
        crAmount: Number(row.cr_amount || 0),
        netAmount: Number(row.net_amount || 0),
        lineCount: Number(row.line_count || 0),
        voucherCount: Number(row.voucher_count || 0),
        fetchedAt: row.fetched_at || "",
      }));

      const compareRows = buildCompareRows(previousRows, currentRows);
      setFetchedConnectorRows(currentRows);
      setFetchCompareRows(compareRows);
      applyKindSelectionDefaults(compareRows, selectedCompareKinds);
      setFetchModalOpen(true);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to fetch cost centres from connectors."));
    } finally {
      setFetchingConnectorData(false);
    }
  }

  function selectBucket(kind: CompareKind) {
    const next = { ...selectedCompareRows };
    fetchCompareRows.forEach((row) => {
      if (row.kind === kind) next[row.name] = true;
    });
    setSelectedCompareRows(next);
  }

  function unselectBucket(kind: CompareKind) {
    const next = { ...selectedCompareRows };
    fetchCompareRows.forEach((row) => {
      if (row.kind === kind) delete next[row.name];
    });
    setSelectedCompareRows(next);
  }

  async function applyFetchSelection() {
    if (!selectedCompanyId) return;

    const now = new Date().toISOString();
    const nextCostCentreMap = new Map(costCentreRows.map((row) => [row.name, { ...row }]));

    selectedRowsList.forEach((row) => {
      if (row.kind === "excess") {
        if (excessAction !== "remove") return;
        const existing = nextCostCentreMap.get(row.name);
        if (existing && existing.source_kind === "connector") {
          nextCostCentreMap.delete(row.name);
        }
        return;
      }
      if (row.kind === "matched") return;
      if (!row.current) return;
      const existing = nextCostCentreMap.get(row.name);
      nextCostCentreMap.set(row.name, {
        name: row.current.name,
        dr_amount: Number(row.current.drAmount || 0),
        cr_amount: Number(row.current.crAmount || 0),
        net_amount: Number(row.current.netAmount || 0),
        line_count: Number(row.current.lineCount || 0),
        voucher_count: Number(row.current.voucherCount || 0),
        source_kind: "connector",
        created_at: existing?.created_at || now,
        updated_at: now,
      });
    });

    const nextCostCentres = Array.from(nextCostCentreMap.values()).sort((a, b) =>
      String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" })
    );

    try {
      await replaceRetailMisCostCentres(
        selectedCompanyId,
        nextCostCentres.map((row) => ({
          name: row.name,
          dr_amount: Number(row.dr_amount || 0),
          cr_amount: Number(row.cr_amount || 0),
          net_amount: Number(row.net_amount || 0),
          line_count: Number(row.line_count || 0),
          voucher_count: Number(row.voucher_count || 0),
          source_kind: row.source_kind === "manual" ? "manual" : "connector",
        }))
      );

      await replaceRetailMisConnectorSnapshot(
        selectedCompanyId,
        fetchedConnectorRows.map((row) => ({
          name: row.name,
          dr_amount: Number(row.drAmount || 0),
          cr_amount: Number(row.crAmount || 0),
          net_amount: Number(row.netAmount || 0),
          line_count: Number(row.lineCount || 0),
          voucher_count: Number(row.voucherCount || 0),
          fetched_at: row.fetchedAt,
        }))
      );

      const selectedBucketKeys = Object.entries(selectedCompareKinds)
        .filter(([, checked]) => checked)
        .map(([key]) => key);

      await createRetailMisImportAudit({
        company_id: selectedCompanyId,
        fetched_at: fetchedConnectorRows[0]?.fetchedAt || now,
        selected_buckets: selectedBucketKeys,
        excess_action: excessAction,
        imported_count: importPreview.importedCount,
        updated_count: importPreview.updatedCount,
        removed_count: importPreview.removedCount,
        matched_kept_count: importPreview.matchedKeptCount,
        selected_rows_count: importPreview.selectedRowsCount,
        summary: {
          total_compared_rows: fetchCompareRows.length,
          selected_rows: selectedRowsList.map((row) => row.name),
          compare_counts: compareCounts,
        },
      });

      setFetchModalOpen(false);
      setFetchCompareRows([]);
      setFetchedConnectorRows([]);
      setSelectedCompareRows({});
      setMessage(
        `Import complete: Added ${importPreview.importedCount}, Updated ${importPreview.updatedCount}, Removed ${importPreview.removedCount}.`
      );
      setError("");
      await loadAllData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to apply fetched rows."));
    }
  }

  if (!selectedCompanyId) {
    return (
      <div className="h-full min-h-[420px] bg-white rounded-xl border border-slate-200 flex items-center justify-center p-6">
        <div className="text-center max-w-xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-slate-900 text-white flex items-center justify-center mb-4">
            <Link2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-slate-900">Retail MIS Mapping</h1>
          <p className="text-sm text-slate-500 mt-2">Select a company to map Retail MIS cost centres.</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="space-y-5 max-w-[1450px] mx-auto">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-800">Retail MIS - Mapping</h1>
            <p className="text-xs text-slate-500 mt-1">
              Map copied Retail MIS data to masters/identifiers. Connectors data is imported as a copy, never used directly.
            </p>
            <p className="text-[11px] text-slate-400 mt-1">Company: {selectedCompany?.display_name || selectedCompanyId}</p>
          </div>
          <div className="flex items-center gap-2">
            {activeTab === "cost-centre" && (
              <>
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
                  onClick={() => setAddCostCentreModalOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Cost Centre
                </button>
                <button
                  type="button"
                  onClick={() => void fetchConnectorCostCentresForCompare()}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
                >
                  <Download className={`w-3.5 h-3.5 ${fetchingConnectorData ? "animate-spin" : ""}`} />
                  Fetch From Connectors
                </button>
              </>
            )}
            {activeTab === "ledger" && (
              <>
                <button
                  type="button"
                  onClick={() => { void loadAllData(); void loadLedgers(); }}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingLedgers ? "animate-spin" : ""}`} />
                  Refresh Ledgers
                </button>
              </>
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-1.5 inline-flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("cost-centre")}
            className={`h-8 px-3 rounded-lg text-xs border ${
              activeTab === "cost-centre"
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-transparent hover:bg-slate-50"
            }`}
          >
            Cost Centre Mapping
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("ledger")}
            className={`h-8 px-3 rounded-lg text-xs border ${
              activeTab === "ledger"
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-transparent hover:bg-slate-50"
            }`}
          >
            Ledger Mapping
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("other")}
            className={`h-8 px-3 rounded-lg text-xs border ${
              activeTab === "other"
                ? "bg-slate-900 text-white border-slate-900"
                : "bg-white text-slate-600 border-transparent hover:bg-slate-50"
            }`}
          >
            Other
          </button>
        </div>

        {message && <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{message}</div>}
        {error && <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}

        {activeTab === "cost-centre" && (
          <>
            {dependency?.has_blockers && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <p className="font-semibold mb-1">Report dependency warnings</p>
                {Array.isArray(dependency?.warnings) && dependency.warnings.length > 0 ? (
                  dependency.warnings.map((warning: string) => <p key={warning}>- {warning}</p>)
                ) : (
                  <p>- Resolve mapping dependencies before running reports.</p>
                )}
              </div>
            )}

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Total Cost Centres</p>
                <p className="text-lg font-bold text-slate-800">{counts.total}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Mapped to Master</p>
                <p className="text-lg font-bold text-emerald-700">{counts.mapped}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Allocable</p>
                <p className="text-lg font-bold text-amber-700">{counts.allocable}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Unmapped</p>
                <p className="text-lg font-bold text-rose-700">{counts.unmapped}</p>
              </div>
            </div>

            {masters.length === 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                No Retail MIS masters found. Add entries in <span className="font-semibold">Retail MIS - Masters</span> before mapping.
              </div>
            )}

            <div className="bg-white rounded-xl border border-slate-200">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center gap-2 justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Search cost centre..."
                    className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
                  />
                  <select
                    value={statusFilter}
                    onChange={(event) => setStatusFilter(event.target.value as any)}
                    className="h-8 rounded-lg border border-slate-200 px-3 text-xs bg-white"
                  >
                    <option value="all">All</option>
                    <option value="mapped">Mapped</option>
                    <option value="allocable">Allocable</option>
                    <option value="unmapped">Unmapped</option>
                  </select>
                </div>
                <p className="text-[11px] text-slate-500">Rows: {rows.length}</p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                      <th className="text-right px-3 py-2 font-semibold">Dr</th>
                      <th className="text-right px-3 py-2 font-semibold">Cr</th>
                      <th className="text-right px-3 py-2 font-semibold">Net</th>
                      <th className="text-right px-3 py-2 font-semibold">Lines</th>
                      <th className="text-right px-3 py-2 font-semibold">Vouchers</th>
                      <th className="text-left px-3 py-2 font-semibold">Source</th>
                      <th className="text-left px-3 py-2 font-semibold">Map To</th>
                      <th className="text-left px-3 py-2 font-semibold">Mapped Type</th>
                      <th className="text-left px-3 py-2 font-semibold">Category</th>
                      <th className="text-left px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && (
                      <tr>
                        <td colSpan={11} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                      </tr>
                    )}
                    {!loading && rows.length === 0 && (
                      <tr>
                        <td colSpan={11} className="px-3 py-8 text-center text-slate-400">
                          No cost centres available in Retail MIS. Add manually or fetch from connectors.
                        </td>
                      </tr>
                    )}

                    {!loading &&
                      rows.map((row) => {
                        const mapping = mappingByCostCentre[row.name];
                        const selectedMaster = mapping?.master_id ? masterById.get(String(mapping.master_id)) : null;
                        const isAllocable = mapping?.mode === "allocable";
                        const masterMissing = mapping?.mode === "master" && mapping?.master_id && !selectedMaster;
                        const dropdownValue = isAllocable ? ALLOCABLE_VALUE : String(mapping?.master_id || "");

                        return (
                          <tr key={row.name} className="border-b border-slate-100 align-top">
                            <td className="px-3 py-2.5 font-medium text-slate-700">{row.name}</td>
                            <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.dr_amount)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.cr_amount)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-700">{fmtNumber(row.net_amount)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.line_count)}</td>
                            <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(row.voucher_count)}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.source_kind === "manual" ? "Manual" : "Connector"}</td>
                            <td className="px-3 py-2.5 min-w-[280px]">
                              <select
                                value={dropdownValue}
                                onChange={(event) => void setMapping(row.name, event.target.value)}
                                className={`w-full h-8 rounded-lg border px-2.5 bg-white ${
                                  masterMissing ? "border-rose-300 text-rose-700" : "border-slate-200"
                                }`}
                              >
                                <option value="">Unmapped</option>
                                <option value={ALLOCABLE_VALUE}>Allocable Cost Centre</option>
                                {masterMissing && <option value={String(mapping.master_id)}>Missing master (deleted)</option>}
                                {masters.map((master) => (
                                  <option key={master.id} value={String(master.id)}>
                                    {master.store_code} - {master.store_name} ({master.type})
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">
                              {isAllocable ? "Allocable" : selectedMaster?.type || (masterMissing ? "Missing Master" : "-")}
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">{isAllocable ? "-" : selectedMaster?.category || "-"}</td>
                            <td className="px-3 py-2.5">
                              {!mapping && <span className="text-rose-600">Unmapped</span>}
                              {isAllocable && <span className="text-amber-700">Allocable</span>}
                              {mapping?.mode === "master" && selectedMaster && <span className="text-emerald-700">Mapped</span>}
                              {masterMissing && <span className="text-rose-700">Invalid Mapping</span>}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {activeTab === "ledger" && (
          <>
            {identifierOptions.length === 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                No MIS structure identifiers found. Add non-calculated rows in <span className="font-semibold">MIS Structure</span> first.
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Ledgers Loaded</p>
                <p className="text-lg font-bold text-slate-800">{ledgerCounts.total}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Mapped</p>
                <p className="text-lg font-bold text-emerald-700">{ledgerCounts.mapped}</p>
              </div>
              <div className="bg-white rounded-xl border border-slate-200 p-3">
                <p className="text-[11px] text-slate-500">Unmapped</p>
                <p className="text-lg font-bold text-rose-700">{ledgerCounts.unmapped}</p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
              Identifiers available: <span className="font-semibold">P&amp;L {identifierOptionsByStatement.pl.length}</span>,
              {" "}
              <span className="font-semibold">Balance Sheet {identifierOptionsByStatement.bs.length}</span>
            </div>

            <div className="bg-white rounded-xl border border-slate-200">
              <div className="px-4 py-3 border-b border-slate-100 flex flex-wrap items-center gap-2 justify-between">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={ledgerSearch}
                    onChange={(event) => setLedgerSearch(event.target.value)}
                    placeholder="Search ledger..."
                    className="h-8 w-64 max-w-full rounded-lg border border-slate-200 px-3 text-xs"
                  />
                  <select
                    value={ledgerStatusFilter}
                    onChange={(event) => setLedgerStatusFilter(event.target.value as any)}
                    className="h-8 rounded-lg border border-slate-200 px-3 text-xs bg-white"
                  >
                    <option value="all">All</option>
                    <option value="mapped">Mapped</option>
                    <option value="unmapped">Unmapped</option>
                  </select>
                </div>
                <p className="text-[11px] text-slate-500">Rows: {filteredLedgerRows.length}</p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">Ledger</th>
                      <th className="text-left px-3 py-2 font-semibold">Parent</th>
                      <th className="text-left px-3 py-2 font-semibold">Primary Group</th>
                      <th className="text-left px-3 py-2 font-semibold">Revenue</th>
                      <th className="text-left px-3 py-2 font-semibold min-w-[260px]">Mapped Identifier</th>
                      <th className="text-left px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loadingLedgers && (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-slate-400">Loading ledgers...</td>
                      </tr>
                    )}
                    {!loadingLedgers && filteredLedgerRows.length === 0 && (
                      <tr>
                        <td colSpan={6} className="px-3 py-8 text-center text-slate-400">
                          {ledgerRows.length === 0 ? "No ledgers found." : "No ledgers match the selected filter."}
                        </td>
                      </tr>
                    )}
                    {!loadingLedgers &&
                      filteredLedgerRows.map((row: any) => {
                        const key = String(row.name || "").toLowerCase();
                        const existingMapping = ledgerMappingsByLedger[key];
                        const selectedIdentifier = existingMapping?.identifier || "";
                        return (
                          <tr key={row.id || row.name} className="border-b border-slate-100 align-top">
                            <td className="px-3 py-2.5 text-slate-700 font-medium">{row.name || "-"}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.parent || "-"}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.primary_group || "-"}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.is_revenue ? "Yes" : "No"}</td>
                            <td className="px-3 py-2.5">
                              <select
                                value={selectedIdentifier}
                                onChange={(event) => void setLedgerMapping(String(row.name || ""), event.target.value)}
                                className="w-full h-8 rounded-lg border border-slate-200 px-2.5 bg-white"
                                disabled={identifierOptions.length === 0}
                              >
                                <option value="">Unmapped</option>
                                {identifierOptionsByStatement.pl.length > 0 && (
                                  <optgroup label="Profit & Loss">
                                    {identifierOptionsByStatement.pl.map((option) => (
                                      <option key={option.identifier} value={option.identifier}>
                                        {option.identifier}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                                {identifierOptionsByStatement.bs.length > 0 && (
                                  <optgroup label="Balance Sheet">
                                    {identifierOptionsByStatement.bs.map((option) => (
                                      <option key={option.identifier} value={option.identifier}>
                                        {option.identifier}
                                      </option>
                                    ))}
                                  </optgroup>
                                )}
                              </select>
                            </td>
                            <td className="px-3 py-2.5">
                              {selectedIdentifier ? <span className="text-emerald-700">Mapped</span> : <span className="text-rose-700">Unmapped</span>}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}

        {activeTab === "other" && (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white px-4 py-6 text-sm text-slate-500">
            Other mappings can be added here in the next phase (for example, allocator rules and derived reporting keys).
          </div>
        )}
      </div>

      {addCostCentreModalOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[2200] isolate flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-slate-900/45" onClick={() => { setAddCostCentreModalOpen(false); setNewCostCentreName(""); }} />
          <div className="relative w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Add Cost Centre</h2>
              <button type="button" onClick={() => { setAddCostCentreModalOpen(false); setNewCostCentreName(""); }} className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2">
              <label className="text-xs space-y-1 block">
                <span className="text-slate-600">Cost Centre Name</span>
                <input value={newCostCentreName} onChange={(event) => setNewCostCentreName(event.target.value)} className="w-full h-9 rounded-lg border border-slate-200 px-3" placeholder="Enter cost centre name" />
              </label>
            </div>
            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-end gap-2">
              <button type="button" onClick={() => { setAddCostCentreModalOpen(false); setNewCostCentreName(""); }} className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={() => void addCostCentre()} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700">
                <Plus className="w-3.5 h-3.5" />
                Add
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {fetchModalOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[2300] isolate flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-slate-900/45" onClick={() => setFetchModalOpen(false)} />
          <div className="relative w-full max-w-7xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90dvh] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Fetch From Connectors - Compare Snapshot</h2>
              <button type="button" onClick={() => setFetchModalOpen(false)} className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto max-h-[calc(90dvh-132px)]">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <p className="font-semibold mb-1">Import rules</p>
                <p>- New data: add to Retail MIS.</p>
                <p>- Mismatch: update existing Retail MIS data with latest connector values.</p>
                <p>- Matched data: keep unchanged.</p>
                <p>- Excess data: present in Retail MIS earlier snapshot but not in connector now; choose remove or keep.</p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-slate-600">Excess action:</span>
                  <label className="inline-flex items-center gap-1"><input type="radio" name="excessAction" checked={excessAction === "keep"} onChange={() => setExcessAction("keep")} /><span>Keep</span></label>
                  <label className="inline-flex items-center gap-1"><input type="radio" name="excessAction" checked={excessAction === "remove"} onChange={() => setExcessAction("remove")} /><span>Remove</span></label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2">
                {([
                  ["new", "New data"],
                  ["mismatch", "Mismatch"],
                  ["matched", "Matched data"],
                  ["excess", "Excess data"],
                ] as const).map(([kind, label]) => (
                  <div key={kind} className="border border-slate-200 rounded-lg p-2 bg-slate-50 text-xs">
                    <label className="flex items-center gap-2">
                      <input type="checkbox" checked={selectedCompareKinds[kind]} onChange={(event) => onToggleKind(kind, event.target.checked)} />
                      <span>{label} ({compareCounts[kind]})</span>
                    </label>
                    <div className="mt-2 flex gap-2">
                      <button type="button" onClick={() => selectBucket(kind)} className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100">Select</button>
                      <button type="button" onClick={() => unselectBucket(kind)} className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100">Clear</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200 p-3 bg-white text-xs text-slate-700">
                <p className="font-semibold mb-1">Preview changes (selected rows)</p>
                <p>Rows selected: {importPreview.selectedRowsCount}</p>
                <p>Will add: {importPreview.importedCount}</p>
                <p>Will update: {importPreview.updatedCount}</p>
                <p>Will remove: {importPreview.removedCount}</p>
                <p>Matched kept: {importPreview.matchedKeptCount}</p>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">Select</th>
                      <th className="text-left px-3 py-2 font-semibold">Category</th>
                      <th className="text-left px-3 py-2 font-semibold">Cost Centre</th>
                      <th className="text-right px-3 py-2 font-semibold">Before Dr</th>
                      <th className="text-right px-3 py-2 font-semibold">Now Dr</th>
                      <th className="text-right px-3 py-2 font-semibold">Before Cr</th>
                      <th className="text-right px-3 py-2 font-semibold">Now Cr</th>
                      <th className="text-right px-3 py-2 font-semibold">Before Net</th>
                      <th className="text-right px-3 py-2 font-semibold">Now Net</th>
                      <th className="text-right px-3 py-2 font-semibold">Before Lines</th>
                      <th className="text-right px-3 py-2 font-semibold">Now Lines</th>
                      <th className="text-right px-3 py-2 font-semibold">Before Vch</th>
                      <th className="text-right px-3 py-2 font-semibold">Now Vch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fetchCompareRows.length === 0 && (
                      <tr><td colSpan={13} className="px-3 py-8 text-center text-slate-400">No connector data received.</td></tr>
                    )}
                    {fetchCompareRows.map((row) => (
                      <tr key={row.name} className="border-b border-slate-100">
                        <td className="px-3 py-2.5">
                          <input type="checkbox" checked={Boolean(selectedCompareRows[row.name])} onChange={(event) => setSelectedCompareRows((prev) => ({ ...prev, [row.name]: event.target.checked }))} />
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium ${
                            row.kind === "new" ? "bg-emerald-50 text-emerald-700" : row.kind === "mismatch" ? "bg-amber-50 text-amber-700" : row.kind === "matched" ? "bg-blue-50 text-blue-700" : "bg-rose-50 text-rose-700"
                          }`}>{row.kind}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{row.name}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.drAmount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.drAmount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.crAmount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.crAmount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.netAmount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.netAmount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.lineCount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.lineCount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.voucherCount || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.voucherCount || 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2">
              <div className="text-xs text-slate-500">Selected rows: {importPreview.selectedRowsCount}</div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setFetchModalOpen(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">Cancel</button>
                <button type="button" onClick={() => void applyFetchSelection()} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700" disabled={importPreview.selectedRowsCount === 0}>Apply Selected</button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
