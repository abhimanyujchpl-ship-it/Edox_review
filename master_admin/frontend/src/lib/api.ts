import axios from "axios";

const resolveDefaultApiBase = () => {
  if (typeof window === "undefined") return "http://127.0.0.1:8117";
  const protocol = window.location.protocol === "https:" ? "https:" : "http:";
  const hostname = window.location.hostname || "127.0.0.1";
  return `${protocol}//${hostname}:8117`;
};

const API_BASE =
  import.meta.env.VITE_MASTER_ADMIN_API_URL ||
  import.meta.env.VITE_MASTER_ADMIN_API_BASE ||
  resolveDefaultApiBase();

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 12000,
});

const probeBackendHealth = async () => {
  try {
    const response = await axios.get(`${API_BASE}/health`, { timeout: 4000 });
    return response.data?.status === "ok";
  } catch {
    return false;
  }
};

const safeStorageGet = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const safeStorageRemove = (key: string) => {
  try {
    localStorage.removeItem(key);
  } catch {
    // Ignore storage access failures.
  }
};

api.interceptors.request.use((config) => {
  const token = safeStorageGet("master_admin_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const status = error?.response?.status;
    if (error?.code === "ERR_CANCELED") {
      return Promise.reject(error);
    }
    if (!error?.response) {
      const backendOnline = await probeBackendHealth();
      if (!backendOnline) {
        error.message = "Cannot connect to Master Admin backend on port 8117. Please check backend service.";
      } else if (error?.code === "ECONNABORTED") {
        error.message = "Master Admin backend is taking too long to respond. Please try again.";
      } else {
        error.message = error?.message || "The request did not receive a response from Master Admin.";
      }
      return Promise.reject(error);
    }
    if (status === 401) {
      safeStorageRemove("master_admin_token");
      error.message = "Session expired. Please login again.";
      if (typeof window !== "undefined") {
        const path = window.location.pathname;
        if (!path.startsWith("/master-admin/login") && !path.startsWith("/master-admin/forgot-password") && !path.startsWith("/master-admin/verify-otp") && !path.startsWith("/master-admin/reset-password")) {
          window.location.href = "/master-admin/login?reason=session-expired";
        }
      }
    } else if (status === 403) {
      error.message = error?.response?.data?.detail || "Access denied.";
    } else if (status === 404) {
      error.message = error?.response?.data?.detail || "Requested Master Admin API route was not found.";
    } else if ([400, 409, 422].includes(status)) {
      error.message = error?.response?.data?.detail || error?.response?.data?.message || "Please check the submitted details.";
    } else if (status >= 500) {
      error.message = error?.response?.data?.detail || "Master Admin backend error. Please try again.";
    }
    return Promise.reject(error);
  }
);

export const MASTER_ADMIN_API_BASE = API_BASE;
