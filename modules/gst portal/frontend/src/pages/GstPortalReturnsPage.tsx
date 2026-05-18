import { useEffect, useMemo, useState } from "react";
import { FileText, X } from "lucide-react";

import api from "../../../../../platform/frontend/src/lib/api";
import { useToast } from "../../../../../platform/frontend/src/contexts/ToastContext";

type WorkspaceFinancialYear = {
  id: number;
  name: string;
  fy_year: string;
  start_date: string;
  end_date: string;
  is_active: boolean;
};

type BaseReturnType = "GSTR1" | "GSTR2A" | "GSTR2B" | "GSTR3B";
type ReturnType = "ALL" | BaseReturnType;
type ReturnTypeTab = "EINVOICE" | BaseReturnType;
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
  file_name: string;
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
  importedAt: string;
};

type MonthCardSummary = {
  month: MonthName;
  imported: boolean;
  lastImportedAt: string;
  latestFilePath: string;
  latestFileName: string;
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
  process_mode: "single_period" | "all_periods";
  months: MonthName[];
  selectedMonths: MonthName[];
  selected_months: MonthName[];
};

const GST_PORTAL_CREDENTIALS_KEY = "gst_portal_login_credentials";
const GST_PORTAL_HISTORY_CACHE_KEY = "gst_portal_returns_download_history";
const GST_PORTAL_HISTORY_CACHE_LIMIT = 150;
const SELECTED_COMPANY_EVENT = "selected-company-id-change";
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

function buildQuarterSelection(value: boolean): Record<QuarterKey, boolean> {
  return QUARTER_OPTIONS.reduce((accumulator, quarter) => {
    accumulator[quarter.key] = value;
    return accumulator;
  }, {} as Record<QuarterKey, boolean>);
}

function asText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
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
    file_name: asText(row.file_name, ""),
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
    status: asText(data.status, "failed"),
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
    error: asText(data.error, ""),
    created_at: asText(data.created_at, new Date().toISOString()),
    updated_at: asText(data.updated_at, new Date().toISOString()),
  };
}

function downloadRecordKey(record: DownloadRecord): string {
  const filePath = record.file_path.trim();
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
        downloadRecords.filter((record) => isSuccessfulRecordStatus(record.status) && Boolean(record.file_path)).length,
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

function readCachedHistoryRuns(): AutomationRun[] {
  try {
    const raw = localStorage.getItem(GST_PORTAL_HISTORY_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalizeAutomationRun(item)).filter((item) => Boolean(item.id));
  } catch {
    return [];
  }
}

function writeCachedHistoryRuns(rows: AutomationRun[]) {
  try {
    localStorage.setItem(GST_PORTAL_HISTORY_CACHE_KEY, JSON.stringify(rows.slice(0, GST_PORTAL_HISTORY_CACHE_LIMIT)));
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
  return ["downloaded", "success", "completed", "skipped"].some((token) => status.includes(token));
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

function messageMentionsReturnType(message: string, returnType: SupportedReturnType): boolean {
  const normalized = String(message || "").toLowerCase();
  const tokenMap: Record<SupportedReturnType, string[]> = {
    EINVOICE: ["e-invoice", "e invoice", "einvoice"],
    GSTR1: ["gstr1", "gstr-1", "form gstr-1"],
    GSTR2A: ["gstr2a", "gstr-2a", "form gstr-2a"],
    GSTR2B: ["gstr2b", "gstr-2b", "form gstr-2b"],
    GSTR3B: ["gstr3b", "gstr-3b", "form gstr-3b"],
  };
  return tokenMap[returnType].some((token) => normalized.includes(token));
}

function runMatchesReturnType(item: AutomationRun, returnType: SupportedReturnType): boolean {
  const activeTab = String(item.active_return_tab || "").trim().toUpperCase();
  const automationKind = String(item.automation_kind || "").trim().toLowerCase();
  if (returnType === "EINVOICE" && (activeTab === "EINVOICE" || automationKind === "einvoice")) return true;
  if (returnType === "GSTR1" && (activeTab === "EINVOICE" || automationKind === "einvoice")) return false;

  const records = item.download_records || [];
  if (returnType === "EINVOICE" && records.some((record) => resolveRecordReturnType(item, record) === "EINVOICE")) return true;
  if (returnType === "GSTR1" && records.length > 0 && records.every((record) => resolveRecordReturnType(item, record) === "EINVOICE")) {
    return false;
  }

  const runType = normalizeSupportedReturnType(item.return_type);
  if (runType === returnType) return true;
  if (String(item.return_type || "").trim().toUpperCase() === "ALL") {
    if (item.download_records?.some((record) => normalizeSupportedReturnType(record.return_type) === returnType)) {
      return true;
    }
    if (item.messages?.some((message) => messageMentionsReturnType(message, returnType))) {
      return true;
    }
  }
  if (item.download_records?.some((record) => normalizeSupportedReturnType(record.return_type) === returnType)) {
    return true;
  }
  return false;
}

function recordLooksLikeEinvoice(item: AutomationRun, record: DownloadRecord): boolean {
  const activeTab = String(item.active_return_tab || "").trim().toUpperCase();
  const automationKind = String(item.automation_kind || "").trim().toLowerCase();
  if (activeTab === "EINVOICE" || automationKind === "einvoice") return true;

  const recordType = normalizeSupportedReturnType(record.return_type);
  const runType = normalizeSupportedReturnType(item.return_type);
  const format = String(record.format || "").trim().toUpperCase();
  const fileText = `${record.file_name || ""} ${record.file_path || ""} ${record.message || ""}`.toLowerCase();

  if (fileText.includes("einvoice") || fileText.includes("e-invoice") || fileText.includes("e invoice")) return true;
  if (/\beinv[_\-\s]/i.test(record.file_name || "") || /\beinv[_\-\s]/i.test(record.file_path || "")) return true;

  // Legacy E-Invoice downloads were stored as GSTR1 Excel files. Real GSTR1 generated JSON is ZIP/JSON.
  return (recordType === "GSTR1" || runType === "GSTR1") && ["EXCEL", "XLSX", "XLS"].includes(format);
}

function resolveRecordReturnType(item: AutomationRun, record: DownloadRecord): SupportedReturnType | null {
  const pathReturnType = extractReturnTypeFromPath(record.file_path);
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
    const records = (item.download_records || []).length
      ? (item.download_records || [])
      : item.downloaded_files.map((filePath) => ({
          quarter: "-",
          month: "",
          return_type: item.return_type || "",
          format: "-",
          status: "downloaded",
          file_path: filePath,
          file_name: fileNameFromPath(filePath),
          download_date: item.updated_at || item.created_at,
          message: "",
        }));

    for (const record of records) {
      const recordReturnType = resolveRecordReturnType(item, record);
      if (recordReturnType !== targetReturnType) continue;

      const month = normalizeMonthName(record.month) || extractMonthFromPath(record.file_path);
      if (!month) continue;
      if (!record.file_path) continue;

      const fileName = record.file_name || fileNameFromPath(record.file_path);
      const importedAt = record.download_date || item.updated_at || item.created_at;
      collected.push({
        id: `${item.id}::${record.file_path}::${importedAt}`,
        month,
        filePath: record.file_path,
        fileName,
        importedAt,
        status: record.status || item.status || "-",
        fileFormat: inferFileFormat(record.format, fileName, record.file_path),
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
    if (!isSuccessfulRecordStatus(file.status)) continue;
    const existing = monthMap.get(file.month) || [];
    existing.push({
      month: file.month,
      filePath: file.filePath,
      fileName: file.fileName,
      importedAt: file.importedAt,
    });
    monthMap.set(file.month, existing);
  }

  return MONTH_ORDER.map((month) => {
    const files = (monthMap.get(month) || [])
      .filter((item, index, array) => array.findIndex((current) => current.filePath === item.filePath) === index)
      .sort((a, b) => toTimestamp(b.importedAt) - toTimestamp(a.importedAt));
    const latest = files[0];
    return {
      month,
      imported: Boolean(latest?.filePath),
      lastImportedAt: latest?.importedAt || "",
      latestFilePath: latest?.filePath || "",
      latestFileName: latest?.fileName || "",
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

export default function GstPortalReturnsPage() {
  const toast = useToast();
  const [financialYears, setFinancialYears] = useState<WorkspaceFinancialYear[]>([]);
  const [selectedFinancialYearId, setSelectedFinancialYearId] = useState("");
  const [selectedReturnTypes, setSelectedReturnTypes] = useState<Record<BaseReturnType, boolean>>(
    () => ({ ...buildReturnTypeSelection(false), GSTR1: true }),
  );
  const [selectedEinvoice, setSelectedEinvoice] = useState(true);
  const [activeReturnTypeTab, setActiveReturnTypeTab] = useState<ReturnTypeTab>("EINVOICE");
  const [selectedMonths, setSelectedMonths] = useState<Record<MonthName, boolean>>(
    () => buildMonthSelection(false),
  );
  const [selectedQuarters, setSelectedQuarters] = useState<Record<QuarterKey, boolean>>(
    () => buildQuarterSelection(false),
  );
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState("");
  const [run, setRun] = useState<AutomationRun | null>(null);
  const [historyRuns, setHistoryRuns] = useState<AutomationRun[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [showLogsModal, setShowLogsModal] = useState(false);
  const [activeReturnLogsType, setActiveReturnLogsType] = useState<SupportedReturnType | null>(null);
  const [activeReturnModal, setActiveReturnModal] = useState<ReturnModalState | null>(null);
  const [modalActionMessage, setModalActionMessage] = useState("");
  const [fileSizeByPath, setFileSizeByPath] = useState<Record<string, number | null>>({});

  async function loadHistory(showErrorToast = false) {
    setHistoryLoading(true);
    try {
      const response = await api.get<AutomationRun[]>("/compliance/gst/automation/history");
      const rows = Array.isArray(response.data) ? response.data.map((item) => normalizeAutomationRun(item)) : [];
      const scopedRows = mergeAutomationRuns(rows);
      setHistoryRuns(scopedRows);
      writeCachedHistoryRuns(scopedRows);
    } catch (err: any) {
      if (showErrorToast) {
        toast.error(err?.response?.data?.detail || "Failed to load download history.");
      }
    } finally {
      setHistoryLoading(false);
    }
  }

  useEffect(() => {
    let cancelled = false;

    async function loadFinancialYears() {
      setLoading(true);
      setError("");
      try {
        const response = await api.get<WorkspaceFinancialYear[]>("/admin/financial-years");
        if (cancelled) return;

        const rows = response.data || [];
        setFinancialYears(rows);
        const activeYear = rows.find((year) => year.is_active) || rows[0] || null;
        setSelectedFinancialYearId(activeYear ? String(activeYear.id) : "");
      } catch (err: any) {
        if (cancelled) return;
        setFinancialYears([]);
        setSelectedFinancialYearId("");
        setError(err?.response?.data?.detail || "Failed to load Workspace financial years.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadFinancialYears();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    void loadHistory();
  }, []);

  useEffect(() => {
    const handleCompanyChange = () => {
      setRun(null);
      setFetching(false);
      setHistoryRuns([]);
      setFileSizeByPath({});
      writeCachedHistoryRuns([]);
      void loadHistory();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    };
  }, []);

  useEffect(() => {
    if (!run?.id || ["completed", "failed"].includes(run.status)) return;

    const timer = window.setInterval(async () => {
      try {
        const response = await api.get<AutomationRun>(`/compliance/gst/automation/runs/${run.id}`);
        const nextRun = normalizeAutomationRun(response.data);
        if (nextRun.status === "failed" && nextRun.error?.includes("not found")) {
          setRun(nextRun);
          setHistoryRuns((current) => {
            const merged = mergeAutomationRuns([nextRun], current);
            writeCachedHistoryRuns(merged);
            return merged;
          });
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
          setFetching(false);
          toast.error(nextRun.error || "GST portal automation failed.");
          void loadHistory();
          window.clearInterval(timer);
        }
      } catch (err: any) {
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
        void loadHistory();
        window.clearInterval(timer);
      }
    }, 1500);

    return () => window.clearInterval(timer);
  }, [run?.id, run?.status, toast]);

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
  const selectedQuarterList = useMemo<QuarterKey[]>(
    () => QUARTER_OPTIONS.filter((quarter) => Boolean(selectedQuarters[quarter.key])).map((quarter) => quarter.key),
    [selectedQuarters],
  );
  const allMonthsSelected = selectedMonthList.length === MONTH_ORDER.length;
  const allQuartersSelected = selectedQuarterList.length === QUARTER_OPTIONS.length;
  const returnType: ReturnType =
    selectedReturnTypeList.length === FETCH_RETURN_TYPES.length ? "ALL" : selectedReturnTypeList[0] || "ALL";
  const activeReturnTypeTabLabel = RETURN_TYPE_TABS.find((tab) => tab.key === activeReturnTypeTab)?.label || "E-Invoice";
  const activeTabShowsMonths = activeReturnTypeTab === "EINVOICE" || activeReturnTypeTab === "GSTR3B";
  const activeTabShowsQuarters = !activeTabShowsMonths;
  const activePeriodHelpText = activeTabShowsMonths
    ? "Select months for this return type."
    : "Select quarters for this return type.";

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

  function toggleMonthSelection(month: MonthName, checked: boolean) {
    setSelectedMonths((current) => ({
      ...current,
      [month]: checked,
    }));
  }

  function toggleAllMonths(checked: boolean) {
    setSelectedMonths(buildMonthSelection(checked));
  }

  function toggleQuarterSelection(quarterKey: QuarterKey, checked: boolean) {
    const quarter = QUARTER_OPTIONS.find((item) => item.key === quarterKey);
    if (!quarter) return;
    setSelectedQuarters((current) => ({
      ...current,
      [quarterKey]: checked,
    }));
    setSelectedMonths((current) => {
      const next = { ...current };
      quarter.months.forEach((month) => {
        next[month] = checked;
      });
      return next;
    });
  }

  function toggleAllQuarters(checked: boolean) {
    setSelectedQuarters(buildQuarterSelection(checked));
    setSelectedMonths(buildMonthSelection(checked));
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
  const combinedRunsForLogs = combinedRunsForHistory;
  const latestRunLogsByType = useMemo<Record<SupportedReturnType, AutomationRun | null>>(() => {
    const resolveForType = (returnType: SupportedReturnType) =>
      combinedRunsForLogs.find((item) => runMatchesReturnType(item, returnType) && item.messages.length > 0) || null;
    return {
      EINVOICE: resolveForType("EINVOICE"),
      GSTR3B: resolveForType("GSTR3B"),
      GSTR1: resolveForType("GSTR1"),
      GSTR2B: resolveForType("GSTR2B"),
      GSTR2A: resolveForType("GSTR2A"),
    };
  }, [combinedRunsForLogs]);
  const activeReturnLogsRun = useMemo<AutomationRun | null>(() => {
    if (!activeReturnLogsType) return null;
    return latestRunLogsByType[activeReturnLogsType] || null;
  }, [activeReturnLogsType, latestRunLogsByType]);
  const activeReturnLogsMessages = useMemo<string[]>(() => {
    if (!activeReturnLogsType || !activeReturnLogsRun) return [];
    const filtered = activeReturnLogsRun.messages.filter((message) => messageMentionsReturnType(message, activeReturnLogsType));
    return filtered.length ? filtered : activeReturnLogsRun.messages;
  }, [activeReturnLogsRun, activeReturnLogsType]);

  function openReturnLogsModal(returnType: SupportedReturnType) {
    setShowLogsModal(true);
    setActiveReturnLogsType(returnType);
  }

  function closeLogsModal() {
    setShowLogsModal(false);
    setActiveReturnLogsType(null);
  }

  function handleReturnLogsIconClick(
    event: { preventDefault: () => void; stopPropagation: () => void },
    returnType: SupportedReturnType,
  ) {
    event.preventDefault();
    event.stopPropagation();
    openReturnLogsModal(returnType);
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

  async function fetchDataFromGstPortal() {
    setError("");
    const selectedMonthsForFetch = activeTabShowsQuarters
      ? MONTH_ORDER.filter((month) =>
          QUARTER_OPTIONS.some((quarter) => Boolean(selectedQuarters[quarter.key]) && quarter.months.includes(month)),
        )
      : (() => {
          const monthsFromCheckedInputs = readCheckedMonthsFromDom();
          const selectedMonthSet = new Set<MonthName>([...selectedMonthList, ...monthsFromCheckedInputs]);
          return MONTH_ORDER.filter((month) => selectedMonthSet.has(month));
        })();

    const financialYear = selectedPortalFinancialYearLabel || selectedFinancialYearLabel;
    if (!financialYear) {
      const message = "Select Financial Year.";
      setError(message);
      toast.error(message);
      return;
    }

    if (activeTabShowsQuarters && !selectedQuarterList.length) {
      const message = "Select at least one Quarter.";
      setError(message);
      toast.error(message);
      return;
    }

    if (!selectedMonthsForFetch.length) {
      const message = activeTabShowsQuarters ? "Select at least one Quarter." : "Select at least one Month.";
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
      months: selectedMonthsForFetch,
      selectedMonths: selectedMonthsForFetch,
      selected_months: selectedMonthsForFetch,
    };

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

  function openMonthModal(returnType: SupportedReturnType, summary: MonthCardSummary) {
    try {
      setModalActionMessage("");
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
                          ? "bg-slate-950 text-white shadow-sm"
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
              <button
                type="button"
                onClick={() => void fetchDataFromGstPortal()}
                disabled={
                  fetching ||
                  !selectedFinancialYearId ||
                  !selectedReturnTypeList.length ||
                  (activeTabShowsQuarters ? !selectedQuarterList.length : !selectedMonthList.length)
                }
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {fetching ? "Fetching..." : "Fetch Data From GST Portal"}
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {activeTabShowsQuarters ? (
                <div>
                  <p className="block text-[11px] font-medium text-slate-500 mb-1">Quarters</p>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2 rounded-lg border border-slate-200 bg-white p-2">
                    {QUARTER_OPTIONS.map((quarter) => (
                      <label
                        key={quarter.key}
                        className="inline-flex min-w-[150px] items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700"
                      >
                        <input
                          type="checkbox"
                          checked={selectedQuarterList.includes(quarter.key)}
                          onChange={(event) => toggleQuarterSelection(quarter.key, event.target.checked)}
                          disabled={fetching}
                          className="h-3.5 w-3.5 flex-none rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                        />
                        <span className="whitespace-nowrap">{quarter.label}</span>
                      </label>
                    ))}
                    <label className="inline-flex min-w-[110px] items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-800">
                      <input
                        type="checkbox"
                        checked={allQuartersSelected}
                        onChange={(event) => toggleAllQuarters(event.target.checked)}
                        disabled={fetching}
                        className="h-3.5 w-3.5 flex-none rounded border-primary-300 text-primary-600 focus:ring-primary-500"
                      />
                      <span className="whitespace-nowrap">ALL</span>
                    </label>
                  </div>
                </div>
              ) : null}

              {activeTabShowsMonths ? (
                <div>
                  <p className="block text-[11px] font-medium text-slate-500 mb-1">Months</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-2 rounded-lg border border-slate-200 bg-white p-2">
                    {MONTH_ORDER.map((month) => (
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
                    <label className="inline-flex min-w-[96px] items-center gap-2 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-xs font-semibold text-primary-800">
                      <input
                        type="checkbox"
                        checked={allMonthsSelected}
                        onChange={(event) => toggleAllMonths(event.target.checked)}
                        disabled={fetching}
                        className="h-3.5 w-3.5 flex-none rounded border-primary-300 text-primary-600 focus:ring-primary-500"
                      />
                      <span className="whitespace-nowrap">ALL</span>
                    </label>
                  </div>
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(event) => handleReturnLogsIconClick(event, "GSTR3B")}
              className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              title="View GSTR3B Logs"
            >
              <FileText className="h-4 w-4 mx-auto" />
            </button>
            {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr3bMonthSummaries.map((summary) => (
            <button
              key={summary.month}
              type="button"
              onClick={() => openMonthModal("GSTR3B", summary)}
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(event) => handleReturnLogsIconClick(event, "EINVOICE")}
              className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              title="View E-Invoice Logs"
            >
              <FileText className="h-4 w-4 mx-auto" />
            </button>
            {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {einvoiceMonthSummaries.map((summary) => (
            <button
              key={`einvoice-${summary.month}`}
              type="button"
              onClick={() => openMonthModal("EINVOICE", summary)}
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(event) => handleReturnLogsIconClick(event, "GSTR1")}
              className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              title="View GSTR1 Logs"
            >
              <FileText className="h-4 w-4 mx-auto" />
            </button>
            {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr1MonthSummaries.map((summary) => (
            <button
              key={`gstr1-${summary.month}`}
              type="button"
              onClick={() => openMonthModal("GSTR1", summary)}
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(event) => handleReturnLogsIconClick(event, "GSTR2B")}
              className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              title="View GSTR2B Logs"
            >
              <FileText className="h-4 w-4 mx-auto" />
            </button>
            {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr2bMonthSummaries.map((summary) => (
            <button
              key={`gstr2b-${summary.month}`}
              type="button"
              onClick={() => openMonthModal("GSTR2B", summary)}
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
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={(event) => handleReturnLogsIconClick(event, "GSTR2A")}
              className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              title="View GSTR2A Logs"
            >
              <FileText className="h-4 w-4 mx-auto" />
            </button>
            {historyLoading ? <p className="text-xs text-slate-500">Refreshing imported files...</p> : null}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {gstr2aMonthSummaries.map((summary) => (
            <button
              key={`gstr2a-${summary.month}`}
              type="button"
              onClick={() => openMonthModal("GSTR2A", summary)}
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
                onClick={() => {
                  setActiveReturnLogsType(null);
                  setShowLogsModal(true);
                }}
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
            <div className="rounded-lg border border-slate-200 bg-rose-50 px-3 py-2">
              <p className="text-[11px] text-rose-700">Failed Downloads</p>
              <p className="text-xs font-semibold text-rose-800">{run.tracker?.failed_downloads_count ?? 0}</p>
            </div>
          </div>
          {run.error ? <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{run.error}</div> : null}
          {(run.download_records?.length || run.downloaded_files.length) ? (
            <div className="mt-4">
              <h3 className="text-xs font-semibold text-slate-700 mb-2">Downloaded Files</h3>
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 font-semibold">Download Date</th>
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
                    {(run.download_records?.length
                      ? (run.download_records || [])
                      : run.downloaded_files.map((filePath) => ({
                          quarter: "-",
                          month: "-",
                          return_type: run.return_type,
                          format: "-",
                          status: "downloaded",
                          file_path: filePath,
                          file_name: fileNameFromPath(filePath),
                          download_date: run.updated_at,
                          message: "",
                        }))
                    ).map((record, index) => {
                      const file = record.file_path;
                      return (
                        <tr key={`${file}-${index}`} className="border-t border-slate-100">
                          <td className="px-3 py-2 text-slate-600">{new Date(record.download_date || run.updated_at).toLocaleString()}</td>
                          <td className="px-3 py-2 text-slate-600">{run.financial_year || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{formatQuarterLabel(record.quarter)}</td>
                          <td className="px-3 py-2 text-slate-600">{record.month || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{record.return_type || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{record.format || "-"}</td>
                          <td className="px-3 py-2 text-slate-600">{record.file_name || fileNameFromPath(file)}</td>
                          <td className="px-3 py-2 text-slate-600">{record.status || "-"}</td>
                          <td className="px-3 py-2 text-right text-slate-600">
                            <div className="flex items-center justify-end gap-2">
                              {file ? (
                                <>
                                  <button type="button" onClick={() => void openDownloadedFile(file)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">View</button>
                                  <button type="button" onClick={() => void downloadFile(file)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Download</button>
                                  <button type="button" onClick={() => void redownloadFile(file)} className="h-7 px-2 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50">Re-download</button>
                                </>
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

      {showLogsModal && !activeReturnLogsType ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl">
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
            <div className="max-h-[60vh] overflow-auto px-4 py-3">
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

      {activeReturnLogsType ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/35 p-4 pt-24">
          <div className="w-full max-w-sm rounded-lg border border-slate-200 bg-white shadow-lg">
            <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
              <h3 className="text-xs font-semibold text-slate-900">{displayReturnTypeLabel(activeReturnLogsType)} Logs</h3>
              <button
                type="button"
                onClick={closeLogsModal}
                className="h-7 w-7 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                title="Close"
              >
                <X className="h-3.5 w-3.5 mx-auto" />
              </button>
            </div>
            <div className="max-h-64 overflow-auto px-3 py-2">
              {activeReturnLogsRun ? (
                <p className="text-[10px] text-slate-500 mb-2">
                  Run: {activeReturnLogsRun.id.slice(0, 8)} | {activeReturnLogsRun.status}
                </p>
              ) : null}
              {activeReturnLogsMessages.length ? (
                activeReturnLogsMessages.map((message, index) => (
                  <p key={`${activeReturnLogsType}-${message}-${index}`} className="text-[11px] text-slate-700 py-0.5 leading-5">
                    {message}
                  </p>
                ))
              ) : (
                <p className="text-[11px] text-slate-500">No logs available for {displayReturnTypeLabel(activeReturnLogsType)}.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}

      {activeReturnModal ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className={`w-full rounded-2xl border border-slate-200 bg-white shadow-xl transition-all duration-200 ${isManagedHistoryMonthModal ? "max-w-6xl" : "max-w-md"}`}>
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
                  setActiveReturnModal(null);
                }}
                className="h-8 w-8 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                title="Close"
              >
                <X className="h-4 w-4 mx-auto" />
              </button>
            </div>
            <div className={`space-y-2 px-4 py-4 ${isManagedHistoryMonthModal ? "max-h-[72vh] overflow-auto" : ""}`}>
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
                    <span className="font-semibold text-slate-800">{formatImportDate(activeReturnModal.summary.lastImportedAt)}</span>
                  </p>
                  {isManagedHistoryMonthModal ? (
                    <div className="mt-3 space-y-3">
                      {activeReturnModal.returnType === "GSTR2A" ? (
                        <>
                          {renderManagedFileHistorySection(
                            "Old Imported Files",
                            "old",
                            activeManagedMonthHistory?.oldImportedFiles || [],
                          )}
                          {renderManagedFileHistorySection(
                            "Latest Imported Files",
                            "latest",
                            activeManagedMonthHistory?.latestImportedFiles || [],
                          )}
                        </>
                      ) : (
                        <>
                          {renderManagedFileHistorySection(
                            "Past Downloaded Files",
                            "past",
                            activeManagedMonthHistory?.pastDownloadedFiles || [],
                          )}
                          {renderManagedFileHistorySection(
                            "Newly Downloaded Files",
                            "new",
                            activeManagedMonthHistory?.newlyDownloadedFiles || [],
                          )}
                          {renderManagedFileHistorySection(
                            "Recent Downloaded Files",
                            "recent",
                            activeManagedMonthHistory?.recentDownloadedFiles || [],
                          )}
                        </>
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
