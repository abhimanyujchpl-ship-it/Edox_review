// @ts-nocheck

export const RETAIL_MIS_TYPES = [
  "Corporate",
  "Warehouse",
  "Retail",
  "Franchise",
  "Own E-commerce",
  "Marketplace",
] as const;

export const RETAIL_MIS_STATUS_OPTIONS = ["Operational", "In Pipeline"] as const;

const CATEGORY_OPTIONS_BY_TYPE: Record<string, string[]> = {
  Retail: ["Highstreet", "Mall"],
  Franchise: ["Highstreet", "Mall"],
  Marketplace: ["Online"],
  "Own E-commerce": ["Online"],
  Corporate: ["Corporate"],
  Warehouse: ["Corporate"],
};

const MASTER_PREFIX = "retail-mis:masters";
const MAPPING_PREFIX = "retail-mis:mapping";
const COST_CENTRE_PREFIX = "retail-mis:cost-centres";
const CONNECTOR_SNAPSHOT_PREFIX = "retail-mis:connector-cost-centres";

export type RetailMisMasterRecord = {
  id: string;
  storeCode: string;
  storeName: string;
  sqf: number | null;
  investment: number | null;
  type: string;
  category: string;
  address: string;
  state: string;
  city: string;
  openDate: string;
  storeStatus: string | null;
  createdAt: string;
  updatedAt: string;
};

export type RetailMisCostCentreMapping = {
  costCentreName: string;
  mode: "master" | "allocable";
  masterId: string | null;
  updatedAt: string;
};

export type RetailMisCostCentreRecord = {
  name: string;
  drAmount: number;
  crAmount: number;
  netAmount: number;
  lineCount: number;
  voucherCount: number;
  sourceKind: "manual" | "connector";
  createdAt: string;
  updatedAt: string;
};

export type RetailMisConnectorCostCentreSnapshotRecord = {
  name: string;
  drAmount: number;
  crAmount: number;
  netAmount: number;
  lineCount: number;
  voucherCount: number;
  fetchedAt: string;
};

function masterStorageKey(companyId: number) {
  return `${MASTER_PREFIX}:${companyId}`;
}

function mappingStorageKey(companyId: number) {
  return `${MAPPING_PREFIX}:${companyId}`;
}

function costCentreStorageKey(companyId: number) {
  return `${COST_CENTRE_PREFIX}:${companyId}`;
}

function connectorSnapshotStorageKey(companyId: number) {
  return `${CONNECTOR_SNAPSHOT_PREFIX}:${companyId}`;
}

function parseArray(value: string | null) {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeNumber(value: unknown): number | null {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function sanitizeMaster(input: any): RetailMisMasterRecord | null {
  if (!input || typeof input !== "object") return null;
  const type = RETAIL_MIS_TYPES.includes(input.type) ? input.type : "Retail";
  const categoryOptions = getCategoryOptions(type);
  const category = categoryOptions.includes(input.category) ? input.category : categoryOptions[0];
  const statusAllowed = isStoreStatusApplicable(type);
  const status = statusAllowed && RETAIL_MIS_STATUS_OPTIONS.includes(input.storeStatus)
    ? input.storeStatus
    : (statusAllowed ? RETAIL_MIS_STATUS_OPTIONS[0] : null);

  return {
    id: String(input.id || ""),
    storeCode: String(input.storeCode || "").trim(),
    storeName: String(input.storeName || "").trim(),
    sqf: normalizeNumber(input.sqf),
    investment: normalizeNumber(input.investment),
    type,
    category,
    address: String(input.address || "").trim(),
    state: String(input.state || "").trim(),
    city: String(input.city || "").trim(),
    openDate: String(input.openDate || "").trim(),
    storeStatus: status,
    createdAt: String(input.createdAt || ""),
    updatedAt: String(input.updatedAt || ""),
  };
}

export function getCategoryOptions(type: string): string[] {
  return CATEGORY_OPTIONS_BY_TYPE[type] || ["Corporate"];
}

export function getDefaultCategory(type: string): string {
  return getCategoryOptions(type)[0];
}

export function isStoreStatusApplicable(type: string): boolean {
  return type === "Retail" || type === "Franchise";
}

export function readRetailMisMasters(companyId: number): RetailMisMasterRecord[] {
  if (!companyId) return [];
  const raw = parseArray(localStorage.getItem(masterStorageKey(companyId)));
  return raw
    .map(sanitizeMaster)
    .filter(Boolean)
    .sort((a, b) => a.storeName.localeCompare(b.storeName, undefined, { sensitivity: "base" }));
}

export function writeRetailMisMasters(companyId: number, rows: RetailMisMasterRecord[]) {
  if (!companyId) return;
  localStorage.setItem(masterStorageKey(companyId), JSON.stringify(rows));
}

function sanitizeMapping(input: any): RetailMisCostCentreMapping | null {
  if (!input || typeof input !== "object") return null;
  const costCentreName = String(input.costCentreName || "").trim();
  if (!costCentreName) return null;
  const mode = input.mode === "allocable" ? "allocable" : "master";
  const masterId = mode === "master" ? String(input.masterId || "").trim() || null : null;
  return {
    costCentreName,
    mode,
    masterId,
    updatedAt: String(input.updatedAt || ""),
  };
}

export function readRetailMisMappings(companyId: number): RetailMisCostCentreMapping[] {
  if (!companyId) return [];
  const raw = parseArray(localStorage.getItem(mappingStorageKey(companyId)));
  return raw.map(sanitizeMapping).filter(Boolean);
}

export function writeRetailMisMappings(companyId: number, rows: RetailMisCostCentreMapping[]) {
  if (!companyId) return;
  localStorage.setItem(mappingStorageKey(companyId), JSON.stringify(rows));
}

function sanitizeCount(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function sanitizeCostCentreRecord(input: any): RetailMisCostCentreRecord | null {
  if (!input || typeof input !== "object") return null;
  const name = String(input.name || input.costCentreName || "").trim();
  if (!name) return null;
  const sourceKind = input.sourceKind === "manual" ? "manual" : "connector";
  return {
    name,
    drAmount: sanitizeCount(input.drAmount),
    crAmount: sanitizeCount(input.crAmount),
    netAmount: sanitizeCount(input.netAmount),
    lineCount: sanitizeCount(input.lineCount),
    voucherCount: sanitizeCount(input.voucherCount),
    sourceKind,
    createdAt: String(input.createdAt || ""),
    updatedAt: String(input.updatedAt || ""),
  };
}

function sanitizeConnectorSnapshot(input: any): RetailMisConnectorCostCentreSnapshotRecord | null {
  if (!input || typeof input !== "object") return null;
  const name = String(input.name || input.costCentreName || "").trim();
  if (!name) return null;
  return {
    name,
    drAmount: sanitizeCount(input.drAmount),
    crAmount: sanitizeCount(input.crAmount),
    netAmount: sanitizeCount(input.netAmount),
    lineCount: sanitizeCount(input.lineCount),
    voucherCount: sanitizeCount(input.voucherCount),
    fetchedAt: String(input.fetchedAt || ""),
  };
}

export function readRetailMisCostCentres(companyId: number): RetailMisCostCentreRecord[] {
  if (!companyId) return [];
  const raw = parseArray(localStorage.getItem(costCentreStorageKey(companyId)));
  return raw
    .map(sanitizeCostCentreRecord)
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function writeRetailMisCostCentres(companyId: number, rows: RetailMisCostCentreRecord[]) {
  if (!companyId) return;
  localStorage.setItem(costCentreStorageKey(companyId), JSON.stringify(rows));
}

export function readRetailMisConnectorCostCentresSnapshot(companyId: number): RetailMisConnectorCostCentreSnapshotRecord[] {
  if (!companyId) return [];
  const raw = parseArray(localStorage.getItem(connectorSnapshotStorageKey(companyId)));
  return raw
    .map(sanitizeConnectorSnapshot)
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

export function writeRetailMisConnectorCostCentresSnapshot(
  companyId: number,
  rows: RetailMisConnectorCostCentreSnapshotRecord[]
) {
  if (!companyId) return;
  localStorage.setItem(connectorSnapshotStorageKey(companyId), JSON.stringify(rows));
}

export function getTypeCounts(rows: RetailMisMasterRecord[]) {
  const out: Record<string, number> = {};
  for (const type of RETAIL_MIS_TYPES) out[type] = 0;
  rows.forEach((row) => {
    out[row.type] = (out[row.type] || 0) + 1;
  });
  return out;
}
