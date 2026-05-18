import axios from "axios";

const API_BASE =
  import.meta.env.VITE_MASTER_ADMIN_API_URL ||
  import.meta.env.VITE_MASTER_ADMIN_API_BASE ||
  "http://127.0.0.1:8017";

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 12000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("master_admin_token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error?.response?.status;
    if (status === 401) {
      localStorage.removeItem("master_admin_token");
      const path = window.location.pathname;
      if (!path.startsWith("/master-admin/login") && !path.startsWith("/master-admin/forgot-password") && !path.startsWith("/master-admin/verify-otp") && !path.startsWith("/master-admin/reset-password")) {
        window.location.href = "/master-admin/login?reason=session-expired";
      }
    }
    return Promise.reject(error);
  }
);
