import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import axios from "axios";

import masterAdminApi from "../lib/masterAdminApi";
import { MASTER_ADMIN_AUTH_TOKEN_KEY, MASTER_ADMIN_AUTH_USER_KEY } from "../lib/masterAdminAuthStorage";

export type MasterAdminUser = {
  id: number;
  username: string;
  email: string;
  full_name: string;
  role: string;
  is_active: boolean;
};

type MasterAdminLoginResponse = {
  access_token: string;
  user: MasterAdminUser;
};

type MasterAdminAuthContextShape = {
  user: MasterAdminUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => void;
};

const MasterAdminAuthContext = createContext<MasterAdminAuthContextShape | null>(null);

function parseUser(raw: string | null): MasterAdminUser | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as MasterAdminUser;
  } catch {
    return null;
  }
}

function extractErrorMessage(error: unknown, fallback: string): string {
  const err = error as { response?: { data?: { detail?: string } }; message?: string };
  return err?.response?.data?.detail || err?.message || fallback;
}

function shouldClearSessionFromBootstrapError(error: unknown): boolean {
  if (error instanceof Error && /master admin access/i.test(error.message || "")) return true;
  if (!axios.isAxiosError(error)) return false;
  const status = Number(error.response?.status || 0);
  return status === 401 || status === 403;
}

export function MasterAdminAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<MasterAdminUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const token = localStorage.getItem(MASTER_ADMIN_AUTH_TOKEN_KEY);
    const storedUser = parseUser(localStorage.getItem(MASTER_ADMIN_AUTH_USER_KEY));
    const hasStoredUser = Boolean(storedUser);

    if (!token || !storedUser) {
      setLoading(false);
      return;
    }

    async function bootstrap() {
      try {
        const response = await masterAdminApi.get<MasterAdminUser>("/auth/me", { timeout: 20_000 });
        const me = response.data;
        if (cancelled) return;
        if ((me.role || "").toUpperCase() !== "MASTER_ADMIN") {
          throw new Error("You do not have Master Admin access.");
        }
        localStorage.setItem(MASTER_ADMIN_AUTH_USER_KEY, JSON.stringify(me));
        setUser(me);
      } catch (error) {
        if (cancelled) return;
        if (shouldClearSessionFromBootstrapError(error)) {
          localStorage.removeItem(MASTER_ADMIN_AUTH_TOKEN_KEY);
          localStorage.removeItem(MASTER_ADMIN_AUTH_USER_KEY);
          setUser(null);
        }
      } finally {
        if (!cancelled && !hasStoredUser) {
          setLoading(false);
        }
      }
    }

    setUser(storedUser);
    // Avoid blocking the full master-admin shell while /auth/me revalidates.
    setLoading(false);
    bootstrap();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<MasterAdminAuthContextShape>(
    () => ({
      user,
      loading,
      login: async (email: string, password: string) => {
        try {
          const response = await masterAdminApi.post<MasterAdminLoginResponse>("/auth/master-admin/login", { email, password });
          const payload = response.data;
          localStorage.setItem(MASTER_ADMIN_AUTH_TOKEN_KEY, payload.access_token);
          localStorage.setItem(MASTER_ADMIN_AUTH_USER_KEY, JSON.stringify(payload.user));
          setUser(payload.user);
        } catch (error) {
          throw new Error(extractErrorMessage(error, "Server error, please try again."));
        }
      },
      logout: () => {
        masterAdminApi.post("/auth/logout").catch(() => undefined);
        localStorage.removeItem(MASTER_ADMIN_AUTH_TOKEN_KEY);
        localStorage.removeItem(MASTER_ADMIN_AUTH_USER_KEY);
        setUser(null);
      }
    }),
    [loading, user]
  );

  return <MasterAdminAuthContext.Provider value={value}>{children}</MasterAdminAuthContext.Provider>;
}

export function useMasterAdminAuth() {
  const context = useContext(MasterAdminAuthContext);
  if (!context) {
    throw new Error("useMasterAdminAuth must be used inside MasterAdminAuthProvider");
  }
  return context;
}
