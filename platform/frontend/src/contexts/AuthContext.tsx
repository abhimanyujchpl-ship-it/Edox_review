import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import axios from "axios";
import api from "../lib/api";
import { AUTH_TOKEN_KEY, AUTH_USER_KEY, SELECTED_LICENSE_EVENT, SELECTED_LICENSE_KEY } from "../lib/authStorage";

export type AccessibleLicense = {
  id: number;
  license_name: string;
  owner_username: string | null;
};

export type AllowedAccess = {
  modules: string[];
  entities: Record<string, string[]>;
};

export type AuthUser = {
  id: number;
  username: string;
  email: string;
  phone: string | null;
  full_name: string;
  role: string;
  is_active: boolean;
  has_license_access: boolean;
  license_count: number;
  primary_license_name: string | null;
  active_license_id: number | null;
  accessible_licenses: AccessibleLicense[];
  permissions: string[];
  modules: string[];
  allowed_features: string[];
  allowed_access: AllowedAccess;
  effective_features: string[];
  effective_access: AllowedAccess;
  license_id?: number | null;
  workspace_id?: number | null;
  is_business_owner?: boolean;
  license_status?: string | null;
  license_expiry?: string | null;
  license_updated_at?: string | null;
  license_permission_version?: number | null;
  license_allowed_features?: string[];
  license_allowed_access?: AllowedAccess;
  assignable_features?: string[];
  assignable_access?: AllowedAccess;
  license_is_active?: boolean;
  license_is_expired?: boolean;
  license_is_read_only?: boolean;
  workspace_role?: string;
  has_user_access_override?: boolean;
  is_assigned_user?: boolean;
  license_owner_id?: number | null;
  assignment_id?: number | null;
  assignment_status?: string | null;
  assigned_group_ids?: number[];
  assigned_entity_ids?: number[];
  assignment_permissions?: Record<string, boolean>;
  assignment_updated_at?: string | null;
  permission_version?: number | null;
  updated_at?: string | null;
  owner_included?: boolean;
  max_additional_users?: number;
  total_allowed_users?: number;
  assigned_users_used?: number;
  current_active_users?: number;
  available_slots?: number;
  created_at?: string | null;
};

type AuthContextShape = {
  user: AuthUser | null;
  token: string | null;
  selectedLicenseId: number | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (payload: {
    username: string;
    email: string;
    full_name: string;
    password: string;
  }) => Promise<void>;
  resetPassword: (email: string, newPassword: string) => Promise<void>;
  refreshUser: (licenseId?: number | null) => Promise<void>;
  setSelectedLicenseId: (licenseId: number | null) => void;
  logout: () => void;
};

type AuthLoginResponse = {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: AuthUser;
};

const AuthContext = createContext<AuthContextShape | null>(null);

function parseLicenseId(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function resolveSelectedLicenseId(user: AuthUser | null, preferredId?: number | null): number | null {
  if (!user || !user.accessible_licenses?.length) return null;
  const ids = user.accessible_licenses.map((item) => item.id);
  if (ids.length === 1) return ids[0];
  if (preferredId && ids.includes(preferredId)) return preferredId;
  if (user.active_license_id && ids.includes(user.active_license_id)) return user.active_license_id;
  return ids[0];
}

function parseStoredUser(raw: string | null): AuthUser | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AuthUser>;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.id !== "number" || !parsed.username || !parsed.email) return null;
    const accessibleLicenses = Array.isArray(parsed.accessible_licenses)
      ? parsed.accessible_licenses
          .map((item) => {
            const row = item as Partial<AccessibleLicense>;
            if (!row || typeof row.id !== "number" || !row.license_name) return null;
            return {
              id: row.id,
              license_name: row.license_name,
              owner_username: row.owner_username ?? null,
            } satisfies AccessibleLicense;
          })
          .filter((item): item is AccessibleLicense => item !== null)
      : [];

    const normalizeAllowedAccess = (value: unknown): AllowedAccess => {
      if (!value || typeof value !== "object") return { modules: [], entities: {} };
      const payload = value as Record<string, unknown>;
      const modules = Array.isArray(payload.modules)
        ? payload.modules.filter((item): item is string => typeof item === "string")
        : [];
      const entitiesPayload = payload.entities && typeof payload.entities === "object" ? (payload.entities as Record<string, unknown>) : {};
      const entities: Record<string, string[]> = {};
      for (const [moduleKey, entityList] of Object.entries(entitiesPayload)) {
        if (!Array.isArray(entityList)) continue;
        const values = entityList.filter((item): item is string => typeof item === "string");
        if (values.length) entities[moduleKey] = values;
      }
      return { modules, entities };
    };

    return {
      id: parsed.id,
      username: parsed.username,
      email: parsed.email,
      phone: parsed.phone ?? null,
      full_name: parsed.full_name || parsed.username,
      role: parsed.role || "admin",
      is_active: parsed.is_active ?? true,
      has_license_access: parsed.has_license_access ?? true,
      license_count: typeof parsed.license_count === "number" ? parsed.license_count : parsed.has_license_access === false ? 0 : 1,
      primary_license_name: parsed.primary_license_name ?? null,
      active_license_id: typeof parsed.active_license_id === "number" ? parsed.active_license_id : null,
      accessible_licenses: accessibleLicenses,
      permissions: Array.isArray((parsed as { permissions?: unknown[] }).permissions)
        ? ((parsed as { permissions?: unknown[] }).permissions || []).filter((item): item is string => typeof item === "string")
        : [],
      modules: Array.isArray((parsed as { modules?: unknown[] }).modules)
        ? ((parsed as { modules?: unknown[] }).modules || []).filter((item): item is string => typeof item === "string")
        : [],
      allowed_features: Array.isArray((parsed as { allowed_features?: unknown[] }).allowed_features)
        ? ((parsed as { allowed_features?: unknown[] }).allowed_features || []).filter((item): item is string => typeof item === "string")
        : [],
      allowed_access: normalizeAllowedAccess((parsed as { allowed_access?: unknown }).allowed_access),
      effective_features: Array.isArray((parsed as { effective_features?: unknown[] }).effective_features)
        ? ((parsed as { effective_features?: unknown[] }).effective_features || []).filter((item): item is string => typeof item === "string")
        : [],
      effective_access: normalizeAllowedAccess((parsed as { effective_access?: unknown }).effective_access),
      license_id: typeof (parsed as { license_id?: unknown }).license_id === "number" ? (parsed as { license_id: number }).license_id : null,
      workspace_id: typeof (parsed as { workspace_id?: unknown }).workspace_id === "number" ? (parsed as { workspace_id: number }).workspace_id : null,
      is_business_owner: Boolean((parsed as { is_business_owner?: unknown }).is_business_owner),
      license_status: typeof (parsed as { license_status?: unknown }).license_status === "string" ? String((parsed as { license_status: string }).license_status) : null,
      license_expiry: typeof (parsed as { license_expiry?: unknown }).license_expiry === "string" ? String((parsed as { license_expiry: string }).license_expiry) : null,
      license_updated_at: typeof (parsed as { license_updated_at?: unknown }).license_updated_at === "string" ? String((parsed as { license_updated_at: string }).license_updated_at) : null,
      license_permission_version: typeof (parsed as { license_permission_version?: unknown }).license_permission_version === "number" ? (parsed as { license_permission_version: number }).license_permission_version : null,
      license_allowed_features: Array.isArray((parsed as { license_allowed_features?: unknown[] }).license_allowed_features)
        ? ((parsed as { license_allowed_features?: unknown[] }).license_allowed_features || []).filter((item): item is string => typeof item === "string")
        : [],
      license_allowed_access: normalizeAllowedAccess((parsed as { license_allowed_access?: unknown }).license_allowed_access),
      assignable_features: Array.isArray((parsed as { assignable_features?: unknown[] }).assignable_features)
        ? ((parsed as { assignable_features?: unknown[] }).assignable_features || []).filter((item): item is string => typeof item === "string")
        : [],
      assignable_access: normalizeAllowedAccess((parsed as { assignable_access?: unknown }).assignable_access),
      license_is_active: Boolean((parsed as { license_is_active?: unknown }).license_is_active),
      license_is_expired: Boolean((parsed as { license_is_expired?: unknown }).license_is_expired),
      license_is_read_only: Boolean((parsed as { license_is_read_only?: unknown }).license_is_read_only),
      workspace_role: typeof (parsed as { workspace_role?: unknown }).workspace_role === "string" ? String((parsed as { workspace_role: string }).workspace_role) : "viewer",
      has_user_access_override: Boolean((parsed as { has_user_access_override?: unknown }).has_user_access_override),
      is_assigned_user: Boolean((parsed as { is_assigned_user?: unknown }).is_assigned_user),
      license_owner_id: typeof (parsed as { license_owner_id?: unknown }).license_owner_id === "number" ? (parsed as { license_owner_id: number }).license_owner_id : null,
      assignment_id: typeof (parsed as { assignment_id?: unknown }).assignment_id === "number" ? (parsed as { assignment_id: number }).assignment_id : null,
      assignment_status: typeof (parsed as { assignment_status?: unknown }).assignment_status === "string" ? String((parsed as { assignment_status: string }).assignment_status) : null,
      assigned_group_ids: Array.isArray((parsed as { assigned_group_ids?: unknown[] }).assigned_group_ids)
        ? ((parsed as { assigned_group_ids?: unknown[] }).assigned_group_ids || [])
            .map((item) => Number(item))
            .filter((item) => Number.isInteger(item) && item > 0)
        : [],
      assigned_entity_ids: Array.isArray((parsed as { assigned_entity_ids?: unknown[] }).assigned_entity_ids)
        ? ((parsed as { assigned_entity_ids?: unknown[] }).assigned_entity_ids || [])
            .map((item) => Number(item))
            .filter((item) => Number.isInteger(item) && item > 0)
        : [],
      assignment_permissions:
        (parsed as { assignment_permissions?: unknown }).assignment_permissions &&
        typeof (parsed as { assignment_permissions?: unknown }).assignment_permissions === "object"
          ? Object.fromEntries(
              Object.entries((parsed as { assignment_permissions: Record<string, unknown> }).assignment_permissions).map(([key, value]) => [key, Boolean(value)])
            )
          : {},
      assignment_updated_at:
        typeof (parsed as { assignment_updated_at?: unknown }).assignment_updated_at === "string"
          ? String((parsed as { assignment_updated_at: string }).assignment_updated_at)
          : null,
      permission_version:
        typeof (parsed as { permission_version?: unknown }).permission_version === "number"
          ? (parsed as { permission_version: number }).permission_version
          : null,
      updated_at:
        typeof (parsed as { updated_at?: unknown }).updated_at === "string"
          ? String((parsed as { updated_at: string }).updated_at)
          : null,
      owner_included: Boolean((parsed as { owner_included?: unknown }).owner_included ?? true),
      max_additional_users: typeof (parsed as { max_additional_users?: unknown }).max_additional_users === "number" ? (parsed as { max_additional_users: number }).max_additional_users : 0,
      total_allowed_users: typeof (parsed as { total_allowed_users?: unknown }).total_allowed_users === "number" ? (parsed as { total_allowed_users: number }).total_allowed_users : 0,
      assigned_users_used: typeof (parsed as { assigned_users_used?: unknown }).assigned_users_used === "number" ? (parsed as { assigned_users_used: number }).assigned_users_used : 0,
      current_active_users: typeof (parsed as { current_active_users?: unknown }).current_active_users === "number" ? (parsed as { current_active_users: number }).current_active_users : 0,
      available_slots: typeof (parsed as { available_slots?: unknown }).available_slots === "number" ? (parsed as { available_slots: number }).available_slots : 0,
      created_at: parsed.created_at ?? null,
    };
  } catch {
    return null;
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const detailToString = (detail: unknown): string | null => {
    if (!detail) return null;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      const first = detail[0];
      if (typeof first === "string") return first;
      if (first && typeof first === "object") {
        const message = (first as { msg?: unknown }).msg;
        if (typeof message === "string" && message.trim()) return message;
      }
      return null;
    }
    if (typeof detail === "object") {
      const message = (detail as { message?: unknown }).message;
      if (typeof message === "string" && message.trim()) return message;
    }
    return null;
  };

  if (axios.isAxiosError(error)) {
    if (!error.response) {
      const code = String(error.code || "").toUpperCase();
      if (code === "ECONNABORTED" || /timeout/i.test(String(error.message || ""))) {
        return "Backend request timed out. Platform backend is running, but database/network connectivity is unavailable.";
      }
      return "Network Error: Unable to connect to the EDOX backend.";
    }

    const status = error.response.status;
    const detail = detailToString((error.response.data as { detail?: unknown } | undefined)?.detail);

    if (status === 401) return detail || "Invalid email or password.";
    if (status === 403) return detail || "Access denied.";
    if (status === 404) return detail || "Login endpoint not found. Check API route.";
    if (status === 409) return detail || "Conflict while processing request.";
    if (status === 400 || status === 422) return detail || "Validation failed. Please check your input.";
    if (status >= 500) return detail || "Backend error. Please check server logs.";

    return detail || error.message || fallback;
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

function shouldClearSessionFromBootstrapError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = Number(error.response?.status || 0);
  return status === 401 || status === 403;
}

function persistSession(nextUser: AuthUser, nextToken: string) {
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(nextUser));
  localStorage.setItem(AUTH_TOKEN_KEY, nextToken);
}

function persistSelectedLicense(nextLicenseId: number | null) {
  const normalized = nextLicenseId && nextLicenseId > 0 ? String(nextLicenseId) : null;
  const previous = localStorage.getItem(SELECTED_LICENSE_KEY);
  if (previous === normalized) {
    return;
  }

  if (normalized) {
    localStorage.setItem(SELECTED_LICENSE_KEY, normalized);
  } else {
    localStorage.removeItem(SELECTED_LICENSE_KEY);
  }

  window.dispatchEvent(new CustomEvent(SELECTED_LICENSE_EVENT, { detail: { licenseId: nextLicenseId } }));
}

function clearSession() {
  localStorage.removeItem(AUTH_USER_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(SELECTED_LICENSE_KEY);
  localStorage.removeItem("auth_token");
  localStorage.removeItem("access_token");
  localStorage.removeItem("token");
  sessionStorage.removeItem(AUTH_TOKEN_KEY);
  sessionStorage.removeItem("auth_token");
  sessionStorage.removeItem("access_token");
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [selectedLicenseId, setSelectedLicenseIdState] = useState<number | null>(parseLicenseId(localStorage.getItem(SELECTED_LICENSE_KEY)));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const storedToken = localStorage.getItem(AUTH_TOKEN_KEY);
      const storedUser = parseStoredUser(localStorage.getItem(AUTH_USER_KEY));
      const hasStoredUser = Boolean(storedUser);
      if (!storedToken) {
        setLoading(false);
        return;
      }

      setToken(storedToken);
      if (storedUser) {
        setUser(storedUser);
        const preselected = resolveSelectedLicenseId(storedUser, parseLicenseId(localStorage.getItem(SELECTED_LICENSE_KEY)));
        setSelectedLicenseIdState(preselected);
        persistSelectedLicense(preselected);
        // Avoid blocking the full app shell while /auth/me revalidates.
        setLoading(false);
      }

      try {
        const response = await api.get<AuthUser>("/auth/me", { timeout: 20_000 });
        if (cancelled) return;
        const me = response.data;
        persistSession(me, storedToken);
        setUser(me);
        const nextLicenseId = resolveSelectedLicenseId(me, parseLicenseId(localStorage.getItem(SELECTED_LICENSE_KEY)));
        setSelectedLicenseIdState(nextLicenseId);
        persistSelectedLicense(nextLicenseId);
      } catch (error) {
        if (cancelled) return;
        if (shouldClearSessionFromBootstrapError(error)) {
          clearSession();
          setUser(null);
          setToken(null);
          setSelectedLicenseIdState(null);
          persistSelectedLicense(null);
        }
      } finally {
        if (!cancelled && !hasStoredUser) {
          setLoading(false);
        }
      }
    }

    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<AuthContextShape>(
    () => ({
      user,
      token,
      selectedLicenseId,
      loading,
      login: async (username: string, password: string) => {
        try {
          const response = await api.post<AuthLoginResponse>("/auth/login", { username, password });
          const payload = response.data;
          persistSession(payload.user, payload.access_token);
          setUser(payload.user);
          setToken(payload.access_token);
          const nextLicenseId = resolveSelectedLicenseId(payload.user, parseLicenseId(localStorage.getItem(SELECTED_LICENSE_KEY)));
          setSelectedLicenseIdState(nextLicenseId);
          persistSelectedLicense(nextLicenseId);
        } catch (error) {
          throw new Error(extractErrorMessage(error, "Invalid username or password."));
        }
      },
      register: async ({ username, email, full_name, password }) => {
        try {
          const response = await api.post<AuthLoginResponse>("/auth/register", {
            username,
            email,
            full_name,
            password,
          });
          const payload = response.data;
          persistSession(payload.user, payload.access_token);
          setUser(payload.user);
          setToken(payload.access_token);
          const nextLicenseId = resolveSelectedLicenseId(payload.user, parseLicenseId(localStorage.getItem(SELECTED_LICENSE_KEY)));
          setSelectedLicenseIdState(nextLicenseId);
          persistSelectedLicense(nextLicenseId);
        } catch (error) {
          throw new Error(extractErrorMessage(error, "Sign up failed. Please try again."));
        }
      },
      resetPassword: async (email: string, newPassword: string) => {
        try {
          await api.post("/auth/reset-password", {
            email,
            new_password: newPassword,
          });
        } catch (error) {
          throw new Error(extractErrorMessage(error, "Password reset failed."));
        }
      },
      refreshUser: async (licenseId?: number | null) => {
        const activeToken = token || localStorage.getItem(AUTH_TOKEN_KEY);
        if (!activeToken) return;
        const preferredLicenseId = resolveSelectedLicenseId(user, licenseId ?? selectedLicenseId);
        const response = await api.get<AuthUser>("/auth/me", {
          headers: preferredLicenseId ? { "x-license-id": String(preferredLicenseId) } : undefined,
        });
        const refreshedUser = response.data;
        persistSession(refreshedUser, activeToken);
        setUser(refreshedUser);
        const nextLicenseId = resolveSelectedLicenseId(refreshedUser, preferredLicenseId);
        setSelectedLicenseIdState(nextLicenseId);
        persistSelectedLicense(nextLicenseId);
        if (!token) {
          setToken(activeToken);
        }
      },
      setSelectedLicenseId: (licenseId: number | null) => {
        const nextLicenseId = resolveSelectedLicenseId(user, licenseId);
        setSelectedLicenseIdState(nextLicenseId);
        persistSelectedLicense(nextLicenseId);
        if (!token) return;
        void api
          .get<AuthUser>("/auth/me", {
            headers: nextLicenseId ? { "x-license-id": String(nextLicenseId) } : undefined,
          })
          .then((response) => {
            const refreshedUser = response.data;
            persistSession(refreshedUser, token);
            setUser(refreshedUser);
          })
          .catch(() => undefined);
      },
      logout: () => {
        const currentToken = localStorage.getItem(AUTH_TOKEN_KEY);
        if (currentToken) {
          api.post("/auth/logout").catch(() => undefined);
        }
        clearSession();
        setUser(null);
        setToken(null);
        setSelectedLicenseIdState(null);
        persistSelectedLicense(null);
      },
    }),
    [loading, selectedLicenseId, token, user]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return context;
}
