import type { AuthUser } from "../contexts/AuthContext";

export const MODULE_PERMISSION_MAP: Record<string, string> = {
  admin: "admin.open",
  "external-connectors": "external_connectors.open",
  connectors: "connectors.open",
  compliance: "compliance.open",
  "gst-portal": "gst_portal.open",
  "finance-reporting": "finance_reporting.open",
  "books-closure": "books_closure.open",
  tracker: "tracker.open",
  books: "books.open",
};

export function normalizePermission(value: string): string {
  return (value || "").trim().toLowerCase();
}

export function hasPermission(user: AuthUser | null, permission: string): boolean {
  if (!user) return false;
  if ((user.role || "").toUpperCase() === "MASTER_ADMIN") return true;
  const wanted = normalizePermission(permission);
  return (user.permissions || []).map(normalizePermission).includes(wanted);
}

export function hasAnyPermission(user: AuthUser | null, permissions: string[]): boolean {
  return permissions.some((permission) => hasPermission(user, permission));
}

export function canAccessModule(user: AuthUser | null, moduleKey: string): boolean {
  if (user?.modules?.includes(moduleKey)) return true;
  const permission = MODULE_PERMISSION_MAP[moduleKey];
  if (!permission) return true;
  return hasPermission(user, permission);
}

export function canViewModule(user: AuthUser | null, moduleKey: string): boolean {
  const mapped = MODULE_PERMISSION_MAP[moduleKey];
  if (!mapped) return true;
  const moduleName = mapped.split(".")[0];
  return hasAnyPermission(user, [`${moduleName}.view`, `${moduleName}.open`]);
}

export function canOpenModule(user: AuthUser | null, moduleKey: string): boolean {
  return canAccessModule(user, moduleKey);
}
