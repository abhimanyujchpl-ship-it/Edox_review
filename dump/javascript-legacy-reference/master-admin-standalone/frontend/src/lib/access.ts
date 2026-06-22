export type AccessEntity = {
  key: string;
  label: string;
  description: string;
};

export type AccessModule = {
  key: string;
  label: string;
  description: string;
  entities: AccessEntity[];
};

export type AllowedAccess = {
  modules: string[];
  entities: Record<string, string[]>;
};

export const EMPTY_ALLOWED_ACCESS: AllowedAccess = {
  modules: [],
  entities: {},
};

const KEY_ALIASES: Record<string, string> = {
  gst_returns: "gst",
  gstn: "gst",
};

const asKey = (value: unknown) => {
  const normalized = String(value ?? "").trim().toLowerCase().replace(/-/g, "_");
  return KEY_ALIASES[normalized] || normalized;
};

const parseMaybeJson = (value: unknown): unknown => {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
};

const parseKeys = (value: unknown): string[] => {
  const parsed = parseMaybeJson(value);
  if (Array.isArray(parsed)) {
    return Array.from(new Set(parsed.map(asKey).filter(Boolean)));
  }
  if (parsed && typeof parsed === "object") {
    return Array.from(new Set(Object.entries(parsed as Record<string, unknown>)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([key]) => asKey(key))
      .filter(Boolean)));
  }
  if (typeof parsed === "string") {
    return parsed
      .split(",")
      .map(asKey)
      .filter(Boolean);
  }
  return [];
};

export const normalizeAllowedAccess = (raw: unknown, catalog: AccessModule[] = []): AllowedAccess => {
  const moduleOrder = catalog.map((moduleItem) => moduleItem.key);
  const moduleSet = new Set(moduleOrder);
  const entitiesByModule = new Map<string, string[]>(catalog.map((moduleItem) => [moduleItem.key, moduleItem.entities.map((entity) => entity.key)]));

  const decoded = parseMaybeJson(raw);
  const parsed = decoded && typeof decoded === "object" && !Array.isArray(decoded) ? (decoded as Record<string, unknown>) : {};
  const rawModules = parseKeys(parsed.modules);
  const modules = moduleOrder.length
    ? moduleOrder.filter((key) => rawModules.includes(key))
    : Array.from(new Set(rawModules));

  const decodedEntities = parseMaybeJson(parsed.entities);
  const rawEntities = decodedEntities && typeof decodedEntities === "object" && !Array.isArray(decodedEntities) ? (decodedEntities as Record<string, unknown>) : {};
  const entities: Record<string, string[]> = {};

  for (const [moduleKeyRaw, entityValue] of Object.entries(rawEntities)) {
    const moduleKey = asKey(moduleKeyRaw);
    if (!modules.includes(moduleKey)) continue;
    const parsedEntities = parseKeys(entityValue);
    if (!parsedEntities.length) continue;
    if (!moduleSet.size) {
      entities[moduleKey] = Array.from(new Set(parsedEntities));
      continue;
    }
    const allowedEntities = new Set(entitiesByModule.get(moduleKey) || []);
    const ordered = (entitiesByModule.get(moduleKey) || []).filter((entityKey) => parsedEntities.includes(entityKey) && allowedEntities.has(entityKey));
    if (ordered.length) entities[moduleKey] = ordered;
  }

  return { modules, entities };
};

export const deriveAllowedAccess = (rawAllowedAccess: unknown, rawAllowedFeatures: unknown, catalog: AccessModule[]): AllowedAccess => {
  const fromAccess = normalizeAllowedAccess(rawAllowedAccess, catalog);
  if (fromAccess.modules.length > 0 || Object.keys(fromAccess.entities).length > 0) {
    return fromAccess;
  }
  const featureKeys = parseKeys(rawAllowedFeatures);
  const orderedModules = catalog.map((item) => item.key).filter((key) => featureKeys.includes(key));
  return { modules: orderedModules, entities: {} };
};

export const accessToFeatureKeys = (access: AllowedAccess): string[] => [...access.modules];

export const countSelectedEntities = (access: AllowedAccess): number =>
  Object.values(access.entities || {}).reduce((total, entities) => total + (Array.isArray(entities) ? entities.length : 0), 0);

export const summarizeAccess = (access: AllowedAccess, catalog: AccessModule[]): string => {
  if (!access.modules.length) return "None";
  const labelsByKey = new Map(catalog.map((item) => [item.key, item.label]));
  return access.modules.map((moduleKey) => labelsByKey.get(moduleKey) || moduleKey).join(", ");
};

export const describeAccessGroups = (access: AllowedAccess, catalog: AccessModule[]) => {
  const labelsByModule = new Map(catalog.map((item) => [item.key, item.label]));
  const entityLabels = new Map(
    catalog.flatMap((moduleItem) => moduleItem.entities.map((entity) => [`${moduleItem.key}:${entity.key}`, entity.label])),
  );

  return access.modules.map((moduleKey) => ({
    moduleKey,
    moduleLabel: labelsByModule.get(moduleKey) || moduleKey,
    entities: (access.entities[moduleKey] || []).map((entityKey) => ({
      key: entityKey,
      label: entityLabels.get(`${moduleKey}:${entityKey}`) || entityKey,
    })),
  }));
};
