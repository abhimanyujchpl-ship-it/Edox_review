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

export function getCategoryOptions(type: string): string[] {
  return CATEGORY_OPTIONS_BY_TYPE[type] || ["Corporate"];
}

export function getDefaultCategory(type: string): string {
  return getCategoryOptions(type)[0];
}

export function isStoreStatusApplicable(type: string): boolean {
  return type === "Retail" || type === "Franchise";
}
