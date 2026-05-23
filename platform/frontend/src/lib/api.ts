import axios from "axios";
import { AUTH_TOKEN_KEY, SELECTED_LICENSE_KEY } from "./authStorage";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_WORKSPACE_KEY = "selected_workspace_id";
const GST_AUTOMATION_TIMEOUT_MS = 25 * 60 * 1000;
const DEFAULT_EDOX_API_BASE_URL = "/api";
const MASTER_ADMIN_LOCAL_BASE_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1):8017(\/|$)/i;

function normalizeBaseUrl(rawValue: unknown): string {
  const raw = String(rawValue || "").trim();
  if (!raw) return "";
  if (raw === "/api") return raw;
  const trimmed = raw.replace(/\/+$/, "");
  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    if (trimmed.endsWith("/api")) return trimmed;
    return `${trimmed}/api`;
  }
  return trimmed || "";
}

const configuredEdoxBaseUrl = normalizeBaseUrl(import.meta.env.VITE_EDOX_API_BASE_URL);
const sharedApiBaseUrl = normalizeBaseUrl(import.meta.env.VITE_API_BASE_URL);

// Keep normal EDOX traffic on 8016; prevent accidental bleed into Master Admin backend on 8017.
export const EDOX_API_BASE_URL = MASTER_ADMIN_LOCAL_BASE_PATTERN.test(configuredEdoxBaseUrl)
  ? DEFAULT_EDOX_API_BASE_URL
  : MASTER_ADMIN_LOCAL_BASE_PATTERN.test(sharedApiBaseUrl)
    ? DEFAULT_EDOX_API_BASE_URL
    : configuredEdoxBaseUrl || sharedApiBaseUrl || DEFAULT_EDOX_API_BASE_URL;

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getSelectedLicenseId(): number | null {
  const raw = localStorage.getItem(SELECTED_LICENSE_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getSelectedWorkspaceId(): number | null {
  const raw = localStorage.getItem(SELECTED_WORKSPACE_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function getAuthToken(): string | null {
  const direct = localStorage.getItem(AUTH_TOKEN_KEY);
  if (direct) return direct;
  const legacy =
    localStorage.getItem("auth_token") ||
    localStorage.getItem("access_token") ||
    sessionStorage.getItem(AUTH_TOKEN_KEY) ||
    sessionStorage.getItem("auth_token") ||
    sessionStorage.getItem("access_token");
  return legacy || null;
}

function setRequestHeader(config: { headers?: unknown }, key: string, value: string): void {
  const headers = (config.headers ??= {}) as Record<string, unknown> & {
    set?: (name: string, val: string) => void;
  };
  if (typeof headers.set === "function") {
    headers.set(key, value);
    return;
  }
  headers[key] = value;
}

function shouldAttachCompany(url: string): boolean {
  const clean = url.replace(/^\//, "");
  return (
    clean.startsWith("reports/") ||
    clean === "sync/history" ||
    clean === "sync/trigger" ||
    clean.startsWith("gst-portal/") ||
    clean.startsWith("compliance/gst/") ||
    clean.startsWith("compliance/tds/")
  );
}

function resolveApiBaseUrl(): string {
  return EDOX_API_BASE_URL;
}

const api = axios.create({
  baseURL: resolveApiBaseUrl(),
  timeout: 60_000
});

api.interceptors.request.use((config) => {
  const authToken = getAuthToken();
  if (authToken) {
    setRequestHeader(config, "Authorization", `Bearer ${authToken}`);
    const selectedLicenseId = getSelectedLicenseId();
    if (selectedLicenseId) {
      setRequestHeader(config, "x-license-id", String(selectedLicenseId));
    }
  }

  const selectedCompanyId = getSelectedCompanyId();
  const selectedWorkspaceId = getSelectedWorkspaceId();
  const url = config.url || "";
  const method = (config.method || "get").toLowerCase();
  const clean = url.replace(/^\//, "");

  if (clean.startsWith("compliance/gst/automation/") || clean.startsWith("gst-portal/automation/")) {
    config.timeout = Math.max(Number(config.timeout || 0), GST_AUTOMATION_TIMEOUT_MS);
  }

  if (method === "get" && (clean.startsWith("compliance/gst/") || clean.startsWith("gst-portal/"))) {
    config.params = {
      ...(config.params || {}),
      _ts: (config.params as Record<string, unknown> | undefined)?._ts ?? Date.now()
    };
  }

  if (selectedCompanyId && shouldAttachCompany(url)) {
    config.params = {
      ...(config.params || {}),
      company_id: (config.params as Record<string, unknown> | undefined)?.company_id ?? selectedCompanyId
    };

    if (clean === "sync/trigger" && config.data && typeof config.data === "object" && !Array.isArray(config.data)) {
      config.data = {
        ...(config.data as Record<string, unknown>),
        company_id: (config.data as Record<string, unknown>).company_id ?? selectedCompanyId
      };
    }
  }

  if (selectedWorkspaceId && clean.startsWith("companies")) {
    config.params = {
      ...(config.params || {}),
      workspace_id: (config.params as Record<string, unknown> | undefined)?.workspace_id ?? selectedWorkspaceId
    };
  }

  return config;
});

export default api;


