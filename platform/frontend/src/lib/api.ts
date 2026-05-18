import axios from "axios";
import { AUTH_TOKEN_KEY, SELECTED_LICENSE_KEY } from "./authStorage";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_WORKSPACE_KEY = "selected_workspace_id";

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
  baseURL: import.meta.env.VITE_API_BASE_URL || "/api",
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
  const selectedWorkspaceId = getSelectedWorkspaceId();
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

  if (selectedWorkspaceId && clean.startsWith("companies")) {
    config.params = {
      ...(config.params || {}),
      workspace_id: (config.params as Record<string, unknown> | undefined)?.workspace_id ?? selectedWorkspaceId
    };
  }

  return config;
});

export default api;


