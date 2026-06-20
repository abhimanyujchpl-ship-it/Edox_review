import axios, { type AxiosInstance, type AxiosRequestConfig, type AxiosResponse } from "axios";
import { AUTH_TOKEN_KEY, SELECTED_LICENSE_KEY } from "./authStorage";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_ENTITY_GSTIN_KEY = "selected_entity_gstin_id";
const SELECTED_ENTITY_GSTIN_COMPANY_KEY = "selected_entity_gstin_company_id";
const SELECTED_ENTITY_GSTIN_VALIDATION_KEY = "selected_entity_gstin_validated";
const SELECTED_WORKSPACE_KEY = "selected_workspace_id";
const GST_AUTOMATION_TIMEOUT_MS = 25 * 60 * 1000;
const DEFAULT_EDOX_API_BASE_URL = "/api";
const MASTER_ADMIN_LOCAL_BASE_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1):8117(\/|$)/i;
const SHARED_GET_CACHE_TTL_MS = 5000;
const NOTIFICATIONS_CHANGED_EVENT = "edox-notifications-changed";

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

// Keep normal EDOX traffic on the shared API proxy; prevent accidental bleed into Master Admin backend on 8117.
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

function parsePositiveStorageValue(raw: string | null): number | null {
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function entityGstinScopedKey(companyId: number) {
  return `${SELECTED_ENTITY_GSTIN_KEY}:${companyId}`;
}

function entityGstinValidationValue(companyId: number, gstinId: number) {
  return `${companyId}:${gstinId}`;
}

function getSelectedEntityGstinId(companyId: number | null): number | null {
  if (!companyId) return null;
  const validationValue = String(localStorage.getItem(SELECTED_ENTITY_GSTIN_VALIDATION_KEY) || "").trim();
  const scopedGstinId = parsePositiveStorageValue(localStorage.getItem(entityGstinScopedKey(companyId)));
  if (scopedGstinId) return scopedGstinId;
  const selectedCompanyId = parsePositiveStorageValue(localStorage.getItem(SELECTED_ENTITY_GSTIN_COMPANY_KEY));
  const selectedGstinId = parsePositiveStorageValue(localStorage.getItem(SELECTED_ENTITY_GSTIN_KEY));
  if (
    selectedCompanyId === companyId &&
    selectedGstinId &&
    (!validationValue || validationValue === entityGstinValidationValue(companyId, selectedGstinId))
  ) {
    return selectedGstinId;
  }
  return null;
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

function shouldAttachEntityGstin(url: string): boolean {
  const clean = url.replace(/^\//, "");
  return clean.startsWith("gst-portal/") || clean.startsWith("compliance/gst/");
}

function routeGstPortalApiUrl(url: string): string {
  if (typeof window === "undefined") return url;
  if (!window.location.pathname.startsWith("/module/gst-portal")) return url;
  const clean = url.replace(/^\//, "");
  if (!clean.startsWith("compliance/gst/")) return url;
  const rewritten = clean.replace(/^compliance\/gst/, "gst-portal");
  return url.startsWith("/") ? `/${rewritten}` : rewritten;
}

type SharedGetCacheEntry = {
  expiresAt: number;
  response: AxiosResponse;
};

const sharedGetInflight = new Map<string, Promise<AxiosResponse>>();
const sharedGetCache = new Map<string, SharedGetCacheEntry>();

function stripApiPrefix(value: string): string {
  return String(value || "")
    .replace(/^https?:\/\/[^/]+/i, "")
    .replace(/^\//, "")
    .replace(/^api\//, "")
    .split("?")[0]
    .replace(/\/+$/, "");
}

function shouldShareGet(url: string): boolean {
  const clean = stripApiPrefix(url);
  return (
    clean === "companies" ||
    clean === "companies/license" ||
    clean === "companies/groups" ||
    /^companies\/\d+\/(branches|gstins|books|branch-gstin-maps|branch-book-maps)$/.test(clean) ||
    clean === "financials/periods" ||
    clean === "financials/note-row-catalog" ||
    clean === "admin/financial-years" ||
    clean === "trial-balance/list" ||
    clean === "compliance/gst/automation/history" ||
    clean === "gst-portal/automation/history"
  );
}

function shouldInvalidateSharedGetCache(url: string): boolean {
  const clean = stripApiPrefix(url);
  return (
    clean.startsWith("companies") ||
    clean.startsWith("financials/periods") ||
    clean.startsWith("admin/financial-years") ||
    clean.startsWith("trial-balance") ||
    clean.startsWith("compliance/gst/automation") ||
    clean.startsWith("gst-portal/automation")
  );
}

function shouldRefreshNotifications(url: string): boolean {
  const clean = stripApiPrefix(url);
  return clean.startsWith("team/") && clean !== "team/notifications/unread-count";
}

function dispatchNotificationsChanged(url?: string) {
  if (!url || typeof window === "undefined" || !shouldRefreshNotifications(url)) return;
  window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
}

function paramsKey(params: unknown): string {
  if (!params) return "";
  if (params instanceof URLSearchParams) return params.toString();
  if (typeof params !== "object") return String(params);
  const record = params as Record<string, unknown>;
  return Object.keys(record)
    .sort()
    .map((key) => `${key}=${String(record[key] ?? "")}`)
    .join("&");
}

function sharedGetKey(url: string, config?: AxiosRequestConfig): string {
  return [
    stripApiPrefix(routeGstPortalApiUrl(url)),
    paramsKey(config?.params),
    `license=${getSelectedLicenseId() ?? ""}`,
    `workspace=${getSelectedWorkspaceId() ?? ""}`,
    `company=${getSelectedCompanyId() ?? ""}`,
    `entity_gstin=${getSelectedEntityGstinId(getSelectedCompanyId()) ?? ""}`,
  ].join("|");
}

function clearSharedGetCache(url?: string) {
  if (!url) {
    sharedGetCache.clear();
    sharedGetInflight.clear();
    return;
  }
  if (shouldInvalidateSharedGetCache(url)) {
    sharedGetCache.clear();
    sharedGetInflight.clear();
  }
}

function formatBlockedParty(party: unknown): string | null {
  if (!party || typeof party !== "object") return null;
  const item = party as Record<string, unknown>;
  const name =
    typeof item.legal_name === "string" && item.legal_name.trim()
      ? item.legal_name.trim()
      : typeof item.gstin === "string" && item.gstin.trim()
        ? item.gstin.trim()
        : typeof item.pan === "string" && item.pan.trim()
          ? item.pan.trim()
          : null;
  if (!name) return null;
  const status = typeof item.status === "string" && item.status.trim() ? item.status.trim() : "blocked";
  return `${name} (${status})`;
}

function stringifyApiDetail(detail: unknown): string | null {
  if (!detail) return null;
  if (typeof detail === "string") return detail;
  if (Array.isArray(detail)) return detail.length ? "Request validation failed." : null;
  if (typeof detail !== "object") return String(detail);

  const data = detail as Record<string, unknown>;
  const message = typeof data.message === "string" ? data.message.trim() : "";
  const blockedParties = Array.isArray(data.blocked_parties) ? data.blocked_parties : [];
  const reviewLinks = Array.isArray(data.review_links) ? data.review_links : [];
  const firstReviewLink = reviewLinks.find((item) => {
    if (!item || typeof item !== "object") return false;
    const link = item as Record<string, unknown>;
    return typeof link.label === "string" && typeof link.url === "string";
  }) as Record<string, unknown> | undefined;
  const uniquePartyNames = Array.from(new Set(blockedParties.map(formatBlockedParty).filter((name): name is string => Boolean(name))));
  const partyNames = uniquePartyNames.slice(0, 5);
  const blockedCount = typeof data.blocked_count === "number" ? data.blocked_count : uniquePartyNames.length;
  const remainingCount = Math.max(blockedCount - partyNames.length, 0);
  const suffix = partyNames.length
    ? ` Review in KYC: ${partyNames.join(", ")}${remainingCount ? `, +${remainingCount} more` : ""}.`
    : "";
  const reviewSuffix = firstReviewLink
    ? ` Open ${String(firstReviewLink.label)}: ${String(firstReviewLink.url)}`
    : "";
  if (message || suffix || reviewSuffix) return `${message || "Request is blocked."}${suffix}${reviewSuffix}`;
  return "Request failed.";
}

function resolveApiBaseUrl(): string {
  return EDOX_API_BASE_URL;
}

const api = axios.create({
  baseURL: resolveApiBaseUrl(),
  timeout: 60_000
});

const rawGet = api.get.bind(api);
(api as AxiosInstance).get = function sharedGet<T = unknown, R = AxiosResponse<T>, D = unknown>(
  url: string,
  config?: AxiosRequestConfig<D>,
): Promise<R> {
  if (!shouldShareGet(url)) {
    return rawGet<T, R, D>(url, config);
  }

  const key = sharedGetKey(url, config);
  const now = Date.now();
  const cached = sharedGetCache.get(key);
  if (cached && cached.expiresAt > now) {
    return Promise.resolve(cached.response as R);
  }

  const existing = sharedGetInflight.get(key);
  if (existing) {
    return existing as Promise<R>;
  }

  const request = rawGet<T, AxiosResponse<T>, D>(url, config)
    .then((response) => {
      sharedGetCache.set(key, {
        expiresAt: Date.now() + SHARED_GET_CACHE_TTL_MS,
        response,
      });
      return response;
    })
    .finally(() => {
      sharedGetInflight.delete(key);
    });
  sharedGetInflight.set(key, request as Promise<AxiosResponse>);
  return request as Promise<R>;
};

api.interceptors.request.use((config) => {
  const authToken = getAuthToken();
  const selectedLicenseId = getSelectedLicenseId();
  if (authToken) {
    setRequestHeader(config, "Authorization", `Bearer ${authToken}`);
    if (selectedLicenseId) {
      setRequestHeader(config, "x-license-id", String(selectedLicenseId));
    }
  }

  const selectedCompanyId = getSelectedCompanyId();
  const selectedEntityGstinId = getSelectedEntityGstinId(selectedCompanyId);
  const selectedWorkspaceId = getSelectedWorkspaceId();
  const url = routeGstPortalApiUrl(config.url || "");
  config.url = url;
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

    if (selectedEntityGstinId && shouldAttachEntityGstin(url)) {
      config.params = {
        ...(config.params || {}),
        entity_gstin_id: (config.params as Record<string, unknown> | undefined)?.entity_gstin_id ?? selectedEntityGstinId
      };
      setRequestHeader(config, "x-selected-entity-gstin-id", String(selectedEntityGstinId));
    }

    if (clean === "sync/trigger" && config.data && typeof config.data === "object" && !Array.isArray(config.data)) {
      config.data = {
        ...(config.data as Record<string, unknown>),
        company_id: (config.data as Record<string, unknown>).company_id ?? selectedCompanyId
      };
    }
  }

  const selectedCompaniesWorkspaceId = selectedLicenseId || selectedWorkspaceId;
  if (selectedCompaniesWorkspaceId && clean.startsWith("companies")) {
    config.params = {
      ...(config.params || {}),
      workspace_id: (config.params as Record<string, unknown> | undefined)?.workspace_id ?? selectedCompaniesWorkspaceId
    };
  }

  return config;
});

api.interceptors.response.use(
  (response) => {
    const method = (response.config.method || "get").toLowerCase();
    if (method !== "get") {
      clearSharedGetCache(response.config.url || "");
      dispatchNotificationsChanged(response.config.url || "");
    }
    return response;
  },
  (error) => {
    const method = (error?.config?.method || "get").toLowerCase();
    if (method !== "get") {
      clearSharedGetCache(error?.config?.url || "");
    }
    const data = error?.response?.data;
    if (data && typeof data === "object" && "detail" in data) {
      const detail = (data as Record<string, unknown>).detail;
      const readableDetail = stringifyApiDetail(detail);
      if (readableDetail) {
        (data as Record<string, unknown>).raw_detail = detail;
        (data as Record<string, unknown>).detail = readableDetail;
      }
    }
    return Promise.reject(error);
  },
);

export default api;


