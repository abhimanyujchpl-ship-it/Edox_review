import { createContext, useContext, useMemo, useState } from "react";

type AuthCtx = {
  token: string | null;
  setToken: (token: string | null) => void;
};

const AuthContext = createContext<AuthCtx | null>(null);

const readStoredToken = () => {
  try {
    return localStorage.getItem("master_admin_token");
  } catch {
    return null;
  }
};

const writeStoredToken = (value: string | null) => {
  try {
    if (value) localStorage.setItem("master_admin_token", value);
    else localStorage.removeItem("master_admin_token");
  } catch {
    // Ignore storage access issues and keep the in-memory session alive.
  }
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setTokenState] = useState<string | null>(() => readStoredToken());
  const setToken = (value: string | null) => {
    setTokenState(value);
    writeStoredToken(value);
  };
  const value = useMemo(() => ({ token, setToken }), [token]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
