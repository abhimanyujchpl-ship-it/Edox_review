import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import api from "../lib/api";
import { AUTH_TOKEN_KEY, AUTH_USER_KEY, SELECTED_LICENSE_EVENT, SELECTED_LICENSE_KEY } from "../lib/authStorage";

export type AccessibleLicense = {
  id: number;
  license_name: string;
  owner_username: string | null;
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
      created_at: parsed.created_at ?? null,
    };
  } catch {
    return null;
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const err = error as {
    response?: {
      data?: {
        detail?: string;
      };
    };
    message?: string;
  };
  return err?.response?.data?.detail || err?.message || fallback;
}

function persistSession(nextUser: AuthUser, nextToken: string) {
  localStorage.setItem(AUTH_USER_KEY, JSON.stringify(nextUser));
  localStorage.setItem(AUTH_TOKEN_KEY, nextToken);
}

function persistSelectedLicense(nextLicenseId: number | null) {
  if (nextLicenseId && nextLicenseId > 0) {
    localStorage.setItem(SELECTED_LICENSE_KEY, String(nextLicenseId));
  } else {
    localStorage.removeItem(SELECTED_LICENSE_KEY);
  }
  window.dispatchEvent(new CustomEvent(SELECTED_LICENSE_EVENT, { detail: { licenseId: nextLicenseId } }));
}

function clearSession() {
  localStorage.removeItem(AUTH_USER_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
  localStorage.removeItem(SELECTED_LICENSE_KEY);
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
        const response = await api.get<AuthUser>("/auth/me");
        if (cancelled) return;
        const me = response.data;
        persistSession(me, storedToken);
        setUser(me);
        const nextLicenseId = resolveSelectedLicenseId(me, parseLicenseId(localStorage.getItem(SELECTED_LICENSE_KEY)));
        setSelectedLicenseIdState(nextLicenseId);
        persistSelectedLicense(nextLicenseId);
      } catch {
        if (cancelled) return;
        clearSession();
        setUser(null);
        setToken(null);
        setSelectedLicenseIdState(null);
        persistSelectedLicense(null);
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
      setSelectedLicenseId: (licenseId: number | null) => {
        const nextLicenseId = resolveSelectedLicenseId(user, licenseId);
        setSelectedLicenseIdState(nextLicenseId);
        persistSelectedLicense(nextLicenseId);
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
