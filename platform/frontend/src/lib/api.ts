import axios from "axios";

const SELECTED_COMPANY_KEY = "selected_company_id";

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function shouldAttachCompany(url: string): boolean {
  const clean = url.replace(/^\//, "");
  return clean.startsWith("reports/") || clean === "sync/history" || clean === "sync/trigger";
}

const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8014/api",
  timeout: 60_000
});

api.interceptors.request.use((config) => {
  const selectedCompanyId = getSelectedCompanyId();
  const url = config.url || "";

  if (selectedCompanyId && shouldAttachCompany(url)) {
    config.params = {
      ...(config.params || {}),
      company_id: (config.params as Record<string, unknown> | undefined)?.company_id ?? selectedCompanyId
    };

    const clean = url.replace(/^\//, "");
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


