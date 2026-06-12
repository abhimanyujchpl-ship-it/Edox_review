import type { AuthUser } from "../contexts/AuthContext";

export const MODULE_PERMISSION_MAP: Record<string, string> = {
  admin: "admin.open",
  "external-connectors": "external_connectors.open",
  connectors: "connectors.open",
  compliance: "compliance.open",
  "gst-portal": "gst_portal.open",
  "finance-reporting": "finance_reporting.open",
  "books-closure": "books_closure.open",
  kyc: "kyc.open",
  tracker: "tracker.open",
  books: "books.open",
};

export function normalizePermission(value: string): string {
  return (value || "").trim().toLowerCase();
}

const KEY_ALIASES: Record<string, string> = {
  gst_returns: "gst",
  gstn: "gst",
};

function normalizeModuleKey(value: string): string {
  const key = normalizePermission(value).replace(/-/g, "_");
  return KEY_ALIASES[key] || key;
}

function hasExplicitAccessPayload(user: AuthUser): boolean {
  return Boolean(
    user.permissions?.length ||
      user.modules?.length ||
      user.allowed_features?.length ||
      user.effective_features?.length ||
      user.allowed_access?.modules?.length ||
      user.effective_access?.modules?.length ||
      user.license_allowed_features?.length ||
      user.license_allowed_access?.modules?.length ||
      user.assignable_features?.length ||
      user.assignable_access?.modules?.length ||
      Object.keys(user.allowed_access?.entities || {}).length ||
      Object.keys(user.effective_access?.entities || {}).length ||
      Object.keys(user.license_allowed_access?.entities || {}).length ||
      Object.keys(user.assignable_access?.entities || {}).length
  );
}

function hasLegacyAdminAccess(user: AuthUser | null): boolean {
  if (!user) return false;
  const role = (user.role || "").toUpperCase();
  return (role === "ADMIN" || role === "MASTER_ADMIN") && !hasExplicitAccessPayload(user);
}

export function hasPermission(user: AuthUser | null, permission: string): boolean {
  if (!user) return false;
  if ((user.role || "").toUpperCase() === "MASTER_ADMIN") return true;
  if (hasLegacyAdminAccess(user)) return true;
  const wanted = normalizePermission(permission);
  const direct = (user.permissions || []).map(normalizePermission);
  if (direct.includes(wanted)) {
    if (user.license_id && wanted.includes(".")) {
      const [moduleKey] = wanted.split(".", 1);
      const normalizedModule = normalizeModuleKey(moduleKey);
      const effectiveModules = (user.effective_access?.modules || []).map(normalizeModuleKey);
      return effectiveModules.includes(normalizedModule);
    }
    return true;
  }
  if (wanted.includes(".")) {
    const [moduleKey] = wanted.split(".", 1);
    const normalizedModule = normalizeModuleKey(moduleKey);
    const effectiveModules = (user.effective_access?.modules || []).map(normalizeModuleKey);
    if (effectiveModules.includes(normalizedModule)) return true;
  }
  return false;
}

export function isLicenseReadOnly(user: AuthUser | null): boolean {
  if (!user) return false;
  if (user.license_is_read_only) return true;
  if (!user.license_expiry) return false;
  const expiresAt = new Date(user.license_expiry);
  if (Number.isNaN(expiresAt.getTime())) return false;
  return expiresAt.getTime() <= Date.now();
}

export function daysUntilLicenseExpiry(user: AuthUser | null): number | null {
  if (!user?.license_expiry) return null;
  const expiresAt = new Date(user.license_expiry);
  if (Number.isNaN(expiresAt.getTime())) return null;
  const diffMs = expiresAt.getTime() - Date.now();
  return Math.ceil(diffMs / (1000 * 60 * 60 * 24));
}

export function hasAnyPermission(user: AuthUser | null, permissions: string[]): boolean {
  return permissions.some((permission) => hasPermission(user, permission));
}

export function canAccessModule(user: AuthUser | null, moduleKey: string): boolean {
  if (!user) return false;
  if (hasLegacyAdminAccess(user)) return true;
  const normalizedKey = normalizeModuleKey(moduleKey);
  const effectiveModules = (user?.effective_access?.modules || []).map(normalizeModuleKey);
  if (user?.license_id) {
    return effectiveModules.includes(normalizedKey);
  }
  if (effectiveModules.includes(normalizedKey)) return true;
  if ((user?.modules || []).map(normalizeModuleKey).includes(normalizedKey)) return true;
  const permission = MODULE_PERMISSION_MAP[moduleKey];
  if (!permission) return true;
  return hasPermission(user, permission);
}

export function canViewModule(user: AuthUser | null, moduleKey: string): boolean {
  if (user?.license_id) {
    return canAccessModule(user, moduleKey);
  }
  const mapped = MODULE_PERMISSION_MAP[moduleKey];
  if (!mapped) return true;
  const moduleName = mapped.split(".")[0];
  return hasAnyPermission(user, [`${moduleName}.view`, `${moduleName}.open`]);
}

export function canOpenModule(user: AuthUser | null, moduleKey: string): boolean {
  return canAccessModule(user, moduleKey);
}

export function hasEntityAccess(user: AuthUser | null, moduleKey: string, entityKey: string): boolean {
  if (!user) return false;
  if ((user.role || "").toUpperCase() === "MASTER_ADMIN") return true;
  if (hasLegacyAdminAccess(user)) return true;

  const normalizedModule = normalizeModuleKey(moduleKey);
  const normalizedEntity = normalizeModuleKey(entityKey);
  const modules = (user.effective_access?.modules || []).map(normalizeModuleKey);
  if (!modules.includes(normalizedModule)) return false;

  const entitiesMap = user.effective_access?.entities || {};
  const rawEntities = entitiesMap[normalizedModule] || entitiesMap[moduleKey] || [];
  const entities = rawEntities.map(normalizeModuleKey);
  return entities.includes(normalizedEntity);
}
