import api from "./api";

type StatementType = "profit_loss" | "balance_sheet";
const METALCO_TXN_PREVIEW_TIMEOUT_MS = 180_000;
const METALCO_TXN_COPY_TIMEOUT_MS = 600_000;

export async function getMetalcoLedgers(companyId: number, search = "") {
  const { data } = await api.get("/metalco-mis/ledgers", {
    params: { company_id: companyId, search: search || undefined },
  });
  return data;
}

export async function getMetalcoConnectorLedgers(companyId: number, search = "") {
  const { data } = await api.get("/metalco-mis/ledgers/connectors", {
    params: { company_id: companyId, search: search || undefined },
  });
  return data;
}

export async function copyMetalcoLedgersFromConnectors(companyId: number) {
  const { data } = await api.post("/metalco-mis/ledgers/copy-from-connectors", { company_id: companyId });
  return data;
}

export async function getMetalcoVoucherTypes(companyId: number, search = "") {
  const { data } = await api.get("/metalco-mis/voucher-types", {
    params: { company_id: companyId, search: search || undefined },
  });
  return data;
}

export async function getMetalcoConnectorVoucherTypes(companyId: number, search = "") {
  const { data } = await api.get("/metalco-mis/voucher-types/connectors", {
    params: { company_id: companyId, search: search || undefined },
  });
  return data;
}

export async function copyMetalcoVoucherTypesFromConnectors(companyId: number) {
  const { data } = await api.post("/metalco-mis/voucher-types/copy-from-connectors", { company_id: companyId });
  return data;
}

export async function getMetalcoCostCentres(companyId: number, search = "") {
  const { data } = await api.get("/metalco-mis/cost-centres", {
    params: { company_id: companyId, search: search || undefined },
  });
  return data;
}

export async function getMetalcoConnectorCostCentres(companyId: number, search = "") {
  const { data } = await api.get("/metalco-mis/cost-centres/connectors", {
    params: { company_id: companyId, search: search || undefined },
  });
  return data;
}

export async function copyMetalcoCostCentresFromConnectors(companyId: number) {
  const { data } = await api.post("/metalco-mis/cost-centres/copy-from-connectors", { company_id: companyId });
  return data;
}

export async function getMetalcoBranches(companyId: number) {
  const { data } = await api.get("/metalco-mis/branches", {
    params: { company_id: companyId },
  });
  return data;
}

export async function getMetalcoTransactions(
  companyId: number,
  options: { search?: string; fromDate?: string; toDate?: string; page?: number; pageSize?: number } = {}
) {
  const { data } = await api.get("/metalco-mis/transactions", {
    params: {
      company_id: companyId,
      search: options.search || undefined,
      from_date: options.fromDate || undefined,
      to_date: options.toDate || undefined,
      page: options.page || 1,
      page_size: options.pageSize || 500,
    },
  });
  return data;
}

export async function getMetalcoConnectorTransactions(
  companyId: number,
  options: { search?: string; fromDate?: string; toDate?: string; maxRows?: number } = {}
) {
  const { data } = await api.get("/metalco-mis/transactions/connectors", {
    params: {
      company_id: companyId,
      search: options.search || undefined,
      from_date: options.fromDate || undefined,
      to_date: options.toDate || undefined,
      max_rows: options.maxRows || 2000,
    },
    timeout: METALCO_TXN_PREVIEW_TIMEOUT_MS,
  });
  return data;
}

export async function copyMetalcoTransactionsFromConnectors(
  companyId: number,
  options: { fromDate?: string; toDate?: string; maxRows?: number } = {}
) {
  const { data } = await api.post(
    "/metalco-mis/transactions/copy-from-connectors",
    {
      company_id: companyId,
      from_date: options.fromDate || null,
      to_date: options.toDate || null,
      max_rows: options.maxRows || 10000,
    },
    {
      timeout: METALCO_TXN_COPY_TIMEOUT_MS,
    }
  );
  return data;
}

export async function getMetalcoCategories(
  companyId: number,
  options: { statementType?: StatementType; includeInactive?: boolean } = {}
) {
  const { data } = await api.get("/metalco-mis/categories", {
    params: {
      company_id: companyId,
      statement_type: options.statementType || undefined,
      include_inactive: options.includeInactive ? true : undefined,
    },
  });
  return data;
}

export async function createMetalcoCategory(companyId: number, payload: any) {
  const { data } = await api.post("/metalco-mis/categories", payload, {
    params: { company_id: companyId },
  });
  return data;
}

export async function updateMetalcoCategory(categoryId: number, payload: any) {
  const { data } = await api.put(`/metalco-mis/categories/${categoryId}`, payload);
  return data;
}

export async function deleteMetalcoCategory(categoryId: number) {
  const { data } = await api.delete(`/metalco-mis/categories/${categoryId}`);
  return data;
}

export async function getMetalcoStructure(
  companyId: number,
  options: { statementType?: StatementType; includeInactive?: boolean } = {}
) {
  const { data } = await api.get("/metalco-mis/structure", {
    params: {
      company_id: companyId,
      statement_type: options.statementType || undefined,
      include_inactive: options.includeInactive ? true : undefined,
    },
  });
  return data;
}

export async function createMetalcoStructure(companyId: number, payload: any) {
  const { data } = await api.post("/metalco-mis/structure", payload, {
    params: { company_id: companyId },
  });
  return data;
}

export async function updateMetalcoStructure(structureId: number, payload: any) {
  const { data } = await api.put(`/metalco-mis/structure/${structureId}`, payload);
  return data;
}

export async function deleteMetalcoStructure(structureId: number) {
  const { data } = await api.delete(`/metalco-mis/structure/${structureId}`);
  return data;
}

export async function getMetalcoCostCentreMappings(companyId: number) {
  const { data } = await api.get("/metalco-mis/mappings/cost-centres", {
    params: { company_id: companyId },
  });
  return data;
}

export async function replaceMetalcoCostCentreMappings(companyId: number, rows: any[]) {
  const { data } = await api.put("/metalco-mis/mappings/cost-centres/bulk", {
    company_id: companyId,
    rows,
  });
  return data;
}

export async function getMetalcoVoucherTypeMappings(companyId: number) {
  const { data } = await api.get("/metalco-mis/mappings/voucher-types", {
    params: { company_id: companyId },
  });
  return data;
}

export async function replaceMetalcoVoucherTypeMappings(companyId: number, rows: any[]) {
  const { data } = await api.put("/metalco-mis/mappings/voucher-types/bulk", {
    company_id: companyId,
    rows,
  });
  return data;
}

export async function getMetalcoLedgerMappings(companyId: number) {
  const { data } = await api.get("/metalco-mis/mappings/ledgers", {
    params: { company_id: companyId },
  });
  return data;
}

export async function replaceMetalcoLedgerMappings(companyId: number, rows: any[]) {
  const { data } = await api.put("/metalco-mis/mappings/ledgers/bulk", {
    company_id: companyId,
    rows,
  });
  return data;
}

export async function runMetalcoMisReport(companyId: number) {
  const { data } = await api.get("/metalco-mis/reports/run", { params: { company_id: companyId } });
  return data;
}
