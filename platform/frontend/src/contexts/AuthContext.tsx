import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

type StoredUser = {
  id: number;
  username: string;
  email: string;
  phone: string;
  full_name: string;
  role: string;
  is_active: boolean;
  password: string;
};

export type AuthUser = Omit<StoredUser, "password">;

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

const AUTH_USERS_KEY = "local_auth_users";
const AUTH_USER_KEY = "local_auth_user";
const AUTH_TOKEN_KEY = "local_auth_token";

const DEFAULT_USERS: StoredUser[] = [
  {
    id: 1,
    username: "admin",
    email: "admin@local.app",
    phone: "+91-9000000001",
    full_name: "Admin User",
    role: "admin",
    is_active: true,
    password: "admin123"
  },
  {
    id: 2,
    username: "sai",
    email: "sai@local.app",
    phone: "+91-9000000002",
    full_name: "Sai User",
    role: "admin",
    is_active: true,
    password: "Sai2.0"
  }
];

const AuthContext = createContext<AuthContextShape | null>(null);

function toAuthUser(user: StoredUser): AuthUser {
  const { password: _password, ...authUser } = user;
  return authUser;
}

function readUsers(): StoredUser[] {
  const raw = localStorage.getItem(AUTH_USERS_KEY);
  if (!raw) {
    localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(DEFAULT_USERS));
    return [...DEFAULT_USERS];
  }

  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) throw new Error("Invalid user data");
    const users = (parsed as Partial<StoredUser>[]).map((item, index) => ({
      id: typeof item.id === "number" ? item.id : index + 1,
      username: item.username || "",
      email: item.email || "",
      phone: item.phone || "",
      full_name: item.full_name || item.username || "",
      role: item.role || "admin",
      is_active: item.is_active ?? true,
      password: item.password || ""
    }));
    const existingUsernames = new Set(users.map((item) => item.username.toLowerCase()));
    const missingDefaults = DEFAULT_USERS.filter(
      (item) => !existingUsernames.has(item.username.toLowerCase())
    );
    if (missingDefaults.length > 0) {
      const nextUsers = [...users, ...missingDefaults];
      localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(nextUsers));
      return nextUsers;
    }
    return users;
  } catch {
    localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(DEFAULT_USERS));
    return [...DEFAULT_USERS];
  }
}

function writeUsers(users: StoredUser[]) {
  localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(users));
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const storedToken = localStorage.getItem(AUTH_TOKEN_KEY);
    const storedUser = localStorage.getItem(AUTH_USER_KEY);

    if (storedToken && storedUser) {
      try {
        setToken(storedToken);
        setUser(JSON.parse(storedUser) as AuthUser);
      } catch {
        localStorage.removeItem(AUTH_TOKEN_KEY);
        localStorage.removeItem(AUTH_USER_KEY);
      }
    }

    setLoading(false);
  }, []);

  const value = useMemo<AuthContextShape>(
    () => ({
      user,
      token,
      loading,
      login: async (username: string, password: string) => {
        const uname = username.trim().toLowerCase();
        const users = readUsers();

        const matched = users.find(
          (item) =>
            item.username.toLowerCase() === uname ||
            item.email.toLowerCase() === uname
        );

        if (!matched || matched.password !== password) {
          throw new Error("Invalid username or password.");
        }
        if (!matched.is_active) {
          throw new Error("This account is inactive.");
        }

        const authUser = toAuthUser(matched);
        const newToken = `local-${Date.now()}`;
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(authUser));
        localStorage.setItem(AUTH_TOKEN_KEY, newToken);
        setUser(authUser);
        setToken(newToken);
      },
      register: async ({ username, email, full_name, password }) => {
        const uname = username.trim();
        const eml = email.trim().toLowerCase();
        const name = full_name.trim();

        if (!uname || !eml || !name || !password) {
          throw new Error("All fields are required.");
        }

        const users = readUsers();
        const duplicate = users.some(
          (item) =>
            item.username.toLowerCase() === uname.toLowerCase() ||
            item.email.toLowerCase() === eml
        );
        if (duplicate) {
          throw new Error("Username or email already exists.");
        }

        const nextId = users.reduce((maxId, item) => Math.max(maxId, item.id), 0) + 1;
        const created: StoredUser = {
          id: nextId,
          username: uname,
          email: eml,
          phone: "",
          full_name: name,
          role: "admin",
          is_active: true,
          password
        };

        const nextUsers = [...users, created];
        writeUsers(nextUsers);

        const authUser = toAuthUser(created);
        const newToken = `local-${Date.now()}`;
        localStorage.setItem(AUTH_USER_KEY, JSON.stringify(authUser));
        localStorage.setItem(AUTH_TOKEN_KEY, newToken);
        setUser(authUser);
        setToken(newToken);
      },
      resetPassword: async (email: string, newPassword: string) => {
        const eml = email.trim().toLowerCase();
        if (!eml || !newPassword) {
          throw new Error("Email and new password are required.");
        }

        const users = readUsers();
        const index = users.findIndex((item) => item.email.toLowerCase() === eml);
        if (index < 0) {
          throw new Error("No user found with this email.");
        }

        const updated = [...users];
        updated[index] = { ...updated[index], password: newPassword };
        writeUsers(updated);
      },
      logout: () => {
        localStorage.removeItem(AUTH_USER_KEY);
        localStorage.removeItem(AUTH_TOKEN_KEY);
        setUser(null);
        setToken(null);
      }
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
