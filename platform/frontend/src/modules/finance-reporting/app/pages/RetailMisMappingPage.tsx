import { useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { Download, Link2, Plus, RefreshCw, X } from "lucide-react";

import api from "../lib/api";
import { useCompany } from "../contexts/CompanyContext";
import { useFinancialBasisContext } from "../lib/financialBasis";
import {
  createRetailMisCostCentre,
  createRetailMisImportAudit,
  deleteRetailMisLedgerMapping,
  getRetailMisConnectorLedgers,
  getRetailMisConnectorSnapshot,
  getRetailMisCostCentres,
  getRetailMisDependencyCheck,
  getRetailMisLedgerConnectorSnapshot,
  getRetailMisLedgerMappings,
  getRetailMisLedgers,
  getRetailMisMappings,
  getRetailMisMasters,
  getRetailMisStructure,
  replaceRetailMisConnectorSnapshot,
  replaceRetailMisCostCentres,
  replaceRetailMisLedgerConnectorSnapshot,
  replaceRetailMisLedgers,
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

type ConnectorLedgerRow = {
  name: string;
  parent: string;
  primaryGroup: string;
  isRevenue: boolean;
  openingBalance: number;
  closingBalance: number;
  fetchedAt: string;
};

type LedgerCompareRow = {
  name: string;
  kind: CompareKind;
  previous: ConnectorLedgerRow | null;
  current: ConnectorLedgerRow | null;
};

const ALLOCABLE_VALUE = "__ALLOCABLE__";
const LEDGER_FETCH_GROUPS = ["Indirect Expenses", "Direct Expenses", "Other Income", "Sales", "Sales Accounts"] as const;

function isPresent<T>(value: T | null | undefined): value is T {
  return value != null;
}

function fmtNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(value || 0));
}

function normalizeName(row: any): string {
  return String(row?.cost_centre_name || row?.cost_center_name || row?.costcentre_name || row?.name || "").trim();
}

function mappingToDropdownValue(mapping: any): string {
  if (!mapping) return "";
  if (mapping.mode === "allocable") return ALLOCABLE_VALUE;
  if (mapping.mode === "master" && mapping.master_id) return String(mapping.master_id);
  return "";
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
    .filter(isPresent)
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

function toConnectorLedgerRows(items: any[], fetchedAt: string): ConnectorLedgerRow[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const name = String(item?.name || "").trim();
      if (!name) return null;
      return {
        name,
        parent: String(item?.parent || "").trim(),
        primaryGroup: String(item?.primary_group || "").trim(),
        isRevenue: Boolean(item?.is_revenue),
        openingBalance: Number(item?.opening_balance || 0),
        closingBalance: Number(item?.closing_balance || 0),
        fetchedAt,
      };
    })
    .filter(isPresent)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function ledgerRowEquals(a?: ConnectorLedgerRow | null, b?: ConnectorLedgerRow | null): boolean {
  if (!a || !b) return false;
  return (
    a.name === b.name &&
    a.parent === b.parent &&
    a.primaryGroup === b.primaryGroup &&
    Boolean(a.isRevenue) === Boolean(b.isRevenue) &&
    Number(a.openingBalance || 0) === Number(b.openingBalance || 0) &&
    Number(a.closingBalance || 0) === Number(b.closingBalance || 0)
  );
}

function buildLedgerCompareRows(previousRows: ConnectorLedgerRow[], currentRows: ConnectorLedgerRow[]): LedgerCompareRow[] {
  const prevMap = new Map(previousRows.map((row) => [row.name, row]));
  const currentMap = new Map(currentRows.map((row) => [row.name, row]));
  const allNames = new Set([...prevMap.keys(), ...currentMap.keys()]);
  const rows: LedgerCompareRow[] = [];

  for (const name of allNames) {
    const previous = prevMap.get(name) || null;
    const current = currentMap.get(name) || null;
    let kind: CompareKind;
    if (!previous && current) kind = "new";
    else if (previous && !current) kind = "excess";
    else if (ledgerRowEquals(previous, current)) kind = "matched";
    else kind = "mismatch";
    rows.push({ name, kind, previous, current });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

function isAllowedLedgerGroup(primaryGroup: any, parentGroup?: any): boolean {
  const value = String(primaryGroup || parentGroup || "").trim().toLowerCase();
  return LEDGER_FETCH_GROUPS.some((group) => group.toLowerCase() === value);
}

export default function RetailMisMappingPage() {
  const { selectedCompanyId, selectedCompany } = useCompany();
  const { financialBasis } = useFinancialBasisContext();

  const [costCentreRows, setCostCentreRows] = useState<any[]>([]);
  const [masters, setMasters] = useState<any[]>([]);
  const [mappingByCostCentre, setMappingByCostCentre] = useState<Record<string, any>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "mapped" | "unmapped" | "allocable">("all");
  const [dependency, setDependency] = useState<any>(null);
  const [draftMappingByCostCentre, setDraftMappingByCostCentre] = useState<Record<string, string>>({});
  const [selectedCostCentres, setSelectedCostCentres] = useState<Record<string, boolean>>({});
  const [bulkMapToValue, setBulkMapToValue] = useState("");
  const [savingCostCentreMappings, setSavingCostCentreMappings] = useState(false);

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
  const [draftLedgerMappingByLedger, setDraftLedgerMappingByLedger] = useState<Record<string, string>>({});
  const [selectedLedgers, setSelectedLedgers] = useState<Record<string, boolean>>({});
  const [bulkLedgerIdentifier, setBulkLedgerIdentifier] = useState("");
  const [savingLedgerMappings, setSavingLedgerMappings] = useState(false);
  const [loadingLedgers, setLoadingLedgers] = useState(false);
  const [fetchLedgerModalOpen, setFetchLedgerModalOpen] = useState(false);
  const [fetchingConnectorLedgers, setFetchingConnectorLedgers] = useState(false);
  const [fetchLedgerCompareRows, setFetchLedgerCompareRows] = useState<LedgerCompareRow[]>([]);
  const [fetchedConnectorLedgerRows, setFetchedConnectorLedgerRows] = useState<ConnectorLedgerRow[]>([]);
  const [selectedLedgerCompareKinds, setSelectedLedgerCompareKinds] = useState<Record<CompareKind, boolean>>({
    new: true,
    mismatch: true,
    matched: false,
    excess: false,
  });
  const [selectedLedgerCompareRows, setSelectedLedgerCompareRows] = useState<Record<string, boolean>>({});
  const [ledgerExcessAction, setLedgerExcessAction] = useState<"remove" | "keep">("keep");
  const isAnyModalOpen = addCostCentreModalOpen || fetchModalOpen || fetchLedgerModalOpen;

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
      setStructureRows([]);
      setLedgerMappingsByLedger({});
      setLedgerRows([]);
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
      const data = await getRetailMisLedgers(selectedCompanyId, ledgerSearch, 1, 800, [...LEDGER_FETCH_GROUPS]);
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

  useEffect(() => {
    const nextDraft: Record<string, string> = {};
    const validNames = new Set<string>();
    costCentreRows.forEach((row: any) => {
      const name = String(row?.name || "");
      if (!name) return;
      validNames.add(name);
      nextDraft[name] = mappingToDropdownValue(mappingByCostCentre[name]);
    });
    setDraftMappingByCostCentre(nextDraft);
    setSelectedCostCentres((prev) => {
      const next: Record<string, boolean> = {};
      Object.entries(prev).forEach(([name, checked]) => {
        if (checked && validNames.has(name)) next[name] = true;
      });
      return next;
    });
  }, [costCentreRows, mappingByCostCentre]);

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
  useEffect(() => {
    const nextDraft: Record<string, string> = {};
    const validNames = new Set<string>();
    ledgerRows.forEach((row: any) => {
      const name = String(row?.name || "");
      if (!name) return;
      validNames.add(name);
      const key = name.toLowerCase();
      nextDraft[name] = String(ledgerMappingsByLedger[key]?.identifier || "");
    });
    setDraftLedgerMappingByLedger(nextDraft);
    setSelectedLedgers((prev) => {
      const next: Record<string, boolean> = {};
      Object.entries(prev).forEach(([name, checked]) => {
        if (checked && validNames.has(name)) next[name] = true;
      });
      return next;
    });
  }, [ledgerRows, ledgerMappingsByLedger]);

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

  const ledgerCompareCounts = useMemo(() => {
    const out: Record<CompareKind, number> = { new: 0, mismatch: 0, matched: 0, excess: 0 };
    fetchLedgerCompareRows.forEach((row) => {
      out[row.kind] += 1;
    });
    return out;
  }, [fetchLedgerCompareRows]);

  const selectedLedgerRowsList = useMemo(
    () => fetchLedgerCompareRows.filter((row) => selectedLedgerCompareRows[row.name]),
    [fetchLedgerCompareRows, selectedLedgerCompareRows]
  );

  const ledgerImportPreview = useMemo(() => {
    const existingByName = new Map(ledgerRows.map((row) => [String(row.name), row]));
    let importedCount = 0;
    let updatedCount = 0;
    let removedCount = 0;
    let matchedKeptCount = 0;

    for (const row of selectedLedgerRowsList) {
      if (row.kind === "new") {
        if (existingByName.has(row.name)) updatedCount += 1;
        else importedCount += 1;
      } else if (row.kind === "mismatch") {
        if (existingByName.has(row.name)) updatedCount += 1;
        else importedCount += 1;
      } else if (row.kind === "matched") {
        matchedKeptCount += 1;
      } else if (row.kind === "excess" && ledgerExcessAction === "remove") {
        const existing = existingByName.get(row.name);
        if (existing && (existing.source_kind || "connector") === "connector") removedCount += 1;
      }
    }

    return {
      importedCount,
      updatedCount,
      removedCount,
      matchedKeptCount,
      selectedRowsCount: selectedLedgerRowsList.length,
    };
  }, [selectedLedgerRowsList, ledgerRows, ledgerExcessAction]);

  const selectedCostCentreNames = useMemo(
    () => rows.filter((row) => Boolean(selectedCostCentres[row.name])).map((row) => String(row.name)),
    [rows, selectedCostCentres]
  );
  const allVisibleSelected = rows.length > 0 && rows.every((row) => Boolean(selectedCostCentres[row.name]));

  function setDraftMapping(costCentreName: string, selectedValue: string) {
    setDraftMappingByCostCentre((prev) => ({ ...prev, [costCentreName]: selectedValue }));
    setSelectedCostCentres((prev) => ({ ...prev, [costCentreName]: true }));
  }

  function toggleSelectAllVisible(checked: boolean) {
    setSelectedCostCentres((prev) => {
      const next = { ...prev };
      rows.forEach((row) => {
        const name = String(row.name || "");
        if (!name) return;
        if (checked) next[name] = true;
        else delete next[name];
      });
      return next;
    });
  }

  function applyBulkMappingToSelected() {
    if (!selectedCostCentreNames.length) {
      setError("Select at least one cost centre row.");
      return;
    }
    setDraftMappingByCostCentre((prev) => {
      const next = { ...prev };
      selectedCostCentreNames.forEach((name) => {
        next[name] = bulkMapToValue;
      });
      return next;
    });
    setError("");
    setMessage(`Applied bulk selection to ${selectedCostCentreNames.length} row(s). Click Save Selected to persist.`);
  }

  async function saveSelectedMappings() {
    if (!selectedCompanyId) return;
    if (!selectedCostCentreNames.length) {
      setError("Select at least one cost centre row.");
      return;
    }

    const changes = selectedCostCentreNames
      .map((name) => {
        const currentValue = mappingToDropdownValue(mappingByCostCentre[name]);
        const nextValue = draftMappingByCostCentre[name] ?? "";
        if (currentValue === nextValue) return null;
        return { name, nextValue };
      })
      .filter(isPresent);

    if (changes.length === 0) {
      setError("");
      setMessage("No mapping changes found for selected rows.");
      return;
    }

    setSavingCostCentreMappings(true);
    setError("");
    try {
      for (const change of changes) {
        if (!change.nextValue) {
          await deleteRetailMisMapping(selectedCompanyId, change.name);
        } else if (change.nextValue === ALLOCABLE_VALUE) {
          await upsertRetailMisMapping(selectedCompanyId, change.name, "allocable", null);
        } else {
          await upsertRetailMisMapping(selectedCompanyId, change.name, "master", Number(change.nextValue));
        }
      }
      setSelectedCostCentres((prev) => {
        const next = { ...prev };
        selectedCostCentreNames.forEach((name) => delete next[name]);
        return next;
      });
      setMessage(`Saved ${changes.length} mapping(s).`);
      await loadAllData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to update mapping."));
    } finally {
      setSavingCostCentreMappings(false);
    }
  }

  const selectedLedgerNames = useMemo(
    () => ledgerRows.filter((row: any) => Boolean(selectedLedgers[String(row?.name || "")])).map((row: any) => String(row.name)),
    [ledgerRows, selectedLedgers]
  );
  const allVisibleLedgersSelected =
    filteredLedgerRows.length > 0 &&
    filteredLedgerRows.every((row: any) => Boolean(selectedLedgers[String(row?.name || "")]));

  function setDraftLedgerMapping(ledgerName: string, identifier: string) {
    setDraftLedgerMappingByLedger((prev) => ({ ...prev, [ledgerName]: identifier }));
    setSelectedLedgers((prev) => ({ ...prev, [ledgerName]: true }));
  }

  function toggleSelectAllVisibleLedgers(checked: boolean) {
    setSelectedLedgers((prev) => {
      const next = { ...prev };
      filteredLedgerRows.forEach((row: any) => {
        const name = String(row?.name || "");
        if (!name) return;
        if (checked) next[name] = true;
        else delete next[name];
      });
      return next;
    });
  }

  function applyBulkLedgerMappingToSelected() {
    if (!selectedLedgerNames.length) {
      setError("Select at least one ledger row.");
      return;
    }
    setDraftLedgerMappingByLedger((prev) => {
      const next = { ...prev };
      selectedLedgerNames.forEach((name) => {
        next[name] = bulkLedgerIdentifier;
      });
      return next;
    });
    setError("");
    setMessage(`Applied bulk identifier to ${selectedLedgerNames.length} ledger row(s). Click Save Selected to persist.`);
  }

  async function saveSelectedLedgerMappings() {
    if (!selectedCompanyId) return;
    if (!selectedLedgerNames.length) {
      setError("Select at least one ledger row.");
      return;
    }

    const changes = selectedLedgerNames
      .map((name) => {
        const key = name.toLowerCase();
        const currentValue = String(ledgerMappingsByLedger[key]?.identifier || "");
        const nextValue = String(draftLedgerMappingByLedger[name] ?? "");
        if (currentValue === nextValue) return null;
        return { name, nextValue };
      })
      .filter(isPresent);

    if (changes.length === 0) {
      setError("");
      setMessage("No ledger mapping changes found for selected rows.");
      return;
    }

    setSavingLedgerMappings(true);
    setError("");
    try {
      for (const change of changes) {
        if (!change.nextValue) {
          await deleteRetailMisLedgerMapping(selectedCompanyId, change.name);
        } else {
          await upsertRetailMisLedgerMapping(selectedCompanyId, change.name, change.nextValue);
        }
      }
      setSelectedLedgers((prev) => {
        const next = { ...prev };
        selectedLedgerNames.forEach((name) => delete next[name]);
        return next;
      });
      setMessage(`Saved ${changes.length} ledger mapping(s).`);
      await loadAllData();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to update ledger mappings."));
    } finally {
      setSavingLedgerMappings(false);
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

  function applyLedgerKindSelectionDefaults(rowsInput: LedgerCompareRow[], kinds: Record<CompareKind, boolean>) {
    const selected: Record<string, boolean> = {};
    rowsInput.forEach((row) => {
      if (kinds[row.kind]) selected[row.name] = true;
    });
    setSelectedLedgerCompareRows(selected);
  }

  function onToggleLedgerKind(kind: CompareKind, checked: boolean) {
    setSelectedLedgerCompareKinds((prev) => ({ ...prev, [kind]: checked }));
    setSelectedLedgerCompareRows((prev) => {
      const next = { ...prev };
      fetchLedgerCompareRows.forEach((row) => {
        if (row.kind !== kind) return;
        if (checked) next[row.name] = true;
        else delete next[row.name];
      });
      return next;
    });
  }

  function selectLedgerBucket(kind: CompareKind) {
    const next = { ...selectedLedgerCompareRows };
    fetchLedgerCompareRows.forEach((row) => {
      if (row.kind === kind) next[row.name] = true;
    });
    setSelectedLedgerCompareRows(next);
  }

  function unselectLedgerBucket(kind: CompareKind) {
    const next = { ...selectedLedgerCompareRows };
    fetchLedgerCompareRows.forEach((row) => {
      if (row.kind === kind) delete next[row.name];
    });
    setSelectedLedgerCompareRows(next);
  }

  async function fetchConnectorLedgersForCompare() {
    if (!selectedCompanyId) return;
    setFetchingConnectorLedgers(true);
    setError("");
    setMessage("");
    try {
      const fetchedAt = new Date().toISOString();
      const combined: any[] = [];
      let page = 1;
      let total = 0;

      while (page <= 20) {
        const response = await getRetailMisConnectorLedgers(selectedCompanyId, "", page, 500, [...LEDGER_FETCH_GROUPS]);
        const items = Array.isArray(response?.items) ? response.items : [];
        total = Number(response?.total || 0);
        combined.push(...items);
        if (items.length === 0 || combined.length >= total) break;
        page += 1;
      }

      const currentRows = toConnectorLedgerRows(combined, fetchedAt).filter((row) =>
        isAllowedLedgerGroup(row.primaryGroup, row.parent)
      );
      const previousRowsRaw = await getRetailMisLedgerConnectorSnapshot(selectedCompanyId);
      const previousRows = (previousRowsRaw || [])
        .map((row: any) => ({
          name: String(row.name || ""),
          parent: String(row.parent || ""),
          primaryGroup: String(row.primary_group || ""),
          isRevenue: Boolean(row.is_revenue),
          openingBalance: Number(row.opening_balance || 0),
          closingBalance: Number(row.closing_balance || 0),
          fetchedAt: row.fetched_at || "",
        }))
        .filter((row) => isAllowedLedgerGroup(row.primaryGroup, row.parent));

      const compareRows = buildLedgerCompareRows(previousRows, currentRows);
      setFetchedConnectorLedgerRows(currentRows);
      setFetchLedgerCompareRows(compareRows);
      applyLedgerKindSelectionDefaults(compareRows, selectedLedgerCompareKinds);
      setFetchLedgerModalOpen(true);
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to fetch ledgers from connectors."));
    } finally {
      setFetchingConnectorLedgers(false);
    }
  }

  async function applyLedgerFetchSelection() {
    if (!selectedCompanyId) return;

    const now = new Date().toISOString();
    const nextLedgerMap = new Map(ledgerRows.map((row) => [String(row.name), { ...row }]));

    selectedLedgerRowsList.forEach((row) => {
      if (row.kind === "excess") {
        if (ledgerExcessAction !== "remove") return;
        const existing = nextLedgerMap.get(row.name);
        if (existing && (existing.source_kind || "connector") === "connector") {
          nextLedgerMap.delete(row.name);
        }
        return;
      }
      if (row.kind === "matched") return;
      if (!row.current) return;

      const existing = nextLedgerMap.get(row.name);
      nextLedgerMap.set(row.name, {
        name: row.current.name,
        parent: row.current.parent || null,
        primary_group: row.current.primaryGroup || null,
        is_revenue: Boolean(row.current.isRevenue),
        opening_balance: Number(row.current.openingBalance || 0),
        closing_balance: Number(row.current.closingBalance || 0),
        source_kind: "connector",
        created_at: existing?.created_at || now,
        updated_at: now,
      });
    });

    const nextLedgers = Array.from(nextLedgerMap.values()).sort((a, b) =>
      String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" })
    );

    try {
      await replaceRetailMisLedgers(
        selectedCompanyId,
        nextLedgers.map((row) => ({
          name: row.name,
          parent: row.parent || null,
          primary_group: row.primary_group || null,
          is_revenue: Boolean(row.is_revenue),
          opening_balance: Number(row.opening_balance || 0),
          closing_balance: Number(row.closing_balance || 0),
          source_kind: row.source_kind === "manual" ? "manual" : "connector",
        }))
      );

      await replaceRetailMisLedgerConnectorSnapshot(
        selectedCompanyId,
        fetchedConnectorLedgerRows.map((row) => ({
          name: row.name,
          parent: row.parent || null,
          primary_group: row.primaryGroup || null,
          is_revenue: Boolean(row.isRevenue),
          opening_balance: Number(row.openingBalance || 0),
          closing_balance: Number(row.closingBalance || 0),
          fetched_at: row.fetchedAt,
        }))
      );

      const selectedBucketKeys = Object.entries(selectedLedgerCompareKinds)
        .filter(([, checked]) => checked)
        .map(([key]) => key);

      await createRetailMisImportAudit({
        company_id: selectedCompanyId,
        fetched_at: fetchedConnectorLedgerRows[0]?.fetchedAt || now,
        selected_buckets: selectedBucketKeys,
        excess_action: ledgerExcessAction,
        imported_count: ledgerImportPreview.importedCount,
        updated_count: ledgerImportPreview.updatedCount,
        removed_count: ledgerImportPreview.removedCount,
        matched_kept_count: ledgerImportPreview.matchedKeptCount,
        selected_rows_count: ledgerImportPreview.selectedRowsCount,
        summary: {
          dataset: "ledger",
          total_compared_rows: fetchLedgerCompareRows.length,
          selected_rows: selectedLedgerRowsList.map((row) => row.name),
          compare_counts: ledgerCompareCounts,
        },
      });

      setFetchLedgerModalOpen(false);
      setFetchLedgerCompareRows([]);
      setFetchedConnectorLedgerRows([]);
      setSelectedLedgerCompareRows({});
      setMessage(
        `Ledger import complete: Added ${ledgerImportPreview.importedCount}, Updated ${ledgerImportPreview.updatedCount}, Removed ${ledgerImportPreview.removedCount}.`
      );
      setError("");
      await loadAllData();
      await loadLedgers();
    } catch (err: any) {
      setError(String(err?.response?.data?.detail || err?.message || "Failed to apply fetched ledgers."));
    }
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
        const periods = await api.get("/financials/periods", {
          params: { company_id: selectedCompanyId, financial_basis: financialBasis },
        });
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
                <button
                  type="button"
                  onClick={() => void fetchConnectorLedgersForCompare()}
                  className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700"
                >
                  <Download className={`w-3.5 h-3.5 ${fetchingConnectorLedgers ? "animate-spin" : ""}`} />
                  Fetch From Connectors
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
                <div className="flex flex-wrap items-center gap-2 justify-end">
                  <p className="text-[11px] text-slate-500">Rows: {rows.length}</p>
                  <p className="text-[11px] text-slate-500">Selected: {selectedCostCentreNames.length}</p>
                  <select
                    value={bulkMapToValue}
                    onChange={(event) => setBulkMapToValue(event.target.value)}
                    className="h-8 min-w-[220px] rounded-lg border border-slate-200 px-2.5 text-xs bg-white"
                  >
                    <option value="">Unmapped</option>
                    <option value={ALLOCABLE_VALUE}>Allocable Cost Centre</option>
                    {masters.map((master) => (
                      <option key={master.id} value={String(master.id)}>
                        {master.store_code} - {master.store_name} ({master.type})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={applyBulkMappingToSelected}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                    disabled={selectedCostCentreNames.length === 0}
                  >
                    Apply To Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveSelectedMappings()}
                    className="h-8 px-3 rounded-lg bg-teal-600 text-white text-xs hover:bg-teal-700 disabled:opacity-50"
                    disabled={savingCostCentreMappings || selectedCostCentreNames.length === 0}
                  >
                    {savingCostCentreMappings ? "Saving..." : "Save Selected"}
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={allVisibleSelected}
                          onChange={(event) => toggleSelectAllVisible(event.target.checked)}
                        />
                      </th>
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
                        <td colSpan={12} className="px-3 py-8 text-center text-slate-400">Loading...</td>
                      </tr>
                    )}
                    {!loading && rows.length === 0 && (
                      <tr>
                        <td colSpan={12} className="px-3 py-8 text-center text-slate-400">
                          No cost centres available in Retail MIS. Add manually or fetch from connectors.
                        </td>
                      </tr>
                    )}

                    {!loading &&
                      rows.map((row) => {
                        const mapping = mappingByCostCentre[row.name];
                        const persistedDropdownValue = mappingToDropdownValue(mapping);
                        const dropdownValue = draftMappingByCostCentre[row.name] ?? persistedDropdownValue;
                        const selectedMaster = dropdownValue && dropdownValue !== ALLOCABLE_VALUE
                          ? masterById.get(String(dropdownValue))
                          : null;
                        const isAllocable = dropdownValue === ALLOCABLE_VALUE;
                        const masterMissing = Boolean(dropdownValue) && dropdownValue !== ALLOCABLE_VALUE && !selectedMaster;
                        const isDirty = dropdownValue !== persistedDropdownValue;
                        const rowSelected = Boolean(selectedCostCentres[row.name]);

                        return (
                          <tr key={row.name} className={`border-b border-slate-100 align-top ${isDirty ? "bg-amber-50/40" : ""}`}>
                            <td className="px-3 py-2.5">
                              <input
                                type="checkbox"
                                checked={rowSelected}
                                onChange={(event) =>
                                  setSelectedCostCentres((prev) => {
                                    const next = { ...prev };
                                    if (event.target.checked) next[row.name] = true;
                                    else delete next[row.name];
                                    return next;
                                  })
                                }
                              />
                            </td>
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
                                onChange={(event) => setDraftMapping(row.name, event.target.value)}
                                className={`w-full h-8 rounded-lg border px-2.5 bg-white ${
                                  masterMissing ? "border-rose-300 text-rose-700" : "border-slate-200"
                                }`}
                                disabled={savingCostCentreMappings}
                              >
                                <option value="">Unmapped</option>
                                <option value={ALLOCABLE_VALUE}>Allocable Cost Centre</option>
                                {masterMissing && <option value={String(dropdownValue)}>Missing master (deleted)</option>}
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
                              {!dropdownValue && <span className="text-rose-600">Unmapped</span>}
                              {isAllocable && <span className="text-amber-700">Allocable</span>}
                              {!isAllocable && selectedMaster && <span className="text-emerald-700">Mapped</span>}
                              {masterMissing && <span className="text-rose-700">Invalid Mapping</span>}
                              {isDirty && <span className="ml-2 text-[11px] text-amber-700 font-medium">Pending save</span>}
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
            {ledgerRows.length === 0 && (
              <div className="rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800">
                No Retail MIS ledger data yet. Use <span className="font-semibold">Fetch From Connectors</span> to copy ledgers before mapping.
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
                <div className="flex flex-wrap items-center gap-2 justify-end">
                  <p className="text-[11px] text-slate-500">Rows: {filteredLedgerRows.length}</p>
                  <p className="text-[11px] text-slate-500">Selected: {selectedLedgerNames.length}</p>
                  <select
                    value={bulkLedgerIdentifier}
                    onChange={(event) => setBulkLedgerIdentifier(event.target.value)}
                    className="h-8 min-w-[260px] rounded-lg border border-slate-200 px-2.5 text-xs bg-white"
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
                  <button
                    type="button"
                    onClick={applyBulkLedgerMappingToSelected}
                    className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50"
                    disabled={selectedLedgerNames.length === 0 || identifierOptions.length === 0}
                  >
                    Apply To Selected
                  </button>
                  <button
                    type="button"
                    onClick={() => void saveSelectedLedgerMappings()}
                    className="h-8 px-3 rounded-lg bg-teal-600 text-white text-xs hover:bg-teal-700 disabled:opacity-50"
                    disabled={savingLedgerMappings || selectedLedgerNames.length === 0}
                  >
                    {savingLedgerMappings ? "Saving..." : "Save Selected"}
                  </button>
                </div>
              </div>
              <div className="px-4 py-2 border-b border-slate-100 bg-slate-50 text-[11px] text-slate-600">
                Connector fetch and list are limited to groups: <span className="font-semibold text-slate-700">{LEDGER_FETCH_GROUPS.join(", ")}</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={allVisibleLedgersSelected}
                          onChange={(event) => toggleSelectAllVisibleLedgers(event.target.checked)}
                        />
                      </th>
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
                        <td colSpan={7} className="px-3 py-8 text-center text-slate-400">Loading ledgers...</td>
                      </tr>
                    )}
                    {!loadingLedgers && filteredLedgerRows.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-3 py-8 text-center text-slate-400">
                          {ledgerRows.length === 0 ? "No ledgers found." : "No ledgers match the selected filter."}
                        </td>
                      </tr>
                    )}
                    {!loadingLedgers &&
                      filteredLedgerRows.map((row: any) => {
                        const name = String(row.name || "");
                        const key = String(row.name || "").toLowerCase();
                        const existingMapping = ledgerMappingsByLedger[key];
                        const persistedIdentifier = String(existingMapping?.identifier || "");
                        const selectedIdentifier = String(draftLedgerMappingByLedger[name] ?? persistedIdentifier);
                        const rowSelected = Boolean(selectedLedgers[name]);
                        const isDirty = selectedIdentifier !== persistedIdentifier;
                        return (
                          <tr key={row.id || row.name} className={`border-b border-slate-100 align-top ${isDirty ? "bg-amber-50/40" : ""}`}>
                            <td className="px-3 py-2.5">
                              <input
                                type="checkbox"
                                checked={rowSelected}
                                onChange={(event) =>
                                  setSelectedLedgers((prev) => {
                                    const next = { ...prev };
                                    if (event.target.checked) next[name] = true;
                                    else delete next[name];
                                    return next;
                                  })
                                }
                              />
                            </td>
                            <td className="px-3 py-2.5 text-slate-700 font-medium">{row.name || "-"}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.parent || "-"}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.primary_group || "-"}</td>
                            <td className="px-3 py-2.5 text-slate-600">{row.is_revenue ? "Yes" : "No"}</td>
                            <td className="px-3 py-2.5">
                              <select
                                value={selectedIdentifier}
                                onChange={(event) => setDraftLedgerMapping(name, event.target.value)}
                                className="w-full h-8 rounded-lg border border-slate-200 px-2.5 bg-white"
                                disabled={identifierOptions.length === 0 || savingLedgerMappings}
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
                              {isDirty && <span className="ml-2 text-[11px] text-amber-700 font-medium">Pending save</span>}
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

      {fetchLedgerModalOpen && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[2350] isolate flex items-center justify-center p-4">
          <button type="button" className="absolute inset-0 bg-slate-900/45" onClick={() => setFetchLedgerModalOpen(false)} />
          <div className="relative w-full max-w-7xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90dvh] overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-800">Fetch Ledgers From Connectors - Compare Snapshot</h2>
              <button type="button" onClick={() => setFetchLedgerModalOpen(false)} className="w-8 h-8 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 flex items-center justify-center">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 overflow-y-auto max-h-[calc(90dvh-132px)]">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                <p className="font-semibold mb-1">Import rules</p>
                <p>- New data: add to Retail MIS ledgers.</p>
                <p>- Mismatch: update existing Retail MIS ledger values from latest connector data.</p>
                <p>- Matched data: keep unchanged.</p>
                <p>- Excess data: present in Retail MIS earlier snapshot but not in connector now; choose remove or keep.</p>
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-slate-600">Excess action:</span>
                  <label className="inline-flex items-center gap-1"><input type="radio" name="ledgerExcessAction" checked={ledgerExcessAction === "keep"} onChange={() => setLedgerExcessAction("keep")} /><span>Keep</span></label>
                  <label className="inline-flex items-center gap-1"><input type="radio" name="ledgerExcessAction" checked={ledgerExcessAction === "remove"} onChange={() => setLedgerExcessAction("remove")} /><span>Remove</span></label>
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
                      <input type="checkbox" checked={selectedLedgerCompareKinds[kind]} onChange={(event) => onToggleLedgerKind(kind, event.target.checked)} />
                      <span>{label} ({ledgerCompareCounts[kind]})</span>
                    </label>
                    <div className="mt-2 flex gap-2">
                      <button type="button" onClick={() => selectLedgerBucket(kind)} className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100">Select</button>
                      <button type="button" onClick={() => unselectLedgerBucket(kind)} className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100">Clear</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="rounded-xl border border-slate-200 p-3 bg-white text-xs text-slate-700">
                <p className="font-semibold mb-1">Preview changes (selected rows)</p>
                <p>Rows selected: {ledgerImportPreview.selectedRowsCount}</p>
                <p>Will add: {ledgerImportPreview.importedCount}</p>
                <p>Will update: {ledgerImportPreview.updatedCount}</p>
                <p>Will remove: {ledgerImportPreview.removedCount}</p>
                <p>Matched kept: {ledgerImportPreview.matchedKeptCount}</p>
              </div>

              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      <th className="text-left px-3 py-2 font-semibold">Select</th>
                      <th className="text-left px-3 py-2 font-semibold">Category</th>
                      <th className="text-left px-3 py-2 font-semibold">Ledger</th>
                      <th className="text-left px-3 py-2 font-semibold">Before Parent</th>
                      <th className="text-left px-3 py-2 font-semibold">Now Parent</th>
                      <th className="text-left px-3 py-2 font-semibold">Before Group</th>
                      <th className="text-left px-3 py-2 font-semibold">Now Group</th>
                      <th className="text-center px-3 py-2 font-semibold">Before Rev</th>
                      <th className="text-center px-3 py-2 font-semibold">Now Rev</th>
                      <th className="text-right px-3 py-2 font-semibold">Before OB</th>
                      <th className="text-right px-3 py-2 font-semibold">Now OB</th>
                      <th className="text-right px-3 py-2 font-semibold">Before CB</th>
                      <th className="text-right px-3 py-2 font-semibold">Now CB</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fetchLedgerCompareRows.length === 0 && (
                      <tr><td colSpan={13} className="px-3 py-8 text-center text-slate-400">No connector ledger data received.</td></tr>
                    )}
                    {fetchLedgerCompareRows.map((row) => (
                      <tr key={row.name} className="border-b border-slate-100">
                        <td className="px-3 py-2.5">
                          <input type="checkbox" checked={Boolean(selectedLedgerCompareRows[row.name])} onChange={(event) => setSelectedLedgerCompareRows((prev) => ({ ...prev, [row.name]: event.target.checked }))} />
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={`inline-flex px-2 py-0.5 rounded text-[11px] font-medium ${
                            row.kind === "new" ? "bg-emerald-50 text-emerald-700" : row.kind === "mismatch" ? "bg-amber-50 text-amber-700" : row.kind === "matched" ? "bg-blue-50 text-blue-700" : "bg-rose-50 text-rose-700"
                          }`}>{row.kind}</span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{row.name}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.previous?.parent || "-"}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.current?.parent || "-"}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.previous?.primaryGroup || "-"}</td>
                        <td className="px-3 py-2.5 text-slate-600">{row.current?.primaryGroup || "-"}</td>
                        <td className="px-3 py-2.5 text-center text-slate-600">{row.previous?.isRevenue ? "Yes" : "No"}</td>
                        <td className="px-3 py-2.5 text-center text-slate-600">{row.current?.isRevenue ? "Yes" : "No"}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.openingBalance || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.openingBalance || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.previous?.closingBalance || 0))}</td>
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtNumber(Number(row.current?.closingBalance || 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between gap-2">
              <div className="text-xs text-slate-500">Selected rows: {ledgerImportPreview.selectedRowsCount}</div>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setFetchLedgerModalOpen(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs text-slate-600 hover:bg-slate-50">Cancel</button>
                <button type="button" onClick={() => void applyLedgerFetchSelection()} className="inline-flex items-center gap-1 text-xs px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-700" disabled={ledgerImportPreview.selectedRowsCount === 0}>Apply Selected</button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
