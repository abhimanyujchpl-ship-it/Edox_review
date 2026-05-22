import axios from "axios";
import { AUTH_TOKEN_KEY, SELECTED_LICENSE_KEY } from "./authStorage";

const SELECTED_COMPANY_KEY = "selected_company_id";
const DEFAULT_EDOX_API_BASE_URL = "http://127.0.0.1:8016/api";
const MASTER_ADMIN_LOCAL_BASE_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1):8017(\/|$)/i;

function normalizeBaseUrl(rawValue: unknown): string {
  const raw = String(rawValue || "").trim();
  if (!raw) return DEFAULT_EDOX_API_BASE_URL;
  if (raw === "/api") return raw;
  return raw.replace(/\/+$/, "");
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

function shouldAttachCompany(url: string): boolean {
  const clean = url.replace(/^\//, "");
  return (
    clean.startsWith("reports/") ||
    clean === "sync/history" ||
    clean === "sync/trigger" ||
    clean.startsWith("compliance/gst/") ||
    clean.startsWith("compliance/tds/")
  );
}

const api = axios.create({
  baseURL: EDOX_API_BASE_URL,
  timeout: 60_000
});

api.interceptors.request.use((config) => {
  const authToken = localStorage.getItem(AUTH_TOKEN_KEY);
  if (authToken) {
    config.headers = config.headers || {};
    if (!config.headers.Authorization) {
      config.headers.Authorization = `Bearer ${authToken}`;
    }
    const selectedLicenseId = getSelectedLicenseId();
    if (selectedLicenseId && !config.headers["x-license-id"]) {
      config.headers["x-license-id"] = String(selectedLicenseId);
    }
  }

  const selectedCompanyId = getSelectedCompanyId();
  const url = config.url || "";
  const method = (config.method || "get").toLowerCase();
  const clean = url.replace(/^\//, "");

  if (method === "get" && clean.startsWith("compliance/gst/")) {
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

  return config;
});

export default api;


