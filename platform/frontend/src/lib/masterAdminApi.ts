import axios from "axios";

import { MASTER_ADMIN_AUTH_TOKEN_KEY } from "./masterAdminAuthStorage";

const DEFAULT_MASTER_ADMIN_API_BASE_URL = "/api";
const MASTER_ADMIN_STANDALONE_LOCAL_BASE_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1):8117(\/|$)/i;

function normalizeMasterAdminApiBaseUrl(rawValue: unknown): string {
  const raw = String(rawValue || "").trim();
  if (!raw) return DEFAULT_MASTER_ADMIN_API_BASE_URL;

  const trimmed = raw.replace(/\/+$/, "");
  if (!trimmed || MASTER_ADMIN_STANDALONE_LOCAL_BASE_PATTERN.test(trimmed)) {
    return DEFAULT_MASTER_ADMIN_API_BASE_URL;
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    if (trimmed.endsWith("/api")) return trimmed;
    return `${trimmed}/api`;
  }

  return trimmed;
}

const masterAdminApi = axios.create({
  baseURL: normalizeMasterAdminApiBaseUrl(import.meta.env.VITE_MASTER_ADMIN_API_BASE_URL || import.meta.env.VITE_API_BASE_URL),
  timeout: 60_000
});

masterAdminApi.interceptors.request.use((config) => {
  const token = localStorage.getItem(MASTER_ADMIN_AUTH_TOKEN_KEY);
  if (token) {
    config.headers = config.headers || {};
    if (!config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }
  return config;
});

export default masterAdminApi;
