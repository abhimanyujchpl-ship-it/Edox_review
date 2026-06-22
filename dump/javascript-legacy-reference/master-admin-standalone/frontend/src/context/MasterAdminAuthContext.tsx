import { createContext, useContext, useMemo, useState } from "react";

type AuthCtx = {
  token: string | null;
  setToken: (token: string | null) => void;
};

const AuthContext = createContext<AuthCtx | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setTokenState] = useState<string | null>(localStorage.getItem("master_admin_token"));
  const setToken = (value: string | null) => {
    setTokenState(value);
    if (value) localStorage.setItem("master_admin_token", value);
    else localStorage.removeItem("master_admin_token");
  };
  const value = useMemo(() => ({ token, setToken }), [token]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
