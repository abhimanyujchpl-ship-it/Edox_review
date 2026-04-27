import React, { createContext, useContext, useEffect, useMemo, useState } from "react";

type Client = { id: string; name: string; role: "ADMIN" | "ACCOUNTANT" | "VIEWER"; isActive?: boolean };
type Workspace = { id: string; name: string; isActive?: boolean; clients: Client[] };
type User = { id: string; name: string; email: string };
type ApiClient = {
  get: (path: string) => Promise<{ data: unknown; status: number }>;
  post: (path: string, body?: unknown) => Promise<{ data: unknown; status: number }>;
  put: (path: string, body?: unknown) => Promise<{ data: unknown; status: number }>;
  delete: (path: string) => Promise<{ data: unknown; status: number }>;
};
type AuthState = {
  user: User | null;
  token: string | null;
  workspaces: Workspace[];
  activeWorkspaceId: string | null;
  activeClientId: string | null;
  setActiveWorkspaceId: (id: string) => void;
  setActiveClientId: (id: string) => void;
  companies: Client[];
  activeCompanyId: string | null;
  setActiveCompanyId: (id: string) => void;
  refreshTenancy: () => Promise<void>;
  login: (args: { email: string; password: string }) => Promise<void>;
  logout: () => void;
  apiClient: ApiClient;
};

const AuthContext = createContext<AuthState | null>(null);

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem("token"));
  const [user, setUser] = useState<User | null>(() => {
    const raw = localStorage.getItem("user");
    return raw ? (JSON.parse(raw) as User) : null;
  });
  const [workspaces, setWorkspaces] = useState<Workspace[]>(() => {
    const raw = localStorage.getItem("workspaces");
    return raw ? (JSON.parse(raw) as Workspace[]) : [];
  });
  const [activeWorkspaceId, setActiveWorkspaceIdState] = useState<string | null>(() => localStorage.getItem("activeWorkspaceId"));
  const [activeClientId, setActiveClientIdState] = useState<string | null>(() => localStorage.getItem("activeClientId"));

  useEffect(() => {
    if (token) localStorage.setItem("token", token);
    else localStorage.removeItem("token");
  }, [token]);

  useEffect(() => {
    if (user) localStorage.setItem("user", JSON.stringify(user));
    else localStorage.removeItem("user");
  }, [user]);

  useEffect(() => {
    localStorage.setItem("workspaces", JSON.stringify(workspaces));
  }, [workspaces]);

  useEffect(() => {
    if (activeWorkspaceId) localStorage.setItem("activeWorkspaceId", activeWorkspaceId);
    else localStorage.removeItem("activeWorkspaceId");
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (activeClientId) localStorage.setItem("activeClientId", activeClientId);
    else localStorage.removeItem("activeClientId");
  }, [activeClientId]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWorkspaceId) ?? null,
    [workspaces, activeWorkspaceId]
  );
  const activeClient = useMemo(
    () => activeWorkspace?.clients.find((c) => c.id === activeClientId) ?? null,
    [activeWorkspace, activeClientId]
  );

  const companies = activeWorkspace?.clients ?? [];
  const activeCompanyId = activeClientId;

  const apiClient = useMemo<ApiClient>(() => {
    const request = async (method: string, path: string, body?: unknown) => {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;
      if (activeWorkspaceId) headers["x-workspace-id"] = activeWorkspaceId;
      if (activeClientId) headers["x-company-id"] = activeClientId;
      if (body !== undefined) headers["Content-Type"] = "application/json";

      let res: Response;
      try {
        res = await fetch(`${API_URL}${path}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined
        });
      } catch (networkError) {
        const message =
          networkError instanceof Error && networkError.message
            ? networkError.message
            : "Network error";
        throw new Error(`Unable to reach API (${API_URL}). ${message}. Make sure backend is running.`);
      }

      let data: unknown = null;
      try {
        data = await res.json();
      } catch {
        data = null;
      }

      if (!res.ok) {
        const message = typeof data === "object" && data && "message" in data ? String((data as { message?: unknown }).message ?? "") : "";
        throw new Error(message || `Request failed (${res.status})`);
      }

      return { data, status: res.status };
    };

    return {
      get: (path: string) => request("GET", path),
      post: (path: string, body?: unknown) => request("POST", path, body),
      put: (path: string, body?: unknown) => request("PUT", path, body),
      delete: (path: string) => request("DELETE", path)
    };
  }, [activeClientId, activeWorkspaceId, token]);

  const login = async (args: { email: string; password: string }) => {
    const res = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args)
    });
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    if (!res.ok) throw new Error(json?.message ?? json?.error ?? `Login failed (${res.status})`);
    if (!json?.token) throw new Error("Login failed: missing token from server");
    setToken(json.token);
    setUser(json.user ?? { id: "1", name: args.email.split("@")[0], email: args.email });
    const nextWorkspaces = (json.workspaces ?? []) as Workspace[];
    setWorkspaces(nextWorkspaces);
    const firstWorkspace = nextWorkspaces[0] ?? null;
    setActiveWorkspaceIdState(firstWorkspace?.id ?? null);
    setActiveClientIdState(null);
  };

  const refreshTenancy = async () => {
    if (!token) return;
    const res = await fetch(`${API_URL}/admin/workspaces`, {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return;
    const json = await res.json();
    const nextWorkspaces = (json.workspaces ?? []) as Workspace[];
    setWorkspaces(nextWorkspaces);
    if (!nextWorkspaces.find((w) => w.id === activeWorkspaceId)) {
      const firstWorkspace = nextWorkspaces[0] ?? null;
      setActiveWorkspaceIdState(firstWorkspace?.id ?? null);
      setActiveClientIdState(null);
      return;
    }
    const currentWorkspace = nextWorkspaces.find((w) => w.id === activeWorkspaceId) ?? null;
    if (currentWorkspace && !currentWorkspace.clients.find((c) => c.id === activeClientId)) {
      setActiveClientIdState(null);
    }
  };

  const logout = () => {
    setToken(null);
    setUser(null);
    setWorkspaces([]);
    setActiveWorkspaceIdState(null);
    setActiveClientIdState(null);
  };

  const setActiveWorkspaceId = (id: string) => {
    setActiveWorkspaceIdState(id);
    // Don't auto-select client, let user choose
    setActiveClientIdState(null);
  };

  const setActiveClientId = (id: string) => {
    for (const workspace of workspaces) {
      const client = workspace.clients.find((c) => c.id === id);
      if (client) {
        setActiveWorkspaceIdState(workspace.id);
        setActiveClientIdState(client.id);
        return;
      }
    }
  };

  const value = useMemo<AuthState>(
    () => ({
      user,
      token,
      workspaces,
      activeWorkspaceId,
      activeClientId,
      setActiveWorkspaceId,
      setActiveClientId,
      companies,
      activeCompanyId,
      setActiveCompanyId: setActiveClientId,
      refreshTenancy,
      login,
      logout,
      apiClient
    }),
    [user, token, workspaces, activeWorkspaceId, activeClientId, companies, activeCompanyId, apiClient]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("AuthProvider missing");
  return ctx;
}

export function authHeaders(token: string, workspaceId: string, companyId: string) {
  return {
    Authorization: `Bearer ${token}`,
    "x-workspace-id": workspaceId,
    "x-company-id": companyId
  };
}
