import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import api from "../lib/api";
import { AUTH_TOKEN_KEY, AUTH_USER_KEY } from "../lib/authStorage";

export type AuthUser = {
  id: number;
  username: string;
  email: string;
  phone: string | null;
  full_name: string;
  role: string;
  is_active: boolean;
  created_at?: string | null;
};

type AuthContextShape = {
  user: AuthUser | null;
  token: string | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  register: (payload: {
    username: string;
    email: string;
    full_name: string;
    password: string;
  }) => Promise<void>;
  resetPassword: (email: string, newPassword: string) => Promise<void>;
  logout: () => void;
};

type AuthLoginResponse = {
  access_token: string;
  token_type: string;
  expires_at: string;
  user: AuthUser;
};

const AuthContext = createContext<AuthContextShape | null>(null);

function parseStoredUser(raw: string | null): AuthUser | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as AuthUser;
    if (!parsed || typeof parsed !== "object") return null;
    if (typeof parsed.id !== "number" || !parsed.username || !parsed.email) return null;
    return parsed;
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

function clearSession() {
  localStorage.removeItem(AUTH_USER_KEY);
  localStorage.removeItem(AUTH_TOKEN_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const storedToken = localStorage.getItem(AUTH_TOKEN_KEY);
      const storedUser = parseStoredUser(localStorage.getItem(AUTH_USER_KEY));
      if (!storedToken) {
        setLoading(false);
        return;
      }

      setToken(storedToken);
      if (storedUser) setUser(storedUser);

      try {
        const response = await api.get<AuthUser>("/auth/me");
        if (cancelled) return;
        const me = response.data;
        persistSession(me, storedToken);
        setUser(me);
      } catch {
        if (cancelled) return;
        clearSession();
        setUser(null);
        setToken(null);
      } finally {
        if (!cancelled) setLoading(false);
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
      loading,
      login: async (username: string, password: string) => {
        try {
          const response = await api.post<AuthLoginResponse>("/auth/login", { username, password });
          const payload = response.data;
          persistSession(payload.user, payload.access_token);
          setUser(payload.user);
          setToken(payload.access_token);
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
      logout: () => {
        const currentToken = localStorage.getItem(AUTH_TOKEN_KEY);
        if (currentToken) {
          api.post("/auth/logout").catch(() => undefined);
        }
        clearSession();
        setUser(null);
        setToken(null);
      },
    }),
    [loading, token, user]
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
