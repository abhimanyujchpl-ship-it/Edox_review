import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { FileText, X } from "lucide-react";
import { useNavigate } from "react-router-dom";

import api from "../../../../../platform/frontend/src/lib/api";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

type WorkspaceFinancialYear = {
  id: number;
  name: string;
  fy_year: string;
  year_start?: string;
  year_end?: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
};

type GstPlatformContextResponse = {
  data?: {
    workspaceId?: number | null;
    clientId?: number | null;
    activeFinancialYearId?: number | null;
    financialYears?: WorkspaceFinancialYear[];
  };
};

type BaseReturnType = "GSTR1" | "GSTR2A" | "GSTR2B" | "GSTR3B";
type ReturnType = "ALL" | BaseReturnType;
type ReturnTypeTab = "EINVOICE" | BaseReturnType;
type ReturnFetchAction = "generate" | "download";
type MonthName =
  | "April"
  | "May"
  | "June"
  | "July"
  | "August"
  | "September"
  | "October"
  | "November"
  | "December"
  | "January"
  | "February"
  | "March";
type QuarterKey = "Q1" | "Q2" | "Q3" | "Q4";
type QuarterSelection = QuarterKey | "ALL" | "";

type QuarterOption = {
  key: QuarterKey;
  label: string;
  months: MonthName[];
};

type AutomationRun = {
  id: string;
  status: string;
  progress: number;
  messages: string[];
  downloaded_files: string[];
  download_records?: DownloadRecord[];
  tracker?: AutomationTracker;
  company_name: string;
  financial_year: string;
  return_type: string;
  automation_kind?: string;
  active_return_tab?: string;
  action?: string;
  error?: string;
  created_at: string;
  updated_at: string;
};

type DownloadRecord = {
  quarter: string;
  month: string;
  return_type: string;
  format: string;
  status: string;
  file_path: string;
  local_file_path?: string;
  cloud_file_path?: string;
  cloud_file_available?: boolean;
  cloud_file_id?: string | number;
  file_name: string;
  file_exists?: boolean;
  download_date: string;
  message?: string;
};

type AutomationTracker = {
  current_quarter?: string;
  current_month?: string;
  current_return_type?: string;
  downloaded_files_count?: number;
  failed_downloads_count?: number;
};

type MonthCardFile = {
  month: MonthName;
  filePath: string;
  fileName: string;
  fileExists?: boolean;
  importedAt: string;
  status?: string;
  message?: string;
};

type MonthCardSummary = {
  month: MonthName;
  imported: boolean;
  lastImportedAt: string;
  latestFilePath: string;
  latestFileName: string;
  latestStatus: string;
  latestMessage: string;
  files: MonthCardFile[];
};

type SupportedReturnType = "EINVOICE" | "GSTR3B" | "GSTR1" | "GSTR2A" | "GSTR2B";

type ReturnHistoryFile = MonthCardFile & {
  id: string;
  status: string;
  fileFormat: string;
  runId: string;
  runCreatedAt: string;
};

type ManagedReturnMonthHistory = {
  month: MonthName;
  allFiles: ReturnHistoryFile[];
  latestImportedFiles: ReturnHistoryFile[];
  oldImportedFiles: ReturnHistoryFile[];
  newlyDownloadedFiles: ReturnHistoryFile[];
  recentDownloadedFiles: ReturnHistoryFile[];
  pastDownloadedFiles: ReturnHistoryFile[];
};

type ReturnModalState =
  | {
      returnType: SupportedReturnType;
      type: "month";
      summary: MonthCardSummary;
    }
  | {
      returnType: SupportedReturnType;
      type: "all";
      files: MonthCardFile[];
    };

type ReturnModalAnchor = {
  top: number;
  left: number;
  width: number;
  maxHeight?: number;
};

type GstPortalCredentials = {
  username: string;
  password: string;
  updatedAt: string;
};

type GstPortalCredentialsResponse = {
  configured?: boolean;
  username?: string;
  password?: string;
  updated_at?: string;
  updatedAt?: string;
};

type AutomationMode = "portal_window" | "in_app_captcha";

type GstCaptchaSessionResponse = {
  success?: boolean;
  sessionId?: string;
  status?: string;
  message?: string;
  messages?: unknown[];
  error?: string;
  captchaImage?: string;
  captchaInvalid?: boolean;
  runId?: string;
  usernameStatus?: string;
  passwordStatus?: string;
  gstin?: string;
};

type GstFetchPayload = {
  username: string;
  password: string;
  gstin: string;
  company_name: string;
  financial_year_id: number | null;
  financial_year: string;
  return_type: ReturnType;
  return_types: BaseReturnType[];
  automation_kind: "returns" | "gstr1_dashboard" | "gstr2_dashboard" | "einvoice";
  active_return_tab: ReturnTypeTab;
  action?: ReturnFetchAction;
  process_mode: "single_period" | "all_periods";
  quarter?: QuarterSelection;
  month?: MonthName | "";
  months: MonthName[];
  selectedMonths: MonthName[];
  selected_months: MonthName[];
  selected_periods: MonthName[];
};

type GstPersistedFilterSelection = {
  financialYearId: string;
  filterMode: string;
  returnPeriod: string;
  startDate: string;
  endDate: string;
};

const GST_PORTAL_CREDENTIALS_KEY = "gst_portal_login_credentials";
const GST_PORTAL_HISTORY_CACHE_KEY = "gst_portal_returns_download_history";
const GST_PORTAL_HISTORY_CACHE_LIMIT = 150;
const GST_FILTERS_STORAGE_KEY = "edox:gst:filters:v1";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";
const SELECTED_ENTITY_GSTIN_KEY = "selected_entity_gstin_id";
const SELECTED_ENTITY_GSTIN_COMPANY_KEY = "selected_entity_gstin_company_id";
const SELECTED_ENTITY_GSTIN_VALIDATION_KEY = "selected_entity_gstin_validated";
const FETCH_RETURN_TYPES: BaseReturnType[] = ["GSTR1", "GSTR2A", "GSTR2B", "GSTR3B"];
const RETURN_TYPE_TABS: { key: ReturnTypeTab; label: string; mappedReturnType: BaseReturnType }[] = [
  { key: "EINVOICE", label: "E-Invoice", mappedReturnType: "GSTR1" },
  { key: "GSTR1", label: "GSTR1", mappedReturnType: "GSTR1" },
  { key: "GSTR2A", label: "GSTR2A", mappedReturnType: "GSTR2A" },
  { key: "GSTR2B", label: "GSTR2B", mappedReturnType: "GSTR2B" },
  { key: "GSTR3B", label: "GSTR3B", mappedReturnType: "GSTR3B" },
];
const MONTH_ORDER: MonthName[] = [
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "January",
  "February",
  "March",
];
const CALENDAR_MONTH_BY_NUMBER: Record<string, MonthName> = {
  "01": "January",
  "02": "February",
  "03": "March",
  "04": "April",
  "05": "May",
  "06": "June",
  "07": "July",
  "08": "August",
  "09": "September",
  "10": "October",
  "11": "November",
  "12": "December",
};
const QUARTER_OPTIONS: QuarterOption[] = [
  { key: "Q1", label: "Quarter 1 (Apr-Jun)", months: ["April", "May", "June"] },
  { key: "Q2", label: "Quarter 2 (Jul-Sep)", months: ["July", "August", "September"] },
  { key: "Q3", label: "Quarter 3 (Oct-Dec)", months: ["October", "November", "December"] },
  { key: "Q4", label: "Quarter 4 (Jan-Mar)", months: ["January", "February", "March"] },
];
const MONTH_LOOKUP: Record<string, MonthName> = {
  jan: "January",
  january: "January",
  feb: "February",
  february: "February",
  mar: "March",
  march: "March",
  apr: "April",
  april: "April",
  may: "May",
  jun: "June",
  june: "June",
  jul: "July",
  july: "July",
  aug: "August",
  august: "August",
  sep: "September",
  sept: "September",
  september: "September",
  oct: "October",
  october: "October",
  nov: "November",
  november: "November",
  dec: "December",
  december: "December",
};

function buildReturnTypeSelection(value: boolean): Record<BaseReturnType, boolean> {
  return FETCH_RETURN_TYPES.reduce((accumulator, type) => {
    accumulator[type] = value;
    return accumulator;
  }, {} as Record<BaseReturnType, boolean>);
}

function buildMonthSelection(value: boolean): Record<MonthName, boolean> {
  return MONTH_ORDER.reduce((accumulator, month) => {
    accumulator[month] = value;
    return accumulator;
  }, {} as Record<MonthName, boolean>);
}

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function normalizeRunStatus(value: unknown, fallback = "failed"): string {
  return asText(value, fallback).trim().toLowerCase();
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asOptionalBoolean(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "true") return true;
    if (normalized === "false") return false;
  }
  return undefined;
}

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveStorageValue(value: string | null): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function entityGstinScopedKey(companyId: number) {
  return `${SELECTED_ENTITY_GSTIN_KEY}:${companyId}`;
}

function entityGstinValidationValue(companyId: number, gstinId: number) {
  return `${companyId}:${gstinId}`;
}

function getSelectedEntityGstinId(companyId: number | null = getSelectedCompanyId()): number | null {
  if (!companyId) return null;
  const validationValue = String(localStorage.getItem(SELECTED_ENTITY_GSTIN_VALIDATION_KEY) || "").trim();
  const selectedCompanyId = parsePositiveStorageValue(localStorage.getItem(SELECTED_ENTITY_GSTIN_COMPANY_KEY));
  const selectedGstinId = parsePositiveStorageValue(localStorage.getItem(SELECTED_ENTITY_GSTIN_KEY));
  if (
    selectedCompanyId === companyId &&
    selectedGstinId &&
    validationValue === entityGstinValidationValue(companyId, selectedGstinId)
  ) {
    return selectedGstinId;
  }
  const scopedGstinId = parsePositiveStorageValue(localStorage.getItem(entityGstinScopedKey(companyId)));
  if (scopedGstinId && validationValue === entityGstinValidationValue(companyId, scopedGstinId)) {
    return scopedGstinId;
  }
  return null;
}

function historyCacheKey(): string {
  const companyId = getSelectedCompanyId();
  const gstinId = getSelectedEntityGstinId(companyId);
  return `${GST_PORTAL_HISTORY_CACHE_KEY}:${companyId || "none"}:${gstinId || "default"}`;
}

function normalizeDownloadRecord(raw: unknown): DownloadRecord {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return {
    quarter: asText(row.quarter, "-"),
    month: asText(row.month, "-"),
    return_type: asText(row.return_type, "GSTR3B"),
    format: asText(row.format, "-"),
    status: asText(row.status, "-"),
    file_path: asText(row.file_path, ""),
    local_file_path: asText(row.local_file_path ?? row.localFilePath, ""),
    cloud_file_path: asText(row.cloud_file_path ?? row.cloudFilePath, ""),
    cloud_file_available: asOptionalBoolean(row.cloud_file_available ?? row.cloudFileAvailable),
    cloud_file_id: asText(row.cloud_file_id ?? row.cloudFileId, ""),
    file_name: asText(row.file_name, ""),
    file_exists: asOptionalBoolean(row.file_exists ?? row.fileExists),
    download_date: asText(row.download_date, new Date().toISOString()),
    message: asText(row.message, ""),
  };
}

function normalizeAutomationRun(raw: unknown): AutomationRun {
  const data = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const downloadedFiles = Array.isArray(data.downloaded_files)
    ? data.downloaded_files.map((item) => asText(item, "")).filter(Boolean)
    : [];
  const messages = Array.isArray(data.messages)
    ? data.messages.map((item) => asText(item, "")).filter(Boolean)
    : [];
  const downloadRecords = Array.isArray(data.download_records)
    ? data.download_records.map((item) => normalizeDownloadRecord(item))
    : [];
  const trackerSource = data.tracker && typeof data.tracker === "object" ? (data.tracker as Record<string, unknown>) : {};

  return {
    id: asText(data.id, ""),
    status: normalizeRunStatus(data.status, "failed"),
    progress: Math.max(0, Math.min(100, asNumber(data.progress, 0))),
    messages,
    downloaded_files: downloadedFiles,
    download_records: downloadRecords,
    tracker: {
      current_quarter: asText(trackerSource.current_quarter, ""),
      current_month: asText(trackerSource.current_month, ""),
      current_return_type: asText(trackerSource.current_return_type, ""),
      downloaded_files_count: asNumber(trackerSource.downloaded_files_count, downloadedFiles.length),
      failed_downloads_count: asNumber(trackerSource.failed_downloads_count, 0),
    },
    company_name: asText(data.company_name, ""),
    financial_year: asText(data.financial_year, ""),
    return_type: asText(data.return_type, "GSTR3B"),
    automation_kind: asText(data.automation_kind, ""),
    active_return_tab: asText(data.active_return_tab, ""),
    action: asText(data.action, ""),
    error: asText(data.error, ""),
    created_at: asText(data.created_at, new Date().toISOString()),
    updated_at: asText(data.updated_at, new Date().toISOString()),
  };
}

function effectiveDownloadRecordPath(record: Pick<DownloadRecord, "file_path" | "cloud_file_path" | "cloud_file_available">): string {
  const cloudPath = String(record.cloud_file_path || "").trim();
  if (cloudPath && record.cloud_file_available !== false) return cloudPath;
  return String(record.file_path || "").trim();
}

function downloadRecordKey(record: DownloadRecord): string {
  const filePath = effectiveDownloadRecordPath(record);
  if (filePath) return `file:${filePath}`;
  return [
    "record",
    record.return_type,
    record.month,
    record.format,
    record.status,
    record.file_name,
    record.download_date,
  ].join(":");
}

function mergeDownloadRecords(existing: DownloadRecord[] = [], incoming: DownloadRecord[] = []): DownloadRecord[] {
  const merged = new Map<string, DownloadRecord>();
  for (const record of [...existing, ...incoming]) {
    const key = downloadRecordKey(record);
    const current = merged.get(key);
    if (!current || toTimestamp(record.download_date) >= toTimestamp(current.download_date)) {
      merged.set(key, record);
    }
  }
  return Array.from(merged.values()).sort((a, b) => toTimestamp(b.download_date) - toTimestamp(a.download_date));
}

function mergeAutomationRun(existing: AutomationRun | undefined, incoming: AutomationRun): AutomationRun {
  if (!existing) return incoming;
  const incomingIsNewer = toTimestamp(incoming.updated_at || incoming.created_at) >= toTimestamp(existing.updated_at || existing.created_at);
  const base = incomingIsNewer ? incoming : existing;
  const fallback = incomingIsNewer ? existing : incoming;
  const downloadedFiles = Array.from(new Set([...(fallback.downloaded_files || []), ...(base.downloaded_files || [])]));
  const downloadRecords = mergeDownloadRecords(fallback.download_records || [], base.download_records || []);
  return {
    ...base,
    messages: base.messages?.length ? base.messages : fallback.messages || [],
    downloaded_files: downloadedFiles,
    download_records: downloadRecords,
    tracker: {
      ...(fallback.tracker || {}),
      ...(base.tracker || {}),
      downloaded_files_count: Math.max(
        base.tracker?.downloaded_files_count ?? 0,
        fallback.tracker?.downloaded_files_count ?? 0,
        downloadedFiles.length,
        downloadRecords.filter((record) => recordHasUsableFile(record)).length,
      ),
    },
  };
}

function mergeAutomationRuns(...groups: AutomationRun[][]): AutomationRun[] {
  const byId = new Map<string, AutomationRun>();
  for (const group of groups) {
    for (const rawRun of group) {
      const run = normalizeAutomationRun(rawRun);
      if (!run.id) continue;
      byId.set(run.id, mergeAutomationRun(byId.get(run.id), run));
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => toTimestamp(b.updated_at || b.created_at) - toTimestamp(a.updated_at || a.created_at))
    .slice(0, GST_PORTAL_HISTORY_CACHE_LIMIT);
}

function writeCachedHistoryRuns(rows: AutomationRun[], cacheKey = historyCacheKey()) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify(rows.slice(0, GST_PORTAL_HISTORY_CACHE_LIMIT)));
  } catch {
    // Cache is only for UI stability; failed writes should never block fetching.
  }
}

function readSavedCredentials(): GstPortalCredentials | null {
  try {
    const raw = localStorage.getItem(GST_PORTAL_CREDENTIALS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GstPortalCredentials>;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      username: typeof parsed.username === "string" ? parsed.username.trim() : "",
      password: typeof parsed.password === "string" ? parsed.password : "",
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return null;
  }
}

function normalizeServerCredentials(raw: unknown): GstPortalCredentials | null {
  const row = raw && typeof raw === "object" ? (raw as GstPortalCredentialsResponse) : null;
  if (!row) return null;
  const username = typeof row.username === "string" ? row.username.trim() : "";
  const password = typeof row.password === "string" ? row.password : "";
  if (!username || !password) return null;
  return {
    username,
    password,
    updatedAt: typeof row.updated_at === "string"
      ? row.updated_at
      : (typeof row.updatedAt === "string" ? row.updatedAt : ""),
  };
}

function fileNameFromPath(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() || filePath;
}

function formatQuarterLabel(value: string) {
  const txt = String(value || "").toUpperCase();
  if (txt === "Q1") return "Quarter 1";
  if (txt === "Q2") return "Quarter 2";
  if (txt === "Q3") return "Quarter 3";
  if (txt === "Q4") return "Quarter 4";
  return value || "-";
}

function normalizeMonthName(value: string): MonthName | null {
  const key = String(value || "").trim().toLowerCase();
  if (!key) return null;
  return MONTH_LOOKUP[key] || null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function persistedFilterSelectionFromRecord(value: unknown): GstPersistedFilterSelection | null {
  if (!isRecord(value)) return null;
  return {
    financialYearId: asText(value.financialYearId, ""),
    filterMode: asText(value.filterMode, "period"),
    returnPeriod: asText(value.returnPeriod, ""),
    startDate: asText(value.startDate, ""),
    endDate: asText(value.endDate, ""),
  };
}

function normalizePersistedFilterSelection(selection: GstPersistedFilterSelection | null): GstPersistedFilterSelection | null {
  if (!selection) return null;
  const filterMode = selection.filterMode === "range" ? "range" : "period";
  return {
    financialYearId: selection.financialYearId,
    filterMode,
    returnPeriod: filterMode === "period" ? selection.returnPeriod : "",
    startDate: filterMode === "range" ? selection.startDate : "",
    endDate: filterMode === "range" ? selection.endDate : "",
  };
}

function platformContextScope(data: GstPlatformContextResponse["data"]): string | null {
  const workspaceId = Number(data?.workspaceId || 0);
  const clientId = Number(data?.clientId || 0);
  if (!Number.isInteger(workspaceId) || workspaceId <= 0 || !Number.isInteger(clientId) || clientId <= 0) {
    return null;
  }
  return `${workspaceId}:${clientId}`;
}

function readPersistedGstFilterSelection(data: GstPlatformContextResponse["data"]): GstPersistedFilterSelection | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(GST_FILTERS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    const scope = platformContextScope(data);
    const byScope = isRecord(parsed.byScope) ? parsed.byScope : {};
    const scoped = scope ? persistedFilterSelectionFromRecord(byScope[scope]) : null;
    const last = persistedFilterSelectionFromRecord(parsed.last);
    return normalizePersistedFilterSelection(scoped || last);
  } catch {
    return null;
  }
}

function monthFromReturnPeriod(value: string): MonthName | null {
  const text = String(value || "").trim();
  if (!text) return null;

  const directMonth = normalizeMonthName(text);
  if (directMonth) return directMonth;

  const digits = text.replace(/\D/g, "");
  if (digits.length < 6) return null;
  const firstTwo = digits.slice(0, 2);
  const lastTwo = digits.slice(-2);
  return CALENDAR_MONTH_BY_NUMBER[firstTwo] || CALENDAR_MONTH_BY_NUMBER[lastTwo] || null;
}

function monthSelectionFor(month: MonthName): Record<MonthName, boolean> {
  return {
    ...buildMonthSelection(false),
    [month]: true,
  };
}

function readCheckedMonthsFromDom(): MonthName[] {
  if (typeof document === "undefined") return [];
  const checkedInputs = Array.from(
    document.querySelectorAll<HTMLInputElement>("input[data-gst-month-checkbox='true']:checked"),
  );
  const checkedMonths = new Set<MonthName>();
  checkedInputs.forEach((input) => {
    const month = normalizeMonthName(input.value || input.dataset.gstMonth || "");
    if (month) checkedMonths.add(month);
  });
  return MONTH_ORDER.filter((month) => checkedMonths.has(month));
}

function extractMonthFromPath(filePath: string): MonthName | null {
  const parts = String(filePath || "").split(/[\\/]/).filter(Boolean);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const found = normalizeMonthName(parts[index]);
    if (found) return found;
  }
  return null;
}

function normalizeFinancialYearToken(value: string): string {
  const text = String(value || "").trim();
  if (!text) return "";
  const match = text.match(/(\d{4})\D+(\d{2,4})/);
  if (!match) return text.replace(/\s+/g, "").toLowerCase();
  const startYear = match[1];
  const endRaw = match[2];
  const endYear = endRaw.length === 2 ? `${startYear.slice(0, 2)}${endRaw}` : endRaw;
  return `${startYear}-${endYear}`;
}

function formatFinancialYearLabel(value: string): string {
  const token = normalizeFinancialYearToken(value);
  if (!token) return "-";
  const match = token.match(/^(\d{4})-(\d{4})$/);
  if (!match) return value || "-";
  return `${match[1]}-${match[2]}`;
}

function formatPortalFinancialYearLabel(value: string): string {
  const token = normalizeFinancialYearToken(value);
  const match = token.match(/^(\d{4})-(\d{4})$/);
  if (!match) return value.trim();
  return `${match[1]}-${match[2].slice(-2)}`;
}

function formatImportDate(value: string): string {
  if (!value) return "No Data Imported";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "No Data Imported";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(parsed);
}

function resolveFileActionError(error: unknown, fallback: string): string {
  const maybeErr = error as any;
  const detail = maybeErr?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) {
    if (detail.toLowerCase().includes("corrupt")) return "Corrupted File";
    if (detail.toLowerCase().includes("not found")) return "File Not Found";
    return detail;
  }
  if (error instanceof Error) {
    if (error.message.toLowerCase().includes("corrupt")) return "Corrupted File";
    if (error.message.includes("Popup Failed To Open")) return "Popup Failed To Open";
    if (error.message.toLowerCase().includes("not found")) return "File Not Found";
  }
  return fallback;
}

function isSuccessfulRecordStatus(value: string): boolean {
  const status = String(value || "").trim().toLowerCase();
  if (!status) return true;
  if (status === "missing_file" || status.includes("missing file")) return false;
  return ["downloaded", "success", "completed", "skipped"].some((token) => status.includes(token));
}

function isGeneratedRecordStatus(value: string): boolean {
  const status = String(value || "").trim().toLowerCase();
  return status === "generated" || status.includes("generation_triggered") || status.includes("file_generated");
}

function shouldShowGeneratedStatusOnMonthCard(returnType: SupportedReturnType): boolean {
  return returnType === "GSTR1" || returnType === "GSTR2A" || returnType === "EINVOICE";
}

function isGeneratedOnlyMonthSummary(summary: MonthCardSummary): boolean {
  return Boolean(summary.imported && isGeneratedRecordStatus(summary.latestStatus) && !summary.latestFilePath);
}

function generatedMonthStatusText(summary: MonthCardSummary): string {
  const status = String(summary.latestStatus || "").trim().toLowerCase();
  const message = String(summary.latestMessage || "").trim().toLowerCase();
  const combined = `${status} ${message}`;
  if (
    status.includes("generation_triggered")
    || combined.includes("progress")
    || combined.includes("trigger")
    || combined.includes("accepted")
    || combined.includes("may take")
  ) {
    return "Generation In Progress";
  }
  return "File Generated";
}

function recordFileMissing(record: Pick<DownloadRecord, "file_path" | "file_exists" | "status" | "cloud_file_path" | "cloud_file_available">): boolean {
  const status = String(record.status || "").trim().toLowerCase();
  const cloudUsable = Boolean(record.cloud_file_path) && record.cloud_file_available !== false;
  return Boolean(effectiveDownloadRecordPath(record)) && !cloudUsable && (record.file_exists === false || status === "missing_file" || status.includes("missing file"));
}

function recordHasUsableFile(record: Pick<DownloadRecord, "file_path" | "file_exists" | "status" | "cloud_file_path" | "cloud_file_available">): boolean {
  return Boolean(effectiveDownloadRecordPath(record)) && !recordFileMissing(record) && isSuccessfulRecordStatus(record.status);
}

function returnHistoryFileUsable(file: Pick<ReturnHistoryFile, "filePath" | "fileExists" | "status">): boolean {
  return Boolean(file.filePath) && file.fileExists !== false && isSuccessfulRecordStatus(file.status);
}

function normalizeSupportedReturnType(value: string): SupportedReturnType | null {
  const token = String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
  if (token === "EINVOICE" || token === "EINVOICES") return "EINVOICE";
  if (token === "GSTR3B") return "GSTR3B";
  if (token === "GSTR1") return "GSTR1";
  if (token === "GSTR2A") return "GSTR2A";
  if (token === "GSTR2B") return "GSTR2B";
  return null;
}

function displayReturnTypeLabel(value: string): string {
  if (String(value || "").toUpperCase() === "EINVOICE") return "E-Invoice";
  return value;
}

function recordLooksLikeEinvoice(item: AutomationRun, record: DownloadRecord): boolean {
  const activeTab = String(item.active_return_tab || "").trim().toUpperCase();
  const automationKind = String(item.automation_kind || "").trim().toLowerCase();
  if (activeTab === "EINVOICE" || automationKind === "einvoice") return true;

  const recordType = normalizeSupportedReturnType(record.return_type);
  const runType = normalizeSupportedReturnType(item.return_type);
  const format = String(record.format || "").trim().toUpperCase();
  const recordPath = record.local_file_path || record.file_path || record.cloud_file_path || "";
  const fileText = `${record.file_name || ""} ${recordPath} ${record.message || ""}`.toLowerCase();

  if (fileText.includes("einvoice") || fileText.includes("e-invoice") || fileText.includes("e invoice")) return true;
  if (/\beinv[_\-\s]/i.test(record.file_name || "") || /\beinv[_\-\s]/i.test(recordPath)) return true;

  // Legacy E-Invoice downloads were stored as GSTR1 Excel files. Real GSTR1 generated JSON is ZIP/JSON.
  return (recordType === "GSTR1" || runType === "GSTR1") && ["EXCEL", "XLSX", "XLS"].includes(format);
}

function resolveRecordReturnType(item: AutomationRun, record: DownloadRecord): SupportedReturnType | null {
  const pathReturnType = extractReturnTypeFromPath(record.local_file_path || record.file_path || record.cloud_file_path || "");
  if (pathReturnType === "EINVOICE" || recordLooksLikeEinvoice(item, record)) {
    return "EINVOICE";
  }
  return normalizeSupportedReturnType(record.return_type)
    || normalizeSupportedReturnType(item.return_type)
    || pathReturnType;
}

function isHistoryManagedReturnType(value: SupportedReturnType): value is "GSTR2A" | "GSTR2B" {
  return value === "GSTR2A" || value === "GSTR2B";
}

function extractReturnTypeFromPath(filePath: string): SupportedReturnType | null {
  const parts = String(filePath || "").split(/[\\/]/).filter(Boolean);
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const normalized = normalizeSupportedReturnType(parts[index]);
    if (normalized) return normalized;
  }
  return null;
}

function toTimestamp(value: string): number {
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function inferFileFormat(rawFormat: string, fileName: string, filePath: string): string {
  const explicit = String(rawFormat || "").trim().toUpperCase();
  if (explicit && explicit !== "-") return explicit;
  const lower = `${fileName || ""}${filePath || ""}`.toLowerCase();
  if (lower.endsWith(".pdf")) return "PDF";
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) return "EXCEL";
  if (lower.endsWith(".json")) return "JSON";
  if (lower.endsWith(".zip")) return "ZIP";
  return "UNKNOWN";
}

function mediaTypeForFilePath(filePath: string): string {
  const lower = String(filePath || "").toLowerCase();
  if (lower.endsWith(".pdf")) return "application/pdf";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".zip")) return "application/zip";
  if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
  return "application/octet-stream";
}

function collectReturnHistoryFiles(
  runs: AutomationRun[],
  selectedYearToken: string,
  targetReturnType: SupportedReturnType,
): ReturnHistoryFile[] {
  const filteredRuns = runs.filter((item) => {
    if (!selectedYearToken) return true;
    return normalizeFinancialYearToken(item.financial_year) === selectedYearToken;
  });

  const collected: ReturnHistoryFile[] = [];

  for (const item of filteredRuns) {
    const records: DownloadRecord[] = (item.download_records || []).length
      ? (item.download_records || [])
      : item.downloaded_files.map((filePath): DownloadRecord => ({
          quarter: "-",
          month: "",
          return_type: item.return_type || "",
          format: "-",
          status: "downloaded",
          file_path: filePath,
          local_file_path: "",
          cloud_file_path: "",
          cloud_file_available: undefined,
          cloud_file_id: "",
          file_name: fileNameFromPath(filePath),
          file_exists: undefined,
          download_date: item.updated_at || item.created_at,
          message: "",
        }));

    for (const record of records) {
      const recordReturnType = resolveRecordReturnType(item, record);
      if (recordReturnType !== targetReturnType) continue;

      const effectiveFilePath = effectiveDownloadRecordPath(record);
      const sourceFilePath = record.local_file_path || record.file_path || effectiveFilePath;
      const month = normalizeMonthName(record.month) || extractMonthFromPath(sourceFilePath);
      if (!month) continue;
      const statusOnlyGenerated = shouldShowGeneratedStatusOnMonthCard(targetReturnType) && isGeneratedRecordStatus(record.status);
      if (effectiveFilePath) {
        if (!recordHasUsableFile(record)) continue;
      } else if (!statusOnlyGenerated) {
        continue;
      }

      const fileName = record.file_name || fileNameFromPath(sourceFilePath || effectiveFilePath);
      const importedAt = record.download_date || item.updated_at || item.created_at;
      collected.push({
        id: `${item.id}::${effectiveFilePath || record.status || record.message}::${month}::${importedAt}`,
        month,
        filePath: effectiveFilePath,
        fileName,
        fileExists: record.cloud_file_path && record.cloud_file_available !== false ? true : record.file_exists,
        importedAt,
        status: record.status || item.status || "-",
        fileFormat: inferFileFormat(record.format, fileName, sourceFilePath || effectiveFilePath),
        message: record.message || "",
        runId: item.id,
        runCreatedAt: item.created_at,
      });
    }
  }

  return collected.sort((a, b) => toTimestamp(b.importedAt) - toTimestamp(a.importedAt));
}

function buildMonthSummaries(
  runs: AutomationRun[],
  selectedYearToken: string,
  targetReturnType: SupportedReturnType,
): MonthCardSummary[] {
  const collectedFiles = collectReturnHistoryFiles(runs, selectedYearToken, targetReturnType);
  const monthMap = new Map<MonthName, MonthCardFile[]>();
  for (const month of MONTH_ORDER) {
    monthMap.set(month, []);
  }

  for (const file of collectedFiles) {
    const generatedOnly =
      shouldShowGeneratedStatusOnMonthCard(targetReturnType)
      && isGeneratedRecordStatus(file.status || "")
      && !file.filePath;
    if (!generatedOnly && !returnHistoryFileUsable(file)) continue;
    const existing = monthMap.get(file.month) || [];
    existing.push({
      month: file.month,
      filePath: file.filePath,
      fileName: file.fileName,
      fileExists: file.fileExists,
      importedAt: file.importedAt,
      status: file.status,
      message: file.message,
    });
    monthMap.set(file.month, existing);
  }

  return MONTH_ORDER.map((month) => {
    const monthRecords = (monthMap.get(month) || [])
      .filter((item, index, array) => array.findIndex((current) => current.filePath === item.filePath) === index)
      .sort((a, b) => toTimestamp(b.importedAt) - toTimestamp(a.importedAt));
    const latest = monthRecords[0];
    const files = monthRecords.filter((item) => Boolean(item.filePath));
    const latestFile = files[0];
    return {
      month,
      imported: Boolean(
        latestFile?.filePath
        || (
          shouldShowGeneratedStatusOnMonthCard(targetReturnType)
          && latest
          && isGeneratedRecordStatus(latest.status || "")
        ),
      ),
      lastImportedAt: latest?.importedAt || "",
      latestFilePath: latest?.filePath || "",
      latestFileName: latest?.fileName || "",
      latestStatus: latest?.status || "",
      latestMessage: latest?.message || "",
      files,
    };
  });
}

function flattenUniqueMonthFiles(monthSummaries: MonthCardSummary[]): MonthCardFile[] {
  return monthSummaries
    .flatMap((item) => item.files)
    .filter((item, index, array) => array.findIndex((current) => current.filePath === item.filePath) === index)
    .sort((a, b) => toTimestamp(b.importedAt) - toTimestamp(a.importedAt));
}

function buildManagedReturnMonthHistoryMap(files: ReturnHistoryFile[]): Record<MonthName, ManagedReturnMonthHistory> {
  const grouped: Record<MonthName, ManagedReturnMonthHistory> = {
    April: { month: "April", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    May: { month: "May", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    June: { month: "June", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    July: { month: "July", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    August: { month: "August", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    September: { month: "September", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    October: { month: "October", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    November: { month: "November", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    December: { month: "December", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    January: { month: "January", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    February: { month: "February", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
    March: { month: "March", allFiles: [], latestImportedFiles: [], oldImportedFiles: [], newlyDownloadedFiles: [], recentDownloadedFiles: [], pastDownloadedFiles: [] },
  };

  for (const month of MONTH_ORDER) {
    const monthFiles = files
      .filter((item) => item.month === month)
      .filter((item) => Boolean(item.filePath))
      .filter((item, index, array) => array.findIndex((current) => current.filePath === item.filePath && current.importedAt === item.importedAt) === index)
      .sort((a, b) => toTimestamp(b.importedAt) - toTimestamp(a.importedAt));
    grouped[month].allFiles = monthFiles;

    if (!monthFiles.length) continue;

    const latestRunId = monthFiles[0].runId;
    const recentCutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;

    grouped[month].latestImportedFiles = monthFiles.filter((item) => item.runId === latestRunId);
    grouped[month].oldImportedFiles = monthFiles.filter((item) => item.runId !== latestRunId);
    grouped[month].newlyDownloadedFiles = monthFiles.filter((item) => item.runId === latestRunId);
    grouped[month].recentDownloadedFiles = monthFiles.filter(
      (item) => item.runId !== latestRunId && toTimestamp(item.importedAt) >= recentCutoff,
    );
    grouped[month].pastDownloadedFiles = monthFiles.filter(
      (item) => item.runId !== latestRunId && toTimestamp(item.importedAt) < recentCutoff,
    );
  }

  return grouped;
}

function formatBytes(size: number | null): string {
  if (size === null || Number.isNaN(size)) return "Unknown";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(2)} MB`;
}

function formatAutomationStatus(value: string): string {
  const status = String(value || "").trim().toLowerCase();
  if (status === "generated") return "File Generated";
  if (status === "file_generated") return "File Generated";
  if (status === "downloaded") return "Downloaded";
  if (status === "missing_file" || status.includes("missing file")) return "Missing file";
  if (status === "generation_triggered") return "Download not visible, generation triggered";
  if (status === "failed") return "Failed";
  return value || "-";
}

function monthCardStatusLabel(summary: MonthCardSummary, importedLabel: string, emptyLabel: string): string {
  if (!summary.imported) return emptyLabel;
  if (isGeneratedOnlyMonthSummary(summary)) return generatedMonthStatusText(summary);
  return importedLabel;
}

function monthCardLastImportedText(summary: MonthCardSummary): string {
  if (isGeneratedOnlyMonthSummary(summary)) return generatedMonthStatusText(summary);
  return formatImportDate(summary.lastImportedAt);
}

export default function GstPortalReturnsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const [financialYears, setFinancialYears] = useState<WorkspaceFinancialYear[]>([]);
  const [selectedFinancialYearId, setSelectedFinancialYearId] = useState("");
  const [selectedReturnTypes, setSelectedReturnTypes] = useState<Record<BaseReturnType, boolean>>(
    () => ({ ...buildReturnTypeSelection(false), GSTR1: true }),
  );
  const [selectedReturnActions, setSelectedReturnActions] = useState<Record<"GSTR1" | "GSTR2A", ReturnFetchAction | "">>({
    GSTR1: "",
    GSTR2A: "",
  });
  const [selectedEinvoice, setSelectedEinvoice] = useState(true);
  const [activeReturnTypeTab, setActiveReturnTypeTab] = useState<ReturnTypeTab>("EINVOICE");
  const [automationMode, setAutomationMode] = useState<AutomationMode>("in_app_captcha");
  const [captchaSessionId, setCaptchaSessionId] = useState("");
  const [captchaImage, setCaptchaImage] = useState("");
  const [captchaInput, setCaptchaInput] = useState("");
  const [captchaGstin, setCaptchaGstin] = useState("");
  const [captchaLogs, setCaptchaLogs] = useState<string[]>([]);
  const [captchaError, setCaptchaError] = useState("");
  const [captchaBusy, setCaptchaBusy] = useState(false);
  const [captchaSessionAuthenticated, setCaptchaSessionAuthenticated] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState("Unknown");
  const [passwordStatus, setPasswordStatus] = useState("Unknown");
  const [selectedMonths, setSelectedMonths] = useState<Record<MonthName, boolean>>(
    () => buildMonthSelection(false),
  );
  const [selectedQuarter, setSelectedQuarter] = useState<QuarterSelection>("");
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");
  const [run, setRun] = useState<AutomationRun | null>(null);
  const [historyRuns, setHistoryRuns] = useState<AutomationRun[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [logsModalAnchor, setLogsModalAnchor] = useState<ReturnModalAnchor | null>(null);
  const [activeReturnModal, setActiveReturnModal] = useState<ReturnModalState | null>(null);
  const [returnModalAnchor, setReturnModalAnchor] = useState<ReturnModalAnchor | null>(null);
  const [modalActionMessage, setModalActionMessage] = useState("");
  const [fileSizeByPath, setFileSizeByPath] = useState<Record<string, number | null>>({});
  const historyLoadTokenRef = useRef(0);
  const scopeTokenRef = useRef(0);

  async function loadHistory(showErrorToast = false) {
    const loadToken = ++historyLoadTokenRef.current;
    const cacheKey = historyCacheKey();
    setHistoryLoading(true);
    try {
      const response = await api.get<AutomationRun[]>("/compliance/gst/automation/history", {
        params: { include_all_users: 1 },
      });
      const rows = Array.isArray(response.data) ? response.data.map((item) => normalizeAutomationRun(item)) : [];
      const scopedRows = mergeAutomationRuns(rows);
      if (loadToken !== historyLoadTokenRef.current) return;
      setHistoryRuns(scopedRows);
      writeCachedHistoryRuns(scopedRows, cacheKey);
    } catch (err: any) {
      if (loadToken !== historyLoadTokenRef.current) return;
      if (showErrorToast) {
        toast.error(err?.response?.data?.detail || "Failed to load download history.");
      }
    } finally {
      if (loadToken === historyLoadTokenRef.current) {
        setHistoryLoading(false);
      }
    }
  }

  const loadFinancialYears = useCallback(async (isCancelled?: () => boolean) => {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<GstPlatformContextResponse>("/gst-portal/platform/context");
      if (isCancelled?.()) return;

      const contextData = response.data?.data;
      const rows = Array.isArray(contextData?.financialYears) ? contextData.financialYears : [];
      const persistedSelection = readPersistedGstFilterSelection(contextData);
      const persistedYear = persistedSelection?.financialYearId
        ? rows.find((year) => String(year.id) === persistedSelection.financialYearId)
        : null;
      setFinancialYears(rows);
      const activeId = Number(contextData?.activeFinancialYearId || 0);
      const activeYear =
        persistedYear ||
        rows.find((year) => year.id === activeId) ||
        rows.find((year) => year.is_active) ||
        rows[0] ||
        null;
      setSelectedFinancialYearId(activeYear ? String(activeYear.id) : "");
      const persistedMonth =
        persistedYear || !persistedSelection?.financialYearId
          ? monthFromReturnPeriod(persistedSelection?.returnPeriod || "")
          : null;
      setSelectedMonths(persistedMonth ? monthSelectionFor(persistedMonth) : buildMonthSelection(false));
    } catch (err: any) {
      if (isCancelled?.()) return;
      setFinancialYears([]);
      setSelectedFinancialYearId("");
      setSelectedMonths(buildMonthSelection(false));
      setError(err?.response?.data?.detail || "Failed to load Workspace financial years.");
    } finally {
      if (!isCancelled?.()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    void loadFinancialYears(() => cancelled);

    return () => {
      cancelled = true;
    };
  }, [loadFinancialYears]);

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    const handleCompanyChange = () => {
      const currentCaptchaSessionId = captchaSessionId;
      if (currentCaptchaSessionId) {
        void api.post("/compliance/gst/session/cancel", { sessionId: currentCaptchaSessionId }).catch(() => undefined);
      }
      scopeTokenRef.current += 1;
      historyLoadTokenRef.current += 1;
      const scopeToken = scopeTokenRef.current;
      setRun(null);
      setFetching(false);
      setHistoryRuns([]);
      setFileSizeByPath({});
      setCaptchaSessionId("");
      setCaptchaImage("");
      setCaptchaInput("");
      setCaptchaGstin("");
      setCaptchaLogs([]);
      setCaptchaError("");
      setCaptchaBusy(false);
      setCaptchaSessionAuthenticated(false);
      setUsernameStatus("Unknown");
      setPasswordStatus("Unknown");
      writeCachedHistoryRuns([]);
      void loadFinancialYears(() => scopeTokenRef.current !== scopeToken);
      void loadHistory();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    };
  }, [captchaSessionId, loadFinancialYears]);

  useEffect(() => {
    if (automationMode === "in_app_captcha") return;
    if (!captchaSessionId) return;
    void cancelInAppCaptchaSession();
  }, [automationMode]);

  useEffect(() => {
    if (!run?.id || ["completed", "failed"].includes(run.status)) return;

    const scopeToken = scopeTokenRef.current;
    const timer = window.setInterval(async () => {
      try {
        const response = await api.get<AutomationRun>(`/compliance/gst/automation/runs/${run.id}`);
        if (scopeToken !== scopeTokenRef.current) return;
        const nextRun = normalizeAutomationRun(response.data);
        if (nextRun.status === "failed" && nextRun.error?.includes("not found")) {
          setRun(nextRun);
          setHistoryRuns((current) => {
            const merged = mergeAutomationRuns([nextRun], current);
            writeCachedHistoryRuns(merged);
            return merged;
          });
          if (automationMode === "in_app_captcha") {
            setCaptchaSessionId("");
            setCaptchaImage("");
            setCaptchaSessionAuthenticated(false);
          }
          setFetching(false);
          window.clearInterval(timer);
          return;
        }
        setRun(nextRun);
        setHistoryRuns((current) => {
          const merged = mergeAutomationRuns([nextRun], current);
          writeCachedHistoryRuns(merged);
          return merged;
        });
        if (nextRun.status === "completed") {
          setFetching(false);
          toast.success("Download completed.");
          void loadHistory();
          window.clearInterval(timer);
        }
        if (nextRun.status === "failed") {
          if (automationMode === "in_app_captcha") {
            setCaptchaSessionId("");
            setCaptchaImage("");
            setCaptchaSessionAuthenticated(false);
          }
          setFetching(false);
          toast.error(nextRun.error || "GST portal automation failed.");
          void loadHistory();
          window.clearInterval(timer);
        }
      } catch (err: any) {
        if (scopeToken !== scopeTokenRef.current) return;
        const status = err?.response?.status;
        const detail = err?.response?.data?.detail || "";
        const isTimeout =
          err?.code === "ECONNABORTED" ||
          String(err?.message || "").toLowerCase().includes("timeout");
        if (isTimeout) {
          const timeoutMessage = "GST automation is still running. Status check timed out; continuing to poll...";
          setRun((current) =>
            current?.id === run.id
              ? {
                  ...current,
                  messages: current.messages.includes(timeoutMessage)
                    ? current.messages
                    : [...current.messages, timeoutMessage],
                  updated_at: new Date().toISOString(),
                }
              : current,
          );
          return;
        }
        const staleMessage =
          status === 404 || status === 500
            ? "Old automation run stopped. Please start a new Fetch Data From GST Portal run."
            : detail || "Automation status could not be loaded. Please start again.";
        setRun((current) =>
          current?.id === run.id
            ? {
                ...current,
                status: "failed",
                progress: 100,
                error: staleMessage,
                messages: [...current.messages, staleMessage],
                updated_at: new Date().toISOString(),
              }
            : current,
        );
        setFetching(false);
        if (automationMode === "in_app_captcha") {
          setCaptchaSessionId("");
          setCaptchaImage("");
          setCaptchaSessionAuthenticated(false);
        }
        void loadHistory();
        window.clearInterval(timer);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [automationMode, run?.id, run?.status, toast]);

  const hasFinancialYears = financialYears.length > 0;
  const selectedFinancialYearLabel = useMemo(() => {
    const selected = financialYears.find((year) => String(year.id) === selectedFinancialYearId);
    return (selected?.fy_year || selected?.name || "").trim();
  }, [financialYears, selectedFinancialYearId]);
  const selectedFinancialYearToken = useMemo(
    () => normalizeFinancialYearToken(selectedFinancialYearLabel),
    [selectedFinancialYearLabel],
  );
  const selectedFinancialYearDisplay = useMemo(
    () => formatFinancialYearLabel(selectedFinancialYearLabel),
    [selectedFinancialYearLabel],
  );
  const selectedPortalFinancialYearLabel = useMemo(
    () => formatPortalFinancialYearLabel(selectedFinancialYearLabel),
    [selectedFinancialYearLabel],
  );
  const selectedReturnTypeList = useMemo<BaseReturnType[]>(
    () => FETCH_RETURN_TYPES.filter((type) => Boolean(selectedReturnTypes[type]) || (type === "GSTR1" && selectedEinvoice)),
    [selectedEinvoice, selectedReturnTypes],
  );
  const selectedMonthList = useMemo<MonthName[]>(
    () => MONTH_ORDER.filter((month) => Boolean(selectedMonths[month])),
    [selectedMonths],
  );
  const selectedQuarterOption = useMemo<QuarterOption | null>(
    () => QUARTER_OPTIONS.find((quarter) => quarter.key === selectedQuarter) || null,
    [selectedQuarter],
  );
  const returnType: ReturnType =
    selectedReturnTypeList.length === FETCH_RETURN_TYPES.length ? "ALL" : selectedReturnTypeList[0] || "ALL";
  const activeReturnTypeTabLabel = RETURN_TYPE_TABS.find((tab) => tab.key === activeReturnTypeTab)?.label || "E-Invoice";
  const activeTabShowsMonths = true;
  const activeTabShowsQuarters =
    activeReturnTypeTab === "GSTR1" || activeReturnTypeTab === "GSTR2A" || activeReturnTypeTab === "GSTR2B";
  const activeTabNeedsAction = activeReturnTypeTab === "GSTR1" || activeReturnTypeTab === "GSTR2A";
  const selectedFetchAction = activeTabNeedsAction ? selectedReturnActions[activeReturnTypeTab] : "";
  const availableMonthsForSelection = useMemo<MonthName[]>(
    () => {
      if (!activeTabShowsQuarters) return MONTH_ORDER;
      if (selectedQuarter === "ALL") return MONTH_ORDER;
      return selectedQuarterOption?.months || [];
    },
    [activeTabShowsQuarters, selectedQuarter, selectedQuarterOption],
  );
  const selectedVisibleMonthList = useMemo<MonthName[]>(
    () => availableMonthsForSelection.filter((month) => Boolean(selectedMonths[month])),
    [availableMonthsForSelection, selectedMonths],
  );
  const allVisibleMonthsSelected = availableMonthsForSelection.length > 0
    && availableMonthsForSelection.every((month) => Boolean(selectedMonths[month]));
  const hasPeriodSelection = activeTabShowsQuarters
    ? Boolean(selectedQuarter) && selectedVisibleMonthList.length > 0
    : selectedMonthList.length > 0;
  const activePeriodHelpText = activeTabShowsQuarters
    ? "Select a quarter, then select one or more months from that quarter."
    : "Select months for this return type.";

  function selectReturnTypeTab(tabKey: ReturnTypeTab) {
    const target = RETURN_TYPE_TABS.find((tab) => tab.key === tabKey);
    if (!target) return;
    setActiveReturnTypeTab(tabKey);
    setSelectedEinvoice(tabKey === "EINVOICE");
    setSelectedReturnTypes({
      ...buildReturnTypeSelection(false),
      [target.mappedReturnType]: true,
    });
  }

  function selectReturnAction(returnType: "GSTR1" | "GSTR2A", action: ReturnFetchAction) {
    setSelectedReturnActions((current) => ({
      ...current,
      [returnType]: action,
    }));
  }

  function toggleMonthSelection(month: MonthName, checked: boolean) {
    setSelectedMonths((current) => ({
      ...current,
      [month]: checked,
    }));
  }

  function toggleAllMonths(checked: boolean) {
    setSelectedMonths((current) => {
      const next = { ...current };
      for (const month of availableMonthsForSelection) {
        next[month] = checked;
      }
      return next;
    });
  }

  function selectQuarter(quarterKey: QuarterSelection) {
    setSelectedQuarter(quarterKey);
    setSelectedMonths((current) => {
      const next = buildMonthSelection(false);
      if (!quarterKey) return next;
      if (quarterKey === "ALL") {
        for (const month of MONTH_ORDER) {
          next[month] = Boolean(current[month]);
        }
        return next;
      }
      const selectedOption = QUARTER_OPTIONS.find((option) => option.key === quarterKey);
      if (!selectedOption) return next;
      for (const month of selectedOption.months) {
        next[month] = Boolean(current[month]);
      }
      return next;
    });
  }

  const combinedRunsForHistory = useMemo<AutomationRun[]>(() => {
    const collected: AutomationRun[] = [];
    if (run?.id) {
      collected.push(run);
    }
    for (const item of historyRuns) {
      if (!item?.id) continue;
      if (collected.some((row) => row.id === item.id)) continue;
      collected.push(item);
    }
    return collected.sort((a, b) => toTimestamp(b.updated_at || b.created_at) - toTimestamp(a.updated_at || a.created_at));
  }, [run, historyRuns]);

  const gstr3bMonthSummaries = useMemo<MonthCardSummary[]>(
    () => buildMonthSummaries(combinedRunsForHistory, selectedFinancialYearToken, "GSTR3B"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );
  const einvoiceMonthSummaries = useMemo<MonthCardSummary[]>(
    () => buildMonthSummaries(combinedRunsForHistory, selectedFinancialYearToken, "EINVOICE"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );
  const gstr1MonthSummaries = useMemo<MonthCardSummary[]>(
    () => buildMonthSummaries(combinedRunsForHistory, selectedFinancialYearToken, "GSTR1"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );
  const gstr2aMonthSummaries = useMemo<MonthCardSummary[]>(
    () => buildMonthSummaries(combinedRunsForHistory, selectedFinancialYearToken, "GSTR2A"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );
  const gstr2bMonthSummaries = useMemo<MonthCardSummary[]>(
    () => buildMonthSummaries(combinedRunsForHistory, selectedFinancialYearToken, "GSTR2B"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );

  const allImportedGstr3bFiles = useMemo<MonthCardFile[]>(
    () => flattenUniqueMonthFiles(gstr3bMonthSummaries),
    [gstr3bMonthSummaries],
  );
  const allImportedEinvoiceFiles = useMemo<MonthCardFile[]>(
    () => flattenUniqueMonthFiles(einvoiceMonthSummaries),
    [einvoiceMonthSummaries],
  );
  const allImportedGstr1Files = useMemo<MonthCardFile[]>(
    () => flattenUniqueMonthFiles(gstr1MonthSummaries),
    [gstr1MonthSummaries],
  );
  const allImportedGstr2aFiles = useMemo<MonthCardFile[]>(
    () => flattenUniqueMonthFiles(gstr2aMonthSummaries),
    [gstr2aMonthSummaries],
  );
  const allImportedGstr2bFiles = useMemo<MonthCardFile[]>(
    () => flattenUniqueMonthFiles(gstr2bMonthSummaries),
    [gstr2bMonthSummaries],
  );
  const gstr2aHistoryFiles = useMemo<ReturnHistoryFile[]>(
    () => collectReturnHistoryFiles(combinedRunsForHistory, selectedFinancialYearToken, "GSTR2A"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );
  const gstr2bHistoryFiles = useMemo<ReturnHistoryFile[]>(
    () => collectReturnHistoryFiles(combinedRunsForHistory, selectedFinancialYearToken, "GSTR2B"),
    [combinedRunsForHistory, selectedFinancialYearToken],
  );
  const gstr2aHistoryByMonth = useMemo<Record<MonthName, ManagedReturnMonthHistory>>(
    () => buildManagedReturnMonthHistoryMap(gstr2aHistoryFiles),
    [gstr2aHistoryFiles],
  );
  const gstr2bHistoryByMonth = useMemo<Record<MonthName, ManagedReturnMonthHistory>>(
    () => buildManagedReturnMonthHistoryMap(gstr2bHistoryFiles),
    [gstr2bHistoryFiles],
  );
  function closeLogsModal() {
    setShowLogsModal(false);
    setLogsModalAnchor(null);
  }

  function openAutomationLogsPopup(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
    const edgePadding = 12;
    const popupWidth = Math.min(360, Math.max(240, viewportWidth - edgePadding * 2));
    const availableBelow = Math.max(0, viewportHeight - rect.bottom - edgePadding);
    const availableAbove = Math.max(0, rect.top - edgePadding);
    const openBelow = availableBelow >= 220 || availableBelow >= availableAbove;
    const maxHeightFromSpace = Math.max(140, Math.min(280, (openBelow ? availableBelow : availableAbove) - 12));
    const top = openBelow
      ? Math.max(edgePadding, Math.min(rect.bottom + 8, viewportHeight - maxHeightFromSpace - edgePadding))
      : Math.max(edgePadding, rect.top - maxHeightFromSpace - 8);
    const left = Math.max(
      edgePadding,
      Math.min(rect.right - popupWidth, viewportWidth - popupWidth - edgePadding),
    );
    setLogsModalAnchor({
      top,
      left,
      width: popupWidth,
      maxHeight: maxHeightFromSpace,
    });
    setShowLogsModal(true);
  }

  async function loadCredentialsFromWorkspace(): Promise<GstPortalCredentials | null> {
    try {
      const response = await api.get<GstPortalCredentialsResponse>("/compliance/gst/automation/credentials");
      const normalized = normalizeServerCredentials(response.data);
      if (normalized?.username && normalized.password) {
        localStorage.setItem(GST_PORTAL_CREDENTIALS_KEY, JSON.stringify(normalized));
        return normalized;
      }
    } catch {
      // Continue to local fallback.
    }
    return readSavedCredentials();
  }

  function appendCaptchaLogs(lines: unknown) {
    const normalized = Array.isArray(lines)
      ? lines.map((item) => asText(item, "").trim()).filter(Boolean)
      : [];
    if (!normalized.length) return;
    setCaptchaLogs((current) => {
      const seen = new Set<string>(current);
      const next = [...current];
      for (const line of normalized) {
        if (seen.has(line)) continue;
        seen.add(line);
        next.push(line);
      }
      return next;
    });
  }

  function resolveReturnsSubWorkflow(): string {
    if (activeReturnTypeTab === "GSTR1") return "gstr1";
    if (activeReturnTypeTab === "GSTR3B") return "gstr3b";
    if (activeReturnTypeTab === "EINVOICE") return "view-filed-returns";
    if (activeReturnTypeTab === "GSTR2A" || activeReturnTypeTab === "GSTR2B") return "filed-returns";
    return "gstr3b";
  }

  async function startInAppCaptchaSession() {
    setCaptchaBusy(true);
    setCaptchaError("");
    setCaptchaSessionAuthenticated(false);
    setCaptchaLogs(["Preparing GST login session", "Filling saved username and password"]);
    try {
      const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/start-captcha", {
        clientId: getSelectedCompanyId(),
        workflow: "returns",
        subWorkflow: resolveReturnsSubWorkflow(),
      });
      const nextSessionId = asText(response.data?.sessionId, "");
      const nextImage = asText(response.data?.captchaImage, "");
      const nextError = asText(response.data?.error, "");
      if (!nextSessionId) throw new Error("Captcha session was not created.");
      let resolvedImage = nextImage;
      if (!resolvedImage && !nextError) {
        try {
          appendCaptchaLogs(["Captcha image not received yet. Retrying once..."]);
          const refreshResponse = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/refresh-captcha", {
            sessionId: nextSessionId,
          });
          resolvedImage = asText(refreshResponse.data?.captchaImage, "");
          appendCaptchaLogs(["Captcha refreshed", ...(Array.isArray(refreshResponse.data?.messages) ? refreshResponse.data?.messages : [])]);
        } catch {
          // Keep the original response/error behavior below.
        }
      }
      setCaptchaSessionId(nextSessionId);
      setCaptchaImage(resolvedImage);
      setCaptchaGstin(asText(response.data?.gstin, ""));
      setUsernameStatus(asText(response.data?.usernameStatus, "Unknown"));
      setPasswordStatus(asText(response.data?.passwordStatus, "Unknown"));
      appendCaptchaLogs(response.data?.messages);
      if (nextError) {
        setCaptchaError(nextError);
        toast.error(nextError);
      } else if (!resolvedImage) {
        const message = "Captcha image not found. Please click Refresh Captcha.";
        setCaptchaError(message);
        toast.error(message);
      } else {
        toast.info("Captcha loaded. Enter captcha and click Fetch Data From GST Portal.");
      }
    } catch (error: unknown) {
      const message = (error as any)?.response?.data?.detail || asText((error as any)?.message, "Failed to load captcha.");
      setCaptchaError(message);
      toast.error(message);
    } finally {
      setCaptchaBusy(false);
    }
  }

  async function refreshInAppCaptcha() {
    if (!captchaSessionId) {
      await startInAppCaptchaSession();
      return;
    }
    setCaptchaBusy(true);
    setCaptchaError("");
    try {
      const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/refresh-captcha", {
        sessionId: captchaSessionId,
      });
      const nextImage = asText(response.data?.captchaImage, "");
      if (nextImage) setCaptchaImage(nextImage);
      setCaptchaInput("");
      setCaptchaSessionAuthenticated(false);
      appendCaptchaLogs(["Captcha refreshed", ...(Array.isArray(response.data?.messages) ? response.data?.messages : [])]);
    } catch (error: unknown) {
      const message = (error as any)?.response?.data?.detail || asText((error as any)?.message, "Failed to refresh captcha.");
      setCaptchaError(message);
      toast.error(message);
    } finally {
      setCaptchaBusy(false);
    }
  }

  async function cancelInAppCaptchaSession() {
    if (!captchaSessionId) return;
    setCaptchaBusy(true);
    try {
      await api.post("/compliance/gst/session/cancel", { sessionId: captchaSessionId });
    } catch {
      // Best-effort cancellation.
    } finally {
      setCaptchaBusy(false);
      setCaptchaSessionId("");
      setCaptchaImage("");
      setCaptchaInput("");
      setCaptchaGstin("");
      setCaptchaLogs([]);
      setCaptchaError("");
      setCaptchaSessionAuthenticated(false);
      setUsernameStatus("Unknown");
      setPasswordStatus("Unknown");
    }
  }

  function buildPendingRun(runId: string): AutomationRun {
    const now = new Date().toISOString();
    return {
      id: runId,
      status: "running_workflow",
      progress: 40,
      messages: ["Captcha submitted.", "Running selected workflow in background."],
      downloaded_files: [],
      download_records: [],
      tracker: {},
      company_name: "",
      financial_year: selectedPortalFinancialYearLabel || selectedFinancialYearLabel,
      return_type: returnType,
      automation_kind: "returns",
      active_return_tab: activeReturnTypeTab,
      action: selectedFetchAction || "",
      error: "",
      created_at: now,
      updated_at: now,
    };
  }

  async function fetchDataFromGstPortal() {
    setError("");
    const quarterScopedMonths = activeTabShowsQuarters
      ? (selectedQuarter === "ALL" ? MONTH_ORDER : selectedQuarterOption?.months || [])
      : MONTH_ORDER;
    const monthsFromCheckedInputs = readCheckedMonthsFromDom();
    const selectedMonthSet = new Set<MonthName>([...selectedMonthList, ...monthsFromCheckedInputs]);
    const selectedMonthsForFetch = quarterScopedMonths.filter((month) => selectedMonthSet.has(month));

    const financialYear = selectedPortalFinancialYearLabel || selectedFinancialYearLabel;
    if (!financialYear) {
      const message = "Select Financial Year.";
      setError(message);
      toast.error(message);
      return;
    }

    if (activeTabShowsQuarters && !selectedQuarter) {
      const message = "Select Quarter.";
      setError(message);
      toast.error(message);
      return;
    }

    if (!selectedMonthsForFetch.length) {
      const message = "Select at least one Month.";
      setError(message);
      toast.error(message);
      return;
    }

    if (!selectedReturnTypeList.length) {
      const message = "Select at least one GST Return Type.";
      setError(message);
      toast.error(message);
      return;
    }

    if (activeTabNeedsAction && !selectedFetchAction) {
      const message = "Select Generate or Download.";
      setError(message);
      toast.error(message);
      return;
    }

    const payload: GstFetchPayload = {
      username: "",
      password: "",
      gstin: "",
      company_name: "",
      financial_year_id: selectedFinancialYearId ? Number(selectedFinancialYearId) : null,
      financial_year: financialYear,
      return_type: returnType,
      return_types: selectedReturnTypeList,
      automation_kind:
        activeReturnTypeTab === "GSTR1"
          ? "gstr1_dashboard"
          : activeReturnTypeTab === "GSTR2A" || activeReturnTypeTab === "GSTR2B"
            ? "gstr2_dashboard"
            : activeReturnTypeTab === "EINVOICE"
              ? "einvoice"
              : "returns",
      active_return_tab: activeReturnTypeTab,
      process_mode: "all_periods",
      quarter: activeTabShowsQuarters && selectedQuarter !== "ALL" ? selectedQuarter : "",
      month: selectedMonthsForFetch[0] || "",
      months: selectedMonthsForFetch,
      selectedMonths: selectedMonthsForFetch,
      selected_months: selectedMonthsForFetch,
      selected_periods: selectedMonthsForFetch,
    };
    if (activeTabNeedsAction && selectedFetchAction) {
      payload.action = selectedFetchAction;
    }

    if (automationMode === "in_app_captcha") {
      setError("");
      if (!captchaSessionId) {
        await startInAppCaptchaSession();
        return;
      }
      const captchaValue = captchaSessionAuthenticated ? "" : captchaInput.trim();
      if (!captchaSessionAuthenticated && !captchaValue) {
        const message = "Enter GST captcha.";
        setCaptchaError(message);
        toast.error(message);
        return;
      }
      if (fetching && (!run?.id || run.status === "completed" || run.status === "failed")) {
        setFetching(false);
      }
      appendCaptchaLogs(["Submitting captcha", "Running selected workflow"]);
      setCaptchaBusy(true);
      try {
        const response = await api.post<GstCaptchaSessionResponse>("/compliance/gst/session/submit-captcha-and-run", {
          sessionId: captchaSessionId,
          clientId: getSelectedCompanyId(),
          captcha: captchaValue,
          workflow: "returns",
          subWorkflow: resolveReturnsSubWorkflow(),
          payload,
          keepSession: true,
        });
        appendCaptchaLogs(response.data?.messages);
        const invalidCaptcha = Boolean(response.data?.captchaInvalid);
        const responseMessage = asText(response.data?.message, "");
        if (invalidCaptcha || response.data?.success === false) {
          const nextImage = asText(response.data?.captchaImage, "");
          if (nextImage) setCaptchaImage(nextImage);
          const message = responseMessage || "Invalid captcha. Please refresh captcha and try again.";
          setCaptchaError(message);
          toast.error(message);
          setCaptchaInput("");
          setCaptchaSessionAuthenticated(false);
          if (message.toLowerCase().includes("session")) {
            setCaptchaSessionId("");
            setCaptchaImage("");
          }
          return;
        }
        const runId = asText(response.data?.runId, "");
        if (!runId) {
          throw new Error("Workflow did not return run id.");
        }
        const nextRun = buildPendingRun(runId);
        setRun(nextRun);
        setFetching(true);
        setCaptchaError("");
        setCaptchaInput("");
        setCaptchaImage("");
        setCaptchaSessionAuthenticated(true);
        setHistoryRuns((current) => {
          const merged = mergeAutomationRuns([nextRun], current);
          writeCachedHistoryRuns(merged);
          return merged;
        });
        toast.info(responseMessage || "Captcha submitted. Running selected workflow in background.");
      } catch (err: any) {
        const detail = err?.response?.data?.detail || "Failed to submit captcha and start workflow.";
        setCaptchaError(detail);
        toast.error(detail);
        if (String(detail || "").toLowerCase().includes("session")) {
          setCaptchaSessionId("");
          setCaptchaImage("");
          setCaptchaSessionAuthenticated(false);
        }
      } finally {
        setCaptchaBusy(false);
      }
      return;
    }

    setFetching(true);
    try {
      const response = await api.post<AutomationRun>("/compliance/gst/automation/fetch", payload);
      const nextRun = normalizeAutomationRun(response.data);
      if (!nextRun.id) {
        throw new Error("Automation service returned an invalid response.");
      }
      setRun(nextRun);
      setHistoryRuns((current) => {
        const merged = mergeAutomationRuns([nextRun], current);
        writeCachedHistoryRuns(merged);
        return merged;
      });
      toast.info("Browser opened. Enter CAPTCHA and click LOGIN. Automation will continue automatically.");
    } catch (err: any) {
      const isTimeout =
        err?.code === "ECONNABORTED" ||
        String(err?.message || "").toLowerCase().includes("timeout");
      const detail = isTimeout
        ? "GST automation startup is taking longer than expected. Please check the GST browser window and try again if it did not open."
        : err?.response?.data?.detail || "Failed to start GST portal automation.";
      setError(detail);
      setFetching(false);
      toast.error(detail);
    }
  }

  async function fetchDownloadBlob(filePath: string) {
    return api.get("/compliance/gst/automation/files", {
      params: { file_path: filePath },
      responseType: "blob",
    });
  }

  async function openDownloadedFileInternal(filePath: string) {
    if (!filePath) throw new Error("File Not Found");
    const viewer = window.open("", "_blank");
    if (!viewer) {
      throw new Error("Popup Failed To Open");
    }
    try {
      viewer.opener = null;
    } catch {
      // Ignore browsers that block opener assignment.
    }
    try {
      viewer.document.title = fileNameFromPath(filePath) || "GST Download";
      viewer.document.body.innerHTML = "<p style=\"font-family: sans-serif; padding: 16px;\">Opening GST downloaded file...</p>";
    } catch {
      // Some browsers restrict writes to the new tab; location assignment below still works.
    }
    try {
      const response = await fetchDownloadBlob(filePath);
      const blob = response.data as Blob;
      if (typeof blob?.size === "number" && blob.size <= 0) {
        throw new Error("Corrupted File");
      }
      const responseType = String(blob.type || "").toLowerCase();
      const viewBlob = responseType && responseType !== "application/octet-stream"
        ? blob
        : new Blob([blob], { type: mediaTypeForFilePath(filePath) });
      const url = URL.createObjectURL(viewBlob);
      viewer.location.href = url;
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (error) {
      try {
        viewer.close();
      } catch {
        // Ignore close failures and surface the original file error.
      }
      throw error;
    }
  }

  async function downloadFileInternal(filePath: string) {
    if (!filePath) throw new Error("File Not Found");
    const response = await fetchDownloadBlob(filePath);
    const blob = response.data as Blob;
    if (typeof blob?.size === "number" && blob.size <= 0) {
      throw new Error("Corrupted File");
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileNameFromPath(filePath);
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function openDownloadedFile(filePath: string) {
    try {
      await openDownloadedFileInternal(filePath);
    } catch (error: unknown) {
      toast.error(resolveFileActionError(error, "File Not Found"));
    }
  }

  async function downloadFile(filePath: string) {
    try {
      await downloadFileInternal(filePath);
    } catch (error: unknown) {
      toast.error(resolveFileActionError(error, "Download Failed"));
    }
  }

  async function redownloadFile(filePath: string) {
    await downloadFile(filePath);
  }

  async function ensureFileSizes(paths: string[]) {
    const targets = paths.filter((path) => path && !(path in fileSizeByPath));
    if (!targets.length) return;

    const nextSizes: Record<string, number | null> = {};
    await Promise.all(
      targets.map(async (filePath) => {
        try {
          const response = await fetchDownloadBlob(filePath);
          const blob = response.data as Blob;
          const size = typeof blob?.size === "number" ? blob.size : null;
          nextSizes[filePath] = size;
        } catch {
          nextSizes[filePath] = null;
        }
      }),
    );
    setFileSizeByPath((current) => ({ ...current, ...nextSizes }));
  }

  function openMonthModal(event: MouseEvent<HTMLElement>, returnType: SupportedReturnType, summary: MonthCardSummary) {
    try {
      setModalActionMessage("");
      const rect = event.currentTarget.getBoundingClientRect();
      const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1024;
      const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 768;
      const popupWidth = isHistoryManagedReturnType(returnType)
        ? Math.min(viewportWidth - 24, 760)
        : Math.min(viewportWidth - 24, 360);
      const popupMaxHeight = isHistoryManagedReturnType(returnType)
        ? Math.min(viewportHeight - 24, 640)
        : Math.min(viewportHeight - 24, 520);
      const left = Math.max(12, Math.min(rect.left, viewportWidth - popupWidth - 12));
      const top = Math.max(12, Math.min(rect.bottom + 8, viewportHeight - popupMaxHeight - 12));
      setReturnModalAnchor({
        top,
        left,
        width: popupWidth,
        maxHeight: popupMaxHeight,
      });
      setActiveReturnModal({ returnType, type: "month", summary });
      if (isHistoryManagedReturnType(returnType)) {
        const historyByMonth = returnType === "GSTR2A" ? gstr2aHistoryByMonth : gstr2bHistoryByMonth;
        const monthHistory = historyByMonth[summary.month];
        const paths = monthHistory?.allFiles.map((item) => item.filePath) || [];
        if (paths.length) {
          setModalActionMessage("Loading Files...");
          toast.info("Loading Files...");
          void ensureFileSizes(paths).finally(() => {
            setModalActionMessage("");
          });
        }
      }
    } catch {
      toast.error("Popup Failed To Open");
    }
  }

  function openAllModal(returnType: SupportedReturnType, files: MonthCardFile[]) {
    try {
      setModalActionMessage("");
      setReturnModalAnchor(null);
      setActiveReturnModal({ returnType, type: "all", files });
      if (isHistoryManagedReturnType(returnType) && files.length) {
        setModalActionMessage("Loading Files...");
        toast.info("Loading Files...");
        void ensureFileSizes(files.map((item) => item.filePath)).finally(() => {
          setModalActionMessage("");
        });
      }
    } catch {
      toast.error("Popup Failed To Open");
    }
  }

  async function handleModalView() {
    if (!activeReturnModal || activeReturnModal.type !== "month") return;
    if (!activeReturnModal.summary.latestFilePath) {
      toast.error("File Not Found");
      return;
    }
    setModalActionMessage("Opening File...");
    toast.info("Opening File...");
    try {
      await openDownloadedFileInternal(activeReturnModal.summary.latestFilePath);
      toast.success("File Opened Successfully...");
    } catch (error: unknown) {
      toast.error(resolveFileActionError(error, "File Not Found"));
    } finally {
      setModalActionMessage("");
    }
  }

  async function handleModalDownload() {
    if (!activeReturnModal || activeReturnModal.type !== "month") return;
    if (!activeReturnModal.summary.latestFilePath) {
      toast.error("File Not Found");
      return;
    }
    setModalActionMessage("Downloading File...");
    toast.info("Downloading File...");
    try {
      await downloadFileInternal(activeReturnModal.summary.latestFilePath);
      toast.success("Download Completed...");
    } catch (error: unknown) {
      toast.error(resolveFileActionError(error, "Download Failed"));
    } finally {
      setModalActionMessage("");
    }
  }

  async function viewFileWithLoading(filePath: string) {
    if (!filePath) {
      toast.error("File Not Found");
      return;
    }
    setModalActionMessage("Opening File...");
    toast.info("Opening File...");
    try {
      await openDownloadedFileInternal(filePath);
      toast.success("File Opened Successfully...");
    } catch (error: unknown) {
      toast.error(resolveFileActionError(error, "File Not Found"));
    } finally {
      setModalActionMessage("");
    }
  }

  async function downloadFileWithLoading(filePath: string) {
    if (!filePath) {
      toast.error("File Not Found");
      return;
    }
    setModalActionMessage("Downloading File...");
    toast.info("Downloading File...");
    try {
      await downloadFileInternal(filePath);
      toast.success("Download Completed...");
    } catch (error: unknown) {
      toast.error(resolveFileActionError(error, "Download Failed"));
    } finally {
      setModalActionMessage("");
    }
  }

  async function handleModalDownloadAll() {
    if (!activeReturnModal || activeReturnModal.type !== "all") {
      toast.error("No Imported Files Available");
      return;
    }
    const files = activeReturnModal.files;
    if (!files.length) {
      toast.error("No Imported Files Available");
      return;
    }
    setModalActionMessage("Downloading All Files...");
    toast.info("Downloading All Files...");

    let downloadedCount = 0;
    let failedCount = 0;
    for (const file of files) {
      try {
        await downloadFileInternal(file.filePath);
        downloadedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    if (downloadedCount > 0) {
      toast.success("Download Completed...");
    }
    if (failedCount > 0) {
      toast.error("Download Failed");
    }
    if (downloadedCount === 0 && failedCount === 0) {
      toast.error("No Imported Files Available");
    }
    setModalActionMessage("");
  }

  const activeManagedMonthHistory = useMemo<ManagedReturnMonthHistory | null>(() => {
    if (!activeReturnModal || activeReturnModal.type !== "month") return null;
    if (!isHistoryManagedReturnType(activeReturnModal.returnType)) return null;
    const historyByMonth = activeReturnModal.returnType === "GSTR2A" ? gstr2aHistoryByMonth : gstr2bHistoryByMonth;
    return historyByMonth[activeReturnModal.summary.month] || null;
  }, [activeReturnModal, gstr2aHistoryByMonth, gstr2bHistoryByMonth]);
  const isManagedHistoryMonthModal =
    activeReturnModal?.type === "month"
    && Boolean(activeReturnModal.returnType && isHistoryManagedReturnType(activeReturnModal.returnType));
  const isAnchoredMonthModal = activeReturnModal?.type === "month" && Boolean(returnModalAnchor);
  const runSummaryRecords = useMemo<DownloadRecord[]>(() => {
    if (!run) return [];
    return run.download_records?.length
      ? run.download_records
      : run.downloaded_files.map((filePath): DownloadRecord => ({
          quarter: "-",
          month: "-",
          return_type: run.return_type,
          format: "-",
          status: "downloaded",
          file_path: filePath,
          local_file_path: "",
          cloud_file_path: "",
          cloud_file_available: undefined,
          cloud_file_id: "",
          file_name: fileNameFromPath(filePath),
          file_exists: undefined,
          download_date: run.updated_at,
          message: "",
        }));
  }, [run]);
  const generatedStatusCount = runSummaryRecords.filter((record) => record.status.toLowerCase().includes("generated")).length;
  const generationTriggeredStatusCount = runSummaryRecords.filter((record) => record.status.toLowerCase().includes("generation_triggered")).length;

  function renderManagedFileHistorySection(
    title: string,
    tone: "old" | "latest" | "past" | "new" | "recent",
    files: ReturnHistoryFile[],
  ) {
    const theme =
      tone === "latest"
        ? {
            border: "border-emerald-200",
            bg: "bg-emerald-50",
            label: "text-emerald-700",
            dot: "bg-emerald-500",
            badge: "Latest Imported File",
          }
        : tone === "old"
          ? {
              border: "border-slate-200",
              bg: "bg-slate-50",
              label: "text-slate-600",
              dot: "bg-slate-500",
              badge: "Old Imported File",
            }
          : tone === "recent"
            ? {
                border: "border-emerald-200",
                bg: "bg-emerald-50",
                label: "text-emerald-700",
                dot: "bg-emerald-500",
                badge: "Recent Download Available",
              }
            : tone === "new"
              ? {
                  border: "border-sky-200",
                  bg: "bg-sky-50",
                  label: "text-sky-700",
                  dot: "bg-sky-500",
                  badge: "Newly Downloaded File",
                }
              : {
                  border: "border-slate-200",
                  bg: "bg-slate-50",
                  label: "text-slate-600",
                  dot: "bg-slate-500",
                  badge: "Past Downloaded File",
                };

    return (
      <div className={`rounded-xl border ${theme.border} ${theme.bg} p-3`}>
        <div className="flex items-center justify-between gap-2">
          <p className={`text-xs font-semibold ${theme.label}`}>{title}</p>
          <span className="text-[11px] font-medium text-slate-600">{files.length}</span>
        </div>
        {files.length ? (
          <div className="mt-2 max-h-40 overflow-auto rounded-lg border border-slate-200 bg-white">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-2 py-1 text-left font-semibold">File Name</th>
                  <th className="px-2 py-1 text-left font-semibold">Imported At</th>
                  <th className="px-2 py-1 text-left font-semibold">File Size</th>
                  <th className="px-2 py-1 text-left font-semibold">Import Status</th>
                  <th className="px-2 py-1 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {files.map((file) => (
                  <tr key={file.id} className="border-t border-slate-100">
                    <td className="px-2 py-1 text-slate-700">{file.fileName}</td>
                    <td className="px-2 py-1 text-slate-600">{formatImportDate(file.importedAt)}</td>
                    <td className="px-2 py-1 text-slate-600">{formatBytes(fileSizeByPath[file.filePath] ?? null)}</td>
                    <td className="px-2 py-1 text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <span className={`h-2 w-2 rounded-full ${theme.dot}`} />
                        <span>{theme.badge}</span>
                      </span>
                      <div className="text-[10px] text-slate-500 uppercase">{file.status || "-"}</div>
                    </td>
                    <td className="px-2 py-1 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => void viewFileWithLoading(file.filePath)}
                          disabled={Boolean(modalActionMessage)}
                          className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          View
                        </button>
                        <button
                          type="button"
                          onClick={() => void downloadFileWithLoading(file.filePath)}
                          disabled={Boolean(modalActionMessage)}
                          className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
                        >
                          Download
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-2 text-[11px] text-slate-500">No Imported Files Available</p>
        )}
      </div>
    );
  }

  return (
    <div className="max-w-5xl space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="space-y-4">
          <div className="flex flex-wrap items-end gap-4">
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Financial Year</label>
              <div className="flex items-center gap-2">
                <select
                  value={selectedFinancialYearId}
                  onChange={(event) => setSelectedFinancialYearId(event.target.value)}
                  disabled={loading || !hasFinancialYears}
                  className="h-9 min-w-[200px] rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 disabled:bg-slate-50 disabled:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="">
                    {loading ? "Loading years..." : hasFinancialYears ? "Select FY" : "No FY available"}
                  </option>
                  {financialYears.map((year) => (
                    <option key={year.id} value={year.id}>
                      {year.fy_year || year.name}
                      {year.is_active ? " (Active)" : ""}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => navigate("/module/gst-portal/workspace/financial-years")}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"
                >
                  Manage FY
                </button>
              </div>
            </div>
            <div className="min-w-[360px] flex-1">
              <p className="block text-[11px] font-medium text-slate-500 mb-1">GST Return Types</p>
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="GST Return Types">
                {RETURN_TYPE_TABS.map((tab) => {
                  const active = activeReturnTypeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectReturnTypeTab(tab.key)}
                      disabled={fetching}
                      className={`h-8 rounded-lg px-4 text-xs font-semibold transition ${
                        active
                          ? "border border-primary-300 bg-primary-50 text-primary-800 shadow-sm"
                          : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                      } disabled:opacity-60 disabled:cursor-not-allowed`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4" role="tabpanel">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{activeReturnTypeTabLabel}</h3>
                <p className="mt-1 text-xs text-slate-500">{activePeriodHelpText}</p>
              </div>
              <div className="min-w-[240px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Automation Mode</label>
                <select
                  value={automationMode}
                  onChange={(event) => setAutomationMode(event.target.value as AutomationMode)}
                  disabled={fetching || captchaBusy}
                  className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-60"
                >
                  <option value="portal_window">Open GST Portal Window</option>
                  <option value="in_app_captcha">In-App Captcha Panel</option>
                </select>
              </div>
              <button
                type="button"
                onClick={() => void fetchDataFromGstPortal()}
                disabled={
                  fetching ||
                  captchaBusy ||
                  !selectedFinancialYearId ||
                  !selectedReturnTypeList.length ||
                  !hasPeriodSelection ||
                  (activeTabNeedsAction && !selectedFetchAction)
                }
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {fetching
                  ? "Fetching..."
                  : captchaBusy
                    ? "Processing..."
                    : automationMode === "in_app_captcha"
                      ? captchaSessionId
                        ? captchaSessionAuthenticated
                          ? "Fetch With Active Session"
                          : "Search / Fetch / GO"
                        : "Load GST Captcha"
                      : "Fetch Data From GST Portal"}
              </button>
            </div>

            {automationMode === "in_app_captcha" ? (
              <div className="mt-4 rounded-lg border border-slate-200 bg-white p-3">
                <div className="grid gap-3 md:grid-cols-2">
                  <div className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700">GST Login Captcha</p>
                    <p className="text-[11px] text-slate-600">
                      GSTIN selected: {captchaGstin || "Auto from selected company/GSTIN scope"}
                    </p>
                    <p className="text-[11px] text-slate-600">Username status: {usernameStatus}</p>
                    <p className="text-[11px] text-slate-600">Password status: {passwordStatus}</p>
                    <div className="h-20 w-52 overflow-hidden rounded border border-slate-200 bg-slate-50 flex items-center justify-center">
                      {captchaImage ? (
                        <img src={captchaImage} alt="GST captcha" className="max-h-full max-w-full object-contain" />
                      ) : captchaSessionAuthenticated ? (
                        <span className="text-[11px] text-emerald-700">GST session active</span>
                      ) : (
                        <span className="text-[11px] text-slate-500">Captcha not loaded</span>
                      )}
                    </div>
                    <input
                      value={captchaInput}
                      onChange={(event) => setCaptchaInput(event.target.value)}
                      placeholder="Enter GST captcha"
                      disabled={captchaSessionAuthenticated}
                      className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void fetchDataFromGstPortal()}
                        disabled={captchaBusy || !captchaSessionId || (!captchaSessionAuthenticated && !captchaInput.trim())}
                        className="h-8 rounded-lg bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-60"
                      >
                        {captchaSessionAuthenticated ? "Fetch" : "Submit"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void refreshInAppCaptcha()}
                        disabled={captchaBusy || captchaSessionAuthenticated}
                        className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                      >
                        Refresh Captcha
                      </button>
                      <button
                        type="button"
                        onClick={() => void cancelInAppCaptchaSession()}
                        disabled={!captchaSessionId || captchaBusy}
                        className="h-8 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-60"
                      >
                        Cancel Session
                      </button>
                    </div>
                  </div>
                  <div>
                    <p className="text-xs font-semibold text-slate-700 mb-2">Status Log</p>
                    <div className="h-40 overflow-auto rounded border border-slate-200 bg-slate-50 p-2">
                      {captchaLogs.length ? (
                        captchaLogs.map((line, idx) => (
                          <p key={`${idx}-${line}`} className="text-[11px] leading-4 text-slate-700 mb-1 last:mb-0">
                            {line}
                          </p>
                        ))
                      ) : (
                        <p className="text-[11px] text-slate-500">Preparing GST login session logs will appear here.</p>
                      )}
                    </div>
                  </div>
                </div>
                {captchaError ? <p className="mt-2 text-xs text-rose-700">{captchaError}</p> : null}
              </div>
            ) : null}

            <div className="mt-4 space-y-4">
              {activeTabShowsQuarters ? (
                <div>
                  <p className="block text-[11px] font-medium text-slate-500 mb-1">Quarter</p>
                  <div className="max-w-xs">
                    <select
                      value={selectedQuarter}
                      onChange={(event) => selectQuarter((event.target.value as QuarterSelection) || "")}
                      disabled={fetching}
                      className="h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:opacity-60"
                    >
                      <option value="">Select Quarter</option>
                      <option value="ALL">ALL</option>
                      {QUARTER_OPTIONS.map((quarter) => (
                        <option key={quarter.key} value={quarter.key}>
                          {quarter.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}

              {activeTabNeedsAction ? (
                <div>
                  <p className="block text-[11px] font-medium text-slate-500 mb-1">Action</p>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-1">
                    {(["generate", "download"] as ReturnFetchAction[]).map((action) => {
                      const selected = selectedFetchAction === action;
                      return (
                        <button
                          key={`${activeReturnTypeTab}-${action}`}
                          type="button"
                          onClick={() => selectReturnAction(activeReturnTypeTab as "GSTR1" | "GSTR2A", action)}
                          disabled={fetching}
                          className={`h-8 min-w-[96px] rounded-md px-3 text-xs font-semibold transition ${
                            selected
                              ? "border border-primary-300 bg-primary-50 text-primary-800 shadow-sm"
                              : "border border-transparent bg-white text-slate-700 hover:bg-slate-50"
                          } disabled:opacity-60 disabled:cursor-not-allowed`}
                          aria-pressed={selected}
                        >
                          {action === "generate" ? "Generate" : "Download"}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              {activeTabShowsMonths ? (
                <div>
                  <p className="block text-[11px] font-medium text-slate-500 mb-1">Months</p>
                  {activeTabShowsQuarters && !selectedQuarter ? (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500">
                      Select a quarter to view months.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2 rounded-lg border border-slate-200 bg-white p-2">
                      {availableMonthsForSelection.map((month) => (
                        <label
                          key={month}
                          className="inline-flex min-w-[96px] items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                        >
                          <input
                            type="checkbox"
                            data-gst-month-checkbox="true"
                            data-gst-month={month}
                            value={month}
                            checked={Boolean(selectedMonths[month])}
                            onChange={(event) => toggleMonthSelection(month, event.target.checked)}
                            disabled={fetching}
                            className="h-3.5 w-3.5 flex-none rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                          />
                          <span className="whitespace-nowrap">{month}</span>
                        </label>
                      ))}
                      {availableMonthsForSelection.length ? (
                        <label className="inline-flex min-w-[96px] items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-800">
                          <input
                            type="checkbox"
                            checked={allVisibleMonthsSelected}
                            onChange={(event) => toggleAllMonths(event.target.checked)}
                            disabled={fetching}
                            className="h-3.5 w-3.5 flex-none rounded border-primary-300 text-primary-600 focus:ring-primary-500"
                          />
                          <span className="whitespace-nowrap">ALL</span>
                        </label>
                      ) : null}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {!loading && !hasFinancialYears ? (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800">
            No financial years available in Workspace
          </div>
        ) : null}

        {error ? (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        ) : null}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">GSTR3B</h2>
            <p className="mt-1 text-xs text-slate-600">
              Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Supported Formats : PDF</p>
          </div>
          {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr3bMonthSummaries.map((summary) => (
            <button
              key={summary.month}
              type="button"
              onClick={(event) => openMonthModal(event, "GSTR3B", summary)}
              className={`rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                summary.imported
                  ? "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300"
                  : "border-rose-200 bg-rose-50/70 hover:border-rose-300"
              }`}
            >
              <p className="text-sm font-semibold text-slate-900">{summary.month}</p>
              <div className="mt-2 flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${summary.imported ? "bg-emerald-500" : "bg-rose-500"}`} />
                <span className={`text-[11px] font-medium ${summary.imported ? "text-emerald-700" : "text-rose-700"}`}>
                  {summary.imported ? "File Imported" : "No Data Imported"}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Last Imported:</p>
              <p className="text-xs font-medium text-slate-700">{formatImportDate(summary.lastImportedAt)}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={() => openAllModal("GSTR3B", allImportedGstr3bFiles)}
            className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary-300"
          >
            <p className="text-sm font-semibold text-primary-900">ALL</p>
            <p className="mt-2 text-[11px] text-primary-700">Available Files</p>
            <p className="text-xs font-semibold text-primary-800">{allImportedGstr3bFiles.length}</p>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">E-Invoice</h2>
            <p className="mt-1 text-xs text-slate-600">
              Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Supported Formats : Excel</p>
          </div>
          {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {einvoiceMonthSummaries.map((summary) => (
            <button
              key={`einvoice-${summary.month}`}
              type="button"
              onClick={(event) => openMonthModal(event, "EINVOICE", summary)}
              className={`rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                summary.imported
                  ? isGeneratedOnlyMonthSummary(summary)
                    ? "border-sky-200 bg-sky-50/70 hover:border-sky-300"
                    : "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300"
                  : "border-rose-200 bg-rose-50/70 hover:border-rose-300"
              }`}
            >
              <p className="text-sm font-semibold text-slate-900">{summary.month}</p>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    summary.imported
                      ? isGeneratedOnlyMonthSummary(summary)
                        ? "bg-sky-500"
                        : "bg-emerald-500"
                      : "bg-rose-500"
                  }`}
                />
                <span
                  className={`text-[11px] font-medium ${
                    summary.imported
                      ? isGeneratedOnlyMonthSummary(summary)
                        ? "text-sky-700"
                        : "text-emerald-700"
                      : "text-rose-700"
                  }`}
                >
                  {monthCardStatusLabel(summary, "File Imported", "No Data Imported")}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Last Imported:</p>
              <p className="text-xs font-medium text-slate-700">{monthCardLastImportedText(summary)}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={() => openAllModal("EINVOICE", allImportedEinvoiceFiles)}
            className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary-300"
          >
            <p className="text-sm font-semibold text-primary-900">ALL</p>
            <p className="mt-2 text-[11px] text-primary-700">Available Files</p>
            <p className="text-xs font-semibold text-primary-800">{allImportedEinvoiceFiles.length}</p>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">GSTR1</h2>
            <p className="mt-1 text-xs text-slate-600">
              Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Supported Formats : ZIP (Generated JSON)</p>
          </div>
          {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr1MonthSummaries.map((summary) => (
            <button
              key={`gstr1-${summary.month}`}
              type="button"
              onClick={(event) => openMonthModal(event, "GSTR1", summary)}
              className={`rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                summary.imported
                  ? isGeneratedOnlyMonthSummary(summary)
                    ? "border-sky-200 bg-sky-50/70 hover:border-sky-300"
                    : "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300"
                  : "border-rose-200 bg-rose-50/70 hover:border-rose-300"
              }`}
            >
              <p className="text-sm font-semibold text-slate-900">{summary.month}</p>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    summary.imported
                      ? isGeneratedOnlyMonthSummary(summary)
                        ? "bg-sky-500"
                        : "bg-emerald-500"
                      : "bg-rose-500"
                  }`}
                />
                <span
                  className={`text-[11px] font-medium ${
                    summary.imported
                      ? isGeneratedOnlyMonthSummary(summary)
                        ? "text-sky-700"
                        : "text-emerald-700"
                      : "text-rose-700"
                  }`}
                >
                  {monthCardStatusLabel(summary, "File Imported", "No Data Imported")}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Last Imported:</p>
              <p className="text-xs font-medium text-slate-700">{monthCardLastImportedText(summary)}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={() => openAllModal("GSTR1", allImportedGstr1Files)}
            className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary-300"
          >
            <p className="text-sm font-semibold text-primary-900">ALL</p>
            <p className="mt-2 text-[11px] text-primary-700">Available Files</p>
            <p className="text-xs font-semibold text-primary-800">{allImportedGstr1Files.length}</p>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">GSTR2B</h2>
            <p className="mt-1 text-xs text-slate-600">
              Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Supported Formats : JSON, Excel</p>
          </div>
          {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr2bMonthSummaries.map((summary) => (
            <button
              key={`gstr2b-${summary.month}`}
              type="button"
              onClick={(event) => openMonthModal(event, "GSTR2B", summary)}
              className={`rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                summary.imported
                  ? "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300"
                  : "border-rose-200 bg-rose-50/70 hover:border-rose-300"
              }`}
            >
              <p className="text-sm font-semibold text-slate-900">{summary.month}</p>
              <div className="mt-2 flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${summary.imported ? "bg-emerald-500" : "bg-rose-500"}`} />
                <span className={`text-[11px] font-medium ${summary.imported ? "text-emerald-700" : "text-rose-700"}`}>
                  {summary.imported ? "Recent Download Available" : "No Data Imported"}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Last Imported:</p>
              <p className="text-xs font-medium text-slate-700">{formatImportDate(summary.lastImportedAt)}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={() => openAllModal("GSTR2B", allImportedGstr2bFiles)}
            className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary-300"
          >
            <p className="text-sm font-semibold text-primary-900">ALL</p>
            <p className="mt-2 text-[11px] text-primary-700">Available Files</p>
            <p className="text-xs font-semibold text-primary-800">{allImportedGstr2bFiles.length}</p>
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">GSTR2A</h2>
            <p className="mt-1 text-xs text-slate-600">
              Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
            </p>
            <p className="mt-1 text-[11px] text-slate-500">Supported Formats : JSON, Excel</p>
          </div>
          {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr2aMonthSummaries.map((summary) => (
            <button
              key={`gstr2a-${summary.month}`}
              type="button"
              onClick={(event) => openMonthModal(event, "GSTR2A", summary)}
              className={`rounded-xl border p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                summary.imported
                  ? isGeneratedOnlyMonthSummary(summary)
                    ? "border-sky-200 bg-sky-50/70 hover:border-sky-300"
                    : "border-emerald-200 bg-emerald-50/70 hover:border-emerald-300"
                  : "border-rose-200 bg-rose-50/70 hover:border-rose-300"
              }`}
            >
              <p className="text-sm font-semibold text-slate-900">{summary.month}</p>
              <div className="mt-2 flex items-center gap-2">
                <span
                  className={`h-2 w-2 rounded-full ${
                    summary.imported
                      ? isGeneratedOnlyMonthSummary(summary)
                        ? "bg-sky-500"
                        : "bg-emerald-500"
                      : "bg-rose-500"
                  }`}
                />
                <span
                  className={`text-[11px] font-medium ${
                    summary.imported
                      ? isGeneratedOnlyMonthSummary(summary)
                        ? "text-sky-700"
                        : "text-emerald-700"
                      : "text-rose-700"
                  }`}
                >
                  {monthCardStatusLabel(summary, "Recent Download Available", "No Data Imported")}
                </span>
              </div>
              <p className="mt-2 text-[11px] text-slate-500">Last Imported:</p>
              <p className="text-xs font-medium text-slate-700">{monthCardLastImportedText(summary)}</p>
            </button>
          ))}
          <button
            type="button"
            onClick={() => openAllModal("GSTR2A", allImportedGstr2aFiles)}
            className="rounded-xl border border-primary-200 bg-primary-50 p-3 text-left transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md hover:border-primary-300"
          >
            <p className="text-sm font-semibold text-primary-900">ALL</p>
            <p className="mt-2 text-[11px] text-primary-700">Available Files</p>
            <p className="text-xs font-semibold text-primary-800">{allImportedGstr2aFiles.length}</p>
          </button>
        </div>
      </div>

      {run ? (
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">GST Portal Automation Progress</h2>
              <p className="text-xs text-slate-500 mt-1">{run.status}</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={openAutomationLogsPopup}
                disabled={!run.messages.length}
                className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed"
                title="View Logs"
              >
                <FileText className="h-4 w-4 mx-auto" />
              </button>
              <div className="text-xs font-semibold text-slate-600">{run.progress}%</div>
            </div>
          </div>
          <div className="mt-3 h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full bg-primary-600 transition-all" style={{ width: `${run.progress}%` }} />
          </div>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-2">
            <div className="rounded-lg border border-slate-200 bg-emerald-50 px-3 py-2">
              <p className="text-[11px] text-emerald-700">Downloaded Files</p>
              <p className="text-xs font-semibold text-emerald-800">{run.tracker?.downloaded_files_count ?? run.downloaded_files.length}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-sky-50 px-3 py-2">
              <p className="text-[11px] text-sky-700">Generated</p>
              <p className="text-xs font-semibold text-sky-800">{generatedStatusCount + generationTriggeredStatusCount}</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-rose-50 px-3 py-2">
              <p className="text-[11px] text-rose-700">Failed Actions</p>
              <p className="text-xs font-semibold text-rose-800">{run.tracker?.failed_downloads_count ?? 0}</p>
            </div>
          </div>
          {run.error ? <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{run.error}</div> : null}
          {runSummaryRecords.length ? (
            <div className="mt-4">
              <h3 className="text-xs font-semibold text-slate-700 mb-2">Automation Result Summary</h3>
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Action Date</th>
                      <th className="text-left px-3 py-2 font-semibold">Financial Year</th>
                      <th className="text-left px-3 py-2 font-semibold">Quarter</th>
                      <th className="text-left px-3 py-2 font-semibold">Month/Period</th>
                      <th className="text-left px-3 py-2 font-semibold">GSTR Type</th>
                      <th className="text-left px-3 py-2 font-semibold">File Format</th>
                      <th className="text-left px-3 py-2 font-semibold">File Name</th>
                      <th className="text-left px-3 py-2 font-semibold">Status</th>
                      <th className="text-right px-3 py-2 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runSummaryRecords.map((record, index) => {
                      const file = effectiveDownloadRecordPath(record);
                      const displayPath = record.local_file_path || record.file_path || file;
                      const usableFile = recordHasUsableFile(record);
                      return (
                        <tr key={`${file}-${index}`} className="border-t border-slate-100">
                          <td className="px-3 py-2 text-slate-600">{new Date(record.download_date || run.updated_at).toLocaleString()}</td>
                          <td className="px-3 py-2 text-slate-600">{run.financial_year || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{formatQuarterLabel(record.quarter)}</td>
                          <td className="px-3 py-2 text-slate-600">{record.month || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{record.return_type || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{record.format || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{record.file_name || fileNameFromPath(displayPath)}</td>
                          <td className="px-3 py-2 text-slate-600">{formatAutomationStatus(record.status)}</td>
                          <td className="px-3 py-2 text-right text-slate-600">
                            <div className="flex items-center justify-end gap-2">
                              {usableFile ? (
                                <>
                                  <button type="button" onClick={() => void openDownloadedFile(file)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">View</button>
                                  <button type="button" onClick={() => void downloadFile(file)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Download</button>
                                  <button type="button" onClick={() => void redownloadFile(file)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Re-download</button>
                                </>
                              ) : file ? (
                                <span className="text-[11px] text-amber-700">File missing</span>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {showLogsModal ? (
        <div className="fixed inset-0 z-50 pointer-events-none">
          <div
            className="pointer-events-auto w-full rounded-xl border border-slate-200 bg-white shadow-xl"
            style={
              logsModalAnchor
                ? {
                    left: logsModalAnchor.left,
                    position: "fixed",
                    top: logsModalAnchor.top,
                    width: logsModalAnchor.width,
                  }
                : undefined
            }
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">Automation Logs</h3>
              <button
                type="button"
                onClick={closeLogsModal}
                className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                title="Close"
              >
                <X className="h-4 w-4 mx-auto" />
              </button>
            </div>
            <div
              className="overflow-auto px-4 py-3"
              style={
                logsModalAnchor?.maxHeight
                  ? { maxHeight: Math.max(96, logsModalAnchor.maxHeight - 56) }
                  : undefined
              }
            >
              {run?.messages.length ? (
                run.messages.map((message, index) => (
                  <p key={`automation-${message}-${index}`} className="text-xs text-slate-700 py-1">
                    {message}
                  </p>
                ))
              ) : (
                <p className="text-xs text-slate-500">No logs available.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {activeReturnModal ? (
        <div
          className={
            isAnchoredMonthModal
              ? "fixed inset-0 z-50 pointer-events-none"
              : "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          }
        >
          <div
            className={`w-full rounded-2xl border border-slate-200 bg-white shadow-xl transition-all duration-200 ${
              isAnchoredMonthModal ? "pointer-events-auto" : isManagedHistoryMonthModal ? "max-w-6xl" : "max-w-md"
            }`}
            style={
              isAnchoredMonthModal && returnModalAnchor
                ? {
                    left: returnModalAnchor.left,
                    maxHeight: returnModalAnchor.maxHeight,
                    position: "fixed",
                    top: returnModalAnchor.top,
                    width: returnModalAnchor.width,
                  }
                : undefined
            }
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {activeReturnModal.type === "month"
                  ? `${activeReturnModal.summary.month} - ${displayReturnTypeLabel(activeReturnModal.returnType)}`
                  : `ALL - ${displayReturnTypeLabel(activeReturnModal.returnType)}`}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setModalActionMessage("");
                  setReturnModalAnchor(null);
                  setActiveReturnModal(null);
                }}
                className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                title="Close"
              >
                <X className="h-4 w-4 mx-auto" />
              </button>
            </div>
            <div className={`space-y-2 px-4 py-4 ${isManagedHistoryMonthModal || isAnchoredMonthModal ? "max-h-[56vh] overflow-auto" : ""}`}>
              {activeReturnModal.type === "month" ? (
                <>
                  <p className="text-xs text-slate-600">
                    Month Name : <span className="font-semibold text-slate-800">{activeReturnModal.summary.month}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    Return Type : <span className="font-semibold text-slate-800">{displayReturnTypeLabel(activeReturnModal.returnType)}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    Last Imported :{" "}
                    <span className="font-semibold text-slate-800">{monthCardLastImportedText(activeReturnModal.summary)}</span>
                  </p>
                  {activeReturnModal.summary.latestStatus ? (
                    <p className="text-xs text-slate-600">
                      Portal Status :{" "}
                      <span className="font-semibold text-slate-800">
                        {isGeneratedOnlyMonthSummary(activeReturnModal.summary)
                          ? generatedMonthStatusText(activeReturnModal.summary)
                          : formatAutomationStatus(activeReturnModal.summary.latestStatus)}
                      </span>
                    </p>
                  ) : null}
                  {isManagedHistoryMonthModal ? (
                    <div className="mt-3 space-y-3">
                      {renderManagedFileHistorySection(
                        "Latest Imported Files",
                        "latest",
                        activeManagedMonthHistory?.latestImportedFiles || [],
                      )}
                      {renderManagedFileHistorySection(
                        "Old Imported Files",
                        "old",
                        activeManagedMonthHistory?.oldImportedFiles || [],
                      )}
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <p className="text-xs text-slate-600">
                    Financial Year : <span className="font-semibold text-slate-800">{selectedFinancialYearDisplay}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    Return Type : <span className="font-semibold text-slate-800">{displayReturnTypeLabel(activeReturnModal.returnType)}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    Available Files : <span className="font-semibold text-slate-800">{activeReturnModal.files.length}</span>
                  </p>
                </>
              )}
            </div>
            <div className="border-t border-slate-200 px-4 py-3">
              {activeReturnModal.type === "month" && !isHistoryManagedReturnType(activeReturnModal.returnType) ? (
                activeReturnModal.summary.latestFilePath ? (
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void handleModalView()}
                      disabled={Boolean(modalActionMessage)}
                      className="h-9 px-4 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      View
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleModalDownload()}
                      disabled={Boolean(modalActionMessage)}
                      className="h-9 px-4 rounded-lg bg-primary-600 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60 disabled:cursor-not-allowed"
                    >
                      Download
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500 text-right">
                    {activeReturnModal.summary.imported && isGeneratedRecordStatus(activeReturnModal.summary.latestStatus)
                      ? "File generated on GST portal. Download will be available after GST completes generation."
                      : "No downloaded file available for this month."}
                  </p>
                )
              ) : activeReturnModal.type === "all" ? (
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => void handleModalDownloadAll()}
                    disabled={Boolean(modalActionMessage)}
                    className="h-9 px-4 rounded-lg bg-primary-600 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    Download All
                  </button>
                </div>
              ) : (
                <div />
              )}
              {modalActionMessage ? <p className="mt-2 text-xs text-slate-500">{modalActionMessage}</p> : null}
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
}
