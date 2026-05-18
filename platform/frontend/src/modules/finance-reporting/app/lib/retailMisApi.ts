// @ts-nocheck
import api from "../lib/api";

export async function getRetailMisMasters(companyId: number) {
  const { data } = await api.get("/retail-mis/masters", { params: { company_id: companyId } });
  return Array.isArray(data) ? data : [];
}

export async function createRetailMisMaster(companyId: number, payload: any) {
  const { data } = await api.post("/retail-mis/masters", payload, { params: { company_id: companyId } });
  return data;
}

export async function bulkUpsertRetailMisMasters(companyId: number, rows: any[], updateExisting = true) {
  const { data } = await api.put("/retail-mis/masters/bulk/upsert", {
    company_id: companyId,
    rows,
    update_existing: updateExisting,
  });
  return data;
}

export async function updateRetailMisMaster(masterId: number, payload: any) {
  const { data } = await api.put(`/retail-mis/masters/${masterId}`, payload);
  return data;
}

export async function deleteRetailMisMaster(masterId: number) {
  const { data } = await api.delete(`/retail-mis/masters/${masterId}`);
  return data;
}

export async function getRetailMisCostCentres(companyId: number) {
  const { data } = await api.get("/retail-mis/cost-centres", { params: { company_id: companyId } });
  return Array.isArray(data) ? data : [];
}

export async function createRetailMisCostCentre(companyId: number, payload: any) {
  const { data } = await api.post("/retail-mis/cost-centres", payload, { params: { company_id: companyId } });
  return data;
}

export async function replaceRetailMisCostCentres(companyId: number, rows: any[]) {
  const { data } = await api.put("/retail-mis/cost-centres/bulk", { company_id: companyId, rows });
  return data;
}

export async function getRetailMisMappings(companyId: number) {
  const { data } = await api.get("/retail-mis/mappings", { params: { company_id: companyId } });
  return Array.isArray(data) ? data : [];
}

export async function upsertRetailMisMapping(companyId: number, costCentreName: string, mode: "master" | "allocable", masterId?: number | null) {
  const { data } = await api.put(
    `/retail-mis/mappings/${encodeURIComponent(costCentreName)}`,
    null,
    { params: { company_id: companyId, mode, master_id: masterId ?? undefined } }
  );
  return data;
}

export async function deleteRetailMisMapping(companyId: number, costCentreName: string) {
  const { data } = await api.delete(`/retail-mis/mappings/${encodeURIComponent(costCentreName)}`, {
    params: { company_id: companyId },
  });
  return data;
}

export async function replaceRetailMisMappings(companyId: number, rows: any[]) {
  const { data } = await api.put("/retail-mis/mappings/bulk", { company_id: companyId, rows });
  return data;
}

export async function getRetailMisConnectorSnapshot(companyId: number) {
  const { data } = await api.get("/retail-mis/connector-snapshot", { params: { company_id: companyId } });
  return Array.isArray(data) ? data : [];
}

export async function replaceRetailMisConnectorSnapshot(companyId: number, rows: any[]) {
  const { data } = await api.put("/retail-mis/connector-snapshot/bulk", { company_id: companyId, rows });
  return data;
}

export async function createRetailMisImportAudit(payload: any) {
  const { data } = await api.post("/retail-mis/import-audit", payload);
  return data;
}

export async function getRetailMisImportAudit(companyId: number, page = 1, pageSize = 20) {
  const { data } = await api.get("/retail-mis/import-audit", {
    params: { company_id: companyId, page, page_size: pageSize },
  });
  return data;
}

export async function getRetailMisDependencyCheck(companyId: number) {
  const { data } = await api.get("/retail-mis/dependency-check", { params: { company_id: companyId } });
  return data;
}

export async function getRetailMisStructure(companyId: number, statementType?: "profit_loss" | "balance_sheet") {
  const { data } = await api.get("/retail-mis/structure", {
    params: { company_id: companyId, statement_type: statementType },
  });
  return Array.isArray(data) ? data : [];
}

export async function createRetailMisStructure(companyId: number, payload: any) {
  const { data } = await api.post("/retail-mis/structure", payload, { params: { company_id: companyId } });
  return data;
}

export async function updateRetailMisStructure(structureId: number, payload: any) {
  const { data } = await api.put(`/retail-mis/structure/${structureId}`, payload);
  return data;
}

export async function deleteRetailMisStructure(structureId: number) {
  const { data } = await api.delete(`/retail-mis/structure/${structureId}`);
  return data;
}

export async function getRetailMisStructureLibrary(
  companyId: number,
  statementType?: "profit_loss" | "balance_sheet",
  includeInactive = true
) {
  const { data } = await api.get("/retail-mis/structure-library", {
    params: { company_id: companyId, statement_type: statementType, include_inactive: includeInactive },
  });
  return Array.isArray(data) ? data : [];
}

export async function createRetailMisStructureLibrary(companyId: number, payload: any) {
  const { data } = await api.post("/retail-mis/structure-library", payload, { params: { company_id: companyId } });
  return data;
}

export async function updateRetailMisStructureLibrary(libraryId: number, payload: any) {
  const { data } = await api.put(`/retail-mis/structure-library/${libraryId}`, payload);
  return data;
}

export async function updateRetailMisStructureLibraryStatus(libraryId: number, isActive: boolean) {
  const { data } = await api.put(`/retail-mis/structure-library/${libraryId}/status`, { is_active: isActive });
  return data;
}

export async function deleteRetailMisStructureLibrary(libraryId: number) {
  const { data } = await api.delete(`/retail-mis/structure-library/${libraryId}`);
  return data;
}

export async function reorderRetailMisMainCategories(
  companyId: number,
  statementType: "profit_loss" | "balance_sheet",
  orderedMainCategoryIds: number[],
  syncStructureOrder = true,
  action = "manual_reorder",
  note?: string
) {
  const { data } = await api.put("/retail-mis/structure-library/reorder-main/order", {
    company_id: companyId,
    statement_type: statementType,
    ordered_main_category_ids: orderedMainCategoryIds,
    sync_structure_order: syncStructureOrder,
    action,
    note,
  });
  return data;
}

export async function getRetailMisMainCategoryReorderAudit(
  companyId: number,
  statementType?: "profit_loss" | "balance_sheet",
  page = 1,
  pageSize = 20
) {
  const { data } = await api.get("/retail-mis/structure-library/reorder-main/audit", {
    params: {
      company_id: companyId,
      statement_type: statementType,
      page,
      page_size: pageSize,
    },
  });
  return data;
}

export async function getRetailMisLedgers(
  companyId: number,
  search = "",
  page = 1,
  pageSize = 500,
  primaryGroups?: string[]
) {
  const { data } = await api.get("/retail-mis/ledgers", {
    params: {
      company_id: companyId,
      search: search || undefined,
      page,
      page_size: pageSize,
      primary_groups: Array.isArray(primaryGroups) && primaryGroups.length > 0 ? primaryGroups.join(",") : undefined,
    },
  });
  return data;
}

export async function getRetailMisConnectorLedgers(
  companyId: number,
  search = "",
  page = 1,
  pageSize = 500,
  primaryGroups?: string[]
) {
  const { data } = await api.get("/retail-mis/ledgers/connectors", {
    params: {
      company_id: companyId,
      search: search || undefined,
      page,
      page_size: pageSize,
      primary_groups: Array.isArray(primaryGroups) && primaryGroups.length > 0 ? primaryGroups.join(",") : undefined,
    },
  });
  return data;
}

export async function replaceRetailMisLedgers(companyId: number, rows: any[]) {
  const { data } = await api.put("/retail-mis/ledgers/bulk", { company_id: companyId, rows });
  return data;
}

export async function getRetailMisLedgerConnectorSnapshot(companyId: number) {
  const { data } = await api.get("/retail-mis/ledger-connector-snapshot", { params: { company_id: companyId } });
  return Array.isArray(data) ? data : [];
}

export async function replaceRetailMisLedgerConnectorSnapshot(companyId: number, rows: any[]) {
  const { data } = await api.put("/retail-mis/ledger-connector-snapshot/bulk", { company_id: companyId, rows });
  return data;
}

export async function getRetailMisLedgerMappings(companyId: number) {
  const { data } = await api.get("/retail-mis/ledger-mappings", { params: { company_id: companyId } });
  return Array.isArray(data) ? data : [];
}

export async function upsertRetailMisLedgerMapping(companyId: number, ledgerName: string, identifier: string) {
  const { data } = await api.put(`/retail-mis/ledger-mappings/${encodeURIComponent(ledgerName)}`, null, {
    params: { company_id: companyId, identifier },
  });
  return data;
}

export async function deleteRetailMisLedgerMapping(companyId: number, ledgerName: string) {
  const { data } = await api.delete(`/retail-mis/ledger-mappings/${encodeURIComponent(ledgerName)}`, {
    params: { company_id: companyId },
  });
  return data;
}

export async function runRetailMisReport(
  companyId: number,
  reportType: "store" | "consolidated" | "branch" | "category" | "stock-ageing",
  includeAllocable = true
) {
  const { data } = await api.get("/retail-mis/reports/run", {
    params: {
      company_id: companyId,
      report_type: reportType,
      include_allocable: includeAllocable,
    },
  });
  return data;
}
