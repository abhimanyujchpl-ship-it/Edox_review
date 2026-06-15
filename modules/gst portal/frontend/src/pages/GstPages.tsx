import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";

import api from "../../../../../platform/frontend/src/lib/api";
import { DataTable, TablePagination, totalPagesFor } from "../../../../../platform/frontend/src/modules/compliance/components/GstDataTable";
import CompaniesPage from "../../../../../platform/frontend/src/modules/connectors/pages/CompaniesPage";

type Primitive = string | number | boolean | null;
type TableRow = Record<string, Primitive>;
type JsonRecord = Record<string, unknown>;

type GstFinancialYear = {
  id: number;
  name: string;
  is_active?: boolean;
  year_start?: string;
  year_end?: string;
};

type GstReturnPeriodOption = {
  value: string;
  label: string;
  month: number;
  year: number;
};

type GstContext = {
  workspaceId: number | null;
  clientId: number | null;
  workspaceName: string;
  clientName: string;
  entityGstinId: number | null;
  entityGstin: string;
  selectedGstin: string;
  activeFinancialYearId: number | null;
  financialYears: GstFinancialYear[];
};

type GstFilterMode = "period" | "range";
type GstUploadsTabKey = "uploads" | "downloads" | "portal_fetch";

type GstFilters = {
  financialYearId: string;
  setFinancialYearId: (value: string) => void;
  filterMode: GstFilterMode;
  setFilterMode: (mode: GstFilterMode) => void;
  returnPeriod: string;
  setReturnPeriod: (value: string) => void;
  returnPeriodOptions: GstReturnPeriodOption[];
  startDate: string;
  setStartDate: (value: string) => void;
  endDate: string;
  setEndDate: (value: string) => void;
};

type PortalImportReturnType = "GSTR1" | "GSTR2B" | "GSTR3B" | "EINVOICE";

type PortalImportFile = {
  filePath: string;
  fileName: string;
  format: string;
  returnType: string;
  inferredReturnPeriod: string;
  inferredPeriodLabel: string;
  size: number;
  modifiedAt: string;
  gstins: string[];
  matchesSelectedPeriod: boolean;
  isLatestForPeriod: boolean;
  isPreferred: boolean;
};

type PortalImportPreview = {
  returnType?: string;
  file?: Partial<PortalImportFile>;
  detected?: JsonRecord;
  summary?: JsonRecord;
  canApply?: boolean;
  warning?: string;
};

type PortalImportDiagnostic = {
  runId: string;
  runStatus: string;
  month: string;
  returnPeriod: string;
  returnType: string;
  status: string;
  message: string;
  filePath: string;
  fileName: string;
  fileExists: boolean;
  downloadDate: string;
};

type PortalImportResult = JsonRecord;

type Metric = {
  label: string;
  value: string;
};

type ListState = {
  loading: boolean;
  error: string;
};

type SummaryByModule = {
  gstr1: JsonRecord | null;
  einvoice: JsonRecord | null;
  gstr2b: JsonRecord | null;
};

type GstTaggingModuleKey = "gstr1" | "gstr2b" | "einvoice";

type TaggingSelectionState = {
  sourceIds: number[];
  booksIds: number[];
};

type TaggingPagingState = {
  page: number;
  pageSize: number;
};

const SELECTED_COMPANY_EVENT = "selected-company-id-change";
const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";
const SELECTED_ENTITY_GSTIN_KEY = "selected_entity_gstin_id";
const SELECTED_ENTITY_GSTIN_COMPANY_KEY = "selected_entity_gstin_company_id";
const SELECTED_BOOK_EVENT = "selected-book-id-change";
const SELECTED_BOOK_KEY = "selected_book_id";
const DEFAULT_GST_PAGE_SIZE = 25;
const GST_INTERACTIVE_PORTAL_TIMEOUT_MS = 900000;
const MONTH_LABELS_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"] as const;
const GST_FILTERS_STORAGE_KEY = "edox:gst:filters:v1";
const GST_TAGGING_MODULES: GstTaggingModuleKey[] = ["gstr1", "gstr2b", "einvoice"];
const GST_STATE_CODE_TO_NAME: Record<string, string> = {
  "01": "Jammu and Kashmir",
  "02": "Himachal Pradesh",
  "03": "Punjab",
  "04": "Chandigarh",
  "05": "Uttarakhand",
  "06": "Haryana",
  "07": "Delhi",
  "08": "Rajasthan",
  "09": "Uttar Pradesh",
  "10": "Bihar",
  "11": "Sikkim",
  "12": "Arunachal Pradesh",
  "13": "Nagaland",
  "14": "Manipur",
  "15": "Mizoram",
  "16": "Tripura",
  "17": "Meghalaya",
  "18": "Assam",
  "19": "West Bengal",
  "20": "Jharkhand",
  "21": "Odisha",
  "22": "Chhattisgarh",
  "23": "Madhya Pradesh",
  "24": "Gujarat",
  "26": "Dadra and Nagar Haveli and Daman and Diu",
  "27": "Maharashtra",
  "28": "Andhra Pradesh (Old)",
  "29": "Karnataka",
  "30": "Goa",
  "31": "Lakshadweep",
  "32": "Kerala",
  "33": "Tamil Nadu",
  "34": "Puducherry",
  "35": "Andaman and Nicobar Islands",
  "36": "Telangana",
  "37": "Andhra Pradesh",
  "38": "Ladakh",
  "96": "Foreign Country",
  "97": "Other Territory",
};
const GST_STATE_NAME_TO_CODE: Record<string, string> = Object.fromEntries(
  Object.entries(GST_STATE_CODE_TO_NAME).map(([code, name]) => [normalizeGstStateText(name), code])
);

const EMPTY_TAGGING_SELECTION_BY_MODULE: Record<GstTaggingModuleKey, TaggingSelectionState> = {
  gstr1: { sourceIds: [], booksIds: [] },
  gstr2b: { sourceIds: [], booksIds: [] },
  einvoice: { sourceIds: [], booksIds: [] },
};

const DEFAULT_TAGGING_PAGING_BY_MODULE: Record<GstTaggingModuleKey, TaggingPagingState> = {
  gstr1: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
  gstr2b: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
  einvoice: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
};

type GstPersistedFilterSelection = {
  financialYearId: string;
  filterMode: GstFilterMode;
  returnPeriod: string;
  startDate: string;
  endDate: string;
};

type GstPersistedFilters = {
  last?: GstPersistedFilterSelection;
  byScope?: Record<string, GstPersistedFilterSelection>;
};

function hasDateRangeSelection(startDate: string, endDate: string): boolean {
  return Boolean(startDate || endDate);
}

function coerceFilterMode(value: unknown): GstFilterMode | null {
  if (value === "period" || value === "range") return value;
  return null;
}

function normalizeExclusiveFilterSelection(
  selection: GstPersistedFilterSelection | null | undefined
): GstPersistedFilterSelection {
  const explicitMode = coerceFilterMode(selection?.filterMode ?? null);
  const inferredMode: GstFilterMode =
    explicitMode ?? (hasDateRangeSelection(selection?.startDate || "", selection?.endDate || "") ? "range" : "period");
  const normalized: GstPersistedFilterSelection = {
    financialYearId: selection?.financialYearId || "",
    filterMode: inferredMode,
    returnPeriod: selection?.returnPeriod || "",
    startDate: selection?.startDate || "",
    endDate: selection?.endDate || "",
  };
  if (normalized.filterMode === "range") {
    normalized.returnPeriod = "";
  } else {
    normalized.startDate = "";
    normalized.endDate = "";
  }
  return normalized;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getGstFilterScope(context: GstContext | null): string | null {
  const workspaceId = context?.workspaceId ?? 0;
  const clientId = context?.clientId ?? 0;
  const entityGstinId = context?.entityGstinId ?? 0;
  if (workspaceId <= 0 || clientId <= 0) return null;
  return `${workspaceId}:${clientId}:${entityGstinId}`;
}

function getSelectedCompanyIdFromStorage(): number | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function parsePositiveStorageValue(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function entityGstinScopedKey(companyId: number) {
  return `${SELECTED_ENTITY_GSTIN_KEY}:${companyId}`;
}

function getSelectedEntityGstinIdFromStorage(companyId: number | null): number | null {
  if (typeof window === "undefined" || !companyId) return null;
  const scopedGstinId = parsePositiveStorageValue(window.localStorage.getItem(entityGstinScopedKey(companyId)));
  if (scopedGstinId) return scopedGstinId;
  const selectedCompanyRaw = window.localStorage.getItem(SELECTED_ENTITY_GSTIN_COMPANY_KEY);
  const selectedCompanyId = selectedCompanyRaw ? Number(selectedCompanyRaw) : 0;
  if (!Number.isInteger(selectedCompanyId) || selectedCompanyId !== companyId) return null;
  return parsePositiveStorageValue(window.localStorage.getItem(SELECTED_ENTITY_GSTIN_KEY));
}

function getSelectedGstScopeKeyFromStorage(): string {
  const companyId = getSelectedCompanyIdFromStorage();
  const entityGstinId = getSelectedEntityGstinIdFromStorage(companyId);
  return `${companyId || 0}:${entityGstinId || 0}`;
}

function getSelectedBookIdFromStorage(): number | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(SELECTED_BOOK_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readGstFiltersFromStorage(): GstPersistedFilters {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(GST_FILTERS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!isRecord(parsed)) return {};

    const lastRaw = isRecord(parsed.last) ? parsed.last : {};
    const byScopeRaw = isRecord(parsed.byScope) ? parsed.byScope : {};
    const byScope: Record<string, GstPersistedFilterSelection> = {};
    Object.entries(byScopeRaw).forEach(([scope, entry]) => {
      if (!isRecord(entry)) return;
      byScope[scope] = {
        financialYearId: toText(entry.financialYearId, ""),
        filterMode: coerceFilterMode(entry.filterMode) || "period",
        returnPeriod: toText(entry.returnPeriod, ""),
        startDate: toText(entry.startDate, ""),
        endDate: toText(entry.endDate, ""),
      };
    });

    return {
      last: {
        financialYearId: toText(lastRaw.financialYearId, ""),
        filterMode: coerceFilterMode(lastRaw.filterMode) || "period",
        returnPeriod: toText(lastRaw.returnPeriod, ""),
        startDate: toText(lastRaw.startDate, ""),
        endDate: toText(lastRaw.endDate, ""),
      },
      byScope,
    };
  } catch {
    return {};
  }
}

function readScopedGstFiltersFromStorage(context: GstContext | null): GstPersistedFilterSelection | null {
  const persisted = readGstFiltersFromStorage();
  const scope = getGstFilterScope(context);
  if (scope) {
    const scoped = persisted.byScope?.[scope];
    if (scoped && (scoped.financialYearId || scoped.returnPeriod || scoped.startDate || scoped.endDate)) {
      return normalizeExclusiveFilterSelection(scoped);
    }
    return null;
  }
  if (persisted.last && (persisted.last.financialYearId || persisted.last.returnPeriod || persisted.last.startDate || persisted.last.endDate)) {
    return normalizeExclusiveFilterSelection(persisted.last);
  }
  return null;
}

function persistGstFiltersToStorage(
  context: GstContext | null,
  financialYearId: string,
  filterMode: GstFilterMode,
  returnPeriod: string,
  startDate: string,
  endDate: string
): void {
  if (typeof window === "undefined") return;
  try {
    const persisted = readGstFiltersFromStorage();
    const scope = getGstFilterScope(context);
    const selection = normalizeExclusiveFilterSelection({ financialYearId, filterMode, returnPeriod, startDate, endDate });
    const byScope = { ...(persisted.byScope || {}) };
    delete byScope["0:0"];
    if (scope) {
      byScope[scope] = selection;
    }
    const next: GstPersistedFilters = {
      last: selection,
      byScope,
    };
    window.localStorage.setItem(GST_FILTERS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage failures
  }
}

function toErrorMessage(error: unknown, fallback: string): string {
  const payload = (error as { response?: { data?: unknown } })?.response?.data;
  if (typeof payload === "string" && payload.trim()) return payload;
  if (isRecord(payload)) {
    const directDetail = toText(payload.detail, "");
    const directMessage = toText(payload.message, "");
    if (directDetail) return directDetail;
    if (directMessage) return directMessage;
    const nested = payload.data;
    if (isRecord(nested)) {
      const nestedDetail = toText(nested.detail, "");
      const nestedMessage = toText(nested.message, "");
      if (nestedDetail) return nestedDetail;
      if (nestedMessage) return nestedMessage;
    }
  }
  return fallback;
}

async function toDownloadErrorMessage(error: unknown, fallback: string): Promise<string> {
  const payload = (error as { response?: { data?: unknown } })?.response?.data;
  if (typeof Blob !== "undefined" && payload instanceof Blob) {
    const text = (await payload.text()).trim();
    if (text) {
      try {
        return toErrorMessage({ response: { data: JSON.parse(text) } }, fallback);
      } catch {
        return text;
      }
    }
  }
  return toErrorMessage(error, fallback);
}

function extractData(payload: unknown): unknown {
  if (!isRecord(payload)) return payload;
  if ("data" in payload) return payload.data;
  return payload;
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    let text = value.trim();
    let negative = false;
    if (/^\(.*\)$/.test(text)) {
      negative = true;
      text = text.slice(1, -1);
    }
    if (/-\s*$/.test(text)) {
      negative = true;
      text = text.replace(/-\s*$/, "");
    }
    if (/\b(CR|CREDIT)\b/i.test(text)) negative = true;
    text = text.replace(/\b(CR|CREDIT|DR|DEBIT)\b/gi, "");
    text = text.replace(/[,₹$€£\s]/g, "");
    if (!text || text === "." || text === "+") return null;
    const parsed = Number(text);
    if (Number.isFinite(parsed)) return negative ? -Math.abs(parsed) : parsed;
  }
  return null;
}

function toInteger(value: unknown): number | null {
  const parsed = toNumber(value);
  if (parsed === null) return null;
  return Number.isInteger(parsed) ? parsed : null;
}

function toText(value: unknown, fallback = ""): string {
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return fallback;
}

function normalizeCell(value: unknown): Primitive {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function toTableRows(value: unknown): TableRow[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) =>
      Object.fromEntries(Object.entries(item).map(([key, raw]) => [key, normalizeCell(raw)]))
    );
}

function toTableRow(value: unknown): TableRow | null {
  if (!isRecord(value)) return null;
  return Object.fromEntries(Object.entries(value).map(([key, raw]) => [key, normalizeCell(raw)]));
}

function getAtPath(root: unknown, path: string[]): unknown {
  let current: unknown = root;
  for (const part of path) {
    if (!isRecord(current) || !(part in current)) return undefined;
    current = current[part];
  }
  return current;
}

function humanize(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\w/g, (char) => char.toUpperCase());
}

function booksColumnLabel(key: string): string {
  const labels: Record<string, string> = {
    ...BOOKS_REVIEW_COLUMN_LABELS,
    voucher_reference: "Reference",
    book_voucher_number: "Reference",
    vch_type: "Voucher Type",
    voucher_type: "Voucher Type",
  };
  return labels[key] || humanize(key);
}

function formatMetricNumber(value: number): string {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 }).format(value);
}

function formatCell(value: Primitive): string {
  if (value === null || value === "") return "-";
  if (typeof value === "number") return formatMetricNumber(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return value;
}

function normalizeGstStateText(value: unknown): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z0-9]+/g, "")
    .trim();
}

function normalizeGstStateCode(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const codeMatch = text.match(/^(\d{1,2})(?:\s*[-\u2013]\s*.*)?$/);
  if (codeMatch) {
    const code = codeMatch[1].padStart(2, "0");
    if (GST_STATE_CODE_TO_NAME[code]) return code;
  }
  const withoutCodePrefix = text.replace(/^\d{1,2}\s*[-\u2013]\s*/, "");
  return GST_STATE_NAME_TO_CODE[normalizeGstStateText(withoutCodePrefix)] || null;
}

function formatGstPlaceOfSupplyLabel(value: unknown): string {
  const text = String(value ?? "").trim();
  const code = normalizeGstStateCode(text);
  if (code) return `${code} - ${GST_STATE_CODE_TO_NAME[code]}`;
  return text || "-";
}

function parseJsonCell(value: unknown): unknown {
  if (isRecord(value) || Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || !/^[\[{]/.test(text)) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function flattenJsonRecord(value: unknown, prefix = "", depth = 0): Record<string, Primitive> {
  if (!isRecord(value) || depth > 5) return {};
  const flattened: Record<string, Primitive> = {};
  Object.entries(value).forEach(([key, raw]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (isRecord(raw) && depth < 5) {
      const nested = flattenJsonRecord(raw, path, depth + 1);
      if (Object.keys(nested).length > 0) {
        Object.assign(flattened, nested);
      } else {
        flattened[path] = normalizeCell(raw);
      }
      return;
    }
    flattened[path] = normalizeCell(raw);
  });
  return flattened;
}

function rawJsonColumnsForRows(rows: TableRow[], rawKey = "raw_data"): string[] {
  const keys = new Set<string>();
  rows.forEach((row) => {
    const parsed = parseJsonCell(row[rawKey]);
    const flattened = flattenJsonRecord(parsed);
    Object.entries(flattened).forEach(([key, value]) => {
      if (hasRenderableValue(value)) keys.add(key);
    });
  });
  return Array.from(keys).sort((left, right) => left.localeCompare(right));
}

function rawJsonValue(row: TableRow, key: string, rawKey = "raw_data"): Primitive {
  const parsed = parseJsonCell(row[rawKey]);
  const flattened = flattenJsonRecord(parsed);
  return flattened[key] ?? null;
}

function pickRecordValueCaseInsensitive(record: JsonRecord, keys: string[]): unknown {
  const lowerKeyMap = new Map(Object.keys(record).map((key) => [key.toLowerCase(), key]));
  for (const key of keys) {
    const direct = record[key];
    if (hasRenderableValue(direct)) return direct;
    const matchedKey = lowerKeyMap.get(key.toLowerCase());
    if (matchedKey) {
      const matchedValue = record[matchedKey];
      if (hasRenderableValue(matchedValue)) return matchedValue;
    }
  }
  return null;
}

function pickImsValue(row: TableRow, rowKeys: string[], rawKeys: string[]): Primitive {
  for (const key of rowKeys) {
    const value = row[key];
    if (hasRenderableValue(value)) return value;
  }

  const parsed = parseJsonCell(row.raw_data);
  if (isRecord(parsed)) {
    const direct = pickRecordValueCaseInsensitive(parsed, rawKeys);
    if (hasRenderableValue(direct)) return normalizeCell(direct);

    const flattened = flattenJsonRecord(parsed);
    const flattenedValue = pickRecordValueCaseInsensitive(flattened, rawKeys);
    if (hasRenderableValue(flattenedValue)) return normalizeCell(flattenedValue);
  }

  return null;
}

function pickImsNumber(row: TableRow, rowKeys: string[], rawKeys: string[]): number {
  return toNumber(pickImsValue(row, rowKeys, rawKeys)) ?? 0;
}

function formatImsFlag(value: unknown): string {
  const text = toText(value, "").trim();
  if (!text) return "-";
  const normalized = text.toLowerCase();
  if (["true", "1", "yes", "y"].includes(normalized)) return "Yes";
  if (["false", "0", "no", "n"].includes(normalized)) return "No";
  return text;
}

function readJsonDetail(details: JsonRecord, ...keys: string[]): unknown {
  for (const key of keys) {
    const direct = details[key];
    if (hasRenderableValue(direct)) return direct;
    const nested = getAtPath(details, key.split("."));
    if (hasRenderableValue(nested)) return nested;
  }
  return null;
}

function toPortalFetchRequestRows(value: unknown): TableRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((row) => {
    const parsedDetails = parseJsonCell(row.details);
    const details = isRecord(parsedDetails) ? parsedDetails : {};
    const portalDownloadPath = readJsonDetail(details, "portalDownloadFile.path", "portalFilePath", "storedFilePath");
    return {
      id: normalizeCell(row.id),
      requested_at: normalizeCell(row.created_at),
      financial_year: normalizeCell(row.financial_year_name ?? row.financial_year_id ?? null),
      action_type: normalizeCell(row.action_type),
      severity: normalizeCell(row.severity),
      actor: normalizeCell(row.actor_name ?? row.created_by ?? null),
      gstin: normalizeCell(readJsonDetail(details, "gstin")),
      portal_file_type: normalizeCell(readJsonDetail(details, "portalFileType", "fileType", "downloadFormat")),
      download_mode: normalizeCell(readJsonDetail(details, "downloadMode", "portalDownloadMode")),
      download_source: normalizeCell(readJsonDetail(details, "downloadSource")),
      portal_file: normalizeCell(readJsonDetail(details, "portalFilename", "filename", "portalDownloadFile.filename")),
      portal_download_filename: normalizeCell(readJsonDetail(details, "portalDownloadFile.filename")),
      has_download: Boolean(portalDownloadPath),
      generated_at: normalizeCell(readJsonDetail(details, "portalFileGeneratedAt", "generatedAtText", "portalDetails.generatedAtText")),
      portal_rows: normalizeCell(readJsonDetail(details, "portalRows", "rows")),
      imported: normalizeCell(readJsonDetail(details, "portalImported", "importedRecords", "imported")),
      skipped: normalizeCell(readJsonDetail(details, "portalImportSkipped", "skippedRecords", "skipped")),
      matched: normalizeCell(readJsonDetail(details, "matched")),
      updated: normalizeCell(readJsonDetail(details, "updated")),
      ambiguous: normalizeCell(readJsonDetail(details, "ambiguous")),
      periods: normalizeCell(readJsonDetail(details, "periods")),
      details: normalizeCell(details),
    };
  });
}

function toGeneratedDownloadRows(value: unknown): TableRow[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((row) => {
    const parsedDetails = parseJsonCell(row.details);
    const details = isRecord(parsedDetails) ? parsedDetails : {};
    const filePath = readJsonDetail(details, "generatedFile.path");
    const sections = readJsonDetail(details, "sections");
    const totals = readJsonDetail(details, "totals");
    return {
      id: normalizeCell(row.id),
      generated_at: normalizeCell(row.created_at),
      financial_year: normalizeCell(row.financial_year_name ?? row.financial_year_id ?? null),
      action_type: normalizeCell(row.action_type),
      severity: normalizeCell(row.severity),
      actor: normalizeCell(row.actor_name ?? row.created_by ?? null),
      source: normalizeCell(readJsonDetail(details, "source")),
      format: normalizeCell(readJsonDetail(details, "format")),
      version: normalizeCell(readJsonDetail(details, "version")),
      gstin: normalizeCell(readJsonDetail(details, "gstin")),
      return_period: normalizeCell(readJsonDetail(details, "returnPeriod")),
      filename: normalizeCell(readJsonDetail(details, "generatedFile.filename", "filename")),
      bytes: normalizeCell(readJsonDetail(details, "generatedFile.bytes")),
      has_download: Boolean(filePath),
      selected_count: normalizeCell(readJsonDetail(details, "selectedCount")),
      taxable: normalizeCell(isRecord(totals) ? totals.taxable : null),
      igst: normalizeCell(isRecord(totals) ? totals.igst : null),
      cgst: normalizeCell(isRecord(totals) ? totals.cgst : null),
      sgst: normalizeCell(isRecord(totals) ? totals.sgst : null),
      cess: normalizeCell(isRecord(totals) ? totals.cess : null),
      invoice_value: normalizeCell(isRecord(totals) ? totals.invoice_value : null),
      b2b_invoices: normalizeCell(isRecord(sections) ? sections.b2b_invoices : null),
      b2cs_rows: normalizeCell(isRecord(sections) ? sections.b2cs_rows : null),
      b2cl_invoices: normalizeCell(isRecord(sections) ? sections.b2cl_invoices : null),
      cdnr_notes: normalizeCell(isRecord(sections) ? sections.cdnr_notes : null),
      cdnur_notes: normalizeCell(isRecord(sections) ? sections.cdnur_notes : null),
      hsn_b2b_rows: normalizeCell(isRecord(sections) ? sections.hsn_b2b_rows : null),
      hsn_b2c_rows: normalizeCell(isRecord(sections) ? sections.hsn_b2c_rows : null),
      doc_issue_rows: normalizeCell(isRecord(sections) ? sections.doc_issue_rows : null),
      details: normalizeCell(details),
    };
  });
}

function toFiniteNumber(value: unknown): number {
  const parsed = toNumber(value);
  return parsed ?? 0;
}

function hasRenderableValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

function pickFirstValue(...values: unknown[]): unknown {
  for (const value of values) {
    if (hasRenderableValue(value)) return value;
  }
  return null;
}

function pickTextValue(...values: unknown[]): string | null {
  const picked = pickFirstValue(...values);
  if (!hasRenderableValue(picked)) return null;
  const text = toText(picked, "").trim();
  return text || null;
}

function pickAmountValue(...values: unknown[]): number | null {
  const picked = pickFirstValue(...values);
  return toNumber(picked);
}

const CREDIT_NOTE_AMOUNT_COLUMNS = new Set([
  "taxable_value",
  "taxable_amount",
  "taxable",
  "assessable_value",
  "total_taxable_value",
  "invoice_value",
  "total_value",
  "document_value",
  "gross_value",
  "gross_total",
  "igst",
  "igst_amount",
  "cgst",
  "cgst_amount",
  "sgst",
  "sgst_amount",
  "cess",
  "cess_amount",
  "total_tax",
  "tax_difference",
  "taxable_value_difference",
  "books_taxable_value",
  "gstr1_taxable_value",
  "einvoice_taxable_value",
]);

function truthyCell(value: unknown): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return value !== 0;
  if (typeof value === "string") return ["1", "TRUE", "YES", "Y"].includes(value.trim().toUpperCase());
  return false;
}

function noteSignal(row: TableRow | JsonRecord): string {
  return [
    row.note_type,
    row.document_type,
    row.invoice_type,
    row.vch_type,
    row.voucher_reference,
    row.invoice_number,
  ].map((value) => toText(value ?? null, "").toLowerCase()).join(" ");
}

function isGstDebitNoteRow(row: TableRow | JsonRecord): boolean {
  return truthyCell(row.is_debit_note) || /\b(debit|dr[ ._-]?note|dn|dbn)\b/.test(noteSignal(row));
}

function isGstCreditNoteRow(row: TableRow | JsonRecord): boolean {
  if (truthyCell(row.is_credit_note)) return true;
  if (isGstDebitNoteRow(row)) return false;
  return /\b(credit|cr[ ._-]?note|cn|crn)\b/.test(noteSignal(row))
    || (toNumber(row.taxable_value) ?? 0) < 0
    || (toNumber(row.invoice_value) ?? 0) < 0;
}

function gstCreditNoteRowClassName(row: TableRow): string {
  return isGstCreditNoteRow(row) ? "bg-rose-50/70" : "";
}

function gstCreditNoteCellClassName(row: TableRow, column: string, value: Primitive): string {
  if (typeof value === "number" && value < 0) return "text-rose-700 font-semibold";
  const normalizedColumn = column.toLowerCase();
  if (isGstCreditNoteRow(row) && CREDIT_NOTE_AMOUNT_COLUMNS.has(normalizedColumn)) {
    return "text-rose-700 font-semibold";
  }
  return "";
}

function toDifferenceListText(value: unknown): string | null {
  let fields: string[] = [];
  if (Array.isArray(value)) {
    fields = value
      .map((item) => {
        if (typeof item === "string") return item.trim();
        if (!isRecord(item)) return "";
        return (
          toText(item.field ?? item.column ?? item.issue ?? item.key ?? item.name ?? null, "")
            .trim()
        );
      })
      .filter((item) => item.length > 0);
  } else if (isRecord(value)) {
    fields = Object.entries(value)
      .filter(([, enabled]) => Boolean(enabled))
      .map(([field]) => field.trim())
      .filter((item) => item.length > 0);
  }
  if (fields.length === 0) return null;
  return fields.join(", ");
}

function toTextList(value: unknown): string | null {
  if (Array.isArray(value)) {
    const values = value.map((item) => toText(item, "").trim()).filter(Boolean);
    return values.length > 0 ? values.join(", ") : null;
  }
  return pickTextValue(value);
}

function toDiffValue(left: number | null, right: number | null): number | null {
  if (left === null || right === null) return null;
  return left - right;
}

function toNumericIds(value: unknown): number[] {
  if (typeof value === "number" && Number.isInteger(value)) return [value];
  if (typeof value === "string") {
    return value
      .split(",")
      .map((part) => Number(part.trim()))
      .filter((parsed) => Number.isInteger(parsed));
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) => toNumericIds(item));
  }
  return [];
}

function collectTaggedBooksIds(booksLike: unknown): number[] {
  if (!isRecord(booksLike)) return [];
  const directIds = toNumericIds(booksLike.id);
  const detailIds = Array.isArray(booksLike._books_details)
    ? booksLike._books_details.flatMap((detail) => (isRecord(detail) ? toNumericIds(detail.id) : []))
    : [];
  return Array.from(new Set([...directIds, ...detailIds]));
}

function collectTaggedPairIds(
  rows: JsonRecord[],
  sourcePrefix: "gstr1" | "gstr2b" | "einvoice"
): { sourceIds: Set<number>; booksIds: Set<number> } {
  const sourceIds = new Set<number>();
  const booksIds = new Set<number>();
  rows.forEach((row) => {
    const sourceRecord = isRecord(row[sourcePrefix]) ? row[sourcePrefix] : {};
    toNumericIds(sourceRecord.id).forEach((id) => sourceIds.add(id));
    collectTaggedBooksIds(row.books).forEach((id) => booksIds.add(id));
  });
  return { sourceIds, booksIds };
}

type InvoiceSideSnapshot = {
  invoice: string | null;
  date: string | null;
  period: string | null;
  gstin: string | null;
  party: string | null;
  placeOfSupply: string | null;
  taxable: number | null;
  igst: number | null;
  cgst: number | null;
  sgst: number | null;
  cess: number | null;
  totalTax: number | null;
  totalValue: number | null;
};

function toInvoiceSideSnapshot(recordLike: unknown): InvoiceSideSnapshot {
  const record = isRecord(recordLike) ? recordLike : {};
  const taxable = pickAmountValue(
    record.signed_taxable_value,
    record.taxable_value,
    record.taxable_amount,
    record.taxable,
    record.assessable_value,
    record.total_taxable_value
  );
  const igst = pickAmountValue(record.signed_igst, record.igst, record.igst_amount);
  const cgst = pickAmountValue(record.signed_cgst, record.cgst, record.cgst_amount);
  const sgst = pickAmountValue(record.signed_sgst, record.sgst, record.sgst_amount);
  const cess = pickAmountValue(record.signed_cess, record.cess, record.cess_amount);
  const taxParts = [igst, cgst, sgst, cess].filter((value): value is number => value !== null);
  const totalTax = taxParts.length > 0 ? taxParts.reduce((sum, value) => sum + value, 0) : null;
  const explicitTotal = pickAmountValue(
    record.signed_invoice_value,
    record.invoice_value,
    record.total_value,
    record.document_value,
    record.gross_value,
    record.gross_total
  );
  const totalValue = explicitTotal ?? (taxable !== null && totalTax !== null ? taxable + totalTax : null);

  return {
    invoice: pickTextValue(
      record.invoice_number,
      record.note_number,
      record.irn,
      record.document_number,
      record.doc_no,
      record.voucher_number
    ),
    date: pickTextValue(record.invoice_date, record.document_date, record.note_date, record.irn_date, record.book_date, record.date),
    period: pickTextValue(record.return_period, record.tax_period, record.period),
    gstin: pickTextValue(
      record.receiver_gstin,
      record.supplier_gstin,
      record.customer_gstin,
      record.party_gstin,
      record.gstin
    ),
    party: pickTextValue(
      record.receiver_name,
      record.supplier_name,
      record.customer_name,
      record.party_name,
      record.legal_name
    ),
    placeOfSupply: pickTextValue(record.place_of_supply, record.pos, record.match_by),
    taxable,
    igst,
    cgst,
    sgst,
    cess,
    totalTax,
    totalValue,
  };
}

function normalizeSignatureText(value: string | null): string {
  if (!value) return "";
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function normalizeSignatureDate(value: string | null): string {
  if (!value) return "";
  const raw = value.trim();
  if (!raw) return "";
  const iso = /^(\d{4})[-/](\d{2})[-/](\d{2})/.exec(raw);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})/.exec(raw);
  if (dmy) {
    const day = dmy[1].padStart(2, "0");
    const month = dmy[2].padStart(2, "0");
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, "0");
    const day = String(parsed.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return raw.toUpperCase();
}

function normalizeSignaturePeriod(value: string | null): string {
  if (!value) return "";
  return value.replace(/[^0-9]/g, "");
}

function normalizeSignatureAmount(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "";
  return (Math.round(value * 100) / 100).toFixed(2);
}

function hasSideSignatureBasis(snapshot: InvoiceSideSnapshot): boolean {
  return Boolean(
    snapshot.invoice ||
      snapshot.date ||
      snapshot.gstin ||
      snapshot.period ||
      snapshot.taxable !== null ||
      snapshot.totalValue !== null
  );
}

function toSideSignature(snapshot: InvoiceSideSnapshot): string {
  return [
    normalizeSignatureText(snapshot.invoice),
    normalizeSignatureDate(snapshot.date),
    normalizeSignaturePeriod(snapshot.period),
    normalizeSignatureText(snapshot.gstin),
    normalizeSignatureAmount(snapshot.taxable),
    normalizeSignatureAmount(snapshot.igst),
    normalizeSignatureAmount(snapshot.cgst),
    normalizeSignatureAmount(snapshot.sgst),
    normalizeSignatureAmount(snapshot.cess),
    normalizeSignatureAmount(snapshot.totalValue),
  ].join("|");
}

function collectTaggedSignaturesFromPairs(
  rows: JsonRecord[],
  sourcePrefix: "gstr1" | "gstr2b" | "einvoice"
): { sourceSignatures: Set<string>; booksSignatures: Set<string> } {
  const sourceSignatures = new Set<string>();
  const booksSignatures = new Set<string>();
  rows.forEach((row) => {
    const sourceRecord = isRecord(row[sourcePrefix]) ? row[sourcePrefix] : null;
    if (sourceRecord) {
      const snapshot = toInvoiceSideSnapshot(sourceRecord);
      if (hasSideSignatureBasis(snapshot)) sourceSignatures.add(toSideSignature(snapshot));
    }

    const booksLike = isRecord(row.books) ? row.books : null;
    if (!booksLike) return;
    const detailRecords = Array.isArray(booksLike._books_details)
      ? booksLike._books_details.filter((detail): detail is JsonRecord => isRecord(detail))
      : [];
    const bookRecords = detailRecords.length > 0 ? detailRecords : [booksLike];
    bookRecords.forEach((bookRecord) => {
      const snapshot = toInvoiceSideSnapshot(bookRecord);
      if (hasSideSignatureBasis(snapshot)) booksSignatures.add(toSideSignature(snapshot));
    });
  });
  return { sourceSignatures, booksSignatures };
}

function isTaggedSignatureHit(row: TableRow, signatures: Set<string>): boolean {
  if (signatures.size === 0) return false;
  const snapshot = toInvoiceSideSnapshot(row);
  if (!hasSideSignatureBasis(snapshot)) return false;
  return signatures.has(toSideSignature(snapshot));
}

function toReconciliationComparisonRow(args: {
  status: string;
  gstRecord?: unknown;
  booksRecord?: unknown;
  issue?: unknown;
  tagType?: unknown;
  differences?: unknown;
  booksCount?: unknown;
  actionLabel?: unknown;
  actionBucket?: unknown;
  reconciliationStatus?: unknown;
  reasonCodes?: unknown;
  actionSeverity?: unknown;
  requiresAction?: unknown;
  matchBy?: unknown;
}): TableRow {
  const gstSide = toInvoiceSideSnapshot(args.gstRecord ?? null);
  const booksSide = toInvoiceSideSnapshot(args.booksRecord ?? null);
  const issue = pickTextValue(args.issue);
  const differenceFields = toDifferenceListText(args.differences);
  const booksCount = toInteger(args.booksCount);
  const tagType = pickTextValue(args.tagType);
  const actionLabel = pickTextValue(args.actionLabel);
  const matchBy = pickTextValue(args.matchBy) || gstSide.placeOfSupply || booksSide.placeOfSupply;

  return {
    status: normalizeCell(actionLabel || args.status),
    action_label: normalizeCell(actionLabel),
    action_bucket: normalizeCell(args.actionBucket),
    reconciliation_status: normalizeCell(args.reconciliationStatus),
    reason_codes: normalizeCell(toTextList(args.reasonCodes)),
    severity: normalizeCell(args.actionSeverity),
    requires_action: normalizeCell(args.requiresAction),
    tag_type: normalizeCell(tagType),
    match_by: normalizeCell(matchBy ? formatGstPlaceOfSupplyLabel(matchBy) : null),
    gst_invoice_number: normalizeCell(gstSide.invoice),
    books_invoice_number: normalizeCell(booksSide.invoice),
    gst_party: normalizeCell(gstSide.party),
    books_party: normalizeCell(booksSide.party),
    gst_gstin: normalizeCell(gstSide.gstin),
    books_gstin: normalizeCell(booksSide.gstin),
    gst_place_of_supply: normalizeCell(gstSide.placeOfSupply ? formatGstPlaceOfSupplyLabel(gstSide.placeOfSupply) : null),
    books_place_of_supply: normalizeCell(booksSide.placeOfSupply ? formatGstPlaceOfSupplyLabel(booksSide.placeOfSupply) : null),
    gst_taxable_value: normalizeCell(gstSide.taxable),
    books_taxable_value: normalizeCell(booksSide.taxable),
    gst_igst: normalizeCell(gstSide.igst),
    books_igst: normalizeCell(booksSide.igst),
    gst_cgst: normalizeCell(gstSide.cgst),
    books_cgst: normalizeCell(booksSide.cgst),
    gst_sgst: normalizeCell(gstSide.sgst),
    books_sgst: normalizeCell(booksSide.sgst),
    gst_cess: normalizeCell(gstSide.cess),
    books_cess: normalizeCell(booksSide.cess),
    gst_total_tax: normalizeCell(gstSide.totalTax),
    books_total_tax: normalizeCell(booksSide.totalTax),
    gst_total_value: normalizeCell(gstSide.totalValue),
    books_total_value: normalizeCell(booksSide.totalValue),
    gst_invoice_date: normalizeCell(gstSide.date),
    books_invoice_date: normalizeCell(booksSide.date),
    gst_return_period: normalizeCell(gstSide.period ? formatPeriodLabel(gstSide.period) : null),
    books_return_period: normalizeCell(booksSide.period ? formatPeriodLabel(booksSide.period) : null),
    taxable_difference: normalizeCell(toDiffValue(gstSide.taxable, booksSide.taxable)),
    tax_difference: normalizeCell(toDiffValue(gstSide.totalTax, booksSide.totalTax)),
    total_value_difference: normalizeCell(toDiffValue(gstSide.totalValue, booksSide.totalValue)),
    difference_fields: normalizeCell(differenceFields),
    issue: normalizeCell(issue),
    books_links: normalizeCell(booksCount && booksCount > 1 ? booksCount : null),
  };
}

function toReconciliationRowsFromPairs(
  value: unknown,
  sourceKey: "gstr1" | "gstr2b" | "einvoice",
  status: "matched" | "mismatched" | "itc-mismatch"
): TableRow[] {
  return toRecordArray(value).map((pair) =>
    toReconciliationComparisonRow({
      status: status === "matched" ? "Matched" : status === "mismatched" ? "Mismatch" : "ITC Mismatch",
      gstRecord: pair[sourceKey],
      booksRecord: pair.books,
      issue: pair.issue,
      tagType: pair.tag_type,
      differences: pair.differences,
      booksCount: pair.books_count,
      actionLabel: pair.action_label,
      actionBucket: pair.action_bucket,
      reconciliationStatus: pair.reconciliation_status,
      reasonCodes: pair.reason_codes,
      actionSeverity: pair.action_severity,
      requiresAction: pair.requires_action,
      matchBy: pair.match_by,
    })
  );
}

function toReconciliationRowsFromSingleSide(
  value: unknown,
  side: "gst" | "books",
  statusLabel: string
): TableRow[] {
  return toRecordArray(value).map((row) =>
    toReconciliationComparisonRow({
      status: statusLabel,
      gstRecord: side === "gst" ? row : null,
      booksRecord: side === "books" ? row : null,
      issue: row.issue,
      tagType: row.tag_type,
      actionLabel: row.action_label,
      actionBucket: row.action_bucket,
      reconciliationStatus: row.reconciliation_status,
      reasonCodes: row.reason_codes,
      actionSeverity: row.action_severity,
      requiresAction: row.requires_action,
    })
  );
}

function toReconciliationRowsFromMixed(
  value: unknown,
  sourceKey: "gstr1" | "gstr2b" | "einvoice",
  statusLabel: string
): TableRow[] {
  return toRecordArray(value).map((row) => {
    const pairedSource = row[sourceKey];
    const pairedBooks = row.books;
    const isPair = isRecord(pairedSource) || isRecord(pairedBooks);
    const source = toText(row.source ?? null, "").toLowerCase();
    return toReconciliationComparisonRow({
      status: statusLabel,
      gstRecord: isPair ? pairedSource : source !== "books" ? row : null,
      booksRecord: isPair ? pairedBooks : source === "books" ? row : null,
      issue: row.issue,
      tagType: row.tag_type,
      differences: row.differences,
      booksCount: row.books_count,
      actionLabel: row.action_label,
      actionBucket: row.action_bucket,
      reconciliationStatus: row.reconciliation_status,
      reasonCodes: row.reason_codes,
      actionSeverity: row.action_severity,
      requiresAction: row.requires_action,
    });
  });
}

function describeUntaggedRecord(row: TableRow, index: number): string {
  const invoice = toText(row.invoice_number ?? row.note_number ?? row.irn ?? row.document_number ?? null, "").trim();
  const party = toText(row.receiver_name ?? row.customer_name ?? row.supplier_name ?? null, "").trim();
  const amount = toText(row.invoice_value ?? row.taxable_value ?? null, "").trim();
  const base = invoice || `Row ${index + 1}`;
  if (party && amount) return `${base} - ${party} - ${amount}`;
  if (party) return `${base} - ${party}`;
  if (amount) return `${base} - ${amount}`;
  return base;
}

function resolveUntaggedId(row: TableRow): number | null {
  return toInteger(row.id ?? row.source_id ?? row.books_id ?? null);
}

function resolveUntaggedInvoice(row: TableRow): string {
  return (
    toText(row.invoice_number ?? row.note_number ?? row.irn ?? row.document_number ?? row.doc_no ?? row.voucher_number ?? null, "")
      .trim() || "-"
  );
}

function resolveUntaggedDate(row: TableRow): string {
  return formatDateLabel(row.invoice_date ?? row.document_date ?? row.date ?? row.note_date ?? row.voucher_date ?? null);
}

function resolveUntaggedPeriod(row: TableRow): string {
  const period = toText(row.return_period ?? row.tax_period ?? row.period ?? null, "").trim();
  return period ? formatPeriodLabel(period) : "-";
}

function resolveUntaggedGstin(row: TableRow): string {
  return (
    toText(row.receiver_gstin ?? row.customer_gstin ?? row.supplier_gstin ?? row.party_gstin ?? row.gstin ?? null, "").trim() || "-"
  );
}

function resolveUntaggedParty(row: TableRow): string {
  return (
    toText(row.receiver_name ?? row.customer_name ?? row.supplier_name ?? row.party_name ?? row.legal_name ?? null, "").trim() || "-"
  );
}

function resolveUntaggedPlaceOfSupply(row: TableRow): string {
  return (
    toText(
      row.place_of_supply ??
        row.placeOfSupply ??
        row.pos ??
        row.place_of_supply_code ??
        row.pos_code ??
        row.supply_state ??
        row.supplyState ??
        row.supply_state_code ??
        row.customer_state ??
        row.customerState ??
        row.customer_state_code ??
        row.receiver_state ??
        row.receiverState ??
        row.receiver_state_code ??
        row.party_state ??
        row.partyState ??
        row.state_name ??
        row.state ??
        row.state_code ??
        null,
      ""
    ).trim() || "-"
  );
}

function resolveUntaggedTaxable(row: TableRow): number {
  return (
    toNumber(
      row.taxable_value ?? row.taxable_amount ?? row.taxable ?? row.assessable_value ?? row.total_taxable_value ?? row.invoice_value ?? null
    ) ?? 0
  );
}

function resolveUntaggedTax(row: TableRow): number {
  const explicitTax = toNumber(row.tax_amount ?? row.total_tax ?? row.tax_value ?? null);
  if (explicitTax !== null) return explicitTax;
  return toFiniteNumber(row.igst) + toFiniteNumber(row.cgst) + toFiniteNumber(row.sgst) + toFiniteNumber(row.cess);
}

function resolveUntaggedIgst(row: TableRow): number {
  return toNumber(row.igst ?? row.igst_amount ?? null) ?? 0;
}

function resolveUntaggedCgst(row: TableRow): number {
  return toNumber(row.cgst ?? row.cgst_amount ?? null) ?? 0;
}

function resolveUntaggedSgst(row: TableRow): number {
  return toNumber(row.sgst ?? row.sgst_amount ?? null) ?? 0;
}

function resolveUntaggedCess(row: TableRow): number {
  return toNumber(row.cess ?? row.cess_amount ?? null) ?? 0;
}

function resolveUntaggedTotalValue(row: TableRow): number {
  const explicitTotal = toNumber(row.invoice_value ?? row.total_value ?? row.document_value ?? row.gross_value ?? row.gross_total ?? null);
  if (explicitTotal !== null) return explicitTotal;
  return resolveUntaggedTaxable(row) + resolveUntaggedTax(row);
}

type UntaggedTotals = {
  rows: number;
  taxable: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
  tax: number;
  total: number;
};

function calculateUntaggedTotals(rows: TableRow[]): UntaggedTotals {
  return rows.reduce<UntaggedTotals>(
    (totals, row) => ({
      rows: totals.rows + 1,
      taxable: totals.taxable + resolveUntaggedTaxable(row),
      igst: totals.igst + resolveUntaggedIgst(row),
      cgst: totals.cgst + resolveUntaggedCgst(row),
      sgst: totals.sgst + resolveUntaggedSgst(row),
      cess: totals.cess + resolveUntaggedCess(row),
      tax: totals.tax + resolveUntaggedTax(row),
      total: totals.total + resolveUntaggedTotalValue(row),
    }),
    { rows: 0, taxable: 0, igst: 0, cgst: 0, sgst: 0, cess: 0, tax: 0, total: 0 }
  );
}

function normalizeInvoiceType(value: unknown): string {
  return toText(value, "").toUpperCase().replace(/\s+/g, "").trim();
}

function isGstr1B2cRecord(row: Record<string, unknown>): boolean {
  const type = normalizeInvoiceType(row.invoice_type ?? row.supply_type ?? row.section ?? null);
  return type.startsWith("B2C");
}

function isBooksB2cRecord(row: Record<string, unknown>): boolean {
  const type = normalizeInvoiceType(row.invoice_type ?? row.supply_type ?? row.section ?? null);
  if (type.startsWith("B2C")) return true;
  const gstin = toText(row.customer_gstin ?? row.party_gstin ?? row.gstin ?? null, "").toUpperCase().trim();
  return !gstin || gstin === "NA" || gstin === "B2C" || gstin === "URP" || gstin === "UNREGISTERED";
}

function isSalesB2cPair(row: JsonRecord): boolean {
  const gstr1 = isRecord(row.gstr1) ? row.gstr1 : null;
  const books = isRecord(row.books) ? row.books : null;
  return Boolean((gstr1 && isGstr1B2cRecord(gstr1)) || (books && isBooksB2cRecord(books)));
}

function rowMatchesSearch(row: TableRow, query: string): boolean {
  const tokens = query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = [
    ...Object.values(row).map((value) => toText(value, "")),
    String(resolveUntaggedId(row) ?? ""),
    resolveUntaggedInvoice(row),
    resolveUntaggedDate(row),
    resolveUntaggedPeriod(row),
    resolveUntaggedGstin(row),
    resolveUntaggedParty(row),
    resolveUntaggedPlaceOfSupply(row),
    String(resolveUntaggedTaxable(row)),
    String(resolveUntaggedTax(row)),
    String(resolveUntaggedTotalValue(row)),
  ]
    .join(" ")
    .toLowerCase();

  return tokens.every((token) => haystack.includes(token));
}

function toRecordArray(value: unknown): JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is JsonRecord => isRecord(item));
}

function formatPeriodLabel(periodLike: unknown): string {
  const raw = toText(periodLike, "").replace(/[^0-9]/g, "");
  if (raw.length !== 6) return toText(periodLike, "-") || "-";
  const month = Number(raw.slice(0, 2));
  const year = raw.slice(4);
  if (!Number.isInteger(month) || month < 1 || month > 12) return raw;
  return `${MONTH_LABELS_SHORT[month - 1]}${year}`;
}

function parseIsoDate(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(year, month - 1, day);
}

function resolveFinancialYearBounds(year: GstFinancialYear): { start: Date; end: Date } | null {
  const startFromDate = year.year_start ? parseIsoDate(year.year_start) : null;
  const endFromDate = year.year_end ? parseIsoDate(year.year_end) : null;
  if (startFromDate && endFromDate) {
    return { start: startFromDate, end: endFromDate };
  }

  const nameMatch = /^(\d{4})-(\d{2})$/.exec(toText(year.name, "").trim());
  if (!nameMatch) return null;
  const startYear = Number(nameMatch[1]);
  const endTwoDigit = Number(nameMatch[2]);
  if (!Number.isInteger(startYear) || !Number.isInteger(endTwoDigit)) return null;
  const century = Math.floor(startYear / 100) * 100;
  let endYear = century + endTwoDigit;
  if (endYear < startYear) endYear += 100;
  return {
    start: new Date(startYear, 3, 1),
    end: new Date(endYear, 2, 31),
  };
}

function toIsoDateOnly(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function resolveReturnPeriodBounds(returnPeriod: string): { startDate: string; endDate: string } | null {
  const raw = returnPeriod.replace(/[^0-9]/g, "");
  if (raw.length !== 6) return null;
  const month = Number(raw.slice(0, 2));
  const year = Number(raw.slice(2));
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) return null;
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 0);
  return { startDate: toIsoDateOnly(start), endDate: toIsoDateOnly(end) };
}

function getBooksImportPeriodDefaults(filters: GstFilters): {
  periodType: "month" | "range";
  returnPeriod: string;
  startDate: string;
  endDate: string;
} {
  const hasRange = Boolean(filters.startDate && filters.endDate);
  if (filters.filterMode === "range" && hasRange) {
    return {
      periodType: "range",
      returnPeriod: "",
      startDate: filters.startDate,
      endDate: filters.endDate,
    };
  }
  return {
    periodType: "month",
    returnPeriod: filters.returnPeriod,
    startDate: filters.startDate,
    endDate: filters.endDate,
  };
}

function buildReturnPeriodOptions(year: GstFinancialYear): GstReturnPeriodOption[] {
  const bounds = resolveFinancialYearBounds(year);
  if (!bounds) return [];
  const start = new Date(bounds.start.getFullYear(), bounds.start.getMonth(), 1);
  const end = new Date(bounds.end.getFullYear(), bounds.end.getMonth(), 1);
  if (start.getTime() > end.getTime()) return [];

  const options: GstReturnPeriodOption[] = [];
  const cursor = new Date(start);
  while (cursor.getTime() <= end.getTime()) {
    const month = cursor.getMonth() + 1;
    const yearNumber = cursor.getFullYear();
    const value = `${String(month).padStart(2, "0")}${yearNumber}`;
    options.push({
      value,
      label: `${MONTH_LABELS_SHORT[month - 1]}-${yearNumber} (${value})`,
      month,
      year: yearNumber,
    });
    cursor.setMonth(cursor.getMonth() + 1);
  }
  return options;
}

function formatDateLabel(value: unknown): string {
  const text = toText(value, "").trim();
  if (!text) return "-";
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed
    .toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
    .replace(/\s+/g, "-");
}

function formatDateTimeLabel(value: unknown): string {
  const text = toText(value, "").trim();
  if (!text) return "-";
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function normalizeComplianceStatus(value: unknown, fallback: string): string {
  const status = toText(value, "").trim();
  if (!status) return fallback;
  const normalized = status.toLowerCase();
  if (["filed", "submitted", "done"].includes(normalized)) return "Filed";
  if (["accepted"].includes(normalized)) return "Accepted";
  if (["deemed accepted", "deemed_accepted"].includes(normalized)) return "Deemed Accepted";
  if (["rejected"].includes(normalized)) return "Rejected";
  if (["partially rejected", "partially_rejected"].includes(normalized)) return "Partially Rejected";
  if (["available", "generated", "ready", "updated", "uploaded"].includes(normalized)) {
    if (normalized === "updated") return "Updated";
    if (normalized === "uploaded") return "Uploaded";
    return "Available";
  }
  if (["pending", "not filed", "notfiled", "due", "overdue"].includes(normalized)) return "Pending";
  if (["not available", "notavailable", "missing", "na", "n/a"].includes(normalized)) return "Not Available";
  return status;
}

function toComplianceListRows(source: unknown): TableRow[] {
  return toRecordArray(source).map((row, index) => {
    const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
    const gstr2b = isRecord(row.gstr2b) ? row.gstr2b : {};
    const ims = isRecord(row.ims) ? row.ims : {};
    const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
    const booksData = isRecord(row.booksData) ? row.booksData : {};
    const gstr1Override = isRecord(gstr1.override) ? gstr1.override : {};
    const gstr2bOverride = isRecord(gstr2b.override) ? gstr2b.override : {};
    const imsOverride = isRecord(ims.override) ? ims.override : {};
    const gstr3bOverride = isRecord(gstr3b.override) ? gstr3b.override : {};
    const booksOverride = isRecord(booksData.override) ? booksData.override : {};
    const dueDate = isRecord(row.dueDate) ? row.dueDate : {};
    return {
      sno: index + 1,
      return_period: formatPeriodLabel(row.returnPeriod ?? row.month ?? null),
      gstr1_status: normalizeComplianceStatus(gstr1.status, "Pending"),
      gstr1_override_reason: normalizeCell(gstr1Override.reason ?? "-"),
      gstr1_arn: normalizeCell(gstr1.arn ?? "-"),
      gstr1_filed_date: formatDateLabel(gstr1.filedDate),
      gstr1_due_date: formatDateLabel(dueDate.gstr1),
      gstr2b_status: normalizeComplianceStatus(gstr2b.status, "Not Available"),
      gstr2b_override_reason: normalizeCell(gstr2bOverride.reason ?? "-"),
      gstr2b_generated_date: formatDateLabel(gstr2b.generatedDate),
      ims_status: normalizeComplianceStatus(ims.status, "Not Available"),
      ims_override_reason: normalizeCell(imsOverride.reason ?? "-"),
      ims_invoices: normalizeCell(ims.invoices ?? 0),
      ims_accepted: normalizeCell(ims.accepted ?? 0),
      ims_rejected: normalizeCell(ims.rejected ?? 0),
      ims_pending: normalizeCell(ims.pending ?? 0),
      ims_no_action: normalizeCell(ims.noAction ?? 0),
      ims_deemed_accepted: normalizeCell(ims.deemedAccepted ?? 0),
      gstr3b_status: normalizeComplianceStatus(gstr3b.status, "Pending"),
      gstr3b_override_reason: normalizeCell(gstr3bOverride.reason ?? "-"),
      gstr3b_arn: normalizeCell(gstr3b.arn ?? "-"),
      gstr3b_filed_date: formatDateLabel(gstr3b.filedDate),
      gstr3b_due_date: formatDateLabel(dueDate.gstr3b),
      books_status: normalizeComplianceStatus(booksData.status, "Not Available"),
      books_override_reason: normalizeCell(booksOverride.reason ?? "-"),
      books_sales_count: normalizeCell(booksData.salesCount ?? 0),
      books_purchases_count: normalizeCell(booksData.purchasesCount ?? 0),
      books_last_uploaded: formatDateLabel(booksData.lastUploadedAt),
    };
  });
}

function inferMetrics(source: unknown, max = 10): Metric[] {
  const metrics: Metric[] = [];

  function walk(value: unknown, prefix = "") {
    if (metrics.length >= max) return;
    if (!isRecord(value)) return;
    for (const [key, raw] of Object.entries(value)) {
      if (metrics.length >= max) return;
      const label = prefix ? `${prefix} ${humanize(key)}` : humanize(key);
      const numeric = toNumber(raw);
      if (numeric !== null) {
        metrics.push({ label, value: formatMetricNumber(numeric) });
        continue;
      }
      if (typeof raw === "boolean") {
        metrics.push({ label, value: raw ? "Yes" : "No" });
        continue;
      }
      if (isRecord(raw)) {
        walk(raw, label);
      }
    }
  }

  walk(source);
  return metrics;
}

function parseContext(raw: unknown): GstContext {
  const payload = extractData(raw);
  const record = isRecord(payload) ? payload : {};

  const workspace = isRecord(record.workspace) ? record.workspace : {};
  const client = isRecord(record.client) ? record.client : {};

  const yearsRaw = Array.isArray(record.financialYears) ? record.financialYears : [];
  const financialYears: GstFinancialYear[] = yearsRaw
    .filter((item): item is JsonRecord => isRecord(item))
    .map((item) => ({
      id: toInteger(item.id) ?? 0,
      name: toText(item.name, ""),
      is_active: Boolean(item.is_active),
      year_start: toText(item.year_start, ""),
      year_end: toText(item.year_end, ""),
    }))
    .filter((item) => item.id > 0);

  const activeId = toInteger(record.activeFinancialYearId);

  return {
    workspaceId: toInteger(record.workspaceId),
    clientId: toInteger(record.clientId),
    workspaceName: toText(workspace.name, ""),
    clientName: toText(client.name, ""),
    entityGstinId: toInteger(record.entityGstinId ?? record.entity_gstin_id ?? client.entity_gstin_id),
    entityGstin: toText(record.entityGstin ?? record.entity_gstin ?? client.entity_gstin, ""),
    selectedGstin: toText(record.selectedGstin ?? record.selected_gstin ?? client.selected_gstin ?? client.gstin, ""),
    activeFinancialYearId: activeId,
    financialYears,
  };
}

function useGstContext() {
  const [context, setContext] = useState<GstContext | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const inFlightScopeKeyRef = useRef<string>("");

  const refresh = useCallback(async () => {
    const selectedCompanyId = getSelectedCompanyIdFromStorage();
    const selectedScopeKey = getSelectedGstScopeKeyFromStorage();
    if (!selectedCompanyId) {
      inFlightScopeKeyRef.current = "";
      setLoading(false);
      setError("");
      setContext(null);
      return;
    }
    if (inFlightScopeKeyRef.current === selectedScopeKey) {
      return;
    }
    inFlightScopeKeyRef.current = selectedScopeKey;

    setLoading(true);
    setError("");
    try {
      const response = await api.get("/compliance/gst/platform/context");
      if (getSelectedGstScopeKeyFromStorage() !== selectedScopeKey) {
        return;
      }
      setContext(parseContext(response.data));
    } catch (error: unknown) {
      if (getSelectedGstScopeKeyFromStorage() !== selectedScopeKey) {
        return;
      }
      setContext(null);
      setError(toErrorMessage(error, "Failed to load GST platform context."));
    } finally {
      if (inFlightScopeKeyRef.current === selectedScopeKey) {
        inFlightScopeKeyRef.current = "";
      }
      if (getSelectedGstScopeKeyFromStorage() === selectedScopeKey) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const handleCompanyChange = () => {
      void refresh();
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    return () => {
      window.removeEventListener(SELECTED_COMPANY_EVENT, handleCompanyChange);
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleCompanyChange);
    };
  }, [refresh]);

  return { context, loading, error, refresh };
}

function useGstFilters(context: GstContext | null): GstFilters {
  const [financialYearId, setFinancialYearId] = useState("");
  const [filterMode, setFilterModeState] = useState<GstFilterMode>("period");
  const [returnPeriod, setReturnPeriodState] = useState("");
  const [startDate, setStartDateState] = useState("");
  const [endDate, setEndDateState] = useState("");
  const [storageHydrated, setStorageHydrated] = useState(false);
  const previousResolvedFinancialYearIdRef = useRef("");
  const startDateRef = useRef("");
  const endDateRef = useRef("");

  useEffect(() => {
    startDateRef.current = startDate;
  }, [startDate]);

  useEffect(() => {
    endDateRef.current = endDate;
  }, [endDate]);

  const setReturnPeriod = useCallback((value: string) => {
    const next = value || "";
    setFilterModeState("period");
    setReturnPeriodState(next);
    if (next) {
      setStartDateState("");
      setEndDateState("");
    }
  }, []);

  const setFilterMode = useCallback((mode: GstFilterMode) => {
    setFilterModeState(mode);
    if (mode === "period") {
      setStartDateState("");
      setEndDateState("");
      return;
    }
    setReturnPeriodState("");
  }, []);

  const setStartDate = useCallback((value: string) => {
    const next = value || "";
    setFilterModeState("range");
    setStartDateState(next);
    if (next || endDateRef.current) {
      setReturnPeriodState("");
    }
  }, []);

  const setEndDate = useCallback((value: string) => {
    const next = value || "";
    setFilterModeState("range");
    setEndDateState(next);
    if (startDateRef.current || next) {
      setReturnPeriodState("");
    }
  }, []);

  useEffect(() => {
    setStorageHydrated(false);
    const stored = normalizeExclusiveFilterSelection(readScopedGstFiltersFromStorage(context));
    const availableIds = new Set((context?.financialYears || []).map((year) => String(year.id)));
    if (stored.financialYearId && availableIds.size > 0 && !availableIds.has(stored.financialYearId)) {
      stored.financialYearId = "";
    }
    setFinancialYearId(stored.financialYearId);
    setFilterModeState(stored.filterMode);
    setReturnPeriodState(stored.returnPeriod);
    setStartDateState(stored.startDate);
    setEndDateState(stored.endDate);
    setStorageHydrated(true);
  }, [context?.workspaceId, context?.clientId]);

  useEffect(() => {
    if (!context || !storageHydrated) return;
    const availableIds = new Set(context.financialYears.map((year) => String(year.id)));
    const resolvedFinancialYearId =
      financialYearId && availableIds.has(financialYearId) ? financialYearId : "";
    const financialYearChanged =
      previousResolvedFinancialYearIdRef.current !== resolvedFinancialYearId;
    previousResolvedFinancialYearIdRef.current = resolvedFinancialYearId;

    if (financialYearId && !resolvedFinancialYearId) {
      setFinancialYearId(resolvedFinancialYearId);
    }

    const selectedYear = context.financialYears.find((year) => String(year.id) === resolvedFinancialYearId);
    const options = selectedYear ? buildReturnPeriodOptions(selectedYear) : [];
    if (options.length === 0) {
      if (returnPeriod) setReturnPeriodState("");
      return;
    }

    if (filterMode === "range") {
      if (returnPeriod) setReturnPeriodState("");
      return;
    }

    if (options.some((option) => option.value === returnPeriod)) return;
    // Keep "Select Period" (blank) as a valid state to allow FY-wide filtering.
    // Only clear stale values that no longer exist in selected FY options.
    if (returnPeriod || financialYearChanged) {
      setReturnPeriodState("");
    }
  }, [context, financialYearId, filterMode, returnPeriod, storageHydrated]);

  const returnPeriodOptions = useMemo(() => {
    if (!context || !financialYearId) return [];
    const selectedYear = context.financialYears.find((year) => String(year.id) === financialYearId);
    if (!selectedYear) return [];
    return buildReturnPeriodOptions(selectedYear);
  }, [context, financialYearId]);

  useEffect(() => {
    if (!storageHydrated) return;
    persistGstFiltersToStorage(context, financialYearId, filterMode, returnPeriod, startDate, endDate);
  }, [context, financialYearId, filterMode, returnPeriod, startDate, endDate, storageHydrated]);

  return useMemo(
    () => ({
      financialYearId,
      setFinancialYearId,
      filterMode,
      setFilterMode,
      returnPeriod,
      setReturnPeriod,
      returnPeriodOptions,
      startDate,
      setStartDate,
      endDate,
      setEndDate,
    }),
    [financialYearId, filterMode, returnPeriod, returnPeriodOptions, startDate, endDate, setFilterMode, setReturnPeriod, setStartDate, setEndDate]
  );
}

function useGstScope() {
  const contextState = useGstContext();
  const filters = useGstFilters(contextState.context);
  return { ...contextState, filters };
}

function hasAnyDateRange(filters: Pick<GstFilters, "startDate" | "endDate">): boolean {
  return Boolean(filters.startDate || filters.endDate);
}

function buildParams(filters: GstFilters, options?: { withPeriod?: boolean; withRange?: boolean }) {
  const withPeriod = options?.withPeriod ?? true;
  const withRange = options?.withRange ?? true;
  const rangeActive = withRange && filters.filterMode === "range";
  const params: Record<string, string> = {};
  if (filters.financialYearId) params.financialYearId = filters.financialYearId;
  if (withPeriod && filters.filterMode === "period" && filters.returnPeriod) {
    params.returnPeriod = filters.returnPeriod;
  }
  if (rangeActive) {
    if (filters.startDate) params.start_date = filters.startDate;
    if (filters.endDate) params.end_date = filters.endDate;
  }
  return params;
}

function buildPeriodPayload(
  filters: GstFilters
): Partial<Record<"returnPeriod" | "start_date" | "end_date", string>> {
  const payload: Partial<Record<"returnPeriod" | "start_date" | "end_date", string>> = {};
  if (filters.filterMode === "period") {
    if (filters.returnPeriod) payload.returnPeriod = filters.returnPeriod;
    return payload;
  }
  if (filters.startDate) payload.start_date = filters.startDate;
  if (filters.endDate) payload.end_date = filters.endDate;
  return payload;
}

function Section({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0 bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-100 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          {subtitle ? <p className="text-xs text-slate-500 mt-0.5">{subtitle}</p> : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className="min-w-0 p-4">{children}</div>
    </div>
  );
}

function HelpTooltip({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <span className="relative inline-flex group">
      <button
        type="button"
        className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-xs font-semibold text-slate-500 shadow-sm transition hover:border-slate-300 hover:text-slate-800"
        aria-label={title}
      >
        ?
      </button>
      <span className="pointer-events-none absolute right-0 top-9 z-50 hidden w-80 rounded-xl border border-slate-200 bg-white p-3 text-left text-xs leading-5 text-slate-600 shadow-xl group-hover:block">
        <span className="mb-1 block font-semibold text-slate-900">{title}</span>
        {children}
      </span>
    </span>
  );
}

function UntaggedTotalsBar({ totals, filtered }: { totals: UntaggedTotals; filtered: boolean }) {
  const metrics = [
    { label: "Rows", value: formatMetricNumber(totals.rows) },
    { label: "Taxable", value: formatMetricNumber(totals.taxable) },
    { label: "IGST", value: formatMetricNumber(totals.igst) },
    { label: "CGST", value: formatMetricNumber(totals.cgst) },
    { label: "SGST", value: formatMetricNumber(totals.sgst) },
    { label: "CESS", value: formatMetricNumber(totals.cess) },
    { label: "Tax", value: formatMetricNumber(totals.tax) },
    { label: "Total", value: formatMetricNumber(totals.total) },
  ];

  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {filtered ? "Filtered Totals" : "Totals"}
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
        {metrics.map((metric) => (
          <div key={metric.label} className="min-w-0">
            <div className="text-[10px] font-medium uppercase tracking-wide text-slate-400">{metric.label}</div>
            <div className="truncate text-right text-xs font-semibold text-slate-800" title={metric.value}>
              {metric.value}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function resolveB2cDetailMatchBy(row: TableRow): string {
  return formatGstPlaceOfSupplyLabel(row.pos_label ?? row.match_by ?? row.pos ?? row.place_of_supply ?? null);
}

function b2cDetailNumber(row: TableRow, key: string): number {
  return toNumber(row[key] ?? null) ?? 0;
}

function b2cDetailTaxTotal(row: TableRow, prefix: "gstr1" | "books"): number {
  return (
    b2cDetailNumber(row, `${prefix}_igst`) +
    b2cDetailNumber(row, `${prefix}_cgst`) +
    b2cDetailNumber(row, `${prefix}_sgst`) +
    b2cDetailNumber(row, `${prefix}_cess`)
  );
}

function b2cDetailTaxDiff(row: TableRow): number {
  return (
    b2cDetailNumber(row, "diff_igst") +
    b2cDetailNumber(row, "diff_cgst") +
    b2cDetailNumber(row, "diff_sgst") +
    b2cDetailNumber(row, "diff_cess")
  );
}

function parseB2cTransactionRows(row: TableRow, key: "gstr1_transactions" | "books_transactions"): TableRow[] {
  const parsed = parseJsonCell(row[key]);
  if (!Array.isArray(parsed)) return [];
  return toTableRows(parsed).map((transaction) => ({
    ...transaction,
    match_by: normalizeCell(
      formatGstPlaceOfSupplyLabel(transaction.match_by ?? transaction.place_of_supply ?? transaction.pos ?? null)
    ),
  }));
}

function uniqueB2cTransactionIds(rows: TableRow[]): number[] {
  return Array.from(
    new Set(
      rows
        .map((row) => toNumber(row.id))
        .filter((id): id is number => id !== null)
    )
  );
}

function b2cDetailSelectionKey(row: TableRow): string {
  return [
    toText(row.pos ?? "", ""),
    toText(row.pos_label ?? "", ""),
    toText(row.match_by ?? "", ""),
    resolveB2cDetailMatchBy(row),
  ].join("|");
}

function canTagB2cDetailRow(row: TableRow): boolean {
  return b2cDetailNumber(row, "gstr1_count") > 0 && b2cDetailNumber(row, "books_count") > 0;
}

function parseB2cTaggedPairs(row: TableRow): JsonRecord[] {
  const parsed = parseJsonCell(row.tagged_pairs);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((item): item is JsonRecord => isRecord(item));
}

function taggedPairSide(pair: JsonRecord, key: "gstr1" | "books"): JsonRecord {
  const side = pair[key];
  return isRecord(side) ? side : {};
}

function B2cDetailedRowsTable({
  rows,
  loading,
  onView,
  onTag,
  onBulkTag,
  tagging = false,
}: {
  rows: TableRow[];
  loading: boolean;
  onView: (row: TableRow) => void;
  onTag?: (row: TableRow) => Promise<void> | void;
  onBulkTag?: (rows: TableRow[]) => Promise<void> | void;
  tagging?: boolean;
}) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const totalPages = totalPagesFor(rows.length, pageSize);
  const safePage = Math.min(page, totalPages);
  const selectionEnabled = Boolean(onBulkTag);

  useEffect(() => {
    if (safePage !== page) setPage(safePage);
  }, [page, safePage]);

  const visibleRows = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [pageSize, rows, safePage]);

  const taggableRows = useMemo(() => rows.filter(canTagB2cDetailRow), [rows]);
  const taggableKeys = useMemo(() => new Set(taggableRows.map(b2cDetailSelectionKey)), [taggableRows]);
  const selectedKeySet = useMemo(() => new Set(selectedKeys), [selectedKeys]);
  const selectedRows = useMemo(
    () => taggableRows.filter((row) => selectedKeySet.has(b2cDetailSelectionKey(row))),
    [selectedKeySet, taggableRows]
  );
  const visibleTaggableKeys = useMemo(
    () => visibleRows.filter(canTagB2cDetailRow).map(b2cDetailSelectionKey),
    [visibleRows]
  );
  const allVisibleSelected =
    visibleTaggableKeys.length > 0 && visibleTaggableKeys.every((key) => selectedKeySet.has(key));
  const allRowsSelected = taggableRows.length > 0 && taggableRows.every((row) => selectedKeySet.has(b2cDetailSelectionKey(row)));

  useEffect(() => {
    setSelectedKeys((current) => current.filter((key) => taggableKeys.has(key)));
  }, [taggableKeys]);

  const toggleRowSelection = (row: TableRow) => {
    const key = b2cDetailSelectionKey(row);
    setSelectedKeys((current) => (current.includes(key) ? current.filter((existing) => existing !== key) : [...current, key]));
  };

  const toggleVisibleSelection = () => {
    if (visibleTaggableKeys.length === 0) return;
    setSelectedKeys((current) => {
      if (visibleTaggableKeys.every((key) => current.includes(key))) {
        return current.filter((key) => !visibleTaggableKeys.includes(key));
      }
      return Array.from(new Set([...current, ...visibleTaggableKeys]));
    });
  };

  const toggleAllSelection = () => {
    if (taggableRows.length === 0) return;
    setSelectedKeys(allRowsSelected ? [] : Array.from(taggableKeys));
  };

  const runBulkTag = async () => {
    if (!onBulkTag || selectedRows.length === 0) return;
    await onBulkTag(selectedRows);
    setSelectedKeys([]);
  };

  if (rows.length === 0) {
    return <p className="text-sm text-slate-500">{loading ? "Loading B2C detailed rows..." : "No B2C detailed rows found."}</p>;
  }

  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      {selectionEnabled ? (
        <div className="flex flex-col gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="text-xs text-slate-600">
            {formatMetricNumber(selectedRows.length)} selected of {formatMetricNumber(taggableRows.length)} taggable row(s)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={toggleVisibleSelection}
              disabled={visibleTaggableKeys.length === 0 || loading || tagging}
              className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {allVisibleSelected ? "Unselect Page" : "Select Page"}
            </button>
            <button
              type="button"
              onClick={toggleAllSelection}
              disabled={taggableRows.length === 0 || loading || tagging}
              className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {allRowsSelected ? "Unselect All" : "Select All"}
            </button>
            <button
              type="button"
              onClick={() => setSelectedKeys([])}
              disabled={selectedRows.length === 0 || loading || tagging}
              className="h-7 px-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => void runBulkTag()}
              disabled={selectedRows.length === 0 || loading || tagging}
              className="h-7 px-2 rounded-lg bg-primary-600 text-xs font-medium text-white hover:bg-primary-700 disabled:opacity-60"
            >
              {tagging ? "Tagging..." : `Tag Selected (${formatMetricNumber(selectedRows.length)})`}
            </button>
          </div>
        </div>
      ) : null}
      <div className="overflow-auto">
        <table className="min-w-full text-xs whitespace-nowrap">
          <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
            <tr>
              {selectionEnabled ? (
                <th className="px-2 py-2 text-left w-8">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    disabled={visibleTaggableKeys.length === 0 || loading || tagging}
                    onChange={toggleVisibleSelection}
                    className="h-3.5 w-3.5 rounded border-slate-300"
                    aria-label="Select visible B2C rows"
                  />
                </th>
              ) : null}
              <th className="px-3 py-2 text-left font-semibold">Match By</th>
              <th className="px-3 py-2 text-right font-semibold">GST Rows</th>
              <th className="px-3 py-2 text-right font-semibold">Books Rows</th>
              <th className="px-3 py-2 text-right font-semibold">GSTR Taxable</th>
              <th className="px-3 py-2 text-right font-semibold">Books Taxable</th>
              <th className="px-3 py-2 text-right font-semibold">Diff Taxable</th>
              <th className="px-3 py-2 text-right font-semibold">GSTR Tax</th>
              <th className="px-3 py-2 text-right font-semibold">Books Tax</th>
              <th className="px-3 py-2 text-right font-semibold">Diff IGST</th>
              <th className="px-3 py-2 text-right font-semibold">Diff CGST</th>
              <th className="px-3 py-2 text-right font-semibold">Diff SGST</th>
              <th className="px-3 py-2 text-right font-semibold">Diff CESS</th>
              <th className="px-3 py-2 text-right font-semibold">Diff Tax</th>
              <th className="px-3 py-2 text-right font-semibold">Diff Total</th>
              <th className="px-3 py-2 text-left font-semibold">Status</th>
              <th className="px-3 py-2 text-left font-semibold">Details</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row, index) => {
              const matchBy = resolveB2cDetailMatchBy(row);
              const status = String(row.status ?? "").toLowerCase();
              const isMatched = status === "matched";
              const canTag = canTagB2cDetailRow(row);
              const selected = selectedKeySet.has(b2cDetailSelectionKey(row));
              return (
                <tr
                  key={`${matchBy}-${index}`}
                  onClick={() => onView(row)}
                  className="border-t border-slate-100 cursor-pointer hover:bg-slate-50"
                >
                  {selectionEnabled ? (
                    <td className="px-2 py-2 align-top">
                      <input
                        type="checkbox"
                        checked={selected}
                        disabled={!canTag || loading || tagging}
                        onClick={(event) => event.stopPropagation()}
                        onChange={() => toggleRowSelection(row)}
                        className="h-3.5 w-3.5 rounded border-slate-300"
                        aria-label={`Select ${matchBy}`}
                      />
                    </td>
                  ) : null}
                  <td className="px-3 py-2 align-top text-slate-800 font-medium" title={matchBy}>
                    {matchBy}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "gstr1_count"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "books_count"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "gstr1_taxable"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "books_taxable"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "diff_taxable"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailTaxTotal(row, "gstr1"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailTaxTotal(row, "books"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "diff_igst"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "diff_cgst"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "diff_sgst"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "diff_cess"))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailTaxDiff(row))}
                  </td>
                  <td className="px-3 py-2 align-top text-right text-slate-700">
                    {formatMetricNumber(b2cDetailNumber(row, "diff_total"))}
                  </td>
                  <td className="px-3 py-2 align-top">
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        isMatched ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                      }`}
                    >
                      {isMatched ? "Matched" : "Variance"}
                    </span>
                  </td>
                  <td className="px-3 py-2 align-top">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          onView(row);
                        }}
                        className="h-7 px-2 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-white"
                      >
                        View
                      </button>
                      {onTag ? (
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            onTag(row);
                          }}
                          disabled={!canTag || loading || tagging}
                          className="h-7 px-2 rounded-lg border border-primary-200 text-xs text-primary-700 hover:bg-primary-50 disabled:opacity-50"
                        >
                          {tagging ? "Tagging..." : "Tag"}
                        </button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <TablePagination
        page={safePage}
        pageSize={pageSize}
        totalRows={rows.length}
        hideWhenSinglePage
        onPageChange={setPage}
        onPageSizeChange={(nextPageSize) => {
          setPageSize(nextPageSize);
          setPage(1);
        }}
      />
    </div>
  );
}

function B2cTransactionsDialog({
  row,
  onClose,
  onUntagB2cTag,
}: {
  row: TableRow;
  onClose: () => void;
  onUntagB2cTag?: (tagId: number) => Promise<void> | void;
}) {
  const matchBy = resolveB2cDetailMatchBy(row);
  const gstrRows = useMemo(() => parseB2cTransactionRows(row, "gstr1_transactions"), [row]);
  const booksRows = useMemo(() => parseB2cTransactionRows(row, "books_transactions"), [row]);
  const taggedPairs = useMemo(() => parseB2cTaggedPairs(row), [row]);
  const [untaggingId, setUntaggingId] = useState<number | null>(null);

  const untagB2cPair = async (tagId: number) => {
    if (!onUntagB2cTag) return;
    if (typeof window !== "undefined" && !window.confirm("Remove this B2C tag?")) return;
    setUntaggingId(tagId);
    try {
      await onUntagB2cTag(tagId);
    } finally {
      setUntaggingId(null);
    }
  };

  const modal = (
    <div
      className="fixed inset-0 bg-slate-900/45 flex items-center justify-center p-4"
      style={{ zIndex: 2147483647 }}
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-6xl max-h-[90vh] overflow-hidden rounded-2xl bg-white shadow-2xl border border-slate-200 flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900">B2C Transactions</h3>
            <p className="mt-0.5 text-xs text-slate-500">Match By: {matchBy}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
        <div className="p-4 overflow-auto space-y-4">
          {taggedPairs.length > 0 ? (
            <div className="space-y-2">
              <div>
                <h4 className="text-xs font-semibold text-slate-800">Tagged Pairs</h4>
                <p className="text-xs text-slate-500">{formatMetricNumber(taggedPairs.length)} confirmed tag(s)</p>
              </div>
              <div className="border border-slate-200 rounded-lg overflow-auto">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Tag ID</th>
                      <th className="px-3 py-2 text-left font-semibold">Match By</th>
                      <th className="px-3 py-2 text-left font-semibold">GSTR Invoice</th>
                      <th className="px-3 py-2 text-left font-semibold">Books Invoice</th>
                      <th className="px-3 py-2 text-right font-semibold">GSTR Taxable</th>
                      <th className="px-3 py-2 text-right font-semibold">Books Taxable</th>
                      <th className="px-3 py-2 text-right font-semibold">GSTR Tax</th>
                      <th className="px-3 py-2 text-right font-semibold">Books Tax</th>
                      <th className="px-3 py-2 text-left font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {taggedPairs.map((pair, index) => {
                      const tagId = toNumber(pair.tag_id) ?? null;
                      const gstr1 = taggedPairSide(pair, "gstr1");
                      const books = taggedPairSide(pair, "books");
                      const gstrTax =
                        (toNumber(gstr1.igst) ?? 0) +
                        (toNumber(gstr1.cgst) ?? 0) +
                        (toNumber(gstr1.sgst) ?? 0) +
                        (toNumber(gstr1.cess) ?? 0);
                      const booksTax =
                        (toNumber(books.igst) ?? 0) +
                        (toNumber(books.cgst) ?? 0) +
                        (toNumber(books.sgst) ?? 0) +
                        (toNumber(books.cess) ?? 0);
                      return (
                        <tr key={`${tagId ?? "tag"}-${index}`} className="border-t border-slate-100">
                          <td className="px-3 py-2 align-top text-slate-700">{tagId ?? "-"}</td>
                          <td className="px-3 py-2 align-top text-slate-700">
                            {formatGstPlaceOfSupplyLabel(pair.match_by ?? gstr1.place_of_supply ?? books.place_of_supply ?? null)}
                          </td>
                          <td className="px-3 py-2 align-top text-slate-700 font-mono">
                            {toText(gstr1.invoice_number, "-")}
                          </td>
                          <td className="px-3 py-2 align-top text-slate-700 font-mono">
                            {toText(books.invoice_number, "-")}
                          </td>
                          <td className="px-3 py-2 align-top text-right text-slate-700">
                            {formatMetricNumber(toNumber(gstr1.taxable_value) ?? 0)}
                          </td>
                          <td className="px-3 py-2 align-top text-right text-slate-700">
                            {formatMetricNumber(toNumber(books.taxable_value) ?? 0)}
                          </td>
                          <td className="px-3 py-2 align-top text-right text-slate-700">
                            {formatMetricNumber(gstrTax)}
                          </td>
                          <td className="px-3 py-2 align-top text-right text-slate-700">
                            {formatMetricNumber(booksTax)}
                          </td>
                          <td className="px-3 py-2 align-top">
                            {tagId !== null && onUntagB2cTag ? (
                              <button
                                type="button"
                                onClick={() => void untagB2cPair(tagId)}
                                disabled={untaggingId === tagId}
                                className="h-7 px-2 rounded-lg border border-red-200 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
                              >
                                {untaggingId === tagId ? "Removing..." : "Untag"}
                              </button>
                            ) : (
                              <span className="text-slate-400">-</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
          <div className="space-y-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-800">GSTR-1 Transactions</h4>
              <p className="text-xs text-slate-500">{formatMetricNumber(gstrRows.length)} row(s)</p>
            </div>
            <DataTable
              rows={gstrRows}
              emptyMessage="No GSTR-1 transactions found for this place of supply."
              maxColumns={16}
              rowClassName={gstCreditNoteRowClassName}
              cellClassName={gstCreditNoteCellClassName}
            />
          </div>
          <div className="space-y-2">
            <div>
              <h4 className="text-xs font-semibold text-slate-800">Books Sales Transactions</h4>
              <p className="text-xs text-slate-500">{formatMetricNumber(booksRows.length)} row(s)</p>
            </div>
            <DataTable
              rows={booksRows}
              emptyMessage="No Books Sales transactions found for this place of supply."
              maxColumns={16}
              rowClassName={gstCreditNoteRowClassName}
              cellClassName={gstCreditNoteCellClassName}
            />
          </div>
        </div>
      </div>
    </div>
  );
  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

function Header({
  title,
  subtitle,
  context: _context,
  contextLoading,
  contextError,
  onRefreshContext,
  actions,
  children,
}: {
  title: string;
  subtitle: string;
  context: GstContext | null;
  contextLoading: boolean;
  contextError: string;
  onRefreshContext: () => Promise<void>;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">{title}</h1>
          <p className="text-sm text-slate-600 mt-1">{subtitle}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
          {actions}
          <button
            onClick={() => void onRefreshContext()}
            disabled={contextLoading}
            className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {contextLoading ? "Refreshing..." : "Refresh Context"}
          </button>
        </div>
      </div>
      {contextError ? <ErrorMessage message={contextError} /> : null}
      {children}
    </div>
  );
}

function ContextTag({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 px-3 py-2">
      <p className="text-[11px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-medium text-slate-800 mt-0.5">{value}</p>
    </div>
  );
}

function ErrorMessage({ message }: { message: string }) {
  if (!message) return null;
  return <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{message}</div>;
}

function FilterPanel({
  filters,
  financialYears,
  showFinancialYear = true,
  showRange = true,
  showPeriod = true,
  onRefresh,
  refreshing,
}: {
  filters: GstFilters;
  financialYears: GstFinancialYear[];
  showFinancialYear?: boolean;
  showRange?: boolean;
  showPeriod?: boolean;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const navigate = useNavigate();
  const modeSwitchVisible = showPeriod && showRange;
  const activeMode: GstFilterMode = modeSwitchVisible
    ? filters.filterMode
    : showRange && !showPeriod
      ? "range"
      : "period";
  const rangeActive = activeMode === "range";
  const modeLabel = rangeActive ? "Date Range Mode" : "Return Period Mode";
  const modeClassName = rangeActive
    ? "bg-emerald-50 text-emerald-700 border-emerald-200"
    : "bg-indigo-50 text-indigo-700 border-indigo-200";
  const switchHint = rangeActive
    ? "Date range filter is active. Return period is cleared."
    : "Return period filter is active. Date range is cleared.";

  return (
    <div className="w-full space-y-2">
      {modeSwitchVisible ? (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => filters.setFilterMode("period")}
            className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
              activeMode === "period"
                ? "bg-indigo-600 text-white border-indigo-600"
                : "border-slate-200 text-slate-700 hover:bg-slate-50"
            }`}
          >
            Return Period
          </button>
          <button
            type="button"
            onClick={() => filters.setFilterMode("range")}
            className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
              activeMode === "range"
                ? "bg-emerald-600 text-white border-emerald-600"
                : "border-slate-200 text-slate-700 hover:bg-slate-50"
            }`}
          >
            Date Range
          </button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-end gap-2">
        {showFinancialYear ? (
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Financial Year</label>
            <div className="flex items-center gap-2">
              <select
                value={filters.financialYearId}
                onChange={(event) => filters.setFinancialYearId(event.target.value)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]"
              >
                <option value="">Select FY</option>
                {financialYears.map((year) => (
                  <option key={year.id} value={year.id}>
                    {year.name}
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
        ) : null}
        {showPeriod ? (
          <div>
            <div className="mb-1 flex items-center gap-1.5">
              <label className="block text-[11px] font-medium text-slate-500">Return Period</label>
              {!rangeActive && filters.financialYearId ? (
                <HelpTooltip title="Return Period">
                  Leave as "Select Period" to view full FY data.
                </HelpTooltip>
              ) : null}
            </div>
            <select
              value={filters.returnPeriod}
              onChange={(event) => filters.setReturnPeriod(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px]"
              disabled={!filters.financialYearId || filters.returnPeriodOptions.length === 0 || rangeActive}
            >
              <option value="">{filters.financialYearId ? "Select Period" : "Select FY first"}</option>
              {filters.returnPeriodOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {showRange ? (
          <>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">Start Date</label>
              <input
                type="date"
                value={filters.startDate}
                onChange={(event) => filters.setStartDate(event.target.value)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                disabled={!rangeActive}
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-500 mb-1">End Date</label>
              <input
                type="date"
                value={filters.endDate}
                onChange={(event) => filters.setEndDate(event.target.value)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                disabled={!rangeActive}
              />
            </div>
          </>
        ) : null}
        <button
          onClick={onRefresh}
          disabled={refreshing}
          className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
        >
          {refreshing ? "Refreshing..." : "Refresh Data"}
        </button>
      </div>

      {modeSwitchVisible ? (
        <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
          <span className={`inline-flex items-center h-6 px-2 rounded-full border font-medium ${modeClassName}`}>
            {modeLabel}
          </span>
          <span>{switchHint}</span>
        </div>
      ) : null}
    </div>
  );
}

function MetricGrid({ metrics }: { metrics: Metric[] }) {
  if (metrics.length === 0) return <p className="text-sm text-slate-500">No summary metrics available.</p>;
  return (
    <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {metrics.map((metric) => (
        <div key={metric.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
          <p className="text-[11px] uppercase tracking-wide text-slate-500">{metric.label}</p>
          <p className="text-sm font-semibold text-slate-900 mt-1">{metric.value}</p>
        </div>
      ))}
    </div>
  );
}

function useListState() {
  const [state, setState] = useState<ListState>({ loading: false, error: "" });
  const start = useCallback(() => {
    setState((previous) => {
      if (previous.loading && !previous.error) return previous;
      return { loading: true, error: "" };
    });
  }, []);

  const fail = useCallback((error: string) => {
    setState({ loading: false, error });
  }, []);

  const done = useCallback(() => {
    setState((previous) => {
      if (!previous.loading && !previous.error) return previous;
      return { loading: false, error: "" };
    });
  }, []);

  const stableRef = useRef<{
    state: ListState;
    start: () => void;
    fail: (error: string) => void;
    done: () => void;
  }>({
    state,
    start,
    fail,
    done,
  });

  stableRef.current.state = state;
  return stableRef.current;
}

function DatasetPage({
  title,
  subtitle,
  endpoint,
  onDeletePeriod,
}: {
  title: string;
  subtitle: string;
  endpoint: string;
  onDeletePeriod?: (clientId: number, returnPeriod: string, filters: GstFilters) => Promise<void>;
}) {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [actionMessage, setActionMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setActionMessage("");
    try {
      const response = await api.get(`/compliance/gst/${endpoint}/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      const recordsRaw = getAtPath(payload, ["records"]);
      const summaryRaw = getAtPath(payload, ["summary"]);
      const totalRaw = getAtPath(payload, ["total"]);
      setRows(toTableRows(recordsRaw));
      setSummary(summaryRaw ?? null);
      setTotal(toInteger(totalRaw));
      list.done();
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      list.fail(toErrorMessage(error, `Failed to load ${title} data.`));
    }
  }, [context?.clientId, endpoint, filters, list, title]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = useMemo(() => inferMetrics(summary), [summary]);

  const handleDelete = async () => {
    if (!context?.clientId || !filters.returnPeriod || !onDeletePeriod) return;
    if (!window.confirm(`Delete period ${filters.returnPeriod} data from ${title}?`)) return;
    try {
      await onDeletePeriod(context.clientId, filters.returnPeriod, filters);
      setActionMessage(`Deleted data for period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setActionMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={title}
        subtitle={subtitle}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {actionMessage ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700">
          {actionMessage}
        </div>
      ) : null}

      <Section
        title={`${title} Summary`}
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Summary from sidecar API"}
        actions={
          onDeletePeriod ? (
            <button
              onClick={() => void handleDelete()}
              disabled={!filters.returnPeriod || list.state.loading}
              className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
            >
              Delete Selected Period
            </button>
          ) : null
        }
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title={`${title} Records`} subtitle="Live rows returned by sidecar API">
        <DataTable
          rows={rows}
          emptyMessage={list.state.loading ? "Loading records..." : "No records found for selected filters."}
          rowClassName={gstCreditNoteRowClassName}
          cellClassName={gstCreditNoteCellClassName}
        />
      </Section>
    </div>
  );
}

export function GstDashboardPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [dashboardView, setDashboardView] = useState<"client" | "overall">("client");
  const [dashboard, setDashboard] = useState<JsonRecord | null>(null);
  const [overallClients, setOverallClients] = useState<TableRow[]>([]);
  const [complianceRows, setComplianceRows] = useState<JsonRecord[]>([]);
  const [complianceListRows, setComplianceListRows] = useState<TableRow[]>([]);
  const [filingSummaryRows, setFilingSummaryRows] = useState<TableRow[]>([]);
  const [filingBusy, setFilingBusy] = useState(false);
  const [filingMessage, setFilingMessage] = useState("");
  const [filingError, setFilingError] = useState("");
  const inFlightRef = useRef(false);
  const lastLoadAtRef = useRef(0);
  const lastQueryKeyRef = useRef("");

  const load = useCallback(async (force = false) => {
    if (!context?.clientId || !filters.financialYearId) return;
    const queryKey = JSON.stringify({
      clientId: context.clientId,
      workspaceId: context.workspaceId || null,
      financialYearId: filters.financialYearId,
      returnPeriod: filters.returnPeriod || "",
      startDate: filters.startDate || "",
      endDate: filters.endDate || "",
    });
    const now = Date.now();
    if (!force) {
      if (inFlightRef.current) return;
      // Guard only duplicate requests for the exact same query within a short window.
      if (queryKey === lastQueryKeyRef.current && now - lastLoadAtRef.current < 5000) return;
    }

    inFlightRef.current = true;
    lastLoadAtRef.current = now;
    lastQueryKeyRef.current = queryKey;
    list.start();
    try {
      const sharedParams = buildParams(filters, { withPeriod: true, withRange: true });
      const dashboardReq = api.get(`/compliance/gst/reports/dashboard/${context.clientId}`, {
        params: sharedParams,
      });
      const complianceReq = api.get(`/compliance/gst/reports/compliance/${context.clientId}`, {
        params: sharedParams,
      });
      const filingSummaryReq = api
        .get(`/compliance/gst/reports/filing-summary/${context.clientId}`, {
          params: sharedParams,
        })
        .catch(() => ({ data: null }));
      const overallReq = context.workspaceId
        ? api.get(`/compliance/gst/reports/dashboard-overall/${context.workspaceId}`)
        : Promise.resolve({ data: null });

      const [dashboardRes, overallRes, complianceRes, filingSummaryRes] = await Promise.all([
        dashboardReq,
        overallReq,
        complianceReq,
        filingSummaryReq,
      ]);
      const dashboardData = extractData(dashboardRes.data);
      const overallData = extractData(overallRes.data);
      const complianceData = extractData(complianceRes.data);
      const filingSummaryData = extractData(filingSummaryRes.data);
      const complianceStatus = toRecordArray(getAtPath(complianceData, ["complianceStatus"]));
      const filingSummaryList = toRecordArray(getAtPath(filingSummaryData, ["rows"]));
      complianceStatus.sort((left, right) => {
        const leftPeriod = parseReturnPeriodValue(toText(left.returnPeriod ?? left.month ?? "", ""));
        const rightPeriod = parseReturnPeriodValue(toText(right.returnPeriod ?? right.month ?? "", ""));
        if (leftPeriod < 0 && rightPeriod < 0) return 0;
        if (leftPeriod < 0) return 1;
        if (rightPeriod < 0) return -1;
        return leftPeriod - rightPeriod;
      });
      filingSummaryList.sort((left, right) => {
        const leftPeriod = parseReturnPeriodValue(toText(left.returnPeriod ?? left.month ?? "", ""));
        const rightPeriod = parseReturnPeriodValue(toText(right.returnPeriod ?? right.month ?? "", ""));
        if (leftPeriod < 0 && rightPeriod < 0) return 0;
        if (leftPeriod < 0) return 1;
        if (rightPeriod < 0) return -1;
        return leftPeriod - rightPeriod;
      });

      const normalizedFilingRows = filingSummaryList.map((row) => {
        const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
        const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
        return {
          month: normalizeCell(row.month ?? formatPeriodLabel(row.returnPeriod ?? null)),
          return_period: normalizeCell(row.returnPeriod ?? "-"),
          gstr1_status: normalizeCell(gstr1.status ?? gstr1.filingStatus ?? "-"),
          gstr1_filed_date: normalizeCell(formatDateLabel(gstr1.filedDate)),
          gstr1_due_date: normalizeCell(formatDateLabel(gstr1.dueDate)),
          gstr1_arn: normalizeCell(gstr1.arn ?? "-"),
          gstr1_source: normalizeCell(gstr1.source ?? "-"),
          gstr3b_status: normalizeCell(gstr3b.status ?? gstr3b.filingStatus ?? "-"),
          gstr3b_filed_date: normalizeCell(formatDateLabel(gstr3b.filedDate)),
          gstr3b_due_date: normalizeCell(formatDateLabel(gstr3b.dueDate)),
          gstr3b_arn: normalizeCell(gstr3b.arn ?? "-"),
          gstr3b_source: normalizeCell(gstr3b.source ?? "-"),
        } satisfies TableRow;
      });

      setDashboard(isRecord(dashboardData) ? dashboardData : null);
      setOverallClients(toTableRows(getAtPath(overallData, ["clients"])));
      setComplianceRows(complianceStatus);
      setComplianceListRows(toComplianceListRows(complianceStatus));
      setFilingSummaryRows(normalizedFilingRows);
      list.done();
    } catch (error: unknown) {
      setDashboard(null);
      setOverallClients([]);
      setComplianceRows([]);
      setComplianceListRows([]);
      setFilingSummaryRows([]);
      list.fail(toErrorMessage(error, "Failed to load GST dashboard."));
    } finally {
      inFlightRef.current = false;
    }
  }, [context?.clientId, context?.workspaceId, filters.endDate, filters.financialYearId, filters.returnPeriod, filters.startDate, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const fetchFilingSummaryFromPortal = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setFilingBusy(true);
    setFilingError("");
    setFilingMessage("");
    try {
      const payload: Record<string, unknown> = {
        financialYearId: Number(filters.financialYearId),
      };
      if (filters.filterMode === "period" && filters.returnPeriod) {
        payload.returnPeriod = filters.returnPeriod;
      }
      if (filters.filterMode === "range") {
        if (filters.startDate) payload.start_date = filters.startDate;
        if (filters.endDate) payload.end_date = filters.endDate;
      }
      const response = await api.post(`/compliance/gst/reports/filing-summary/${context.clientId}/fetch-portal`, payload);
      const payloadData = extractData(response.data);
      const responseMessage = toText((response.data as { message?: unknown } | null)?.message ?? "", "").trim();
      const mappedRows = toNumber(getAtPath(payloadData, ["mappedRows"])) ?? 0;
      const defaultsApplied = toNumber(getAtPath(payloadData, ["defaultsApplied"])) ?? 0;
      const message =
        responseMessage ||
        `Fetched filing summary from GST portal. Mapped ${formatMetricNumber(mappedRows)} rows, defaulted ${formatMetricNumber(defaultsApplied)} rows.`;
      setFilingMessage(message);
      await load(true);
    } catch (error: unknown) {
      setFilingError(toErrorMessage(error, "Failed to fetch filing summary from GST portal."));
    } finally {
      setFilingBusy(false);
    }
  }, [context?.clientId, filters.endDate, filters.filterMode, filters.financialYearId, filters.returnPeriod, filters.startDate, load]);

  const metrics = useMemo(() => inferMetrics(dashboard), [dashboard]);
  const ledgerSnapshotRows = useMemo(() => {
    const ledgers = isRecord(dashboard?.ledgers) ? dashboard.ledgers : {};
    return ["credit", "cash", "liability"]
      .map<TableRow | null>((ledgerKey) => {
        const ledgerData = isRecord(ledgers[ledgerKey]) ? ledgers[ledgerKey] : null;
        if (!ledgerData) return null;
        return {
          ledger: humanize(ledgerKey),
          records: normalizeCell(ledgerData.count ?? 0),
          movement_total: normalizeCell(ledgerData.movementTotal ?? 0),
          closing_total: normalizeCell(ledgerData.closingTotal ?? 0),
          frozen_records: normalizeCell(ledgerData.frozenCount ?? 0),
        } satisfies TableRow;
      })
      .filter((row): row is TableRow => row !== null);
  }, [dashboard]);
  const statusRowDefs = useMemo(
    () => [
      {
        key: "gstr1",
        label: "GSTR-1",
        getStatus: (row: JsonRecord) => {
          const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
          return normalizeComplianceStatus(gstr1.status, "Pending");
        },
      },
      {
        key: "gstr3b",
        label: "GSTR-3B",
        getStatus: (row: JsonRecord) => {
          const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
          return normalizeComplianceStatus(gstr3b.status, "Pending");
        },
      },
      {
        key: "gstr2b",
        label: "GSTR-2B",
        getStatus: (row: JsonRecord) => {
          const gstr2b = isRecord(row.gstr2b) ? row.gstr2b : {};
          return normalizeComplianceStatus(gstr2b.status, "Not Available");
        },
      },
      {
        key: "ims",
        label: "IMS",
        getStatus: (row: JsonRecord) => {
          const ims = isRecord(row.ims) ? row.ims : {};
          return normalizeComplianceStatus(ims.status, "Not Available");
        },
      },
      {
        key: "sales",
        label: "Sales (Books)",
        getStatus: (row: JsonRecord) => {
          const booksData = isRecord(row.booksData) ? row.booksData : {};
          const count = toNumber(booksData.salesCount);
          return count && count > 0 ? "Updated" : "Pending";
        },
      },
      {
        key: "purchases",
        label: "Purchases (Books)",
        getStatus: (row: JsonRecord) => {
          const booksData = isRecord(row.booksData) ? row.booksData : {};
          const count = toNumber(booksData.purchasesCount);
          return count && count > 0 ? "Updated" : "Pending";
        },
      },
    ],
    []
  );

  const dateRowDefs = useMemo(
    () => [
      {
        key: "gstr1",
        label: "GSTR-1",
        getFiledDate: (row: JsonRecord) => {
          const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
          return gstr1.filedDate;
        },
        getDueDate: (row: JsonRecord) => {
          const dueDate = isRecord(row.dueDate) ? row.dueDate : {};
          return dueDate.gstr1;
        },
        getArn: (row: JsonRecord) => {
          const gstr1 = isRecord(row.gstr1) ? row.gstr1 : {};
          return toText(gstr1.arn, "-") || "-";
        },
      },
      {
        key: "gstr3b",
        label: "GSTR-3B",
        getFiledDate: (row: JsonRecord) => {
          const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
          return gstr3b.filedDate;
        },
        getDueDate: (row: JsonRecord) => {
          const dueDate = isRecord(row.dueDate) ? row.dueDate : {};
          return dueDate.gstr3b;
        },
        getArn: (row: JsonRecord) => {
          const gstr3b = isRecord(row.gstr3b) ? row.gstr3b : {};
          return toText(gstr3b.arn, "-") || "-";
        },
      },
    ],
    []
  );

  const statusPillClass = (status: string) => {
    const normalized = status.toLowerCase();
    if (
      normalized === "filed" ||
      normalized === "available" ||
      normalized === "uploaded" ||
      normalized === "updated" ||
      normalized === "accepted" ||
      normalized === "deemed accepted"
    ) {
      return "bg-emerald-100 text-emerald-700 border-emerald-200";
    }
    if (normalized === "rejected" || normalized === "partially rejected") {
      return "bg-red-100 text-red-700 border-red-200";
    }
    if (normalized === "pending") {
      return "bg-amber-100 text-amber-700 border-amber-200";
    }
    return "bg-slate-100 text-slate-700 border-slate-200";
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Dashboard"
        subtitle="Compliance and reconciliation snapshot for selected entity."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showPeriod
          showRange={false}
          onRefresh={() => void load(true)}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}

      <Section title="Dashboard Views" subtitle="Client-level compliance and workspace-level analysis">
        <TabStrip
          tabs={[
            { key: "client", label: "Client Dashboard", count: complianceRows.length },
            { key: "overall", label: "Overall Analysis", count: overallClients.length },
          ]}
          activeKey={dashboardView}
          onChange={(key) => setDashboardView(key as "client" | "overall")}
        />
      </Section>

      {dashboardView === "client" ? (
        <div className="space-y-4">
          <Section title="Entity Dashboard Metrics" subtitle="Pulled from `/reports/dashboard/:clientId`">
            <MetricGrid metrics={metrics} />
          </Section>

          <Section title="Ledger Snapshot" subtitle="Credit, cash, and liability ledger snapshot for selected filters">
            <DataTable
              rows={ledgerSnapshotRows}
              emptyMessage={list.state.loading ? "Loading ledger snapshot..." : "No ledger snapshot available."}
            />
          </Section>

          <Section title="Compliance Status Matrix" subtitle="Monthly filing and books status overview">
            {complianceRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                      {complianceRows.map((row, index) => (
                        <th key={`${toText(row.returnPeriod ?? row.month ?? index, String(index))}`} className="px-3 py-2 text-center font-semibold">
                          {formatPeriodLabel(row.returnPeriod ?? row.month ?? null)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {statusRowDefs.map((def) => (
                      <tr key={def.key} className="border-t border-slate-100">
                        <td className="px-3 py-2 font-semibold text-slate-800">{def.label}</td>
                        {complianceRows.map((row, index) => {
                          const status = def.getStatus(row);
                          return (
                            <td key={`${def.key}-${index}`} className="px-3 py-2 text-center">
                              <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${statusPillClass(status)}`}>
                                {status}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {list.state.loading ? "Loading compliance status..." : "No compliance status data for selected financial year."}
              </p>
            )}
          </Section>

          <Section title="Filing Dates and ARN" subtitle="Period-wise filing dates, due dates, and ARN references">
            {complianceRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Particulars</th>
                      {complianceRows.map((row, index) => (
                        <th key={`${toText(row.returnPeriod ?? row.month ?? index, String(index))}`} className="px-3 py-2 text-center font-semibold">
                          {formatPeriodLabel(row.returnPeriod ?? row.month ?? null)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {dateRowDefs.map((def) => (
                      <tr key={def.key} className="border-t border-slate-100 align-top">
                        <td className="px-3 py-2 font-semibold text-slate-800">{def.label}</td>
                        {complianceRows.map((row, index) => (
                          <td key={`${def.key}-${index}`} className="px-3 py-2 text-center">
                            <div className="space-y-0.5">
                              <div>Filed: {formatDateLabel(def.getFiledDate(row))}</div>
                              <div>Due: {formatDateLabel(def.getDueDate(row))}</div>
                              <div title={def.getArn(row)}>ARN: {def.getArn(row)}</div>
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {list.state.loading ? "Loading filing data..." : "No filing date data for selected financial year."}
              </p>
            )}
          </Section>

          <Section
            title="Filing Summary Sync"
            subtitle="Primary update source only: GST portal fetch. Manual filing-summary edits are disabled."
            actions={
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void fetchFilingSummaryFromPortal()}
                  disabled={filingBusy || list.state.loading || !filters.financialYearId}
                  className="h-8 px-3 rounded-lg border border-emerald-200 text-emerald-700 text-xs font-medium hover:bg-emerald-50 disabled:opacity-50"
                >
                  {filingBusy ? "Fetching..." : "Fetch From GST Portal"}
                </button>
              </div>
            }
          >
            <MessageBanner message={filingError} type="error" />
            <MessageBanner message={filingMessage} type="success" />
            <p className="text-xs text-slate-500">
              Filing status, filed dates, and ARN are read-only in dashboard and refresh through the GST portal fetch action above.
            </p>
            <div className="mt-3">
              <DataTable
                rows={filingSummaryRows}
                emptyMessage={
                  list.state.loading
                    ? "Loading filing summary..."
                    : "No filing summary rows found for selected filters."
                }
              />
            </div>
          </Section>

          <Section title="Compliance List" subtitle="Detailed list with status, ARN, and filed dates">
            <DataTable
              rows={complianceListRows}
              emptyMessage={list.state.loading ? "Loading compliance list..." : "No compliance list rows available."}
            />
          </Section>
        </div>
      ) : null}

      {dashboardView === "overall" ? (
        <Section title="Workspace Client Coverage" subtitle="Pulled from `/reports/dashboard-overall/:workspaceId`">
          <DataTable
            rows={overallClients}
            emptyMessage={list.state.loading ? "Loading workspace dashboard..." : "No workspace-level data available."}
          />
        </Section>
      ) : null}
    </div>
  );
}

export function GstClientsPage() {
  return <CompaniesPage />;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[11px] font-medium text-slate-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

type ImportKind = "gstr1" | "gstr2b" | "gstr3b" | "einvoice" | "books_sales" | "books_purchases";

type Gstr2bDocType = {
  key: string;
  label: string;
  rejected?: boolean;
  docType?: string;
};

type BooksCategoryKey = "matched" | "conflict" | "missing_in_upload" | "new";
type BooksImportSource = "file" | "tally_connector";
type BooksReviewMode = "entries" | "transfers";
type BooksTransferStatus = "all" | "balanced" | "needs_review";

type BooksBatchSummary = {
  matched_count?: number;
  conflict_count?: number;
  missing_count?: number;
  new_count?: number;
  transfer_count?: number;
  transfer_balanced?: number;
  transfer_needs_review?: number;
  transfer_confirmed?: number;
  total_rows?: number;
  batch_code?: string;
  module?: "sales" | "purchases";
  status?: string;
  source_type?: string;
};

type BooksDryRunPreview = {
  willInsert?: number;
  willUpdate?: number;
  willIgnore?: number;
  willFlag?: number;
  totals?: {
    insert?: number;
    update?: number;
    ignore?: number;
  };
};

type BooksApplyResult = {
  inserted?: number;
  updated?: number;
  ignored?: number;
  flagged?: number;
};

const GSTN_LOGIN_URL = "https://services.gst.gov.in/services/login";

const GSTR2B_DOC_TYPES: Gstr2bDocType[] = [
  { key: "B2B", label: "B2B" },
  { key: "B2BA", label: "B2BA" },
  { key: "CDNR", label: "CDNR" },
  { key: "CDNRA", label: "CDNRA" },
  { key: "ECO", label: "ECO" },
  { key: "ECOA", label: "ECOA" },
  { key: "ISD", label: "ISD" },
  { key: "ISDA", label: "ISDA" },
  { key: "IMPG", label: "IMPG" },
  { key: "IMPGA", label: "IMPGA" },
  { key: "IMPGSEZ", label: "IMPGSEZ" },
  { key: "IMPGSEZA", label: "IMPGSEZA" },
  { key: "B2B-ITCR", label: "B2B-ITCR" },
  { key: "B2BA-ITCR", label: "B2BA-ITCR" },
  { key: "DNR", label: "DNR" },
  { key: "DNRA", label: "DNRA" },
  { key: "B2B_REJ", label: "B2B (Rejected)", rejected: true, docType: "B2B" },
  { key: "B2BA_REJ", label: "B2BA (Rejected)", rejected: true, docType: "B2BA" },
  { key: "CDNR_REJ", label: "CDNR (Rejected)", rejected: true, docType: "CDNR" },
  { key: "CDNRA_REJ", label: "CDNRA (Rejected)", rejected: true, docType: "CDNRA" },
  { key: "ECO_REJ", label: "ECO (Rejected)", rejected: true, docType: "ECO" },
  { key: "ECOA_REJ", label: "ECOA (Rejected)", rejected: true, docType: "ECOA" },
  { key: "ISD_REJ", label: "ISD (Rejected)", rejected: true, docType: "ISD" },
  { key: "ISDA_REJ", label: "ISDA (Rejected)", rejected: true, docType: "ISDA" },
];

const BOOKS_CATEGORIES: Array<{ key: BooksCategoryKey; label: string }> = [
  { key: "matched", label: "Matched" },
  { key: "conflict", label: "Conflict" },
  { key: "missing_in_upload", label: "Missing in Upload" },
  { key: "new", label: "New" },
];

const BOOKS_DECISION_OPTIONS: Record<BooksCategoryKey, Array<{ value: string; label: string }>> = {
  matched: [{ value: "pending", label: "No Action Needed" }],
  conflict: [
    { value: "pending", label: "Pending Review" },
    { value: "accept_uploaded", label: "Accept Uploaded" },
    { value: "keep_existing", label: "Keep Existing" },
    { value: "mark_duplicate", label: "Mark Duplicate" },
    { value: "hold", label: "Hold" },
  ],
  missing_in_upload: [
    { value: "pending", label: "Pending" },
    { value: "keep", label: "Keep As-Is" },
    { value: "mark_cancelled", label: "Mark Cancelled" },
    { value: "pending_verification", label: "Pending Verification" },
    { value: "flag_audit", label: "Flag Audit" },
  ],
  new: [
    { value: "import", label: "Import" },
    { value: "skip", label: "Skip" },
    { value: "hold", label: "Hold" },
  ],
};

const BOOKS_DEFAULT_DECISIONS: Record<BooksCategoryKey, string> = {
  matched: "pending",
  conflict: "pending",
  missing_in_upload: "keep",
  new: "import",
};
const BOOKS_BULK_CONFIRM_THRESHOLD = 500;
const BOOKS_IMPORT_REVIEW_PAGE_SIZE = 20;
const BOOKS_TRANSFER_TOLERANCE_OPTIONS = [
  { value: "0", label: "Exact zero" },
  { value: "0.01", label: "0.01" },
  { value: "1", label: "1.00" },
  { value: "10", label: "10.00" },
];
type BooksBatchResultStatus = "all" | "imported" | "updated" | "ignored" | "flagged" | "pending";

const BOOKS_BATCH_RESULT_TABS: Array<{ key: BooksBatchResultStatus; label: string }> = [
  { key: "all", label: "All" },
  { key: "imported", label: "Imported" },
  { key: "updated", label: "Updated" },
  { key: "ignored", label: "Ignored" },
  { key: "flagged", label: "Flagged" },
  { key: "pending", label: "Pending" },
];

const BOOKS_TRANSFER_TABS: Array<{ key: BooksTransferStatus; label: string }> = [
  { key: "all", label: "All Transfers" },
  { key: "balanced", label: "Balanced" },
  { key: "needs_review", label: "Needs Review" },
];

const BOOKS_TRANSFER_DECISION_OPTIONS: Array<{ value: string; label: string }> = [
  { value: "confirm_transfer", label: "Confirm as Transfer" },
  { value: "needs_review", label: "Needs Review" },
  { value: "not_transfer", label: "Not Transfer" },
];

function booksCategoryLabel(category: BooksCategoryKey, source: BooksImportSource): string {
  if (source === "tally_connector") {
    if (category === "conflict") return "Mismatch";
    if (category === "missing_in_upload") return "In Books, Not in Connector";
    if (category === "new") return "New in Connector";
  }
  return BOOKS_CATEGORIES.find((item) => item.key === category)?.label || humanize(category);
}

function booksDecisionOptions(
  category: BooksCategoryKey,
  source: BooksImportSource
): Array<{ value: string; label: string }> {
  const base = BOOKS_DECISION_OPTIONS[category] || [];
  if (source !== "tally_connector") return base;
  return base.map((option) => {
    if (category === "conflict" && option.value === "accept_uploaded") {
      return { ...option, label: "Replace Books with Connector" };
    }
    if (category === "conflict" && option.value === "keep_existing") {
      return { ...option, label: "Keep Books" };
    }
    if (category === "new" && option.value === "import") {
      return { ...option, label: "Import from Connector" };
    }
    if (category === "missing_in_upload" && option.value === "keep") {
      return { ...option, label: "Keep Books - Exclude from Connector Review" };
    }
    if (category === "missing_in_upload" && option.value === "flag_audit") {
      return { ...option, label: "Flag as Missing in Connector" };
    }
    return option;
  });
}

const BOOKS_SALES_REVIEW_COLUMNS = [
  "id",
  "row_number",
  "invoice_number",
  "invoice_date",
  "book_date",
  "customer_name",
  "customer_gstin",
  "place_of_supply",
  "reverse_charge",
  "applicable_tax_rate_pct",
  "invoice_type",
  "note_type",
  "ecommerce_gstin",
  "other_amount",
  "sales_ledger_name",
  "vch_type",
  "voucher_reference",
  "invoice_value",
  "taxable_value",
  "igst",
  "cgst",
  "sgst",
  "cess",
  "rate",
  "hsn_code",
  "description",
  "computed_return_period",
  "match_category",
  "match_confidence",
  "matched_existing_id",
  "variance_taxable",
  "variance_igst",
  "variance_cgst",
  "variance_sgst",
  "variance_total",
  "is_valid",
  "is_out_of_period",
  "is_duplicate_in_upload",
] as const;

const BOOKS_PURCHASE_REVIEW_COLUMNS = [
  "id",
  "row_number",
  "invoice_number",
  "invoice_date",
  "supplier_name",
  "supplier_gstin",
  "book_voucher_number",
  "book_voucher_date",
  "voucher_type",
  "ledger_name",
  "expense_category",
  "place_of_supply",
  "reverse_charge",
  "applicable_tax_rate_pct",
  "note_type",
  "other_amount",
  "boe_date",
  "boe_number",
  "invoice_value",
  "taxable_value",
  "igst",
  "cgst",
  "sgst",
  "cess",
  "rate",
  "hsn_code",
  "description",
  "itc_eligible",
  "computed_return_period",
  "match_category",
  "match_confidence",
  "matched_existing_id",
  "variance_taxable",
  "variance_igst",
  "variance_cgst",
  "variance_sgst",
  "variance_total",
  "is_valid",
  "is_out_of_period",
  "is_duplicate_in_upload",
] as const;

const BOOKS_MISSING_REVIEW_COLUMNS = [
  "id",
  "existing_record_id",
  "invoice_number",
  "invoice_date",
  "party_name",
  "party_gstin",
  "taxable_value",
  "igst",
  "cgst",
  "sgst",
  "invoice_value",
  "module",
  "final_status",
] as const;

const BOOKS_TRANSFER_REVIEW_COLUMNS = [
  "id",
  "row_number",
  "voucher_number",
  "voucher_date",
  "effective_date",
  "voucher_type",
  "reference_number",
  "party_name",
  "debit_total",
  "credit_total",
  "difference",
  "tolerance",
  "classification_status",
  "transfer_reason",
  "needs_ledger_mapping",
  "unknown_ledgers",
  "final_status",
] as const;

const BOOKS_REVIEW_COLUMN_LABELS: Record<string, string> = {
  id: "ID",
  row_number: "Row Number",
  decision: "Decision",
  decision_reason: "Reason",
  decision_by_name: "Updated By",
  decision_at: "Updated At",
  invoice_number: "Invoice Number",
  invoice_date: "Invoice Date",
  book_date: "Book Date",
  book_voucher_date: "Book Voucher Date",
  customer_name: "Customer Name",
  customer_gstin: "Customer GSTIN",
  supplier_name: "Supplier Name",
  supplier_gstin: "Supplier GSTIN",
  party_name: "Party Name",
  party_gstin: "Party GSTIN",
  voucher_number: "Voucher Number",
  voucher_date: "Voucher Date",
  reference_number: "Reference Number",
  debit_total: "Debit Total",
  credit_total: "Credit Total",
  difference: "Difference",
  tolerance: "Tolerance",
  classification_status: "Transfer Status",
  transfer_reason: "Transfer Reason",
  needs_ledger_mapping: "Ledger Map Needed",
  unknown_ledgers: "Unknown GST Ledgers",
  place_of_supply: "Place of Supply",
  reverse_charge: "Reverse Charge",
  applicable_tax_rate_pct: "Applicable Tax Rate %",
  invoice_type: "Invoice Type",
  note_type: "Note Type",
  ecommerce_gstin: "E-Commerce GSTIN",
  other_amount: "Other Amount",
  sales_ledger_name: "Sales Ledger",
  vch_type: "Voucher Type",
  voucher_type: "Voucher Type",
  voucher_reference: "Reference",
  book_voucher_number: "Reference",
  invoice_value: "Invoice Value",
  taxable_value: "Taxable Value",
  igst: "IGST",
  cgst: "CGST",
  sgst: "SGST",
  cess: "Cess",
  rate: "Rate",
  hsn_code: "HSN/SAC",
  description: "Description",
  computed_return_period: "Return Period",
  ledger_name: "Ledger",
  expense_category: "Expense Category",
  boe_date: "BOE Date",
  boe_number: "BOE Number",
  itc_eligible: "ITC Eligible",
  match_category: "Match Category",
  match_confidence: "Match Confidence",
  matched_existing_id: "Matched Books ID",
  existing_record_id: "Books ID",
  variance_taxable: "Variance Taxable",
  variance_igst: "Variance IGST",
  variance_cgst: "Variance CGST",
  variance_sgst: "Variance SGST",
  variance_total: "Variance Total",
  is_valid: "Valid",
  is_out_of_period: "Out of Period",
  is_duplicate_in_upload: "Duplicate in Upload",
  final_status: "Final Status",
  result_status: "Final Status",
  record_scope: "Record Scope",
  final_result_id: "Books Result ID",
  batch_code: "Batch",
  how_imported: "How Imported",
  source_type: "Source Type",
  source_label: "Source Details",
  tally_guid: "Tally GUID",
  effective_date: "Effective Date",
  narration: "Narration",
  amount: "Voucher Amount",
  is_cancelled: "Cancelled",
  is_optional: "Optional",
  irn: "IRN",
  irn_ack_number: "IRN Ack No",
  irn_ack_date: "IRN Ack Date",
  eway_bill_number: "E-Way Bill No",
  eway_bill_date: "E-Way Bill Date",
  eway_bill_valid_upto: "E-Way Valid Upto",
  eway_bill_status: "E-Way Status",
  eway_applicable: "E-Way Applicable",
  vehicle_number: "Vehicle Number",
  vehicle_type: "Vehicle Type",
  transport_mode: "Transport Mode",
  transporter_name: "Transporter",
  transporter_id: "Transporter ID",
  distance_km: "Distance (km)",
  bill_to_name: "Bill To Name",
  bill_to_address: "Bill To Address",
  bill_to_place: "Bill To Place",
  ship_to_name: "Ship To Name",
  ship_to_address: "Ship To Address",
  ship_to_place: "Ship To Place",
  entered_by: "Entered By",
  altered_by: "Altered By",
  dispatch_from: "Dispatch From",
  dispatch_from_name: "Dispatch From Name",
  dispatch_from_state: "Dispatch State",
  dispatch_from_pincode: "Dispatch PIN",
  dispatched_through: "Dispatched Through",
  dispatch_date: "Dispatch Date",
  dispatch_destination: "Destination",
  dispatch_doc_no: "Dispatch Doc No",
  carrier_name_agent: "Carrier / Agent",
  lr_rr_no: "LR / RR No",
  lr_rr_date: "LR / RR Date",
  part_b_mode: "Part-B Mode",
  part_b_doc_no: "Part-B Doc No",
  part_b_doc_date: "Part-B Doc Date",
  place_of_party: "Place of Party",
  mailing_name: "Mailing Name",
  address_type: "Address Type",
  country: "Country",
  gst_registration_type: "GST Registration Type",
  party_state: "Party State",
  party_pincode: "Party PIN",
  party_pan: "Party PAN",
  party_contact: "Party Contact",
  party_email: "Party Email",
};

function booksReviewColumnKeys(module: "sales" | "purchases", category: BooksCategoryKey, mode: BooksReviewMode = "entries"): string[] {
  if (mode === "transfers") return [...BOOKS_TRANSFER_REVIEW_COLUMNS];
  if (category === "missing_in_upload") return [...BOOKS_MISSING_REVIEW_COLUMNS];
  return module === "sales" ? [...BOOKS_SALES_REVIEW_COLUMNS] : [...BOOKS_PURCHASE_REVIEW_COLUMNS];
}

function booksBatchResultColumnKeys(module: "sales" | "purchases"): string[] {
  const shared = [
    "record_scope",
    "final_status",
    "row_number",
    "id",
    "invoice_number",
    "invoice_date",
    "voucher_number",
    "voucher_date",
    "voucher_type",
    "party_name",
    "party_gstin",
    "place_of_supply",
    "debit_total",
    "credit_total",
    "difference",
    "classification_status",
    "invoice_value",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "computed_return_period",
    "match_category",
    "decision",
    "decision_reason",
    "decision_by_name",
    "decision_at",
    "final_result_id",
    "how_imported",
    "source_label",
  ];
  if (module === "sales") {
    return [
      ...shared.slice(0, 6),
      "book_date",
      "customer_name",
      "customer_gstin",
      "party_name",
      "party_gstin",
      "place_of_supply",
      "invoice_type",
      "note_type",
      "vch_type",
      "voucher_reference",
      ...shared.slice(9),
    ];
  }
  return [
    ...shared.slice(0, 6),
      "book_voucher_date",
      "supplier_name",
      "supplier_gstin",
      "party_name",
      "party_gstin",
      "place_of_supply",
      "voucher_type",
    "note_type",
    "book_voucher_number",
    "expense_category",
    ...shared.slice(9),
  ];
}

function getBooksBatchSourceInfo(batch: TableRow | null): {
  sourceType: string;
  sourceLabel: string;
  howImported: string;
} {
  const details = parseJsonCell(batch?.error_details ?? null);
  const detailRecord = isRecord(details) ? details : {};
  const rawSourceType = toText(
    detailRecord.sourceType ?? detailRecord.source_type ?? batch?.source_type ?? null,
    ""
  ).trim();
  const stored = toText(batch?.stored_filename ?? null, "");
  const sourceType = rawSourceType || (stored.startsWith("tally_connector:") ? "tally_connector" : "file");
  const sourceLabel = toText(
    detailRecord.sourceLabel ?? detailRecord.source_label ?? batch?.source_label ?? batch?.original_filename ?? null,
    ""
  ).trim();
  return {
    sourceType,
    sourceLabel: sourceLabel || (sourceType === "tally_connector" ? "Tally Connector" : "Excel / CSV Upload"),
    howImported: sourceType === "tally_connector" ? "Tally Connector" : "Excel / CSV Upload",
  };
}

function getBooksBatchUpdatedBy(batch: TableRow): string {
  return formatCell(batch.user_name ?? batch.user_email ?? batch.user_id ?? null);
}

function getBooksBatchUpdatedAt(batch: TableRow): string {
  return formatDateTimeLabel(batch.completed_at ?? batch.applied_at ?? batch.reviewed_at ?? batch.staged_at ?? batch.created_at ?? null);
}

function formatDetailValue(value: unknown): string {
  if (Array.isArray(value)) return value.length ? `${formatMetricNumber(value.length)} row(s)` : "-";
  if (isRecord(value)) return Object.keys(value).length ? `${formatMetricNumber(Object.keys(value).length)} field(s)` : "-";
  return formatCell(normalizeCell(value));
}

function formatDetailFieldValue(key: string, value: unknown): string {
  if (/(^|_)(date|at)$/.test(key) || key.endsWith("_date") || key.endsWith("_at")) {
    const formatted = formatDateLabel(value);
    return formatted === "-" ? formatDetailValue(value) : formatted;
  }
  return formatDetailValue(value);
}

function firstRecord(value: unknown): JsonRecord | null {
  return isRecord(value) ? value : null;
}

function DetailSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-100 px-3 py-2">
        <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-600">{title}</h5>
      </div>
      <div className="p-3">{children}</div>
    </section>
  );
}

function DetailGrid({
  record,
  keys,
  includeEmpty = true,
}: {
  record: Record<string, unknown>;
  keys: string[];
  includeEmpty?: boolean;
}) {
  const items = keys
    .map((key) => ({ key, value: formatDetailFieldValue(key, record[key]) }))
    .filter((item) => includeEmpty || item.value !== "-");
  if (!items.length) {
    return <p className="text-xs text-slate-500">No details available.</p>;
  }
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {items.map((item) => (
        <div key={item.key} className="min-w-0 rounded border border-slate-100 bg-slate-50 px-2 py-1.5">
          <p className="text-[10px] font-medium uppercase tracking-wide text-slate-500">{booksColumnLabel(item.key)}</p>
          <p className="mt-0.5 truncate text-xs text-slate-900" title={item.value}>
            {item.value}
          </p>
        </div>
      ))}
    </div>
  );
}

function hasDetailValues(record: Record<string, unknown>, keys: string[]): boolean {
  return keys.some((key) => formatDetailFieldValue(key, record[key]) !== "-");
}

function isNonEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (isRecord(value)) return Object.keys(value).length > 0;
  return true;
}

function renderDetailSection(
  title: string,
  record: Record<string, unknown>,
  keys: string[],
  options: { includeEmpty?: boolean; className?: string } = {}
) {
  const uniqueKeys = Array.from(new Set(keys));
  if (!hasDetailValues(record, uniqueKeys)) return null;
  return (
    <DetailSection title={title}>
      <DetailGrid record={record} keys={uniqueKeys} includeEmpty={options.includeEmpty ?? false} />
    </DetailSection>
  );
}

function getMergedSourceDetails(sourceDetails: JsonRecord | undefined): JsonRecord {
  if (!sourceDetails) return {};
  const headerExtra = isRecord(sourceDetails.header_extra) ? sourceDetails.header_extra : {};
  const legacyExtra = isRecord(sourceDetails.extra) ? sourceDetails.extra : {};
  return {
    ...legacyExtra,
    ...headerExtra,
    ...sourceDetails,
  };
}

function getBillWiseRows(sourceDetails: JsonRecord | undefined): JsonRecord[] {
  if (!sourceDetails) return [];
  return toRecordArray(sourceDetails.ledger_lines).flatMap((line, lineIndex) => {
    const bills = toRecordArray(line.bill_allocations);
    return bills
      .filter((bill) => Object.values(bill).some(isNonEmptyValue))
      .map((bill, billIndex) => ({
        id: `${lineIndex + 1}-${billIndex + 1}`,
        ledger_name: line.ledger_name ?? null,
        type_of_ref: bill.type_of_ref ?? bill.typeOfRef ?? null,
        name: bill.name ?? bill.bill_name ?? bill.reference_name ?? null,
        credit_period: bill.credit_period ?? bill.creditPeriod ?? null,
        due_date: bill.due_date ?? bill.dueDate ?? null,
        amount: bill.amount ?? line.amount ?? null,
        dr_cr: bill.dr_cr ?? (bill.is_debit === true ? "Dr" : bill.is_debit === false ? "Cr" : line.dr_cr ?? null),
      }));
  });
}

function DetailArrayTable({
  rows,
  columns,
}: {
  rows: JsonRecord[];
  columns: Array<{ key: string; label: string }>;
}) {
  if (!rows.length) {
    return <p className="text-xs text-slate-500">No rows available.</p>;
  }
  return (
    <div className="overflow-auto rounded border border-slate-200">
      <table className="min-w-max text-left text-xs">
        <thead className="bg-slate-50">
          <tr>
            {columns.map((column) => (
              <th key={column.key} className="px-2 py-1.5 font-semibold text-slate-600">
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-slate-100">
              {columns.map((column) => {
                const value = formatDetailFieldValue(column.key, row[column.key]);
                return (
                  <td key={column.key} className="max-w-[260px] px-2 py-1.5 align-top">
                    <span className="block truncate" title={value}>
                      {value}
                    </span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function WarningList({ warnings }: { warnings: JsonRecord[] }) {
  if (!warnings.length) return <p className="text-xs text-slate-500">No warnings found.</p>;
  return (
    <div className="space-y-2">
      {warnings.map((warning, index) => {
        const field = formatDetailValue(warning.field);
        const message = formatDetailValue(warning.message || warning.issue || warning.why);
        const severity = formatDetailValue(warning.severity);
        return (
          <div key={index} className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            <div className="flex flex-wrap items-center gap-2">
              {field !== "-" ? <span className="font-semibold">{field}</span> : null}
              {severity !== "-" ? <span className="rounded bg-amber-100 px-1.5 py-0.5">{severity}</span> : null}
            </div>
            <p className="mt-1">{message}</p>
          </div>
        );
      })}
    </div>
  );
}

function BooksImportDetailDialog({
  module,
  row,
  detail,
  onClose,
}: {
  module: "sales" | "purchases";
  row: TableRow;
  detail: {
    warnings: unknown;
    differences: unknown;
    existingRecord: unknown;
  };
  onClose: () => void;
}) {
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  const warnings = toRecordArray(detail.warnings);
  const differences = toRecordArray(detail.differences);
  const existingRecord = firstRecord(detail.existingRecord);
  const connectorSourceDetails = warnings.find((warning) => String(warning.field ?? "") === "connector_source")?.details;
  const sourceDetails = (
    isRecord(connectorSourceDetails)
      ? connectorSourceDetails
      : warnings.map((warning) => warning.details).find((value) => isRecord(value))
  ) as JsonRecord | undefined;
  const sourceDetailRecord = getMergedSourceDetails(sourceDetails);
  const billWiseRows = getBillWiseRows(sourceDetails);
  const isTransferRow = String(row.match_category ?? row.record_scope ?? "") === "transfer";
  const summaryKeys =
    isTransferRow
      ? [
          "id",
          "row_number",
          "voucher_number",
          "voucher_date",
          "effective_date",
          "voucher_type",
          "reference_number",
          "party_name",
          "classification_status",
        ]
      : module === "sales"
      ? [
          "id",
          "row_number",
          "invoice_number",
          "invoice_date",
          "book_date",
          "customer_name",
          "customer_gstin",
          "place_of_supply",
          "invoice_type",
          "note_type",
          "vch_type",
          "voucher_reference",
          "computed_return_period",
        ]
      : [
          "id",
          "row_number",
          "invoice_number",
          "invoice_date",
          "book_voucher_date",
          "supplier_name",
          "supplier_gstin",
          "place_of_supply",
          "voucher_type",
          "book_voucher_number",
          "expense_category",
          "computed_return_period",
        ];
  const amountKeys = isTransferRow
    ? ["debit_total", "credit_total", "difference", "tolerance"]
    : [
        "invoice_value",
        "taxable_value",
        "igst",
        "cgst",
        "sgst",
        "cess",
        "rate",
        "applicable_tax_rate_pct",
        "other_amount",
      ];
  const decisionKeys = isTransferRow
    ? [
        "match_category",
        "classification_status",
        "transfer_reason",
        "needs_ledger_mapping",
        "unknown_ledgers",
        "decision",
        "decision_reason",
        "decision_by_name",
        "decision_at",
        "final_status",
      ]
    : [
        "match_category",
        "match_confidence",
        "matched_existing_id",
        "decision",
        "decision_reason",
        "decision_by_name",
        "decision_at",
        "is_valid",
        "is_out_of_period",
        "is_duplicate_in_upload",
      ];
  const existingKeys = module === "sales" ? [...BOOKS_SALES_REVIEW_COLUMNS] : [...BOOKS_PURCHASE_REVIEW_COLUMNS];
  const tallyVoucherKeys = [
    "source",
    "voucher_id",
    "tally_guid",
    "sync_run_id",
    "voucher_number",
    "voucher_type",
    "voucher_date",
    "effective_date",
    "reference_number",
    "reference_date",
    "amount",
    "is_cancelled",
    "is_optional",
  ];
  const billShipKeys = [
    "bill_to_name",
    "bill_to_address",
    "bill_to_place",
    "ship_to_name",
    "ship_to_address",
    "ship_to_place",
  ];
  const eInvoiceKeys = ["irn", "irn_ack_number", "irn_ack_date"];
  const eWayKeys = [
    "eway_bill_number",
    "eway_bill_date",
    "eway_bill_valid_upto",
    "eway_bill_status",
    "eway_applicable",
    "part_b_mode",
    "part_b_doc_no",
    "part_b_doc_date",
  ];
  const dispatchKeys = [
    "dispatch_from",
    "dispatch_from_name",
    "dispatch_from_state",
    "dispatch_from_pincode",
    "dispatched_through",
    "dispatch_date",
    "dispatch_destination",
    "dispatch_doc_no",
  ];
  const transportKeys = [
    "vehicle_number",
    "vehicle_type",
    "transport_mode",
    "transporter_name",
    "transporter_id",
    "distance_km",
    "carrier_name_agent",
    "lr_rr_no",
    "lr_rr_date",
  ];
  const partyExtraKeys = [
    "party_name",
    "party_gstin",
    "place_of_supply",
    "place_of_party",
    "mailing_name",
    "address_type",
    "country",
    "gst_registration_type",
    "party_state",
    "party_pincode",
    "party_pan",
    "party_contact",
    "party_email",
  ];
  const voucherAuditKeys = ["entered_by", "altered_by"];
  const modal = (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6"
      style={{ zIndex: 70 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="books-import-detail-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h4 id="books-import-detail-title" className="text-sm font-semibold text-slate-900">
              Invoice Details
            </h4>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {formatCell(row.invoice_number ?? row.voucher_reference ?? row.book_voucher_number ?? null)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>
        <div className="space-y-3 overflow-auto bg-slate-50 p-4">
          <DetailSection title="Invoice">
            <DetailGrid record={row} keys={summaryKeys} />
          </DetailSection>
          <DetailSection title="Amounts">
            <DetailGrid record={row} keys={amountKeys} />
          </DetailSection>
          <DetailSection title="Review">
            <DetailGrid record={row} keys={decisionKeys} />
          </DetailSection>
          <DetailSection title="Warnings">
            <WarningList warnings={warnings} />
          </DetailSection>
          <DetailSection title="Differences">
            <DetailArrayTable
              rows={differences}
              columns={[
                { key: "field", label: "Field" },
                { key: "type", label: "Type" },
                { key: "uploaded", label: "Uploaded" },
                { key: "existing", label: "Existing" },
                { key: "variance", label: "Variance" },
              ]}
            />
          </DetailSection>
          {sourceDetails ? (
            <>
              <DetailSection title="Tally Voucher">
                <DetailGrid
                  record={sourceDetailRecord}
                  keys={tallyVoucherKeys}
                  includeEmpty={false}
                />
              </DetailSection>
              {renderDetailSection("E-Invoice", sourceDetailRecord, eInvoiceKeys)}
              {renderDetailSection("E-Way Bill", sourceDetailRecord, eWayKeys)}
              {renderDetailSection("Bill To / Ship To", sourceDetailRecord, billShipKeys)}
              {renderDetailSection("Dispatch", sourceDetailRecord, dispatchKeys)}
              {renderDetailSection("Transport", sourceDetailRecord, transportKeys)}
              {renderDetailSection("Party Details", sourceDetailRecord, partyExtraKeys)}
              {renderDetailSection("Voucher Audit", sourceDetailRecord, voucherAuditKeys)}
              {formatDetailFieldValue("narration", sourceDetailRecord.narration) !== "-" ? (
                <DetailSection title="Narration">
                  <div className="rounded border border-slate-100 bg-slate-50 px-3 py-2">
                    <p className="whitespace-pre-wrap text-xs text-slate-800">
                      {formatDetailFieldValue("narration", sourceDetailRecord.narration)}
                    </p>
                  </div>
                </DetailSection>
              ) : null}
              {billWiseRows.length ? (
                <DetailSection title="Bill-Wise Details">
                  <DetailArrayTable
                    rows={billWiseRows}
                    columns={[
                      { key: "type_of_ref", label: "Type of Ref" },
                      { key: "name", label: "Name" },
                      { key: "credit_period", label: "Credit Period" },
                      { key: "due_date", label: "Due Date" },
                      { key: "ledger_name", label: "Ledger" },
                      { key: "amount", label: "Amount" },
                      { key: "dr_cr", label: "Dr/Cr" },
                    ]}
                  />
                </DetailSection>
              ) : null}
              <DetailSection title="Ledger Lines">
                <DetailArrayTable
                  rows={toRecordArray(sourceDetails.ledger_lines)}
                  columns={[
                    { key: "ledger_name", label: "Ledger" },
                    { key: "dr_cr", label: "Dr/Cr" },
                    { key: "amount", label: "Amount" },
                    { key: "cost_centre", label: "Cost Centre" },
                  ]}
                />
              </DetailSection>
              <DetailSection title="Tax Lines">
                <DetailArrayTable
                  rows={toRecordArray(sourceDetails.tax_lines)}
                  columns={[
                    { key: "tax_type", label: "Tax Type" },
                    { key: "tax_rate", label: "Rate" },
                    { key: "taxable_amount", label: "Taxable" },
                    { key: "tax_amount", label: "Tax" },
                    { key: "ledger_name", label: "Ledger" },
                  ]}
                />
              </DetailSection>
              <DetailSection title="Inventory Lines">
                <DetailArrayTable
                  rows={toRecordArray(sourceDetails.inventory_lines)}
                  columns={[
                    { key: "item_name", label: "Item" },
                    { key: "quantity", label: "Qty" },
                    { key: "unit", label: "Unit" },
                    { key: "rate", label: "Rate" },
                    { key: "amount", label: "Amount" },
                    { key: "hsn_code", label: "HSN/SAC" },
                    { key: "godown", label: "Godown" },
                    { key: "batch_name", label: "Batch" },
                    { key: "tracking_number", label: "Tracking" },
                    { key: "discount", label: "Discount" },
                  ]}
                />
              </DetailSection>
              <DetailSection title="Connector Exceptions">
                <DetailArrayTable
                  rows={toRecordArray(sourceDetails.exceptions)}
                  columns={[
                    { key: "issue", label: "Issue" },
                    { key: "severity", label: "Severity" },
                    { key: "why", label: "Reason" },
                    { key: "amount", label: "Amount" },
                    { key: "party_name", label: "Party" },
                    { key: "gstin", label: "GSTIN" },
                  ]}
                />
              </DetailSection>
            </>
          ) : null}
          {existingRecord ? (
            <DetailSection title="Matched Books Record">
              <DetailGrid record={existingRecord} keys={existingKeys} includeEmpty={false} />
            </DetailSection>
          ) : null}
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

function BooksImportBatchHistoryModal({
  module,
  batch,
  onClose,
}: {
  module: "sales" | "purchases";
  batch: TableRow;
  onClose: () => void;
}) {
  const batchId = toInteger(batch.id);
  const [activeStatus, setActiveStatus] = useState<BooksBatchResultStatus>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(BOOKS_IMPORT_REVIEW_PAGE_SIZE);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<Record<string, number>>({});
  const [loadedBatch, setLoadedBatch] = useState<TableRow | null>(batch);
  const [totalRows, setTotalRows] = useState(0);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [message, setMessage] = useState("");
  const [detailRow, setDetailRow] = useState<TableRow | null>(null);

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  useEffect(() => {
    setActiveStatus("all");
    setPage(1);
    setPageSize(BOOKS_IMPORT_REVIEW_PAGE_SIZE);
    setSearchInput("");
    setSearch("");
    setRows([]);
    setSummary({});
    setLoadedBatch(batch);
    setTotalRows(0);
    setErrorMessage("");
    setMessage("");
    setDetailRow(null);
  }, [batch]);

  const loadResults = useCallback(async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/results`, {
        params: {
          status: activeStatus,
          page,
          limit: pageSize,
          search,
        },
      });
      const payload = extractData(response.data);
      const resultRows = toTableRows(getAtPath(payload, ["records"]));
      setRows(resultRows);
      const summaryPayload = getAtPath(payload, ["summary"]);
      setSummary(
        isRecord(summaryPayload)
          ? Object.fromEntries(Object.entries(summaryPayload).map(([key, value]) => [key, toInteger(value) || 0]))
          : {}
      );
      setLoadedBatch(toTableRow(getAtPath(payload, ["batch"])) || batch);
      setTotalRows(toInteger(getAtPath(payload, ["total"])) || resultRows.length);
    } catch (error: unknown) {
      setRows([]);
      setTotalRows(0);
      setErrorMessage(toErrorMessage(error, "Failed to load batch import results."));
    } finally {
      setLoading(false);
    }
  }, [activeStatus, batch, batchId, page, pageSize, search]);

  useEffect(() => {
    void loadResults();
  }, [loadResults]);

  useEffect(() => {
    setPage(1);
  }, [activeStatus, search]);

  const exportResults = async () => {
    if (!batchId) return;
    setExporting(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-results`, {
        params: { status: activeStatus, search },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `batch_results_${batchId}_${activeStatus}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export batch import results."));
    } finally {
      setExporting(false);
    }
  };

  const resultColumns = useMemo(() => {
    const available = new Set<string>();
    rows.forEach((row) => Object.keys(row).forEach((key) => available.add(key)));
    return booksBatchResultColumnKeys(module).filter((column) => available.has(column));
  }, [module, rows]);

  const source = getBooksBatchSourceInfo(loadedBatch || batch);
  const tabs = BOOKS_BATCH_RESULT_TABS.map((tab) => ({
    key: tab.key,
    label: tab.label,
    count: summary[tab.key] || 0,
  }));

  const buildRowDetail = useCallback((row: TableRow) => {
    const parsedWarnings = parseJsonCell(row.validation_warnings);
    const warnings = Array.isArray(parsedWarnings) ? [...parsedWarnings] : parsedWarnings;
    const sourceDetails = parseJsonCell(row.source_details);
    if (String(row.record_scope ?? row.match_category ?? "") === "transfer" && isRecord(sourceDetails)) {
      const warningList = Array.isArray(warnings) ? warnings : [];
      warningList.push({
        field: "connector_source",
        message: "Tally transfer voucher staged from connector data.",
        details: sourceDetails,
      });
      return {
        warnings: warningList,
        differences: [],
        existingRecord: null,
      };
    }
    return {
      warnings,
      differences: parseJsonCell(row.differences),
      existingRecord: parseJsonCell(row.existing_record),
    };
  }, []);

  const modal = (
    <div
      className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6"
      style={{ zIndex: 60 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="books-import-batch-history-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-7xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h4 id="books-import-batch-history-title" className="text-sm font-semibold text-slate-900">
              Import Batch Results
            </h4>
            <p className="mt-0.5 truncate text-xs text-slate-500">
              {formatCell((loadedBatch || batch).batch_code ?? batchId ?? null)} | {source.howImported} | {source.sourceLabel}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => void exportResults()}
              disabled={exporting || !batchId}
              className="h-8 rounded-lg border border-sky-200 px-3 text-xs font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-50"
            >
              {exporting ? "Downloading..." : "Download"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>

        <div className="min-h-0 space-y-3 overflow-auto bg-slate-50 p-4">
          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <ContextTag label="How Imported" value={source.howImported} />
            <ContextTag label="Source" value={source.sourceLabel} />
            <ContextTag label="Updated By" value={getBooksBatchUpdatedBy(loadedBatch || batch)} />
            <ContextTag label="Updated At" value={getBooksBatchUpdatedAt(loadedBatch || batch)} />
            <ContextTag label="Rows" value={formatMetricNumber(summary.all || totalRows)} />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3">
            <TabStrip
              tabs={tabs}
              activeKey={activeStatus}
              onChange={(key) => {
                setActiveStatus(key as BooksBatchResultStatus);
                setPage(1);
              }}
            />
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Search">
                <input
                  value={searchInput}
                  onChange={(event) => setSearchInput(event.target.value)}
                  className="h-8 min-w-[220px] rounded-lg border border-slate-200 px-3 text-xs"
                />
              </Field>
              <button
                type="button"
                onClick={() => {
                  setSearch(searchInput.trim());
                  setPage(1);
                }}
                className="h-8 rounded-lg bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700"
              >
                Apply
              </button>
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setSearch("");
                  setPage(1);
                }}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50"
              >
                Clear
              </button>
            </div>
          </div>

          <div className="w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div
              className="w-full pb-2"
              style={{
                maxHeight: "46vh",
                minHeight: "18rem",
                overflowX: "auto",
                overflowY: "auto",
              }}
            >
              <table
                className="w-max table-auto whitespace-nowrap text-xs"
                style={{ minWidth: `${Math.max(2200, resultColumns.length * 150 + 260)}px` }}
              >
                <thead className="sticky top-0 z-10 bg-slate-50 shadow-sm">
                  <tr>
                    <th className="px-2 py-2 text-left font-semibold text-slate-600">Details</th>
                    {resultColumns.map((column) => (
                      <th key={column} className="px-2 py-2 text-left font-semibold text-slate-600">
                        {booksColumnLabel(column)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={`${toInteger(row.id) || "row"}-${index}`} className="border-t border-slate-100">
                      <td className="px-2 py-2 align-top">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            setDetailRow(row);
                          }}
                          className="h-7 rounded border border-slate-200 px-2 text-[11px] text-slate-700 hover:bg-slate-50"
                        >
                          View
                        </button>
                      </td>
                      {resultColumns.map((column) => {
                        const rawValue = row[column] ?? null;
                        const value = column.endsWith("_at")
                          ? formatDateTimeLabel(rawValue)
                          : column.endsWith("_date")
                            ? formatDateLabel(rawValue)
                            : Array.isArray(rawValue) || isRecord(rawValue)
                              ? formatDetailValue(rawValue)
                              : formatCell(rawValue as Primitive);
                        return (
                          <td key={column} className="max-w-[240px] px-2 py-2 align-top">
                            <span className="block truncate" title={value}>
                              {value}
                            </span>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!rows.length ? (
                <div className="p-4 text-sm text-slate-500">
                  {loading ? "Loading batch import results..." : "No import result rows found."}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-slate-600">
            <div>
              Showing {formatMetricNumber(rows.length)} of {formatMetricNumber(totalRows)}
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1">
                Page size
                <select
                  value={pageSize}
                  onChange={(event) => {
                    setPageSize(Number(event.target.value));
                    setPage(1);
                  }}
                  className="h-8 rounded-lg border border-slate-200 px-2"
                >
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </label>
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={page <= 1 || loading}
                className="h-8 rounded-lg border border-slate-200 px-3 hover:bg-slate-50 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => setPage((current) => (current * pageSize >= totalRows ? current : current + 1))}
                disabled={page * pageSize >= totalRows || loading}
                className="h-8 rounded-lg border border-slate-200 px-3 hover:bg-slate-50 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        </div>
        {detailRow ? (
          <BooksImportDetailDialog
            module={module}
            row={detailRow}
            detail={buildRowDetail(detailRow)}
            onClose={() => setDetailRow(null)}
          />
        ) : null}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

function getFilenameFromDisposition(disposition?: string | null, fallback = "download.bin") {
  if (!disposition) return fallback;
  const utfMatch = disposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utfMatch?.[1]) return decodeURIComponent(utfMatch[1].trim());
  const plainMatch = disposition.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallback;
}

function downloadBlob(content: BlobPart, filename: string, contentType?: string) {
  const blob = new Blob([content], { type: contentType || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function parseImportMessage(responseData: unknown, fallback: string) {
  const root = isRecord(responseData) ? responseData : {};
  const nested = extractData(responseData);
  const nestedRecord = isRecord(nested) ? nested : {};
  return toText(root.message, "") || toText(nestedRecord.message, "") || fallback;
}

function formatPortalFileInfo(responseData: unknown): string {
  const payload = extractData(responseData);
  if (!isRecord(payload)) return "";
  const generatedAt = toText(
    pickFirstValue(payload.portalFileGeneratedAt, payload.generatedAtText, getAtPath(payload, ["portalDetails", "generatedAtText"])),
    ""
  ).trim();
  const filename = toText(pickFirstValue(payload.portalFilename, payload.filename), "").trim();
  const source = toText(payload.downloadSource, "").trim();
  const portalFileType = toText(pickFirstValue(payload.portalFileType, payload.fileType), "").trim().toLowerCase();
  const code = toText(payload.code, "").trim().toUpperCase();
  const imported = toInteger(pickFirstValue(payload.portalImported, payload.importedRecords));
  const skipped = toInteger(pickFirstValue(payload.portalImportSkipped, payload.skippedRecords));
  const sourceLabel =
    code === "IMS_REPORT_GENERATION_PENDING"
      ? "GST IMS Excel report requested"
      : portalFileType === "excel" || source === "online_excel_report" || source === "online_excel_report_response"
        ? "Downloaded GST IMS Excel report"
        : source === "available_file"
      ? "Downloaded available GST file"
      : source === "available_after_generate"
        ? "Downloaded file after generation"
        : source === "generated_latest" || source === "generated_latest_link"
          ? "Downloaded latest generated GST file"
          : generatedAt || filename
            ? "GST file downloaded"
            : "";
  const parts = [sourceLabel];
  if (generatedAt) parts.push(`Generated: ${generatedAt}`);
  if (filename) parts.push(`File: ${filename}`);
  if (imported !== null && imported > 0) parts.push(`Imported: ${imported}`);
  if (skipped !== null && skipped > 0) parts.push(`Skipped: ${skipped}`);
  return parts.filter(Boolean).join(" | ");
}

function fileExtension(name: string) {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function isJsonFile(file: File) {
  return fileExtension(file.name) === ".json";
}

function statusBadgeClass(status: string) {
  const normalized = status.toLowerCase();
  if (normalized.includes("error") || normalized.includes("reject") || normalized.includes("fail")) {
    return "bg-red-100 text-red-700 border-red-200";
  }
  if (normalized.includes("pending") || normalized.includes("process")) {
    return "bg-amber-100 text-amber-700 border-amber-200";
  }
  if (normalized.includes("success") || normalized.includes("complete") || normalized.includes("import")) {
    return "bg-emerald-100 text-emerald-700 border-emerald-200";
  }
  return "bg-slate-100 text-slate-700 border-slate-200";
}

function getGstr1TabRows(rows: TableRow[]) {
  const normalizeType = (value: Primitive) => toText(value, "").toUpperCase().replace(/\s+/g, " ").trim();
  const normalizeGstin = (value: Primitive) => toText(value, "").toUpperCase().trim();
  const noteType = (value: Primitive) => normalizeType(value);
  const isNote = (row: TableRow) => {
    const t = normalizeType(row.invoice_type ?? null);
    return (
      t.includes("CDNR") ||
      t.includes("CDNUR") ||
      noteType(row.note_type ?? null).includes("CREDIT") ||
      noteType(row.note_type ?? null).includes("DEBIT")
    );
  };

  const hasGstin = (row: TableRow) =>
    Boolean(normalizeGstin(row.receiver_gstin ?? row.party_gstin ?? null));

  const b2b = rows.filter((row) => normalizeType(row.invoice_type ?? null).startsWith("B2B") && !isNote(row));
  const b2c = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return (t === "B2C" || t === "B2CS" || t === "B2CL") && !isNote(row);
  });
  const cdnr = rows.filter((row) => isNote(row) && hasGstin(row));
  const cdnur = rows.filter((row) => isNote(row) && !hasGstin(row));
  const exp = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return t === "EXP" || t.includes("EXPORT");
  });
  const atAdj = rows.filter((row) => {
    const t = normalizeType(row.invoice_type ?? null);
    return t === "AT" || t === "ATADJ";
  });
  const hsn = rows.filter((row) => normalizeType(row.invoice_type ?? null) === "HSN");

  return [
    { key: "all", label: "All", rows },
    { key: "b2b", label: "B2B", rows: b2b },
    { key: "b2c", label: "B2C", rows: b2c },
    { key: "cdnr", label: "CDNR", rows: cdnr },
    { key: "cdnur", label: "CDNUR", rows: cdnur },
    { key: "exp", label: "EXP", rows: exp },
    { key: "atadj", label: "AT/ATADJ", rows: atAdj },
    { key: "hsn", label: "HSN", rows: hsn },
  ];
}

function parseReturnPeriodValue(period: string): number {
  const clean = period.replace(/[^0-9]/g, "");
  if (clean.length !== 6) return -1;
  const month = Number(clean.slice(0, 2));
  const year = Number(clean.slice(2));
  if (!Number.isInteger(month) || month < 1 || month > 12) return -1;
  if (!Number.isInteger(year) || year < 1900) return -1;
  return year * 100 + month;
}

function normalizeReturnPeriodCode(periodLike: unknown): string {
  const clean = toText(periodLike, "").replace(/[^0-9]/g, "");
  return clean.length === 6 ? clean : "";
}

function ledgerControlStatusClass(statusLike: unknown): string {
  const normalized = toText(statusLike, "").trim().toLowerCase();
  if (normalized === "balanced") return "bg-emerald-100 border-emerald-200 text-emerald-700";
  if (normalized === "review") return "bg-amber-100 border-amber-200 text-amber-700";
  if (normalized === "critical") return "bg-red-100 border-red-200 text-red-700";
  return "bg-slate-100 border-slate-200 text-slate-700";
}

function openExternal(url: string) {
  try {
    window.open(url, "_blank", "noopener,noreferrer");
    return true;
  } catch {
    return false;
  }
}

async function copyText(text: string) {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function toCsvCell(value: Primitive) {
  const text = value === null ? "" : String(value);
  if (text.includes(",") || text.includes("\"") || text.includes("\n")) {
    return `"${text.replace(/"/g, "\"\"")}"`;
  }
  return text;
}

function downloadRowsAsCsv(filename: string, rows: TableRow[]) {
  if (!rows.length) return;
  const columns = Array.from(
    rows.reduce((set, row) => {
      Object.keys(row).forEach((key) => set.add(key));
      return set;
    }, new Set<string>())
  );
  const header = columns.join(",");
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row[column] ?? null)).join(","))
    .join("\n");
  const csv = `${header}\n${body}`;
  downloadBlob(csv, filename, "text/csv;charset=utf-8;");
}

function toExportRows(rows: TableRow[], columns: string[]): Record<string, Primitive>[] {
  return rows.map((row) =>
    Object.fromEntries(columns.map((column) => [booksColumnLabel(column), row[column] ?? null]))
  );
}

function downloadRowsAsCsvWithColumns(filename: string, rows: TableRow[], columns: string[]) {
  if (!rows.length || !columns.length) return;
  const header = columns.map((column) => toCsvCell(booksColumnLabel(column))).join(",");
  const body = rows
    .map((row) => columns.map((column) => toCsvCell(row[column] ?? null)).join(","))
    .join("\n");
  downloadBlob(`${header}\n${body}`, filename, "text/csv;charset=utf-8;");
}

async function downloadRowsAsXlsxWithColumns(filename: string, rows: TableRow[], columns: string[], sheetName = "Rows") {
  if (!rows.length || !columns.length) return;
  const XLSX = await import("xlsx");
  const worksheet = XLSX.utils.json_to_sheet(toExportRows(rows, columns));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31) || "Rows");
  const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  downloadBlob(bytes, filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

function tableColumns(rows: TableRow[]): string[] {
  return Array.from(
    rows.reduce((set, row) => {
      Object.keys(row).forEach((key) => set.add(key));
      return set;
    }, new Set<string>())
  );
}

function safeWorksheetName(name: string, fallback = "Rows"): string {
  const cleaned = name.replace(/[\[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim();
  return (cleaned || fallback).slice(0, 31);
}

function safeFilenamePart(value: unknown, fallback: string): string {
  const cleaned = toText(value, fallback)
    .trim()
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned || fallback;
}

async function downloadWorkbookWithSections(
  filename: string,
  sections: Array<{ sheetName: string; rows: TableRow[] }>
) {
  const XLSX = await import("xlsx");
  const workbook = XLSX.utils.book_new();
  sections.forEach((section) => {
    const rows = section.rows || [];
    const columns = tableColumns(rows);
    const exportRows = rows.length && columns.length
      ? toExportRows(rows, columns)
      : [{ Message: "No records" }];
    const worksheet = XLSX.utils.json_to_sheet(exportRows);
    XLSX.utils.book_append_sheet(workbook, worksheet, safeWorksheetName(section.sheetName));
  });
  const bytes = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
  downloadBlob(bytes, filename, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
}

type DatasetView = {
  key: string;
  label: string;
  rows: TableRow[];
};

function collectReportDatasets(value: unknown, path: string[] = [], depth = 0): DatasetView[] {
  if (depth > 4 || value === null || value === undefined) return [];
  if (Array.isArray(value)) {
    const include = value.length === 0 || isRecord(value[0]);
    if (!include || path.length === 0) return [];
    return [
      {
        key: path.join("."),
        label: humanize(path[path.length - 1]),
        rows: toTableRows(value),
      },
    ];
  }
  if (!isRecord(value)) return [];
  const datasets: DatasetView[] = [];
  Object.entries(value).forEach(([key, child]) => {
    datasets.push(...collectReportDatasets(child, [...path, key], depth + 1));
  });
  return datasets;
}

function ledgerDefaultPayload(type: "credit" | "cash" | "liability", row: TableRow | null): JsonRecord {
  if (!row) return {};
  if (type === "credit") {
    return {
      date: row.date ?? null,
      reference_no: row.reference_no ?? null,
      tax_period: row.tax_period ?? null,
      description: row.description ?? null,
      transaction_type: row.transaction_type ?? null,
      credit_igst: row.credit_igst ?? 0,
      credit_cgst: row.credit_cgst ?? 0,
      credit_sgst: row.credit_sgst ?? 0,
      credit_cess: row.credit_cess ?? 0,
      debit_igst: row.debit_igst ?? 0,
      debit_cgst: row.debit_cgst ?? 0,
      debit_sgst: row.debit_sgst ?? 0,
      debit_cess: row.debit_cess ?? 0,
    };
  }
  if (type === "cash") {
    return {
      date_of_deposit: row.date_of_deposit ?? row.date ?? null,
      reference_no: row.reference_no ?? null,
      tax_period: row.tax_period ?? null,
      description: row.description ?? null,
      transaction_type: row.transaction_type ?? null,
      igst_total_deposit: row.igst_total_deposit ?? 0,
      cgst_total_deposit: row.cgst_total_deposit ?? 0,
      sgst_total_deposit: row.sgst_total_deposit ?? 0,
      cess_total_deposit: row.cess_total_deposit ?? 0,
      igst_total_debit: row.igst_total_debit ?? 0,
      cgst_total_debit: row.cgst_total_debit ?? 0,
      sgst_total_debit: row.sgst_total_debit ?? 0,
      cess_total_debit: row.cess_total_debit ?? 0,
    };
  }
  return {
    tax_period: row.tax_period ?? null,
    gstr3b_igst: row.gstr3b_igst ?? 0,
    gstr3b_cgst: row.gstr3b_cgst ?? 0,
    gstr3b_sgst: row.gstr3b_sgst ?? 0,
    gstr2b_igst: row.gstr2b_igst ?? 0,
    gstr2b_cgst: row.gstr2b_cgst ?? 0,
    gstr2b_sgst: row.gstr2b_sgst ?? 0,
  };
}

function MessageBanner({ message, type = "info" }: { message: string; type?: "success" | "error" | "info" }) {
  if (!message) return null;
  const cls =
    type === "error"
      ? "bg-red-50 border-red-200 text-red-700"
      : type === "success"
        ? "bg-emerald-50 border-emerald-200 text-emerald-700"
        : "bg-sky-50 border-sky-200 text-sky-700";
  return <div className={`rounded-lg border px-3 py-2 text-xs ${cls}`}>{message}</div>;
}

function TabStrip({
  tabs,
  activeKey,
  onChange,
}: {
  tabs: Array<{ key: string; label: string; count: number }>;
  activeKey: string;
  onChange: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          onClick={() => onChange(tab.key)}
          className={`h-8 px-3 rounded-lg border text-xs font-medium ${
            activeKey === tab.key
              ? "bg-primary-600 border-primary-600 text-white"
              : "border-slate-200 text-slate-700 hover:bg-slate-50"
          }`}
        >
          {tab.label} ({formatMetricNumber(tab.count)})
        </button>
      ))}
    </div>
  );
}

function portalReturnLabel(returnType: PortalImportReturnType): string {
  if (returnType === "GSTR1") return "GSTR-1";
  if (returnType === "GSTR2B") return "GSTR-2B";
  if (returnType === "GSTR3B") return "GSTR-3B";
  return "E-Invoice";
}

function formatPortalFileSize(size: number): string {
  if (!Number.isFinite(size) || size <= 0) return "-";
  if (size >= 1024 * 1024) return `${formatMetricNumber(size / (1024 * 1024))} MB`;
  if (size >= 1024) return `${formatMetricNumber(size / 1024)} KB`;
  return `${formatMetricNumber(size)} bytes`;
}

function formatPortalTimestamp(value: unknown): string {
  const text = toText(value, "").trim();
  if (!text) return "-";
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toLocaleString("en-IN", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function portalNumber(value: unknown): number {
  return toNumber(value) ?? 0;
}

function normalizePortalFile(value: unknown): PortalImportFile | null {
  if (!isRecord(value)) return null;
  const filePath = toText(value.filePath, "");
  if (!filePath) return null;
  return {
    filePath,
    fileName: toText(value.fileName, filePath),
    format: toText(value.format, "-"),
    returnType: toText(value.returnType, ""),
    inferredReturnPeriod: toText(value.inferredReturnPeriod, ""),
    inferredPeriodLabel: toText(value.inferredPeriodLabel, ""),
    size: toNumber(value.size) ?? 0,
    modifiedAt: toText(value.modifiedAt, ""),
    gstins: Array.isArray(value.gstins) ? value.gstins.map((item) => toText(item, "")).filter(Boolean) : [],
    matchesSelectedPeriod: Boolean(value.matchesSelectedPeriod),
    isLatestForPeriod: Boolean(value.isLatestForPeriod),
    isPreferred: Boolean(value.isPreferred),
  };
}

function normalizePortalDiagnostic(value: unknown): PortalImportDiagnostic | null {
  if (!isRecord(value)) return null;
  return {
    runId: toText(value.runId, ""),
    runStatus: toText(value.runStatus, ""),
    month: toText(value.month, ""),
    returnPeriod: toText(value.returnPeriod, ""),
    returnType: toText(value.returnType, ""),
    status: toText(value.status, "unknown"),
    message: toText(value.message, ""),
    filePath: toText(value.filePath, ""),
    fileName: toText(value.fileName, ""),
    fileExists: Boolean(value.fileExists),
    downloadDate: toText(value.downloadDate, ""),
  };
}

function PortalImportDialog({
  open,
  returnType,
  context,
  filters,
  onClose,
  onImported,
}: {
  open: boolean;
  returnType: PortalImportReturnType;
  context: GstContext | null;
  filters: GstFilters;
  onClose: () => void;
  onImported: (result: PortalImportResult, message: string) => Promise<void> | void;
}) {
  const [files, setFiles] = useState<PortalImportFile[]>([]);
  const [diagnostics, setDiagnostics] = useState<PortalImportDiagnostic[]>([]);
  const [selectedFilePath, setSelectedFilePath] = useState("");
  const [preview, setPreview] = useState<PortalImportPreview | null>(null);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [replacePeriod, setReplacePeriod] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const returnLabel = portalReturnLabel(returnType);
  const currentReturnPeriod = /^\d{6}$/.test(filters.returnPeriod) ? filters.returnPeriod : "";
  const canLoadFiles = Boolean(open && context?.clientId && filters.financialYearId);

  const loadFiles = useCallback(async () => {
    if (!canLoadFiles || !context?.clientId) {
      setFiles([]);
      setDiagnostics([]);
      setSelectedFilePath("");
      setPreview(null);
      return;
    }
    setLoadingFiles(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.get("/compliance/gst/portal-import/files", {
        params: {
          clientId: context.clientId,
          financialYearId: filters.financialYearId,
          ...(context.selectedGstin ? { selectedGstin: context.selectedGstin } : {}),
          returnType,
          ...(currentReturnPeriod ? { returnPeriod: currentReturnPeriod } : {}),
        },
      });
      const payload = extractData(response.data);
      const rawFiles = Array.isArray(getAtPath(payload, ["files"])) ? (getAtPath(payload, ["files"]) as unknown[]) : [];
      const nextFiles = rawFiles.map(normalizePortalFile).filter((file): file is PortalImportFile => Boolean(file));
      const rawDiagnostics = Array.isArray(getAtPath(payload, ["diagnostics"]))
        ? (getAtPath(payload, ["diagnostics"]) as unknown[])
        : [];
      const nextDiagnostics = rawDiagnostics
        .map(normalizePortalDiagnostic)
        .filter((item): item is PortalImportDiagnostic => Boolean(item));
      const preferredPath = toText(getAtPath(payload, ["preferred", "filePath"]), "");
      setFiles(nextFiles);
      setDiagnostics(nextDiagnostics);
      setSelectedFilePath((current) => {
        if (current && nextFiles.some((file) => file.filePath === current)) return current;
        return preferredPath || nextFiles.find((file) => file.isPreferred)?.filePath || nextFiles[0]?.filePath || "";
      });
      if (!nextFiles.length) {
        setPreview(null);
      }
    } catch (error: unknown) {
      setFiles([]);
      setDiagnostics([]);
      setSelectedFilePath("");
      setPreview(null);
      setErrorMessage(toErrorMessage(error, "Failed to list GST Portal downloads."));
    } finally {
      setLoadingFiles(false);
    }
  }, [canLoadFiles, context?.clientId, context?.selectedGstin, currentReturnPeriod, filters.financialYearId, returnType]);

  const previewFile = useCallback(
    async (filePath: string) => {
      if (!filePath || !context?.clientId || !filters.financialYearId) {
        setPreview(null);
        return;
      }
      setPreviewLoading(true);
      setErrorMessage("");
      setMessage("");
      setReplacePeriod(false);
      try {
        const response = await api.post("/compliance/gst/portal-import/preview", {
          clientId: context.clientId,
          financialYearId: filters.financialYearId,
          ...(context.selectedGstin ? { selectedGstin: context.selectedGstin } : {}),
          returnType,
          filePath,
          ...(currentReturnPeriod ? { returnPeriod: currentReturnPeriod } : {}),
        });
        const payload = extractData(response.data);
        setPreview(isRecord(payload) ? (payload as PortalImportPreview) : null);
      } catch (error: unknown) {
        setPreview(null);
        setErrorMessage(toErrorMessage(error, "Failed to preview GST Portal file."));
      } finally {
        setPreviewLoading(false);
      }
    },
    [context?.clientId, context?.selectedGstin, currentReturnPeriod, filters.financialYearId, returnType]
  );

  useEffect(() => {
    if (!open) {
      setFiles([]);
      setDiagnostics([]);
      setSelectedFilePath("");
      setPreview(null);
      setReplacePeriod(false);
      setMessage("");
      setErrorMessage("");
      return;
    }
    void loadFiles();
  }, [loadFiles, open]);

  useEffect(() => {
    if (!open || !selectedFilePath) {
      setPreview(null);
      return;
    }
    void previewFile(selectedFilePath);
  }, [open, previewFile, selectedFilePath]);

  const applyImport = async () => {
    if (!selectedFilePath || !context?.clientId || !filters.financialYearId || !preview?.canApply) return;
    setApplying(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.post("/compliance/gst/portal-import/apply", {
        clientId: context.clientId,
        financialYearId: filters.financialYearId,
        ...(context.selectedGstin ? { selectedGstin: context.selectedGstin } : {}),
        returnType,
        filePath: selectedFilePath,
        applyMode: replacePeriod ? "replace_period" : "merge",
        ...(currentReturnPeriod ? { returnPeriod: currentReturnPeriod } : {}),
      });
      const payload = extractData(response.data);
      const result = isRecord(payload) ? payload : {};
      const nextMessage = parseImportMessage(response.data, `Imported ${returnLabel} from GST Portal.`);
      setMessage(nextMessage);
      await onImported(result, nextMessage);
      onClose();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GST Portal file."));
    } finally {
      setApplying(false);
    }
  };

  if (!open) return null;

  const selectedFile = files.find((file) => file.filePath === selectedFilePath) || null;
  const detected = isRecord(preview?.detected) ? preview.detected : {};
  const summary = isRecord(preview?.summary) ? preview.summary : {};
  const totals = isRecord(summary.totals) ? summary.totals : {};
  const totalRecords = portalNumber(summary.totalRecords);
  const newRecords = portalNumber(summary.newRecords);
  const duplicates = portalNumber(summary.duplicates);
  const mismatches = portalNumber(summary.mismatches);
  const existingOnly = portalNumber(summary.existingOnly);
  const canApply = Boolean(preview?.canApply && selectedFilePath && !previewLoading && !applying);
  const replaceSupported = returnType !== "GSTR3B";
  const hasReplaceReason = replaceSupported && (duplicates > 0 || mismatches > 0 || existingOnly > 0);
  const missingFileDiagnostics = diagnostics.filter((item) => item.status === "missing_file");

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="portal-import-title"
    >
      <div className="w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 id="portal-import-title" className="text-base font-semibold text-slate-900">
              Import {returnLabel} from GST Portal
            </h2>
            <p className="mt-1 text-xs text-slate-500">
              Uses files fetched in GST Portal module for {context?.clientName || "selected client"}
              {currentReturnPeriod ? `, period ${currentReturnPeriod}` : ""}.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Close
          </button>
        </div>

        <div className="max-h-[calc(100vh-12rem)] space-y-4 overflow-auto p-5">
          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          {!context?.clientId || !filters.financialYearId ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
              Select a client and financial year before importing from GST Portal.
            </div>
          ) : null}

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[280px] flex-1">
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Downloaded GST file</label>
                <select
                  value={selectedFilePath}
                  onChange={(event) => setSelectedFilePath(event.target.value)}
                  disabled={loadingFiles || applying || !files.length}
                  className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm text-slate-800 disabled:opacity-50"
                >
                  {!files.length ? <option value="">No portal downloads found</option> : null}
                  {files.map((file) => (
                    <option key={file.filePath} value={file.filePath}>
                      {file.fileName} - {file.inferredPeriodLabel || file.inferredReturnPeriod || "period not detected"}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => void loadFiles()}
                disabled={loadingFiles || applying || !context?.clientId || !filters.financialYearId}
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingFiles ? "Refreshing..." : "Refresh"}
              </button>
            </div>

            {selectedFile ? (
              <div className="mt-3 grid gap-2 text-xs text-slate-600 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <span className="block text-[11px] uppercase tracking-wide text-slate-400">Format</span>
                  <span className="font-medium text-slate-800">{selectedFile.format || "-"}</span>
                </div>
                <div>
                  <span className="block text-[11px] uppercase tracking-wide text-slate-400">Size</span>
                  <span className="font-medium text-slate-800">{formatPortalFileSize(selectedFile.size)}</span>
                </div>
                <div>
                  <span className="block text-[11px] uppercase tracking-wide text-slate-400">Modified</span>
                  <span className="font-medium text-slate-800">{formatPortalTimestamp(selectedFile.modifiedAt)}</span>
                </div>
                <div>
                  <span className="block text-[11px] uppercase tracking-wide text-slate-400">GSTIN</span>
                  <span className="font-medium text-slate-800">{selectedFile.gstins[0] || toText(detected.gstin, "-")}</span>
                </div>
              </div>
            ) : !loadingFiles ? (
              <div className="mt-3 space-y-3">
                <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-xs text-slate-500">
                  {missingFileDiagnostics.length
                    ? `GST Portal history has ${returnLabel} download record(s), but the actual file is missing from this machine. Re-fetch the period in GST Portal module, then refresh here.`
                    : `No downloaded ${returnLabel} files were found. Fetch data in the GST Portal module first, then refresh here.`}
                </div>
                {diagnostics.length ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-3">
                    <p className="text-xs font-semibold text-amber-900">Recent GST Portal fetch result</p>
                    <div className="mt-2 space-y-2">
                      {diagnostics.slice(0, 4).map((item, index) => (
                        <div key={`${item.runId}-${item.returnPeriod}-${index}`} className="rounded border border-amber-200 bg-white/70 px-3 py-2 text-xs text-amber-900">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold">{item.month || item.returnPeriod || "Selected period"}</span>
                            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold uppercase">
                              {item.status === "missing_file" ? "Missing file" : item.status || "unknown"}
                            </span>
                            {item.downloadDate ? <span className="text-amber-700">{formatPortalTimestamp(item.downloadDate)}</span> : null}
                          </div>
                          {item.message ? <p className="mt-1 text-amber-800">{item.message}</p> : null}
                          {item.filePath && !item.fileExists ? (
                            <p className="mt-1 text-[11px] text-amber-700">
                              Recorded path is not available on this machine: {item.filePath}
                            </p>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Preview</h3>
                <p className="mt-1 text-xs text-slate-500">
                  {previewLoading ? "Validating selected portal file..." : "Review detected scope and import impact before applying."}
                </p>
              </div>
              <button
                type="button"
                onClick={() => selectedFilePath && void previewFile(selectedFilePath)}
                disabled={!selectedFilePath || previewLoading || applying}
                className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                {previewLoading ? "Previewing..." : "Preview Again"}
              </button>
            </div>

            {preview ? (
              <div className="mt-4 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {[
                    { label: "Detected Period", value: toText(detected.periodLabel, "") || toText(detected.returnPeriod, "-") },
                    { label: "Total Records", value: formatMetricNumber(totalRecords) },
                    { label: "New Records", value: formatMetricNumber(newRecords) },
                    { label: "Duplicates", value: formatMetricNumber(duplicates) },
                  ].map((item) => (
                    <div key={item.label} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                      <p className="text-[11px] uppercase tracking-wide text-slate-500">{item.label}</p>
                      <p className="mt-1 text-sm font-semibold text-slate-900">{item.value}</p>
                    </div>
                  ))}
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Mismatches</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">{formatMetricNumber(mismatches)}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Existing Only</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">{formatMetricNumber(existingOnly)}</p>
                  </div>
                  <div className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <p className="text-[11px] uppercase tracking-wide text-slate-500">Taxable Value</p>
                    <p className="mt-1 text-sm font-semibold text-slate-900">{formatMetricNumber(portalNumber(totals.taxable_value))}</p>
                  </div>
                </div>

                {preview.warning ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                    {preview.warning}
                  </div>
                ) : null}

                {hasReplaceReason ? (
                  <label className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={replacePeriod}
                      onChange={(event) => setReplacePeriod(event.target.checked)}
                      disabled={applying}
                      className="mt-0.5"
                    />
                    <span>
                      Replace selected period before import. This removes existing {returnLabel} rows for the detected period and imports the portal file as the source of truth.
                    </span>
                  </label>
                ) : null}
              </div>
            ) : (
              <div className="mt-3 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-xs text-slate-500">
                Select a downloaded GST Portal file to preview import impact.
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 px-5 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={applying}
            className="h-9 rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void applyImport()}
            disabled={!canApply}
            className="h-9 rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
          >
            {applying ? "Importing..." : "Apply Import"}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

function applyImportedReturnPeriod(filters: GstFilters, result: PortalImportResult): boolean {
  const importedPeriod = toText(result.returnPeriod, "");
  if (!importedPeriod) return false;
  let changed = false;
  if (filters.filterMode !== "period") {
    filters.setFilterMode("period");
    changed = true;
  }
  if (importedPeriod !== filters.returnPeriod) {
    filters.setReturnPeriod(importedPeriod);
    changed = true;
  }
  return changed;
}

function PeriodDeleteButton({
  disabled,
  onDelete,
}: {
  disabled: boolean;
  onDelete: () => void;
}) {
  return (
    <button
      onClick={onDelete}
      disabled={disabled}
      className="h-8 px-3 rounded-lg border border-red-200 text-red-700 text-xs font-medium hover:bg-red-50 disabled:opacity-50"
    >
      Delete Selected Period
    </button>
  );
}

export function GstGstr1Page() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadRequestRef = useRef(0);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      return;
    }
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr1/client/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      if (requestId !== loadRequestRef.current) return;
      const payload = extractData(response.data);
      setRows(toTableRows(getAtPath(payload, ["records"])));
      setSummary(getAtPath(payload, ["summary"]) ?? null);
      setTotal(toInteger(getAtPath(payload, ["total"])));
    } catch (error: unknown) {
      if (requestId !== loadRequestRef.current) return;
      setRows([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-1 data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const tabs = useMemo(() => getGstr1TabRows(rows), [rows]);
  const currentRows = useMemo(
    () => tabs.find((tab) => tab.key === activeTab)?.rows ?? rows,
    [activeTab, rows, tabs]
  );
  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const triggerUpload = () => {
    fileInputRef.current?.click();
  };

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }

    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr1/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-1 file imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-1 file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-1 data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr1/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted GSTR-1 period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const handlePortalImported = async (result: PortalImportResult, nextMessage: string) => {
    setMessage(nextMessage);
    setErrorMessage("");
    if (applyImportedReturnPeriod(filters, result)) return;
    await load();
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-1"
        subtitle="JSON/Excel import, period cleanup, and section-wise views."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={triggerUpload}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import JSON / Excel"}
          </button>
          <button
            type="button"
            onClick={() => setPortalImportOpen(true)}
            disabled={!context?.clientId || !filters.financialYearId}
            className="h-9 px-4 rounded-lg border border-sky-200 text-sky-700 text-sm font-medium hover:bg-sky-50 disabled:opacity-50"
          >
            Import from GST Portal
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`gstr1_${filters.returnPeriod || "all"}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />
      <PortalImportDialog
        open={portalImportOpen}
        returnType="GSTR1"
        context={context}
        filters={filters}
        onClose={() => setPortalImportOpen(false)}
        onImported={handlePortalImported}
      />

      <Section
        title="Summary"
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Aggregated GST values"}
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Sections" subtitle="View data by return section">
        <div className="space-y-3">
          <TabStrip
            tabs={tabs.map((tab) => ({ key: tab.key, label: tab.label, count: tab.rows.length }))}
            activeKey={activeTab}
            onChange={setActiveTab}
          />
          <DataTable
            rows={currentRows}
            emptyMessage={loading ? "Loading records..." : "No records found."}
            rowClassName={gstCreditNoteRowClassName}
            cellClassName={gstCreditNoteCellClassName}
          />
        </div>
      </Section>
    </div>
  );
}

export function GstGstr2bPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadRequestRef = useRef(0);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [supplierSummary, setSupplierSummary] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("B2B");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const activeConfig = useMemo(
    () => GSTR2B_DOC_TYPES.find((item) => item.key === activeTab) || GSTR2B_DOC_TYPES[0],
    [activeTab]
  );
  const summaryRows = useMemo(() => toTableRows(summary), [summary]);
  const tabCounts = useMemo(() => {
    const map = new Map<string, number>();
    summaryRows.forEach((row) => {
      const doc = toText(row.document_type ?? null, "").toUpperCase();
      const rejected = Boolean(row.is_rejected);
      if (!doc) return;
      if (rejected) {
        map.set(`${doc}_REJ`, toInteger(row.count) ?? 0);
      } else {
        map.set(doc, toInteger(row.count) ?? 0);
      }
    });
    return map;
  }, [summaryRows]);

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    const requestId = ++loadRequestRef.current;
    setLoading(true);
    setErrorMessage("");
    try {
      const params: Record<string, string | number | boolean> = {
        ...buildParams(filters, { withPeriod: true, withRange: true }),
        page,
        limit: pageSize,
      };
      params.document_type = activeConfig.docType ?? activeConfig.key;
      params.is_rejected = Boolean(activeConfig.rejected);
      const dataRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}`, { params });
      if (requestId !== loadRequestRef.current) return;

      const payload = extractData(dataRes.data);
      let resolvedRows = toTableRows(getAtPath(payload, ["records"]));
      let resolvedSummary: unknown = getAtPath(payload, ["summary"]) ?? null;
      let resolvedTotal = toInteger(getAtPath(payload, ["total"]));

      let resolvedSuppliers: TableRow[] = [];
      try {
        const supplierRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}/supplier-summary`, { params });
        if (requestId !== loadRequestRef.current) return;
        resolvedSuppliers = toTableRows(getAtPath(extractData(supplierRes.data), ["suppliers"]));
      } catch {
        resolvedSuppliers = [];
      }

      if (resolvedRows.length === 0 && filters.financialYearId && !filters.returnPeriod) {
        const fallbackParams = buildParams(filters, { withPeriod: false, withRange: false });
        fallbackParams.page = String(page);
        fallbackParams.limit = String(pageSize);
        fallbackParams.document_type = toText(activeConfig.docType ?? activeConfig.key, "");
        fallbackParams.is_rejected = String(Boolean(activeConfig.rejected));
        const fallbackDataRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}`, { params: fallbackParams });
        if (requestId !== loadRequestRef.current) return;

        const fallbackPayload = extractData(fallbackDataRes.data);
        const fallbackRows = toTableRows(getAtPath(fallbackPayload, ["records"]));
        if (fallbackRows.length > 0) {
          resolvedRows = fallbackRows;
          resolvedSummary = getAtPath(fallbackPayload, ["summary"]) ?? null;
          resolvedTotal = toInteger(getAtPath(fallbackPayload, ["total"]));
          try {
            const fallbackSupplierRes = await api.get(`/compliance/gst/gstr2b/client/${context.clientId}/supplier-summary`, { params: fallbackParams });
            if (requestId !== loadRequestRef.current) return;
            resolvedSuppliers = toTableRows(getAtPath(extractData(fallbackSupplierRes.data), ["suppliers"]));
          } catch {
            resolvedSuppliers = [];
          }
        }
      }

      setRows(resolvedRows);
      setSummary(resolvedSummary);
      setTotal(resolvedTotal);
      setSupplierSummary(resolvedSuppliers);
    } catch (error: unknown) {
      if (requestId !== loadRequestRef.current) return;
      setRows([]);
      setSupplierSummary([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-2B data."));
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
      }
    }
  }, [activeConfig.docType, activeConfig.key, activeConfig.rejected, context?.clientId, filters, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setPage(1);
  }, [activeTab, context?.clientId, filters.financialYearId, filters.returnPeriod, filters.startDate, filters.endDate]);
  const currentRows = rows;
  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr2b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      const periodChanged = Boolean(detectedPeriod && json && detectedPeriod !== filters.returnPeriod);
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-2B file imported successfully."));
      if (!periodChanged) {
        await load();
      }
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-2B file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-2B data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr2b/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted GSTR-2B period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const handlePortalImported = async (result: PortalImportResult, nextMessage: string) => {
    setMessage(nextMessage);
    setErrorMessage("");
    if (applyImportedReturnPeriod(filters, result)) return;
    await load();
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-2B"
        subtitle="Document-type tabs, supplier summary, and JSON/Excel imports."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import JSON / Excel"}
          </button>
          <button
            type="button"
            onClick={() => setPortalImportOpen(true)}
            disabled={!context?.clientId || !filters.financialYearId}
            className="h-9 px-4 rounded-lg border border-sky-200 text-sky-700 text-sm font-medium hover:bg-sky-50 disabled:opacity-50"
          >
            Import from GST Portal
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`gstr2b_${activeConfig.key}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />
      <PortalImportDialog
        open={portalImportOpen}
        returnType="GSTR2B"
        context={context}
        filters={filters}
        onClose={() => setPortalImportOpen(false)}
        onImported={handlePortalImported}
      />

      <Section
        title="Summary"
        subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "Aggregated document totals"}
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Document Types" subtitle="All 24 standard + rejected views">
        <div className="space-y-3">
          <TabStrip
            tabs={GSTR2B_DOC_TYPES.map((item) => ({
              key: item.key,
              label: item.label,
              count: tabCounts.get(item.rejected ? `${toText(item.docType ?? item.key, "").toUpperCase()}_REJ` : toText(item.docType ?? item.key, "").toUpperCase()) || 0,
            }))}
            activeKey={activeConfig.key}
            onChange={setActiveTab}
          />
          <DataTable
            rows={currentRows}
            emptyMessage={loading ? "Loading records..." : "No records for this document type."}
            disablePagination
          />
          <TablePagination
            page={page}
            pageSize={pageSize}
            totalRows={Math.max(total || 0, currentRows.length)}
            hideWhenSinglePage
            onPageChange={setPage}
            onPageSizeChange={(nextPageSize) => {
              setPageSize(nextPageSize);
              setPage(1);
            }}
          />
        </div>
      </Section>

      <Section title="Supplier Summary" subtitle="Top suppliers by taxable value and ITC">
        <DataTable rows={supplierSummary} emptyMessage={loading ? "Loading suppliers..." : "No supplier summary found."} />
      </Section>
    </div>
  );
}

type ImsStatusKey = "ALL" | "ACCEPTED" | "REJECTED" | "PENDING" | "NO_ACTION" | "DEEMED_ACCEPTED";
type ImsActionStatus = "ACCEPTED" | "REJECTED" | "PENDING" | "NO_ACTION";
type ImsApprovalStatusFilter = "ALL" | "PENDING" | "APPROVED" | "REJECTED";
type GstExportFormat = "csv" | "xlsx";
type ImsPortalDownloadMode = "download_available" | "generate_latest";
type ImsPortalFileType = "json" | "excel";

const IMS_STATUS_TABS: Array<{ key: ImsStatusKey; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "ACCEPTED", label: "Accepted" },
  { key: "REJECTED", label: "Rejected" },
  { key: "PENDING", label: "Pending" },
  { key: "NO_ACTION", label: "No Action" },
  { key: "DEEMED_ACCEPTED", label: "Deemed Accepted" },
];

const IMS_PORTAL_DOWNLOAD_MODE_OPTIONS: Array<{ value: ImsPortalDownloadMode; label: string; hint: string }> = [
  {
    value: "download_available",
    label: "Download available file",
    hint: "Use GST's existing file/report if the portal already shows the download link; otherwise request generation.",
  },
  {
    value: "generate_latest",
    label: "Generate latest file",
    hint: "Ask GST to generate a fresh file/report. If GST accepts generation, retry later to download it.",
  },
];

const IMS_PORTAL_FILE_TYPE_OPTIONS: Array<{ value: ImsPortalFileType; label: string; hint: string }> = [
  {
    value: "json",
    label: "JSON",
    hint: "Downloads the GST IMS offline JSON ZIP and imports it.",
  },
  {
    value: "excel",
    label: "Excel report",
    hint: "Uses the online Download IMS Report flow. If GST starts generation, fetch again later to download.",
  },
];

function normalizeImsStatus(value: unknown): string {
  const normalized = toText(value, "")
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  if (!normalized) return "NO_ACTION";
  const compact = normalized.replace(/_/g, "");
  if (["A", "ACCEPT", "ACCEPTED"].includes(compact)) return "ACCEPTED";
  if (["R", "REJECT", "REJECTED"].includes(compact)) return "REJECTED";
  if (["P", "PENDING"].includes(compact)) return "PENDING";
  if (["N", "NOACTION", "NONE", "NA", "NIL"].includes(compact)) return "NO_ACTION";
  return normalized;
}

function imsStatusClass(status: string): string {
  const normalized = normalizeImsStatus(status);
  if (normalized === "ACCEPTED" || normalized === "DEEMED_ACCEPTED") {
    return "bg-emerald-100 border-emerald-200 text-emerald-700";
  }
  if (normalized === "REJECTED") {
    return "bg-red-100 border-red-200 text-red-700";
  }
  if (normalized === "PENDING" || normalized === "NO_ACTION") {
    return "bg-amber-100 border-amber-200 text-amber-700";
  }
  return "bg-slate-100 border-slate-200 text-slate-700";
}

function formatImsStatusLabel(status: string): string {
  return humanize(normalizeImsStatus(status).toLowerCase());
}

function mapDocBreakdownToTabCounts(rows: TableRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  rows.forEach((row) => {
    const documentType = toText(row.document_type ?? null, "").toUpperCase();
    if (!documentType) return;
    const rejected = row.is_rejected === true || toText(row.is_rejected ?? null, "").toLowerCase() === "true";
    const key = rejected ? `${documentType}_REJ` : documentType;
    counts.set(key, toInteger(row.count) ?? 0);
  });
  return counts;
}

export function GstImsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [statusBreakdown, setStatusBreakdown] = useState<TableRow[]>([]);
  const [docTypeBreakdown, setDocTypeBreakdown] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [records, setRecords] = useState<TableRow[]>([]);
  const [total, setTotal] = useState(0);
  const [activeStatus, setActiveStatus] = useState<ImsStatusKey>("ALL");
  const [activeDocTab, setActiveDocTab] = useState("ALL");
  const [searchInput, setSearchInput] = useState("");
  const [gstinInput, setGstinInput] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [gstinFilter, setGstinFilter] = useState("");
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [selectAllFiltered, setSelectAllFiltered] = useState(false);
  const [actionNotes, setActionNotes] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [approvalBusyId, setApprovalBusyId] = useState<number | null>(null);
  const [approvalStatus, setApprovalStatus] = useState<ImsApprovalStatusFilter>("PENDING");
  const [approvalPage, setApprovalPage] = useState(1);
  const [approvalPageSize, setApprovalPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [approvalTotal, setApprovalTotal] = useState(0);
  const [approvalRows, setApprovalRows] = useState<JsonRecord[]>([]);
  const [approvalNote, setApprovalNote] = useState("");
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [portalCaptchaBusy, setPortalCaptchaBusy] = useState(false);
  const [portalFetchBusy, setPortalFetchBusy] = useState(false);
  const [portalCaptchaToken, setPortalCaptchaToken] = useState("");
  const [portalCaptchaImage, setPortalCaptchaImage] = useState("");
  const [portalCaptchaValue, setPortalCaptchaValue] = useState("");
  const [portalLogsBusy, setPortalLogsBusy] = useState(false);
  const [portalLogsOpen, setPortalLogsOpen] = useState(false);
  const [portalLogsJson, setPortalLogsJson] = useState("");
  const [portalInteractiveBusy, setPortalInteractiveBusy] = useState(false);
  const [portalInteractiveStatus, setPortalInteractiveStatus] = useState("");
  const [portalDownloadMode, setPortalDownloadMode] = useState<ImsPortalDownloadMode>("download_available");
  const [portalFileType, setPortalFileType] = useState<ImsPortalFileType>("json");
  const [portalLastFileInfo, setPortalLastFileInfo] = useState("");
  const [portalFetchPanelOpen, setPortalFetchPanelOpen] = useState(false);
  const [portalPushBusy, setPortalPushBusy] = useState(false);
  const [portalPushStatus, setPortalPushStatus] = useState("");
  const imsFileInputRef = useRef<HTMLInputElement | null>(null);
  const normalizedSearchFilter = searchFilter.trim();
  const normalizedGstinFilter = gstinFilter.trim().toUpperCase();

  const activeDocConfig = useMemo(
    () => (activeDocTab === "ALL" ? null : GSTR2B_DOC_TYPES.find((config) => config.key === activeDocTab) || null),
    [activeDocTab]
  );

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const baseParams: Record<string, string | number | boolean> = {
        ...buildParams(filters, { withPeriod: true, withRange: true }),
      };
      if (normalizedSearchFilter) baseParams.search = normalizedSearchFilter;
      if (normalizedGstinFilter) baseParams.gstin = normalizedGstinFilter;

      const statusSummaryParams: Record<string, string | number | boolean> = {
        ...baseParams,
        status: "ALL",
      };
      const scopedSummaryParams: Record<string, string | number | boolean> = {
        ...baseParams,
        status: activeStatus,
      };
      const recordsParams: Record<string, string | number | boolean> = {
        ...baseParams,
        status: activeStatus,
        page,
        limit: pageSize,
      };
      if (activeDocConfig) {
        recordsParams.document_type = activeDocConfig.docType ?? activeDocConfig.key;
        recordsParams.is_rejected = Boolean(activeDocConfig.rejected);
      }

      const [statusSummaryRes, scopedSummaryRes, recordsRes, approvalsRes] = await Promise.all([
        api.get(`/compliance/gst/ims/summary/${context.clientId}`, { params: statusSummaryParams }),
        api.get(`/compliance/gst/ims/summary/${context.clientId}`, { params: scopedSummaryParams }),
        api.get(`/compliance/gst/ims/records/${context.clientId}`, { params: recordsParams }),
        api.get(`/compliance/gst/ims/approvals/${context.clientId}`, {
          params: {
            financialYearId: filters.financialYearId,
            status: approvalStatus,
            page: approvalPage,
            limit: approvalPageSize,
          },
        }),
      ]);

      const statusSummaryPayload = extractData(statusSummaryRes.data);
      const scopedSummaryPayload = extractData(scopedSummaryRes.data);
      const recordsPayload = extractData(recordsRes.data);
      const approvalsPayload = extractData(approvalsRes.data);

      setStatusBreakdown(toTableRows(getAtPath(statusSummaryPayload, ["statusBreakdown"])));
      setDocTypeBreakdown(toTableRows(getAtPath(scopedSummaryPayload, ["docTypeBreakdown"])));
      setSummary(getAtPath(scopedSummaryPayload, ["summary"]) ?? null);
      setRecords(toTableRows(getAtPath(recordsPayload, ["records"])));
      setApprovalRows(toRecordArray(getAtPath(approvalsPayload, ["rows"])));

      const totalValue =
        toInteger(getAtPath(recordsPayload, ["total"])) ??
        toInteger(getAtPath(recordsPayload, ["paging", "totalRecords"])) ??
        0;
      const approvalTotalValue =
        toInteger(getAtPath(approvalsPayload, ["total"])) ??
        toInteger(getAtPath(approvalsPayload, ["paging", "totalRecords"])) ??
        0;
      setTotal(totalValue);
      setApprovalTotal(approvalTotalValue);
    } catch (error: unknown) {
      setStatusBreakdown([]);
      setDocTypeBreakdown([]);
      setSummary(null);
      setRecords([]);
      setTotal(0);
      setApprovalTotal(0);
      setApprovalRows([]);
      setErrorMessage(toErrorMessage(error, "Failed to load IMS data."));
    } finally {
      setLoading(false);
    }
  }, [
    activeDocConfig,
    activeStatus,
    approvalPage,
    approvalPageSize,
    approvalStatus,
    context?.clientId,
    filters,
    normalizedGstinFilter,
    normalizedSearchFilter,
    page,
    pageSize,
  ]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [
    context?.clientId,
    filters.financialYearId,
    filters.returnPeriod,
    filters.startDate,
    filters.endDate,
    activeStatus,
    activeDocTab,
    normalizedSearchFilter,
    normalizedGstinFilter,
  ]);

  useEffect(() => {
    setApprovalPage(1);
  }, [
    context?.clientId,
    filters.financialYearId,
    filters.returnPeriod,
    filters.startDate,
    filters.endDate,
    approvalStatus,
  ]);

  useEffect(() => {
    setSelectedIds(new Set());
    setSelectAllFiltered(false);
  }, [
    context?.clientId,
    filters.financialYearId,
    filters.returnPeriod,
    filters.startDate,
    filters.endDate,
    activeStatus,
    activeDocTab,
    normalizedSearchFilter,
    normalizedGstinFilter,
    page,
    pageSize,
  ]);

  const metrics = useMemo(() => inferMetrics(summary, 8), [summary]);

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    statusBreakdown.forEach((row) => {
      const key = normalizeImsStatus(row.status ?? null);
      if (!key) return;
      counts.set(key, toInteger(row.count) ?? 0);
    });
    return counts;
  }, [statusBreakdown]);

  const docCounts = useMemo(() => mapDocBreakdownToTabCounts(docTypeBreakdown), [docTypeBreakdown]);

  const statusTabs = useMemo(
    () =>
      IMS_STATUS_TABS.map((tab) => ({
        key: tab.key,
        label: tab.label,
        count: statusCounts.get(tab.key) ?? 0,
      })),
    [statusCounts]
  );

  const docTabs = useMemo(() => {
    const totalForStatus = toInteger(getAtPath(summary, ["total_records"])) ?? 0;
    return [
      { key: "ALL", label: "All Documents", count: totalForStatus },
      ...GSTR2B_DOC_TYPES.map((config) => {
        const key = config.key;
        return {
          key,
          label: config.label,
          count: docCounts.get(key) ?? 0,
        };
      }),
    ];
  }, [docCounts, summary]);

  const pageRecordIds = useMemo(
    () =>
      records
        .map((row) => toInteger(row.id))
        .filter((id): id is number => id !== null),
    [records]
  );

  const allPageSelected = useMemo(
    () => !selectAllFiltered && pageRecordIds.length > 0 && pageRecordIds.every((id) => selectedIds.has(id)),
    [pageRecordIds, selectAllFiltered, selectedIds]
  );

  const selectedCount = selectedIds.size;
  const actionableCount = selectAllFiltered ? total : selectedCount;
  const hasActionSelection = actionableCount > 0;
  const portalFileTypeHint =
    IMS_PORTAL_FILE_TYPE_OPTIONS.find((option) => option.value === portalFileType)?.hint || "";
  const portalDownloadModeHint =
    IMS_PORTAL_DOWNLOAD_MODE_OPTIONS.find((option) => option.value === portalDownloadMode)?.hint || "";
  const portalBusy = portalInteractiveBusy || portalFetchBusy || portalCaptchaBusy || portalPushBusy;
  const scopeLabel =
    filters.filterMode === "range"
      ? [filters.startDate || "Start", filters.endDate || "End"].join(" to ")
      : filters.returnPeriod
        ? formatPeriodLabel(filters.returnPeriod)
        : "Full financial year";

  const toggleSelectAllOnPage = (checked: boolean) => {
    if (selectAllFiltered) return;
    setSelectedIds((previous) => {
      const next = new Set(previous);
      pageRecordIds.forEach((id) => {
        if (checked) {
          next.add(id);
        } else {
          next.delete(id);
        }
      });
      return next;
    });
  };

  const toggleRecordSelection = (recordId: number, checked: boolean) => {
    if (selectAllFiltered) return;
    setSelectedIds((previous) => {
      const next = new Set(previous);
      if (checked) {
        next.add(recordId);
      } else {
        next.delete(recordId);
      }
      return next;
    });
  };

  const applyAction = async (actionStatus: ImsActionStatus) => {
    if (!context?.clientId || !filters.financialYearId || !hasActionSelection) return;
    setActionBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      const actionFilters: Record<string, string | number | boolean> = {
        ...buildParams(filters, { withPeriod: true, withRange: true }),
        status: activeStatus,
      };
      if (activeDocConfig) {
        actionFilters.document_type = activeDocConfig.docType ?? activeDocConfig.key;
        actionFilters.is_rejected = Boolean(activeDocConfig.rejected);
      }
      if (normalizedSearchFilter) actionFilters.search = normalizedSearchFilter;
      if (normalizedGstinFilter) actionFilters.gstin = normalizedGstinFilter;

      const response = await api.post(`/compliance/gst/ims/records/${context.clientId}/actions`, {
        financialYearId: Number(filters.financialYearId),
        recordIds: selectAllFiltered ? [] : Array.from(selectedIds),
        applyAllFiltered: selectAllFiltered,
        filters: actionFilters,
        actionStatus,
        notes: actionNotes.trim() || undefined,
      });
      const fallbackCount = actionableCount;
      setMessage(parseImportMessage(response.data, `Updated IMS action for ${fallbackCount} record(s).`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update IMS action."));
    } finally {
      setActionBusy(false);
    }
  };

  const pushImsActionsToPortal = async () => {
    if (!context?.clientId) {
      setErrorMessage("Select a client before pushing IMS actions to GST portal.");
      return;
    }
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before pushing IMS actions to GST portal.");
      return;
    }
    if (!hasActionSelection) {
      setErrorMessage("Select IMS rows or tick Select all filtered records before pushing to GST portal.");
      return;
    }
    const selectionText = selectAllFiltered
      ? `${formatMetricNumber(total)} filtered record(s)`
      : `${formatMetricNumber(selectedCount)} selected record(s)`;
    if (
      !window.confirm(
        `This will open the GST portal browser and push local Accepted/Rejected/Pending IMS actions for ${selectionText}. Continue?`
      )
    ) {
      return;
    }
    setPortalPushBusy(true);
    setPortalPushStatus("Opening GST portal. Enter captcha and login in the browser window.");
    setMessage("");
    setErrorMessage("");
    try {
      const actionFilters: Record<string, string | number | boolean> = {
        ...buildParams(filters, { withPeriod: true, withRange: true }),
        status: activeStatus,
      };
      if (activeDocConfig) {
        actionFilters.document_type = activeDocConfig.docType ?? activeDocConfig.key;
        actionFilters.is_rejected = Boolean(activeDocConfig.rejected);
      }
      if (normalizedSearchFilter) actionFilters.search = normalizedSearchFilter;
      if (normalizedGstinFilter) actionFilters.gstin = normalizedGstinFilter;

      const response = await api.post(
        `/compliance/gst/ims/push-portal-interactive/${context.clientId}`,
        {
          financialYearId: Number(filters.financialYearId),
          recordIds: selectAllFiltered ? [] : Array.from(selectedIds),
          applyAllFiltered: selectAllFiltered,
          filters: actionFilters,
          notes: actionNotes.trim() || undefined,
        },
        { timeout: 900000 }
      );
      const payload = extractData(response.data);
      const logs = getAtPath(payload, ["logs"]);
      if (Array.isArray(logs) && logs.length > 0) {
        setPortalLogsJson(JSON.stringify(logs, null, 2));
      }
      setMessage(parseImportMessage(response.data, "Pushed IMS actions to GST portal."));
      setSelectedIds(new Set());
      setSelectAllFiltered(false);
      await load();
    } catch (error: unknown) {
      const maybeLogs =
        getAtPath((error as { response?: { data?: unknown } })?.response?.data, ["data", "logs"]) ??
        getAtPath(extractData((error as { response?: { data?: unknown } })?.response?.data), ["logs"]);
      if (Array.isArray(maybeLogs) && maybeLogs.length > 0) {
        setPortalLogsJson(JSON.stringify(maybeLogs, null, 2));
        setPortalLogsOpen(true);
      }
      setErrorMessage(toErrorMessage(error, "Failed to push IMS actions to GST portal."));
    } finally {
      setPortalPushStatus("");
      setPortalPushBusy(false);
    }
  };

  const exportImsFile = async (selectedOnly = false, format: GstExportFormat = "csv") => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (selectedOnly && selectedIds.size === 0) return;
    setActionBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const params: Record<string, string | number | boolean> = {
        ...buildParams(filters, { withPeriod: true, withRange: true }),
        financialYearId: filters.financialYearId,
        status: activeStatus,
        format,
      };
      if (activeDocConfig) {
        params.document_type = activeDocConfig.docType ?? activeDocConfig.key;
        params.is_rejected = Boolean(activeDocConfig.rejected);
      }
      if (normalizedSearchFilter) params.search = normalizedSearchFilter;
      if (normalizedGstinFilter) params.gstin = normalizedGstinFilter;
      if (selectedOnly) {
        params.ids = Array.from(selectedIds).join(",");
      }
      const response = await api.get(`/compliance/gst/ims/export/${context.clientId}`, {
        params,
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `ims_${filters.financialYearId}_${filters.returnPeriod || "all"}_${activeStatus.toLowerCase()}.${format}`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to export IMS ${format.toUpperCase()}.`));
    } finally {
      setActionBusy(false);
    }
  };

  const reviewApproval = async (approvalId: number, decision: "APPROVE" | "REJECT") => {
    if (!context?.clientId || approvalId <= 0) return;
    setApprovalBusyId(approvalId);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.post(`/compliance/gst/ims/approvals/${context.clientId}/${approvalId}/decision`, {
        decision,
        reviewerNotes: approvalNote.trim() || undefined,
      });
      setMessage(parseImportMessage(response.data, decision === "APPROVE" ? "IMS approval completed." : "IMS request rejected."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to process IMS approval action."));
    } finally {
      setApprovalBusyId(null);
    }
  };

  const applySearchFilters = () => {
    setSearchFilter(searchInput.trim());
    setGstinFilter(gstinInput.trim().toUpperCase());
    setPage(1);
  };

  const clearSearchFilters = () => {
    setSearchInput("");
    setGstinInput("");
    setSearchFilter("");
    setGstinFilter("");
    setPage(1);
  };

  const onImsFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId) return;
    if (!filters.financialYearId) {
      setErrorMessage("Select a financial year before importing.");
      return;
    }
    const json = isJsonFile(file);
    if (!json && !filters.returnPeriod) {
      setErrorMessage("Return period is required for Excel uploads.");
      return;
    }

    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    body.append("uploadType", "ims");
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr2b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      const periodChanged = Boolean(detectedPeriod && json && detectedPeriod !== filters.returnPeriod);
      if (detectedPeriod && json) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "IMS file imported successfully."));
      if (!periodChanged) {
        await load();
      }
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import IMS file."));
    } finally {
      setUploading(false);
      if (imsFileInputRef.current) imsFileInputRef.current.value = "";
    }
  };

  const isRouteNotFoundError = (error: unknown): boolean => {
    const status = (error as { response?: { status?: number } })?.response?.status;
    if (status !== 404) return false;
    const text = toErrorMessage(error, "").trim().toLowerCase();
    return text.includes("route not found") || text.includes("not found");
  };

  const loadPortalCaptcha = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setPortalCaptchaBusy(true);
    setMessage("");
    setErrorMessage("");
    try {
      let response;
      try {
        response = await api.get(`/compliance/gst/ims/portal-captcha/${context.clientId}`, {
          params: {
            financialYearId: Number(filters.financialYearId),
          },
        });
      } catch (primaryError) {
        if (!isRouteNotFoundError(primaryError)) throw primaryError;
        response = await api.get("/compliance/gst/ims/portal-captcha", {
          params: {
            clientId: Number(context.clientId),
            financialYearId: Number(filters.financialYearId),
          },
        });
      }
      const payload = extractData(response.data);
      const token = toText(getAtPath(payload, ["captchaToken"]), "");
      const image = toText(getAtPath(payload, ["captchaImage"]), "");
      if (!token || !image) {
        throw new Error("Captcha response was incomplete.");
      }
      setPortalCaptchaToken(token);
      setPortalCaptchaImage(image);
      setPortalCaptchaValue("");
      setMessage(parseImportMessage(response.data, "Captcha loaded. Enter captcha and fetch IMS data."));
    } catch (error: unknown) {
      setPortalCaptchaToken("");
      setPortalCaptchaImage("");
      setPortalCaptchaValue("");
      setErrorMessage(toErrorMessage(error, "Failed to load GST portal captcha."));
    } finally {
      setPortalCaptchaBusy(false);
    }
  };

  const fetchImsFromPortalInteractive = async () => {
    if (!context?.clientId) return;
    setPortalInteractiveBusy(true);
    setPortalInteractiveStatus(
      portalFileType === "excel"
        ? "Opening browser window... Enter the captcha and click Login. The GST online IMS report will be downloaded if ready, or requested for generation."
        : portalDownloadMode === "generate_latest"
          ? "Opening browser window... Enter the captcha and click Login. GST will be asked to generate the latest IMS JSON file."
          : "Opening browser window... Enter the captcha and click Login. If GST already has a JSON file, it will be downloaded; otherwise generation will be requested."
    );
    setMessage("");
    setErrorMessage("");
    setPortalLastFileInfo("");
    try {
      const payload: Record<string, unknown> = {
        downloadMode: portalDownloadMode,
        portalFileType,
      };
      if (filters.financialYearId) {
        payload.financialYearId = Number(filters.financialYearId);
      }
      if (filters.filterMode === "period" && filters.returnPeriod) {
        payload.returnPeriod = filters.returnPeriod;
      }
      if (filters.filterMode === "range") {
        if (filters.startDate) payload.start_date = filters.startDate;
        if (filters.endDate) payload.end_date = filters.endDate;
      }
      let response;
      try {
        response = await api.post(
          `/compliance/gst/ims/fetch-portal-interactive/${context.clientId}`,
          payload,
          { timeout: GST_INTERACTIVE_PORTAL_TIMEOUT_MS }
        );
      } catch (primaryError) {
        if (!isRouteNotFoundError(primaryError)) throw primaryError;
        response = await api.post(
          "/compliance/gst/ims/fetch-portal-interactive",
          { ...payload, clientId: Number(context.clientId) },
          { timeout: GST_INTERACTIVE_PORTAL_TIMEOUT_MS }
        );
      }
      setPortalInteractiveStatus("");
      setMessage(parseImportMessage(response.data, "Fetched IMS from GST portal."));
      setPortalLastFileInfo(formatPortalFileInfo(response.data));
      await load();
    } catch (error: unknown) {
      const maybeLogs =
        getAtPath((error as { response?: { data?: unknown } })?.response?.data, ["data", "logs"]) ??
        getAtPath(extractData((error as { response?: { data?: unknown } })?.response?.data), ["logs"]);
      if (Array.isArray(maybeLogs) && maybeLogs.length > 0) {
        setPortalLogsJson(JSON.stringify(maybeLogs, null, 2));
        setPortalLogsOpen(true);
      }
      setPortalInteractiveStatus("");
      setErrorMessage(toErrorMessage(error, "Failed to fetch IMS from GST portal."));
    } finally {
      setPortalInteractiveBusy(false);
    }
  };

  const fetchImsFromPortal = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!portalCaptchaToken || !portalCaptchaValue.trim()) {
      setErrorMessage("Load captcha and enter its value before fetching from GST portal.");
      return;
    }
    setPortalFetchBusy(true);
    setMessage("");
    setErrorMessage("");
    setPortalLastFileInfo("");
    try {
      const payload: Record<string, unknown> = {
        financialYearId: Number(filters.financialYearId),
        captchaToken: portalCaptchaToken,
        captcha: portalCaptchaValue.trim(),
        downloadMode: portalDownloadMode,
        portalFileType,
      };
      if (filters.filterMode === "period" && filters.returnPeriod) {
        payload.returnPeriod = filters.returnPeriod;
      }
      if (filters.filterMode === "range") {
        if (filters.startDate) payload.start_date = filters.startDate;
        if (filters.endDate) payload.end_date = filters.endDate;
      }

      let response;
      try {
        response = await api.post(`/compliance/gst/ims/fetch-portal/${context.clientId}`, payload, { timeout: 480000 });
      } catch (primaryError) {
        if (!isRouteNotFoundError(primaryError)) throw primaryError;
        response = await api.post(
          "/compliance/gst/ims/fetch-portal",
          {
            ...payload,
            clientId: Number(context.clientId),
          },
          { timeout: 480000 }
        );
      }
      setMessage(parseImportMessage(response.data, "Fetched IMS from GST portal."));
      setPortalLastFileInfo(formatPortalFileInfo(response.data));
      await load();
    } catch (error: unknown) {
      const maybeLogs =
        getAtPath((error as { response?: { data?: unknown } })?.response?.data, ["data", "logs"]) ??
        getAtPath(extractData((error as { response?: { data?: unknown } })?.response?.data), ["logs"]);
      if (Array.isArray(maybeLogs) && maybeLogs.length > 0) {
        setPortalLogsJson(JSON.stringify(maybeLogs, null, 2));
        setPortalLogsOpen(true);
      }
      setErrorMessage(toErrorMessage(error, "Failed to fetch IMS from GST portal."));
    } finally {
      // Captcha session is one-time; force refresh for next attempt.
      setPortalCaptchaToken("");
      setPortalCaptchaImage("");
      setPortalCaptchaValue("");
      setPortalFetchBusy(false);
    }
  };

  const handlePortalCaptchaImageError = () => {
    setPortalCaptchaToken("");
    setPortalCaptchaImage("");
    setPortalCaptchaValue("");
    setErrorMessage("GST captcha image is invalid or blocked. Please click Load GST Captcha again.");
  };

  const loadPortalDebugLogs = async () => {
    if (!context?.clientId) return;
    setPortalLogsBusy(true);
    setErrorMessage("");
    try {
      let response;
      try {
        response = await api.get(`/compliance/gst/ims/portal-debug/${context.clientId}`, {
          params: {
            limit: 120,
            financialYearId: Number(filters.financialYearId || 0),
          },
        });
      } catch (primaryError) {
        if (!isRouteNotFoundError(primaryError)) throw primaryError;
        response = await api.get("/compliance/gst/ims/portal-debug", {
          params: {
            clientId: Number(context.clientId),
            limit: 120,
            financialYearId: Number(filters.financialYearId || 0),
          },
        });
      }
      const payload = extractData(response.data);
      const logs = getAtPath(payload, ["logs"]);
      const rows = Array.isArray(logs) ? logs : [];
      setPortalLogsJson(JSON.stringify(rows, null, 2));
      setPortalLogsOpen(true);
      if (rows.length === 0) {
        setMessage("No IMS portal debug logs available yet for current GSTIN.");
      }
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to load IMS portal debug logs."));
    } finally {
      setPortalLogsBusy(false);
    }
  };

  const portalFetchContent = (
    <div className="space-y-4">
      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Portal file</p>
        <div className="grid gap-3 md:grid-cols-2">
          {IMS_PORTAL_FILE_TYPE_OPTIONS.map((option) => {
            const active = option.value === portalFileType;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setPortalFileType(option.value)}
                disabled={portalInteractiveBusy || portalFetchBusy}
                className={`rounded-xl border p-3 text-left transition disabled:opacity-60 ${
                  active
                    ? "border-blue-300 bg-blue-50 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className={`text-sm font-semibold ${active ? "text-blue-800" : "text-slate-800"}`}>
                      {option.label}
                    </p>
                    <p className={`mt-1 text-xs leading-5 ${active ? "text-blue-700" : "text-slate-500"}`}>
                      {option.hint}
                    </p>
                  </div>
                  <span
                    className={`mt-0.5 h-4 w-4 rounded-full border ${
                      active ? "border-blue-600 bg-blue-600 shadow-[inset_0_0_0_3px_white]" : "border-slate-300"
                    }`}
                    aria-hidden="true"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">GST option</p>
        <div className="grid gap-3 md:grid-cols-2">
          {IMS_PORTAL_DOWNLOAD_MODE_OPTIONS.map((option) => {
            const active = option.value === portalDownloadMode;
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => setPortalDownloadMode(option.value)}
                disabled={portalInteractiveBusy || portalFetchBusy}
                className={`rounded-xl border p-3 text-left transition disabled:opacity-60 ${
                  active
                    ? "border-blue-300 bg-blue-50 shadow-sm"
                    : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className={`text-sm font-semibold ${active ? "text-blue-800" : "text-slate-800"}`}>
                      {option.label}
                    </p>
                    <p className={`mt-1 text-xs leading-5 ${active ? "text-blue-700" : "text-slate-500"}`}>
                      {option.hint}
                    </p>
                  </div>
                  <span
                    className={`mt-0.5 h-4 w-4 rounded-full border ${
                      active ? "border-blue-600 bg-blue-600 shadow-[inset_0_0_0_3px_white]" : "border-slate-300"
                    }`}
                    aria-hidden="true"
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {portalInteractiveStatus ? (
        <div className="flex items-center gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2">
          <span className="inline-block h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
          <p className="text-xs text-blue-700">{portalInteractiveStatus}</p>
        </div>
      ) : null}
      {portalLastFileInfo ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          {portalLastFileInfo}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border border-blue-200 bg-gradient-to-br from-blue-50 to-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Method 1</p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">Browser login</h3>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Opens the GST portal window. Enter captcha and login there; the app downloads or requests the selected IMS file.
              </p>
            </div>
            <span className="rounded-full bg-blue-100 px-2 py-1 text-[11px] font-semibold text-blue-700">
              Current stable
            </span>
          </div>
          <button
            type="button"
            onClick={() => void fetchImsFromPortalInteractive()}
            disabled={portalBusy || !context?.clientId}
            className="mt-4 h-9 w-full rounded-lg bg-blue-600 px-4 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-60"
          >
            {portalInteractiveBusy ? "Fetching..." : "Fetch from Portal"}
          </button>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Method 2</p>
              <h3 className="mt-1 text-base font-semibold text-slate-900">In-app captcha</h3>
              <p className="mt-1 text-xs leading-5 text-slate-600">
                Load captcha here and fetch without opening the visible GST browser window.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadPortalCaptcha()}
              disabled={portalBusy || !context?.clientId || !filters.financialYearId}
              className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {portalCaptchaBusy ? "Loading..." : portalCaptchaImage ? "Refresh Captcha" : "Load GST Captcha"}
            </button>
          </div>

          {portalCaptchaImage ? (
            <div className="mt-4 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">GST Captcha</label>
                <img
                  src={portalCaptchaImage}
                  alt="GST captcha"
                  className="h-10 w-auto rounded border border-slate-300 bg-white"
                  onError={handlePortalCaptchaImageError}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Captcha value</label>
                <input
                  value={portalCaptchaValue}
                  onChange={(event) => setPortalCaptchaValue(event.target.value.trim())}
                  placeholder="Enter captcha"
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[170px]"
                  maxLength={10}
                />
              </div>
              <button
                type="button"
                onClick={() => void fetchImsFromPortal()}
                disabled={portalFetchBusy || portalCaptchaBusy || !portalCaptchaToken || !portalCaptchaValue.trim()}
                className="h-9 rounded-lg bg-primary-600 px-4 text-sm font-medium text-white hover:bg-primary-700 disabled:opacity-60"
              >
                {portalFetchBusy ? "Fetching IMS..." : "Fetch IMS From GST Portal"}
              </button>
            </div>
          ) : (
            <div className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-3 text-xs text-slate-500">
              Captcha will appear here after loading. This method uses the same portal file and GST option selected above.
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
        <button
          type="button"
          onClick={() => imsFileInputRef.current?.click()}
          disabled={uploading || !context?.clientId}
          className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          {uploading ? "Importing..." : "Import IMS JSON / Excel"}
        </button>
        {[portalFileTypeHint, portalDownloadModeHint].filter(Boolean).map((hint) => (
          <span key={hint} className="text-[11px] text-slate-500">
            {hint}
          </span>
        ))}
        <input
          ref={imsFileInputRef}
          type="file"
          accept=".json,.xlsx,.xls,.csv"
          className="hidden"
          onChange={(event) => void onImsFileSelected(event.target.files?.[0] || null)}
        />
      </div>

      {portalLogsOpen ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50">
          <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2">
            <p className="text-xs font-semibold text-slate-700">IMS Portal Fetch Logs</p>
            <button
              type="button"
              onClick={() => setPortalLogsOpen(false)}
              className="h-7 px-2 rounded border border-slate-200 text-xs text-slate-600 hover:bg-slate-100"
            >
              Close
            </button>
          </div>
          <pre className="max-h-80 overflow-auto whitespace-pre px-3 py-2 text-[11px] leading-5 text-slate-700">
            {portalLogsJson || "No logs available."}
          </pre>
        </div>
      ) : null}
    </div>
  );

  const recordFiltersContent = (
    <div className="flex flex-wrap items-end gap-2">
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1">Search</label>
        <input
          value={searchInput}
          onChange={(event) => setSearchInput(event.target.value)}
          placeholder="Invoice, supplier, or trade name"
          className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[280px]"
        />
      </div>
      <div>
        <label className="block text-[11px] font-medium text-slate-500 mb-1">Supplier GSTIN</label>
        <input
          value={gstinInput}
          onChange={(event) => setGstinInput(event.target.value.toUpperCase())}
          placeholder="29ABCDE1234F1Z5"
          className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px]"
          maxLength={15}
        />
      </div>
      <button
        type="button"
        onClick={applySearchFilters}
        className="h-9 px-3 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
      >
        Apply Filters
      </button>
      <button
        type="button"
        onClick={clearSearchFilters}
        disabled={!normalizedSearchFilter && !normalizedGstinFilter && !searchInput && !gstinInput}
        className="h-9 px-3 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        Clear Filters
      </button>
    </div>
  );

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="IMS"
        subtitle="Invoice Management System actions for GSTR-2B records."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
        actions={
          <>
            <HelpTooltip title="How IMS Works">
              <span className="block">Open or pending records stay open until you act or GSTR-3B is filed.</span>
              <span className="mt-1 block">Pending rows can become deemed accepted after GSTR-3B filing.</span>
              <span className="mt-1 block">Manual actions here override portal status and keep an approval/audit trail.</span>
              <span className="mt-1 block">Use filters, exports, and bulk actions for period-wise IMS closure.</span>
            </HelpTooltip>
            <button
              type="button"
              onClick={() => setPortalFetchPanelOpen(true)}
              disabled={!context?.clientId}
              className="h-9 rounded-lg bg-blue-600 px-3 text-sm font-medium text-white shadow-sm hover:bg-blue-700 disabled:opacity-50"
            >
              GST Portal Fetch
            </button>
          </>
        }
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          onRefresh={() => void load()}
          refreshing={loading}
        />
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      {portalFetchPanelOpen && typeof document !== "undefined"
        ? createPortal(
            <div
              className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 px-4 py-6"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ims-portal-fetch-title"
            >
              <div className="w-full max-w-5xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4">
                  <div>
                    <h2 id="ims-portal-fetch-title" className="text-base font-semibold text-slate-900">
                      GST Portal Fetch
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Scope: {scopeLabel}. Choose the portal file and GST option once; both fetch methods use the same setting.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadPortalDebugLogs()}
                      disabled={portalLogsBusy || !context?.clientId}
                      className="h-8 px-3 rounded-lg border border-amber-300 text-xs font-medium text-amber-700 hover:bg-amber-50 disabled:opacity-50"
                    >
                      {portalLogsBusy ? "Loading Logs..." : "View Fetch Logs"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setPortalFetchPanelOpen(false)}
                      className="h-8 rounded-lg border border-slate-200 px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      Close
                    </button>
                  </div>
                </div>
                {errorMessage || message ? (
                  <div className="space-y-2 border-b border-slate-100 px-5 py-3">
                    <MessageBanner message={errorMessage} type="error" />
                    <MessageBanner message={message} type="success" />
                  </div>
                ) : null}
                <div className="max-h-[calc(100vh-12rem)] overflow-auto p-5">{portalFetchContent}</div>
              </div>
            </div>,
            document.body
          )
        : null}

      <Section
        title="IMS Summary"
        subtitle={
          total > 0
            ? `Selected records: ${formatMetricNumber(total)} | Selected for action: ${formatMetricNumber(actionableCount)}${selectAllFiltered ? " (all filtered)" : ""}`
            : "Status and tax summary for selected filters"
        }
      >
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Action Status" subtitle="Filter by IMS action status">
        <TabStrip tabs={statusTabs} activeKey={activeStatus} onChange={(key) => setActiveStatus(key as ImsStatusKey)} />
      </Section>

      <Section title="Document Type" subtitle="Filter records by GSTR-2B document type">
        <TabStrip tabs={docTabs} activeKey={activeDocTab} onChange={setActiveDocTab} />
      </Section>


      <Section title="Actions & Approvals" subtitle="Apply selected IMS actions and review approval requests in one place">
        <div className="grid gap-4 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.35fr)]">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-slate-900">Bulk Actions</p>
                <p className="mt-0.5 text-xs text-slate-500">Export filtered rows or apply an IMS action to selected records.</p>
              </div>
              <span className="rounded-full bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 ring-1 ring-slate-200">
                {formatMetricNumber(actionableCount)} selected
              </span>
            </div>
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={selectAllFiltered}
                    onChange={(event) => {
                      const checked = event.target.checked;
                      setSelectAllFiltered(checked);
                      if (checked) setSelectedIds(new Set());
                    }}
                    disabled={loading || total <= 0}
                  />
                  Select all filtered records ({formatMetricNumber(total)})
                </label>
                <span className="text-slate-500">
                  {selectAllFiltered
                    ? "Bulk action will apply to the full filtered result set."
                    : "Manual mode: select rows on the current page."}
                </span>
              </div>
              <div className="rounded-lg border border-blue-200 bg-white p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-slate-800">GST Portal Sync</p>
                    <p className="mt-0.5 text-[11px] leading-5 text-slate-500">
                      Pushes only local Accepted/Rejected/Pending rows that differ from GST portal status. GSTR-3B locked rows are skipped.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void pushImsActionsToPortal()}
                    disabled={portalBusy || !context?.clientId || !filters.financialYearId}
                    className="h-8 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {portalPushBusy ? "Pushing..." : "Push to GST Portal"}
                  </button>
                </div>
                {portalPushStatus ? (
                  <div className="mt-2 flex items-center gap-2 rounded-md bg-blue-50 px-2 py-1.5 text-[11px] text-blue-700">
                    <span className="h-2 w-2 rounded-full bg-blue-500 animate-pulse" />
                    {portalPushStatus}
                  </div>
                ) : null}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void exportImsFile(false, "csv")}
                  disabled={actionBusy || loading || total === 0}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Export Filtered CSV
                </button>
                <button
                  type="button"
                  onClick={() => void exportImsFile(true, "csv")}
                  disabled={actionBusy || selectedCount === 0 || selectAllFiltered}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Export Selected CSV
                </button>
                <button
                  type="button"
                  onClick={() => void exportImsFile(false, "xlsx")}
                  disabled={actionBusy || loading || total === 0}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Export Filtered Excel
                </button>
                <button
                  type="button"
                  onClick={() => void exportImsFile(true, "xlsx")}
                  disabled={actionBusy || selectedCount === 0 || selectAllFiltered}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Export Selected Excel
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void applyAction("ACCEPTED")}
                  disabled={actionBusy || !hasActionSelection}
                  className="h-8 px-3 rounded-lg bg-emerald-600 text-white text-xs font-medium hover:bg-emerald-700 disabled:opacity-50"
                >
                  Mark Accepted
                </button>
                <button
                  type="button"
                  onClick={() => void applyAction("REJECTED")}
                  disabled={actionBusy || !hasActionSelection}
                  className="h-8 px-3 rounded-lg bg-red-600 text-white text-xs font-medium hover:bg-red-700 disabled:opacity-50"
                >
                  Mark Rejected
                </button>
                <button
                  type="button"
                  onClick={() => void applyAction("PENDING")}
                  disabled={actionBusy || !hasActionSelection}
                  className="h-8 px-3 rounded-lg bg-amber-500 text-white text-xs font-medium hover:bg-amber-600 disabled:opacity-50"
                >
                  Mark Pending
                </button>
                <button
                  type="button"
                  onClick={() => void applyAction("NO_ACTION")}
                  disabled={actionBusy || !hasActionSelection}
                  className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Clear to No Action
                </button>
              </div>
              <textarea
                value={actionNotes}
                onChange={(event) => setActionNotes(event.target.value)}
                placeholder="Optional notes for action log"
                className="w-full min-h-[84px] rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800"
              />
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-slate-900">Approval Queue</p>
                <p className="mt-0.5 text-xs text-slate-500">Review pending and historical IMS action approvals.</p>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">Approval Status</label>
                <select
                  value={approvalStatus}
                  onChange={(event) => setApprovalStatus(event.target.value as ImsApprovalStatusFilter)}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[170px]"
                >
                  <option value="PENDING">Pending</option>
                  <option value="APPROVED">Approved</option>
                  <option value="REJECTED">Rejected</option>
                  <option value="ALL">All</option>
                </select>
              </div>
            </div>
            {approvalRows.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-6 text-center">
                <p className="text-sm text-slate-500">
                  {loading ? "Loading approval queue..." : `No ${approvalStatus.toLowerCase()} approval requests found.`}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <textarea
                  value={approvalNote}
                  onChange={(event) => setApprovalNote(event.target.value)}
                  placeholder="Optional reviewer note for approve/reject"
                  className="w-full min-h-[64px] rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800"
                />
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="overflow-auto">
                    <table className="min-w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold">Request #</th>
                          <th className="px-3 py-2 text-left font-semibold">Requested At</th>
                          <th className="px-3 py-2 text-left font-semibold">Requested By</th>
                          <th className="px-3 py-2 text-left font-semibold">Action</th>
                          <th className="px-3 py-2 text-left font-semibold">Status</th>
                          <th className="px-3 py-2 text-left font-semibold">Record Count</th>
                          <th className="px-3 py-2 text-left font-semibold">Applied Count</th>
                          <th className="px-3 py-2 text-left font-semibold">Periods</th>
                          <th className="px-3 py-2 text-left font-semibold">Notes</th>
                          <th className="px-3 py-2 text-left font-semibold">Reviewed By</th>
                          <th className="px-3 py-2 text-left font-semibold">Reviewed At</th>
                          <th className="px-3 py-2 text-left font-semibold">Decision</th>
                        </tr>
                      </thead>
                      <tbody>
                        {approvalRows.map((row, index) => {
                          const approvalId = toInteger(row.id) ?? -1;
                          const approvalStatusLabel = toText(row.approval_status ?? null, "-").toUpperCase();
                          const isPending = approvalStatusLabel === "PENDING";
                          const periodsRaw = row.periods;
                          const periods = Array.isArray(periodsRaw)
                            ? periodsRaw.map((item) => toText(item, "")).filter(Boolean).map((period) => formatPeriodLabel(period))
                            : [];
                          return (
                            <tr key={`${approvalId}-${index}`} className="border-t border-slate-100">
                              <td className="px-3 py-2 text-slate-700">#{approvalId > 0 ? approvalId : "-"}</td>
                              <td className="px-3 py-2 text-slate-700">{formatDateLabel(row.requested_at ?? null)}</td>
                              <td className="px-3 py-2 text-slate-700">{toText(row.requested_by_name ?? null, "-")}</td>
                              <td className="px-3 py-2 text-slate-700">{formatImsStatusLabel(toText(row.action_status ?? null, "NO_ACTION"))}</td>
                              <td className="px-3 py-2 text-slate-700">{approvalStatusLabel}</td>
                              <td className="px-3 py-2 text-slate-700">{formatCell(toNumber(row.record_count) ?? 0)}</td>
                              <td className="px-3 py-2 text-slate-700">{formatCell(toNumber(row.applied_count) ?? 0)}</td>
                              <td className="px-3 py-2 text-slate-700">{periods.length ? periods.join(", ") : "-"}</td>
                              <td className="px-3 py-2 text-slate-700 max-w-[360px]" title={toText(row.request_notes ?? null, "")}>{toText(row.request_notes ?? null, "-")}</td>
                              <td className="px-3 py-2 text-slate-700">{toText(row.reviewed_by_name ?? null, "-")}</td>
                              <td className="px-3 py-2 text-slate-700">{formatDateLabel(row.reviewed_at ?? null)}</td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  {isPending ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => void reviewApproval(approvalId, "APPROVE")}
                                        disabled={approvalId <= 0 || approvalBusyId === approvalId}
                                        className="h-7 px-2 rounded border border-emerald-200 text-[11px] text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                                      >
                                        {approvalBusyId === approvalId ? "Working..." : "Approve"}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => void reviewApproval(approvalId, "REJECT")}
                                        disabled={approvalId <= 0 || approvalBusyId === approvalId}
                                        className="h-7 px-2 rounded border border-red-200 text-[11px] text-red-700 hover:bg-red-50 disabled:opacity-50"
                                      >
                                        {approvalBusyId === approvalId ? "Working..." : "Reject"}
                                      </button>
                                    </>
                                  ) : (
                                    <span className="text-[11px] text-slate-500">Already reviewed</span>
                                  )}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                <TablePagination
                  page={approvalPage}
                  pageSize={approvalPageSize}
                  totalRows={approvalTotal}
                  hideWhenSinglePage
                  onPageChange={setApprovalPage}
                  onPageSizeChange={(nextPageSize) => {
                    setApprovalPageSize(nextPageSize);
                    setApprovalPage(1);
                  }}
                />
              </div>
            )}
          </div>
        </div>
      </Section>

      <Section
        title="IMS Records"
        subtitle="Clean IMS data grid with portal status, manual action, supplier, invoice, and tax values."
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={loading}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loading ? "Refreshing..." : "Refresh"}
            </button>
            <button
              onClick={() => {
                setSelectedIds(new Set());
                setSelectAllFiltered(false);
              }}
              disabled={!hasActionSelection}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Clear Selection
            </button>
          </div>
        }
      >
        <div className="mb-4 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Record Filters</p>
              <p className="mt-0.5 text-xs text-slate-500">Search within IMS records before export or action.</p>
            </div>
            {normalizedSearchFilter || normalizedGstinFilter ? (
              <span className="rounded-full bg-blue-100 px-2 py-1 text-[11px] font-semibold text-blue-700">
                Filters applied
              </span>
            ) : null}
          </div>
          {recordFiltersContent}
        </div>
        {records.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center">
            <p className="text-sm font-medium text-slate-700">
              {loading ? "Loading IMS records..." : "No IMS records found for selected filters."}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Try changing the status/document filters or fetching IMS from the GST portal.
            </p>
          </div>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="rounded-full bg-white px-2 py-1 ring-1 ring-slate-200">
                  Showing {formatMetricNumber(records.length)} of {formatMetricNumber(total)}
                </span>
                <span className="rounded-full bg-white px-2 py-1 ring-1 ring-slate-200">
                  Selected {formatMetricNumber(actionableCount)}
                </span>
                {selectAllFiltered ? (
                  <span className="rounded-full bg-amber-100 px-2 py-1 text-amber-700 ring-1 ring-amber-200">
                    All filtered rows selected
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-500">Tip: first two columns stay pinned while scrolling.</p>
            </div>
            <div className="max-h-[68vh] overflow-auto">
              <table className="min-w-full text-xs whitespace-nowrap">
                <thead className="sticky top-0 z-20 bg-slate-50 text-slate-600 shadow-[0_1px_0_#e2e8f0]">
                  <tr>
                    <th className="sticky left-0 z-30 w-12 bg-slate-50 px-3 py-2 text-left font-semibold">
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        onChange={(event) => toggleSelectAllOnPage(event.target.checked)}
                        disabled={selectAllFiltered}
                        aria-label="Select all rows on current page"
                      />
                    </th>
                    <th className="sticky left-[48px] z-30 bg-slate-50 px-3 py-2 text-left font-semibold">Status</th>
                    <th className="px-3 py-2 text-left font-semibold">As per GST Portal IMS Status</th>
                    <th className="px-3 py-2 text-left font-semibold">Local IMS Status</th>
                    <th className="px-3 py-2 text-left font-semibold">Portal Sync</th>
                    <th className="px-3 py-2 text-left font-semibold">Document</th>
                    <th className="px-3 py-2 text-left font-semibold">Return Period</th>
                    <th className="px-3 py-2 text-left font-semibold">Invoice Number</th>
                    <th className="px-3 py-2 text-left font-semibold">Invoice Date</th>
                    <th className="px-3 py-2 text-left font-semibold">Supplier</th>
                    <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                    <th className="px-3 py-2 text-left font-semibold">Place of Supply</th>
                    <th className="px-3 py-2 text-right font-semibold">Taxable Value</th>
                    <th className="px-3 py-2 text-right font-semibold">IGST</th>
                    <th className="px-3 py-2 text-right font-semibold">CGST</th>
                    <th className="px-3 py-2 text-right font-semibold">SGST</th>
                    <th className="px-3 py-2 text-right font-semibold">CESS</th>
                    <th className="px-3 py-2 text-right font-semibold">Tax Total</th>
                    <th className="px-3 py-2 text-right font-semibold">Invoice Value</th>
                    <th className="px-3 py-2 text-left font-semibold">Source Form</th>
                    <th className="px-3 py-2 text-left font-semibold">Filing Status</th>
                    <th className="px-3 py-2 text-left font-semibold">Action Blocked</th>
                    <th className="px-3 py-2 text-left font-semibold">Remarks Blocked</th>
                    <th className="px-3 py-2 text-left font-semibold">GSTR-3B Filed</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((row, index) => {
                    const rowId = toInteger(row.id) ?? -1;
                    const checked = rowId > 0 && selectedIds.has(rowId);
                    const rawPortalAction = pickImsValue(row, [], ["action", "imsStatus", "ims_status", "status"]);
                    const sourceStatusValue = row.source_ims_status ?? rawPortalAction ?? "NO_ACTION";
                    const igst = pickImsNumber(row, ["igst"], ["igst", "iamt"]);
                    const cgst = pickImsNumber(row, ["cgst"], ["cgst", "camt"]);
                    const sgst = pickImsNumber(row, ["sgst"], ["sgst", "samt"]);
                    const cess = pickImsNumber(row, ["cess"], ["cess", "csamt"]);
                    const totalTax = igst + cgst + sgst + cess;
                    const taxableValue = pickImsNumber(row, ["taxable_value"], ["taxableValue", "taxable_value", "txval"]);
                    const invoiceValue = pickImsNumber(row, ["invoice_value"], ["invoiceValue", "invoice_value", "val"]);
                    const documentType = toText(pickImsValue(row, ["document_type"], ["inv_typ", "invoice_type", "documentType", "document_type"]), "UNKNOWN");
                    const returnPeriod = pickImsValue(row, ["return_period"], ["rtnprd", "returnPeriod", "return_period", "fp"]);
                    const invoiceNumber = toText(pickImsValue(row, ["invoice_number"], ["inum", "invoiceNumber", "invoice_number"]), "-");
                    const invoiceDate = pickImsValue(row, ["invoice_date"], ["idt", "invoiceDate", "invoice_date"]);
                    const supplierName =
                      toText(
                        pickImsValue(row, ["supplier_name", "trade_name"], ["tradenm", "trdnm", "supplierName", "supplier_name", "tradeName", "trade_name", "lgnm"]),
                        ""
                      ).trim() || "-";
                    const supplierGstin = toText(pickImsValue(row, ["supplier_gstin"], ["stin", "ctin", "supplierGstin", "supplier_gstin"]), "-");
                    const placeOfSupply = pickImsValue(row, ["place_of_supply"], ["pos", "placeOfSupply", "place_of_supply"]);
                    const sourceForm =
                      pickImsValue(row, [], ["srcform", "sourceForm"]) ??
                      pickImsValue(row, ["source_type"], ["sourceType", "source_type"]);
                    const filingStatus = pickImsValue(row, [], ["srcfilstatus", "sourceFilingStatus", "filingStatus"]);
                    const actionBlocked = pickImsValue(row, [], ["ispendactblocked", "isPendingActionBlocked"]);
                    const remarksBlocked = pickImsValue(row, [], ["is_remarks_blocked", "isRemarksBlocked"]);
                    const rejected = row.is_rejected === true || toText(row.is_rejected ?? null, "").toLowerCase() === "true";
                    const gstr3bFiled = row.gstr3b_filed === true || toText(row.gstr3b_filed ?? null, "").toLowerCase() === "true";
                    const docLabel = `${documentType}${rejected ? " (Rejected)" : ""}`;
                    const portalStatusNormalized = normalizeImsStatus(toText(sourceStatusValue, "NO_ACTION"));
                    const sourceStatus = formatImsStatusLabel(portalStatusNormalized);
                    const manualStatusRaw = toText(row.manual_action_status ?? null, "");
                    const localStatusNormalized = manualStatusRaw ? normalizeImsStatus(manualStatusRaw) : "";
                    const manualStatus = manualStatusRaw ? formatImsStatusLabel(manualStatusRaw) : "-";
                    const effectiveStatus = normalizeImsStatus(
                      manualStatusRaw || row.effective_status || row.source_ims_status || rawPortalAction || "NO_ACTION"
                    );
                    const portalPushableStatuses = ["ACCEPTED", "REJECTED", "PENDING"];
                    const syncLabel = gstr3bFiled
                      ? "Locked"
                      : !localStatusNormalized
                        ? "No local action"
                        : localStatusNormalized === portalStatusNormalized
                          ? "In sync"
                          : portalPushableStatuses.includes(localStatusNormalized)
                            ? "Ready to push"
                            : "Not pushable";
                    const syncClass =
                      syncLabel === "Ready to push"
                        ? "bg-blue-100 border-blue-200 text-blue-700"
                        : syncLabel === "In sync"
                          ? "bg-emerald-100 border-emerald-200 text-emerald-700"
                          : syncLabel === "Locked"
                            ? "bg-slate-100 border-slate-200 text-slate-600"
                            : "bg-amber-100 border-amber-200 text-amber-700";
                    return (
                      <tr key={`${rowId}-${index}`} className="group border-t border-slate-100 hover:bg-slate-50/70">
                        <td className="sticky left-0 z-10 bg-white px-3 py-2 group-hover:bg-slate-50">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(event) => {
                              if (rowId > 0) toggleRecordSelection(rowId, event.target.checked);
                            }}
                            disabled={rowId <= 0 || selectAllFiltered}
                            aria-label={`Select IMS row ${rowId}`}
                          />
                        </td>
                        <td className="sticky left-[48px] z-10 bg-white px-3 py-2 align-top shadow-[1px_0_0_#e2e8f0] group-hover:bg-slate-50">
                          <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${imsStatusClass(effectiveStatus)}`}>
                            {formatImsStatusLabel(effectiveStatus)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-700 align-top">{sourceStatus}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{manualStatus}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">
                          <span className={`inline-flex rounded border px-2 py-0.5 text-[11px] font-semibold ${syncClass}`}>
                            {syncLabel}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-700 align-top">{docLabel}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatPeriodLabel(returnPeriod)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top" title={invoiceNumber}>
                          {invoiceNumber}
                        </td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatDateLabel(invoiceDate)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top" title={supplierName}>
                          {supplierName}
                        </td>
                        <td className="px-3 py-2 text-slate-700 align-top">{supplierGstin}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatCell(placeOfSupply)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(taxableValue)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(igst)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(cgst)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(sgst)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(cess)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(totalTax)}</td>
                        <td className="px-3 py-2 text-slate-700 text-right align-top">{formatCell(invoiceValue)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatCell(sourceForm)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatCell(filingStatus)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatImsFlag(actionBlocked)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{formatImsFlag(remarksBlocked)}</td>
                        <td className="px-3 py-2 text-slate-700 align-top">{gstr3bFiled ? "Yes" : "No"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalRows={total}
              hideWhenSinglePage
              onPageChange={setPage}
              onPageSizeChange={(nextPageSize) => {
                setPageSize(nextPageSize);
                setPage(1);
              }}
            />
          </div>
        )}
      </Section>
    </div>
  );
}

type Gstr3bPortalRow = {
  label: string;
  cells: Array<string | null>;
  tone?: "normal" | "muted" | "strong";
};

const GSTR3B_AMOUNT_FORMATTER = new Intl.NumberFormat("en-IN", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatGstr3bAmount(value: number): string {
  return GSTR3B_AMOUNT_FORMATTER.format(value);
}

function getGstr3bNumber(record: TableRow | null | undefined, field: string): number {
  if (!record) return 0;
  return toNumber(record[field] ?? null) ?? 0;
}

function Gstr3bPortalTable({
  columns,
  rows,
  record,
}: {
  columns: string[];
  rows: Gstr3bPortalRow[];
  record: TableRow | null;
}) {
  return (
    <div className="border border-slate-200 rounded-lg overflow-hidden">
      <div className="overflow-auto">
        <table className="min-w-full text-xs whitespace-nowrap">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-3 py-2 font-semibold whitespace-nowrap min-w-[340px]">Nature of Supplies</th>
              {columns.map((column) => (
                <th key={column} className="text-right px-3 py-2 font-semibold whitespace-nowrap">
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => {
              const isStrong = row.tone === "strong";
              const rowClass = row.tone === "muted" ? "bg-slate-50" : row.tone === "strong" ? "bg-sky-50" : "";
              return (
                <tr key={`${row.label}-${rowIndex}`} className={`border-t border-slate-100 ${rowClass}`}>
                  <td className={`px-3 py-2 text-slate-700 whitespace-nowrap ${isStrong ? "font-semibold text-slate-900" : ""}`}>
                    {row.label}
                  </td>
                  {row.cells.map((field, index) => (
                    <td
                      key={`${row.label}-${rowIndex}-${index}`}
                      className={`px-3 py-2 text-right whitespace-nowrap ${isStrong ? "font-semibold text-slate-900" : "text-slate-700"}`}
                    >
                      {field ? formatGstr3bAmount(getGstr3bNumber(record, field)) : "-"}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Gstr3bMonthlyMatrix({
  title,
  rows,
  months,
  recordsByPeriod,
}: {
  title: string;
  rows: Array<{ label: string; field: string }>;
  months: Array<{ period: string; label: string }>;
  recordsByPeriod: Record<string, TableRow>;
}) {
  if (!months.length) {
    return <p className="text-sm text-slate-500">No month-on-month records found for selected financial year.</p>;
  }
  return (
    <div className="space-y-2">
      <p className="text-xs font-semibold text-slate-700">{title}</p>
      <div className="border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-auto">
          <table className="min-w-full text-xs whitespace-nowrap">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="text-left px-3 py-2 font-semibold whitespace-nowrap min-w-[320px]">Particulars</th>
                {months.map((month) => (
                  <th key={month.period} className="text-right px-3 py-2 font-semibold whitespace-nowrap min-w-[92px]">
                    {month.label}
                  </th>
                ))}
                <th className="text-right px-3 py-2 font-semibold whitespace-nowrap bg-sky-50 min-w-[108px]">Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const monthValues = months.map((month) => getGstr3bNumber(recordsByPeriod[month.period], row.field));
                const total = monthValues.reduce((sum, value) => sum + value, 0);
                return (
                  <tr key={row.field} className="border-t border-slate-100">
                    <td className="px-3 py-2 text-slate-700 whitespace-nowrap">{row.label}</td>
                    {monthValues.map((value, index) => (
                      <td key={`${row.field}-${index}`} className="px-3 py-2 text-right text-slate-700 whitespace-nowrap">
                        {formatGstr3bAmount(value)}
                      </td>
                    ))}
                    <td className="px-3 py-2 text-right font-semibold text-slate-900 whitespace-nowrap bg-sky-50">
                      {formatGstr3bAmount(total)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function GstGstr3bPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [monthlyPeriods, setMonthlyPeriods] = useState<TableRow[]>([]);
  const [monthlyRecordsByPeriod, setMonthlyRecordsByPeriod] = useState<Record<string, TableRow>>({});
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [actioning, setActioning] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [viewMode, setViewMode] = useState<"single" | "monthly">("single");

  const selectedRecord = useMemo(
    () => rows.find((row) => toText(row.return_period ?? null, "") === filters.returnPeriod) || rows[0] || null,
    [filters.returnPeriod, rows]
  );

  const monthColumns = useMemo(() => {
    return monthlyPeriods
      .map((month) => ({
        period: toText(month.period ?? null, ""),
        label: toText(month.label ?? null, ""),
      }))
      .filter((month) => Boolean(month.period));
  }, [monthlyPeriods]);

  const itcAvailableTotals = useMemo(
    () => ({
      igst:
        getGstr3bNumber(selectedRecord, "itc_import_goods_igst") +
        getGstr3bNumber(selectedRecord, "itc_import_services_igst") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_igst") +
        getGstr3bNumber(selectedRecord, "itc_isd_igst") +
        getGstr3bNumber(selectedRecord, "itc_other_igst"),
      cgst:
        getGstr3bNumber(selectedRecord, "itc_import_goods_cgst") +
        getGstr3bNumber(selectedRecord, "itc_import_services_cgst") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_cgst") +
        getGstr3bNumber(selectedRecord, "itc_isd_cgst") +
        getGstr3bNumber(selectedRecord, "itc_other_cgst"),
      sgst:
        getGstr3bNumber(selectedRecord, "itc_import_goods_sgst") +
        getGstr3bNumber(selectedRecord, "itc_import_services_sgst") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_sgst") +
        getGstr3bNumber(selectedRecord, "itc_isd_sgst") +
        getGstr3bNumber(selectedRecord, "itc_other_sgst"),
      cess:
        getGstr3bNumber(selectedRecord, "itc_import_goods_cess") +
        getGstr3bNumber(selectedRecord, "itc_import_services_cess") +
        getGstr3bNumber(selectedRecord, "itc_reverse_charge_cess") +
        getGstr3bNumber(selectedRecord, "itc_isd_cess") +
        getGstr3bNumber(selectedRecord, "itc_other_cess"),
    }),
    [selectedRecord]
  );

  const itcReversedTotals = useMemo(
    () => ({
      igst: getGstr3bNumber(selectedRecord, "itc_reversed_igst") + getGstr3bNumber(selectedRecord, "itc_reversed_other_igst"),
      cgst: getGstr3bNumber(selectedRecord, "itc_reversed_cgst") + getGstr3bNumber(selectedRecord, "itc_reversed_other_cgst"),
      sgst: getGstr3bNumber(selectedRecord, "itc_reversed_sgst") + getGstr3bNumber(selectedRecord, "itc_reversed_other_sgst"),
      cess: getGstr3bNumber(selectedRecord, "itc_reversed_cess") + getGstr3bNumber(selectedRecord, "itc_reversed_other_cess"),
    }),
    [selectedRecord]
  );

  const taxSummary = useMemo(
    () => ({
      payable:
        getGstr3bNumber(selectedRecord, "tax_payable_igst") +
        getGstr3bNumber(selectedRecord, "tax_payable_cgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_sgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_cess") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_igst") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_cgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_sgst") +
        getGstr3bNumber(selectedRecord, "tax_payable_rcm_cess"),
      paidViaItc:
        getGstr3bNumber(selectedRecord, "tax_paid_itc_igst") +
        getGstr3bNumber(selectedRecord, "tax_paid_itc_cgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_itc_sgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_itc_cess"),
      paidInCash:
        getGstr3bNumber(selectedRecord, "tax_paid_cash_igst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_cgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_sgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_cess") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_igst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_cgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_sgst") +
        getGstr3bNumber(selectedRecord, "tax_paid_cash_rcm_cess"),
      interestAndLateFee:
        getGstr3bNumber(selectedRecord, "interest_igst") +
        getGstr3bNumber(selectedRecord, "interest_cgst") +
        getGstr3bNumber(selectedRecord, "interest_sgst") +
        getGstr3bNumber(selectedRecord, "interest_cess") +
        getGstr3bNumber(selectedRecord, "late_fee_cgst") +
        getGstr3bNumber(selectedRecord, "late_fee_sgst"),
    }),
    [selectedRecord]
  );

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const params = buildParams(filters, { withPeriod: true, withRange: true });
      const [recordsRes, monthlyRes] = await Promise.all([
        api.get(`/compliance/gst/gstr3b/client/${context.clientId}`, { params }),
        filters.financialYearId
          ? api.get(`/compliance/gst/gstr3b/monthly-consolidated/${context.clientId}`, {
              params: { financialYearId: filters.financialYearId },
            })
          : Promise.resolve({ data: null }),
      ]);
      const recordsPayload = extractData(recordsRes.data);
      const monthlyPayload = extractData(monthlyRes.data);
      setRows(toTableRows(getAtPath(recordsPayload, ["records"])));
      const months = toTableRows(getAtPath(monthlyPayload, ["months"]));
      setMonthlyPeriods(months);
      const recordsByPeriod = getAtPath(monthlyPayload, ["records"]);
      const mappedByPeriod: Record<string, TableRow> = {};
      if (isRecord(recordsByPeriod)) {
        Object.entries(recordsByPeriod).forEach(([period, value]) => {
          const normalized = toTableRow(value);
          if (normalized) {
            mappedByPeriod[period] = normalized;
          }
        });
      }
      setMonthlyRecordsByPeriod(mappedByPeriod);
    } catch (error: unknown) {
      setRows([]);
      setMonthlyPeriods([]);
      setMonthlyRecordsByPeriod({});
      setErrorMessage(toErrorMessage(error, "Failed to load GSTR-3B data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const uploadPdf = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("Select financial year and entity before import.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);

    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/gstr3b/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["detected", "period"]), "");
      if (detectedPeriod) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "GSTR-3B imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import GSTR-3B PDF."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const toggleFreeze = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    setActioning(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post(`/compliance/gst/gstr3b/toggle-freeze/${context.clientId}/${filters.returnPeriod}`);
      setMessage(parseImportMessage(response.data, "Freeze status updated."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update freeze status."));
    } finally {
      setActioning(false);
    }
  };

  const exportSingleMonth = async () => {
    if (!context?.clientId || !filters.financialYearId || !filters.returnPeriod) return;
    setActioning(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr3b/export/single/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId, returnPeriod: filters.returnPeriod },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `GSTR3B_${filters.returnPeriod}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export single month."));
    } finally {
      setActioning(false);
    }
  };

  const exportMonthly = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setActioning(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/gstr3b/export/monthly/${context.clientId}`, {
        params: { financialYearId: filters.financialYearId },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `GSTR3B_Monthly_${filters.financialYearId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export monthly workbook."));
    } finally {
      setActioning(false);
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete GSTR-3B for period ${filters.returnPeriod}?`)) return;
    setActioning(true);
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/gstr3b/${context.clientId}/${filters.returnPeriod}`);
      setMessage(`Deleted GSTR-3B period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    } finally {
      setActioning(false);
    }
  };

  const handlePortalImported = async (result: PortalImportResult, nextMessage: string) => {
    setMessage(nextMessage);
    setErrorMessage("");
    if (applyImportedReturnPeriod(filters, result)) return;
    await load();
  };

  const selectedMetrics = useMemo(() => inferMetrics(selectedRecord, 16), [selectedRecord]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GSTR-3B"
        subtitle="PDF import, freeze/unfreeze, and single/monthly exports."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            showRange
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import 3B PDF"}
          </button>
          <button
            type="button"
            onClick={() => setPortalImportOpen(true)}
            disabled={!context?.clientId || !filters.financialYearId}
            className="h-9 px-4 rounded-lg border border-sky-200 text-sky-700 text-sm font-medium hover:bg-sky-50 disabled:opacity-50"
          >
            Import from GST Portal
          </button>
          <button
            onClick={() => void toggleFreeze()}
            disabled={!filters.returnPeriod || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {actioning ? "Working..." : "Toggle Freeze"}
          </button>
          <button
            onClick={() => void exportSingleMonth()}
            disabled={!filters.returnPeriod || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Single
          </button>
          <button
            onClick={() => void exportMonthly()}
            disabled={!filters.financialYearId || actioning}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Monthly
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || actioning} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".pdf"
            className="hidden"
            onChange={(event) => void uploadPdf(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />
      <PortalImportDialog
        open={portalImportOpen}
        returnType="GSTR3B"
        context={context}
        filters={filters}
        onClose={() => setPortalImportOpen(false)}
        onImported={handlePortalImported}
      />

      <Section title="Selected Period Snapshot" subtitle={`Portal view for period ${filters.returnPeriod || "-"}`}>
        <div className="space-y-3">
          <MetricGrid metrics={selectedMetrics} />
          <TabStrip
            tabs={[
              { key: "single", label: "Single Month Portal", count: selectedRecord ? 1 : 0 },
              { key: "monthly", label: "Month on Month Portal", count: monthColumns.length },
            ]}
            activeKey={viewMode}
            onChange={(key) => setViewMode(key === "monthly" ? "monthly" : "single")}
          />
        </div>
      </Section>

      {viewMode === "single" ? (
        !selectedRecord ? (
          <Section title="Portal Layout" subtitle={`No saved GSTR-3B record found for period ${filters.returnPeriod || "-"}`}>
            <p className="text-sm text-slate-500">
              Import a GSTR-3B PDF or select a period that already has saved data.
            </p>
          </Section>
        ) : (
          <>
          <Section title="3.1 Outward and Reverse Charge" subtitle="Details of outward supplies and inward supplies liable to reverse charge">
            <Gstr3bPortalTable
              columns={["Taxable Value", "IGST", "CGST", "SGST/UTGST", "CESS"]}
              record={selectedRecord}
              rows={[
                {
                  label: "(a) Outward taxable supplies (other than zero rated, nil rated and exempted)",
                  cells: [
                    "outward_taxable_value",
                    "outward_taxable_igst",
                    "outward_taxable_cgst",
                    "outward_taxable_sgst",
                    "outward_taxable_cess",
                  ],
                },
                {
                  label: "(b) Outward taxable supplies (zero rated)",
                  cells: ["outward_zero_rated_value", "outward_zero_rated_igst", null, null, null],
                },
                {
                  label: "(c) Other outward supplies (nil rated, exempted)",
                  cells: [
                    "outward_nil_rated_value",
                    "outward_nil_rated_igst",
                    "outward_nil_rated_cgst",
                    "outward_nil_rated_sgst",
                    "outward_nil_rated_cess",
                  ],
                },
                {
                  label: "(d) Inward supplies (liable to reverse charge)",
                  cells: [
                    "inward_reverse_charge_value",
                    "inward_reverse_charge_igst",
                    "inward_reverse_charge_cgst",
                    "inward_reverse_charge_sgst",
                    "inward_reverse_charge_cess",
                  ],
                  tone: "muted",
                },
                {
                  label: "(e) Non-GST outward supplies",
                  cells: ["non_gst_outward", null, null, null, null],
                },
              ]}
            />
          </Section>

          <Section title="3.1.1 Supplies u/s 9(5)" subtitle="Supplies notified under section 9(5)">
            <Gstr3bPortalTable
              columns={["Taxable Value", "IGST", "CGST", "SGST/UTGST", "CESS"]}
              record={selectedRecord}
              rows={[
                {
                  label: "(i) Taxable supplies on which electronic commerce operator pays tax u/s 9(5)",
                  cells: ["eco_taxable_value_i", "eco_igst_i", "eco_cgst_i", "eco_sgst_i", "eco_cess_i"],
                },
                {
                  label: "(ii) Taxable supplies made by registered person through ECO",
                  cells: ["eco_taxable_value_ii", "eco_igst_ii", "eco_cgst_ii", "eco_sgst_ii", "eco_cess_ii"],
                },
              ]}
            />
          </Section>

          <Section title="3.2 Inter-State Supplies" subtitle="Supplies to unregistered persons, composition dealers and UIN holders">
            <Gstr3bPortalTable
              columns={["Taxable Value", "IGST"]}
              record={selectedRecord}
              rows={[
                { label: "Supplies to Unregistered Persons", cells: ["interstate_unreg_taxable", "interstate_unreg_igst"] },
                { label: "Supplies to Composition Dealers", cells: ["interstate_comp_taxable", "interstate_comp_igst"] },
                { label: "Supplies to UIN Holders", cells: ["interstate_uin_taxable", "interstate_uin_igst"] },
              ]}
            />
          </Section>

          <Section title="4. Eligible ITC" subtitle="Portal-style ITC sections (A), (B), (C), (D)">
            <Gstr3bPortalTable
              columns={["IGST", "CGST", "SGST/UTGST", "CESS"]}
              record={selectedRecord}
              rows={[
                { label: "(A) ITC Available (whether in full or part)", cells: [null, null, null, null], tone: "strong" },
                { label: "(1) Import of goods", cells: ["itc_import_goods_igst", "itc_import_goods_cgst", "itc_import_goods_sgst", "itc_import_goods_cess"] },
                { label: "(2) Import of services", cells: ["itc_import_services_igst", "itc_import_services_cgst", "itc_import_services_sgst", "itc_import_services_cess"] },
                {
                  label: "(3) Inward supplies liable to reverse charge (other than 1 & 2 above)",
                  cells: ["itc_reverse_charge_igst", "itc_reverse_charge_cgst", "itc_reverse_charge_sgst", "itc_reverse_charge_cess"],
                },
                { label: "(4) Inward supplies from ISD", cells: ["itc_isd_igst", "itc_isd_cgst", "itc_isd_sgst", "itc_isd_cess"] },
                { label: "(5) All other ITC", cells: ["itc_other_igst", "itc_other_cgst", "itc_other_sgst", "itc_other_cess"] },
                { label: "(A) ITC Available (Total of 1 to 5)", cells: ["itc_igst", "itc_cgst", "itc_sgst", "itc_cess"], tone: "strong" },
                { label: "(B) ITC Reversed", cells: [null, null, null, null], tone: "strong" },
                { label: "(1) As per rules 42 & 43", cells: ["itc_reversed_igst", "itc_reversed_cgst", "itc_reversed_sgst", "itc_reversed_cess"] },
                { label: "(2) Others", cells: ["itc_reversed_other_igst", "itc_reversed_other_cgst", "itc_reversed_other_sgst", "itc_reversed_other_cess"] },
                { label: "(C) Net ITC Available (A) - (B)", cells: ["itc_net_igst", "itc_net_cgst", "itc_net_sgst", "itc_net_cess"], tone: "strong" },
                { label: "(D) Ineligible ITC", cells: [null, null, null, null], tone: "strong" },
                { label: "(1) As per section 17(5)", cells: ["itc_ineligible_igst", "itc_ineligible_cgst", "itc_ineligible_sgst", "itc_ineligible_cess"] },
                { label: "(2) Others", cells: ["itc_ineligible_other_igst", "itc_ineligible_other_cgst", "itc_ineligible_other_sgst", "itc_ineligible_other_cess"] },
              ]}
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">ITC Available (A)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(itcAvailableTotals.igst + itcAvailableTotals.cgst + itcAvailableTotals.sgst + itcAvailableTotals.cess)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">ITC Reversed (B)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(itcReversedTotals.igst + itcReversedTotals.cgst + itcReversedTotals.sgst + itcReversedTotals.cess)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Net ITC (C)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(
                    getGstr3bNumber(selectedRecord, "itc_net_igst") +
                      getGstr3bNumber(selectedRecord, "itc_net_cgst") +
                      getGstr3bNumber(selectedRecord, "itc_net_sgst") +
                      getGstr3bNumber(selectedRecord, "itc_net_cess")
                  )}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Ineligible ITC (D)</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">
                  {formatGstr3bAmount(
                    getGstr3bNumber(selectedRecord, "itc_ineligible_igst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_cgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_sgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_cess") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_igst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_cgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_sgst") +
                      getGstr3bNumber(selectedRecord, "itc_ineligible_other_cess")
                  )}
                </p>
              </div>
            </div>
          </Section>

          <Section title="5. Exempt / Nil / Non-GST Inward Supplies" subtitle="Inter-state and intra-state values">
            <Gstr3bPortalTable
              columns={["Inter-State Supplies", "Intra-State Supplies"]}
              record={selectedRecord}
              rows={[
                {
                  label: "From a supplier under composition scheme, exempt and nil-rated supply",
                  cells: ["exempt_inter", "exempt_intra"],
                },
                { label: "Non-GST inward supplies", cells: ["non_gst_inter", "non_gst_intra"] },
              ]}
            />
          </Section>

          <Section title="6.1 Payment of Tax" subtitle="Official portal layout: payable, ITC utilisation, cash, interest, and late fee">
            <Gstr3bPortalTable
              columns={["Tax Payable", "ITC-IGST", "ITC-CGST", "ITC-SGST", "ITC-CESS", "Tax paid in Cash", "Interest", "Late Fee"]}
              record={selectedRecord}
              rows={[
                { label: "(A) Other than reverse charge", cells: [null, null, null, null, null, null, null, null], tone: "strong" },
                {
                  label: "Integrated tax",
                  cells: ["tax_payable_igst", null, null, null, null, "tax_paid_cash_igst", "interest_igst", null],
                },
                {
                  label: "Central tax",
                  cells: ["tax_payable_cgst", null, "tax_paid_itc_cgst", null, null, "tax_paid_cash_cgst", "interest_cgst", "late_fee_cgst"],
                },
                {
                  label: "State/UT tax",
                  cells: ["tax_payable_sgst", null, null, "tax_paid_itc_sgst", null, "tax_paid_cash_sgst", "interest_sgst", "late_fee_sgst"],
                },
                {
                  label: "Cess",
                  cells: ["tax_payable_cess", null, null, null, "tax_paid_itc_cess", "tax_paid_cash_cess", "interest_cess", null],
                },
                { label: "(B) Reverse charge and supplies made u/s 9(5)", cells: [null, null, null, null, null, null, null, null], tone: "strong" },
                { label: "Integrated tax", cells: ["tax_payable_rcm_igst", null, null, null, null, "tax_paid_cash_rcm_igst", null, null] },
                { label: "Central tax", cells: ["tax_payable_rcm_cgst", null, null, null, null, "tax_paid_cash_rcm_cgst", null, null] },
                { label: "State/UT tax", cells: ["tax_payable_rcm_sgst", null, null, null, null, "tax_paid_cash_rcm_sgst", null, null] },
                { label: "Cess", cells: ["tax_payable_rcm_cess", null, null, null, null, "tax_paid_cash_rcm_cess", null, null] },
              ]}
            />
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mt-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Total Tax Payable</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.payable)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Paid through ITC</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.paidViaItc)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Paid in Cash</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.paidInCash)}</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <p className="text-[11px] uppercase tracking-wide text-slate-500">Interest + Late Fee</p>
                <p className="text-sm font-semibold text-slate-900 mt-1">{formatGstr3bAmount(taxSummary.interestAndLateFee)}</p>
              </div>
            </div>
          </Section>
          </>
        )
      ) : (
        <>
          <Section title="3.1 Month on Month" subtitle="Outward and reverse-charge trend by month">
            <Gstr3bMonthlyMatrix
              title="3.1 Outward Supplies and RCM"
              months={monthColumns}
              recordsByPeriod={monthlyRecordsByPeriod}
              rows={[
                {
                  label: "(a) Outward taxable supplies - Taxable Value",
                  field: "outward_taxable_value",
                },
                {
                  label: "(a) Outward taxable supplies - IGST",
                  field: "outward_taxable_igst",
                },
                {
                  label: "(a) Outward taxable supplies - CGST",
                  field: "outward_taxable_cgst",
                },
                {
                  label: "(a) Outward taxable supplies - SGST/UTGST",
                  field: "outward_taxable_sgst",
                },
                {
                  label: "(b) Zero rated supplies - Taxable Value",
                  field: "outward_zero_rated_value",
                },
                {
                  label: "(d) Inward reverse charge - Taxable Value",
                  field: "inward_reverse_charge_value",
                },
                {
                  label: "(d) Inward reverse charge - IGST",
                  field: "inward_reverse_charge_igst",
                },
              ]}
            />
          </Section>

          <Section title="4. ITC Month on Month" subtitle="Available, reversed and net ITC trend">
            <Gstr3bMonthlyMatrix
              title="4. Eligible ITC"
              months={monthColumns}
              recordsByPeriod={monthlyRecordsByPeriod}
              rows={[
                { label: "(A) ITC Available - IGST", field: "itc_igst" },
                { label: "(A) ITC Available - CGST", field: "itc_cgst" },
                { label: "(A) ITC Available - SGST", field: "itc_sgst" },
                { label: "(A) ITC Available - CESS", field: "itc_cess" },
                { label: "(B) ITC Reversed - IGST", field: "itc_reversed_igst" },
                { label: "(B) ITC Reversed - CGST", field: "itc_reversed_cgst" },
                { label: "(B) ITC Reversed - SGST", field: "itc_reversed_sgst" },
                { label: "(C) Net ITC - IGST", field: "itc_net_igst" },
                { label: "(C) Net ITC - CGST", field: "itc_net_cgst" },
                { label: "(C) Net ITC - SGST", field: "itc_net_sgst" },
              ]}
            />
          </Section>

          <Section title="6.1 Payment Month on Month" subtitle="Payable vs cash/ITC utilisation trend">
            <Gstr3bMonthlyMatrix
              title="6.1 Payment of Tax"
              months={monthColumns}
              recordsByPeriod={monthlyRecordsByPeriod}
              rows={[
                { label: "Tax Payable - IGST", field: "tax_payable_igst" },
                { label: "Tax Payable - CGST", field: "tax_payable_cgst" },
                { label: "Tax Payable - SGST", field: "tax_payable_sgst" },
                { label: "Tax Payable - CESS", field: "tax_payable_cess" },
                { label: "Tax paid through ITC - IGST", field: "tax_paid_itc_igst" },
                { label: "Tax paid through ITC - CGST", field: "tax_paid_itc_cgst" },
                { label: "Tax paid through ITC - SGST", field: "tax_paid_itc_sgst" },
                { label: "Tax paid through ITC - CESS", field: "tax_paid_itc_cess" },
                { label: "Tax paid in Cash - IGST", field: "tax_paid_cash_igst" },
                { label: "Tax paid in Cash - CGST", field: "tax_paid_cash_cgst" },
                { label: "Tax paid in Cash - SGST", field: "tax_paid_cash_sgst" },
                { label: "Tax paid in Cash - CESS", field: "tax_paid_cash_cess" },
              ]}
            />
          </Section>
        </>
      )}

      <Section title="Saved Returns" subtitle="All returns for selected filters">
        <DataTable rows={rows} emptyMessage={loading ? "Loading returns..." : "No GSTR-3B records found."} />
      </Section>

      <Section title="Month-on-Month Coverage" subtitle="Financial year periods available for consolidation">
        <DataTable rows={monthlyPeriods} emptyMessage={loading ? "Loading months..." : "No monthly coverage available."} />
      </Section>
    </div>
  );
}

export function GstEinvoicePage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [total, setTotal] = useState<number | null>(null);
  const [activeTab, setActiveTab] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [portalImportOpen, setPortalImportOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/einvoice/client/${context.clientId}`, {
        params: {
          ...buildParams(filters, { withPeriod: true, withRange: true }),
          page,
          limit: pageSize,
          section: activeTab,
        },
      });
      const payload = extractData(response.data);
      const records = toTableRows(getAtPath(payload, ["records"]));
      setRows(records);
      const backendSummary = getAtPath(payload, ["summary"]);
      if (Array.isArray(backendSummary)) {
        setSummary(backendSummary);
      } else {
        setSummary(
          records.reduce(
            (acc, row) => ({
              totalInvoices: Number(acc.totalInvoices || 0) + 1,
              taxable: Number(acc.taxable || 0) + (toNumber(row.taxable_value ?? null) || 0),
              igst: Number(acc.igst || 0) + (toNumber(row.igst ?? null) || 0),
              cgst: Number(acc.cgst || 0) + (toNumber(row.cgst ?? null) || 0),
              sgst: Number(acc.sgst || 0) + (toNumber(row.sgst ?? null) || 0),
            }),
            {} as JsonRecord
          )
        );
      }
      setTotal(
        toInteger(getAtPath(payload, ["pagination", "totalRecords"])) ??
          toInteger(getAtPath(payload, ["total"])) ??
          records.length
      );
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotal(null);
      setErrorMessage(toErrorMessage(error, "Failed to load e-Invoice data."));
    } finally {
      setLoading(false);
    }
  }, [activeTab, context?.clientId, filters, page, pageSize]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    setPage(1);
  }, [activeTab, context?.clientId, filters.financialYearId, filters.returnPeriod, filters.startDate, filters.endDate]);

  const currentRows = rows;
  const tabs = useMemo(() => {
    const summaryRows = toTableRows(summary);
    const docCount = new Map<string, number>();
    summaryRows.forEach((row) => {
      const key = toText(row.document_type ?? row.invoice_type ?? null, "").toUpperCase();
      if (!key) return;
      docCount.set(key, (docCount.get(key) || 0) + (toInteger(row.count) ?? 0));
    });
    const cdnr = docCount.get("CDNR") || 0;
    const cdnur = docCount.get("CDNUR") || 0;
    const exp = docCount.get("EXP") || 0;
    const all = Array.from(docCount.values()).reduce((sum, value) => sum + value, 0);
    const b2b = Math.max(0, all - cdnr - cdnur - exp);
    return [
      { key: "all", label: "All", count: all },
      { key: "b2b", label: "B2B/SEZ/DE", count: b2b },
      { key: "cdnr", label: "CDNR", count: cdnr },
      { key: "cdnur", label: "CDNUR", count: cdnur },
      { key: "exp", label: "EXP", count: exp },
    ];
  }, [summary]);
  const metrics = useMemo(() => inferMetrics(summary, 10), [summary]);

  const onFileSelected = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("Select financial year and entity before importing.");
      return;
    }
    const body = new FormData();
    body.append("file", file);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    if (filters.returnPeriod) body.append("returnPeriod", filters.returnPeriod);
    setUploading(true);
    setMessage("");
    setErrorMessage("");
    try {
      const response = await api.post("/compliance/gst/einvoice/import", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const detectedPeriod = toText(getAtPath(payload, ["returnPeriod"]), "");
      if (detectedPeriod && !filters.returnPeriod) {
        filters.setReturnPeriod(detectedPeriod);
      }
      setMessage(parseImportMessage(response.data, "E-Invoice file imported successfully."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to import e-Invoice file."));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete e-Invoice data for period ${filters.returnPeriod}?`)) return;
    setMessage("");
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/einvoice/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted e-Invoice period ${filters.returnPeriod}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const openGstPortal = async () => {
    if (!context?.clientId) return;
    const opened = openExternal(GSTN_LOGIN_URL);
    if (!opened) {
      setErrorMessage("Popup blocked. Please allow popups to open GST portal.");
      return;
    }
    setMessage("GST portal opened.");
    try {
      const response = await api.get(`/compliance/gst/clients/${context.clientId}/gstins`);
      const payload = extractData(response.data);
      const gstins = Array.isArray(getAtPath(payload, ["gstins"])) ? (getAtPath(payload, ["gstins"]) as unknown[]) : [];
      const primary = gstins.find((item) => isRecord(item) && Boolean(item.is_primary)) || gstins[0];
      const username = isRecord(primary) ? toText(primary.gstn_username, "") : "";
      if (username) {
        const copied = await copyText(username);
        setMessage(copied ? `GST portal opened. Username copied: ${username}` : `GSTN username: ${username}`);
      }
    } catch {
      // ignore helper failure
    }
  };

  const handlePortalImported = async (result: PortalImportResult, nextMessage: string) => {
    setMessage(nextMessage);
    setErrorMessage("");
    if (applyImportedReturnPeriod(filters, result)) return;
    await load();
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="E-Invoice"
        subtitle="Import e-Invoice workbook, open GST portal helper, and manage period data."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || !context?.clientId}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {uploading ? "Importing..." : "Import Excel"}
          </button>
          <button
            type="button"
            onClick={() => setPortalImportOpen(true)}
            disabled={!context?.clientId || !filters.financialYearId}
            className="h-9 px-4 rounded-lg border border-sky-200 text-sky-700 text-sm font-medium hover:bg-sky-50 disabled:opacity-50"
          >
            Import from GST Portal
          </button>
          <button
            onClick={() => void openGstPortal()}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
          >
            Open GST Portal
          </button>
          <button
            onClick={() => downloadRowsAsCsv(`einvoice_${activeTab}.csv`, currentRows)}
            disabled={!currentRows.length}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export CSV
          </button>
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            className="hidden"
            onChange={(event) => void onFileSelected(event.target.files?.[0] || null)}
          />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />
      <PortalImportDialog
        open={portalImportOpen}
        returnType="EINVOICE"
        context={context}
        filters={filters}
        onClose={() => setPortalImportOpen(false)}
        onImported={handlePortalImported}
      />

      <Section title="Summary" subtitle={total !== null ? `Total records: ${formatMetricNumber(total)}` : "IRN summary"}>
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title="Sections" subtitle="B2B/SEZ/DE, CDNR, CDNUR, EXP">
        <div className="space-y-3">
          <TabStrip
            tabs={tabs}
            activeKey={activeTab}
            onChange={setActiveTab}
          />
          <DataTable
            rows={currentRows}
            emptyMessage={loading ? "Loading records..." : "No records found."}
            disablePagination
            rowClassName={gstCreditNoteRowClassName}
            cellClassName={gstCreditNoteCellClassName}
          />
          <TablePagination
            page={page}
            pageSize={pageSize}
            totalRows={Math.max(total || 0, currentRows.length)}
            hideWhenSinglePage
            onPageChange={setPage}
            onPageSizeChange={(nextPageSize) => {
              setPageSize(nextPageSize);
              setPage(1);
            }}
          />
        </div>
      </Section>
    </div>
  );
}

function BooksImportWizardModal({
  open,
  module,
  context,
  filters,
  sessionKey,
  resumeBatchId,
  onClose,
  onApplied,
  onCancelled,
}: {
  open: boolean;
  module: "sales" | "purchases";
  context: GstContext | null;
  filters: GstFilters;
  sessionKey: number;
  resumeBatchId?: number | null;
  onClose: () => void;
  onApplied: () => Promise<void>;
  onCancelled?: () => Promise<void> | void;
}) {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const reviewWorkbookInputRef = useRef<HTMLInputElement | null>(null);
  const initialPeriod = getBooksImportPeriodDefaults(filters);
  const [activeStep, setActiveStep] = useState(0);
  const [importSource, setImportSource] = useState<BooksImportSource>("file");
  const [periodType, setPeriodType] = useState<"month" | "range">(initialPeriod.periodType);
  const [returnPeriod, setReturnPeriod] = useState(initialPeriod.returnPeriod);
  const [startDate, setStartDate] = useState(initialPeriod.startDate);
  const [endDate, setEndDate] = useState(initialPeriod.endDate);
  const [selectedBookId, setSelectedBookId] = useState<number | null>(() => getSelectedBookIdFromStorage());
  const [transferTolerance, setTransferTolerance] = useState("0.01");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [batchId, setBatchId] = useState<number | null>(null);
  const [batchSummary, setBatchSummary] = useState<BooksBatchSummary | null>(null);
  const [reviewMode, setReviewMode] = useState<BooksReviewMode>("entries");
  const [activeCategory, setActiveCategory] = useState<BooksCategoryKey>("matched");
  const [activeTransferStatus, setActiveTransferStatus] = useState<BooksTransferStatus>("balanced");
  const [records, setRecords] = useState<TableRow[]>([]);
  const [totalRecords, setTotalRecords] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(BOOKS_IMPORT_REVIEW_PAGE_SIZE);
  const [search, setSearch] = useState("");
  const [showOnlyIssues, setShowOnlyIssues] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [categoryDecisionDefaults, setCategoryDecisionDefaults] = useState<Record<BooksCategoryKey, string>>(
    BOOKS_DEFAULT_DECISIONS
  );
  const [decision, setDecision] = useState("pending");
  const [decisionReason, setDecisionReason] = useState("");
  const [dryRun, setDryRun] = useState<BooksDryRunPreview | null>(null);
  const [applyResult, setApplyResult] = useState<BooksApplyResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [bulkProgress, setBulkProgress] = useState<{ label: string; current: number; total: number } | null>(null);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [connectorRedirectSuggested, setConnectorRedirectSuggested] = useState(false);
  const [detailRow, setDetailRow] = useState<TableRow | null>(null);

  const resetWizardState = useCallback(() => {
    const defaults = getBooksImportPeriodDefaults(filters);
    setActiveStep(0);
    setImportSource("file");
    setPeriodType(defaults.periodType);
    setReturnPeriod(defaults.returnPeriod);
    setStartDate(defaults.startDate);
    setEndDate(defaults.endDate);
    setSelectedBookId(getSelectedBookIdFromStorage());
    setTransferTolerance("0.01");
    setSelectedFile(null);
    setBatchId(null);
    setBatchSummary(null);
    setReviewMode("entries");
    setActiveCategory("matched");
    setActiveTransferStatus("balanced");
    setRecords([]);
    setTotalRecords(0);
    setPage(1);
    setPageSize(BOOKS_IMPORT_REVIEW_PAGE_SIZE);
    setSearch("");
    setShowOnlyIssues(false);
    setSelectedIds(new Set());
    setCategoryDecisionDefaults(BOOKS_DEFAULT_DECISIONS);
    setDecision("pending");
    setDecisionReason("");
    setDryRun(null);
    setApplyResult(null);
    setLoading(false);
    setBulkProgress(null);
    setMessage("");
    setErrorMessage("");
    setConnectorRedirectSuggested(false);
    setDetailRow(null);
  }, [filters.endDate, filters.filterMode, filters.returnPeriod, filters.startDate]);

  useEffect(() => {
    if (reviewMode === "transfers") {
      const nextDecision = activeTransferStatus === "needs_review" ? "needs_review" : "confirm_transfer";
      setDecision(nextDecision);
      setSelectedIds(new Set());
      return;
    }
    const options = booksDecisionOptions(activeCategory, importSource);
    const categoryDefault = categoryDecisionDefaults[activeCategory];
    const isValidDefault = options.some((option) => option.value === categoryDefault);
    const nextDecision = isValidDefault ? categoryDefault : options[0]?.value || "pending";
    setDecision(nextDecision);
    if (!isValidDefault && nextDecision) {
      setCategoryDecisionDefaults((current) => ({ ...current, [activeCategory]: nextDecision }));
    }
    setSelectedIds(new Set());
  }, [activeCategory, activeTransferStatus, categoryDecisionDefaults, importSource, reviewMode]);

  useEffect(() => {
    if (!open) return;
    const syncSelectedBook = () => setSelectedBookId(getSelectedBookIdFromStorage());
    const handleBookChange = (event: Event) => {
      const detail = (event as CustomEvent<{ bookId?: number | null }>).detail;
      if (detail && typeof detail.bookId === "number") {
        setSelectedBookId(detail.bookId);
        return;
      }
      if (detail && detail.bookId === null) {
        setSelectedBookId(null);
        return;
      }
      syncSelectedBook();
    };
    window.addEventListener(SELECTED_BOOK_EVENT, handleBookChange as EventListener);
    window.addEventListener("storage", syncSelectedBook);
    window.addEventListener("focus", syncSelectedBook);
    syncSelectedBook();
    return () => {
      window.removeEventListener(SELECTED_BOOK_EVENT, handleBookChange as EventListener);
      window.removeEventListener("storage", syncSelectedBook);
      window.removeEventListener("focus", syncSelectedBook);
    };
  }, [open]);

  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
  }, [activeCategory, activeTransferStatus, reviewMode]);

  const loadBatchSummary = useCallback(async () => {
    if (!batchId) return;
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}`);
      const payload = extractData(response.data);
      setBatchSummary((isRecord(payload) ? payload : {}) as BooksBatchSummary);
    } catch {
      // ignore summary refresh failures
    }
  }, [batchId]);

  const loadBatchForResume = useCallback(async (nextBatchId: number) => {
    setLoading(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${nextBatchId}`);
      const payload = extractData(response.data);
      if (!isRecord(payload)) {
        throw new Error("Batch details missing in response.");
      }
      const status = toText(payload.status ?? null, "").toLowerCase();
      if (status === "completed") {
        throw new Error("Completed batches cannot be continued.");
      }
      const batchRow = toTableRow(payload) || {};
      const source = getBooksBatchSourceInfo(batchRow);
      const sourceType = source.sourceType === "tally_connector" ? "tally_connector" : "file";
      const resumePeriodType = toText(payload.period_type ?? null, "month") === "range" ? "range" : "month";
      setImportSource(sourceType);
      setBatchId(nextBatchId);
      setBatchSummary({
        matched_count: toInteger(payload.matched_count) || 0,
        conflict_count: toInteger(payload.conflict_count) || 0,
        missing_count: toInteger(payload.missing_count) || 0,
        new_count: toInteger(payload.new_count) || 0,
        transfer_count: toInteger(payload.transfer_count) || 0,
        transfer_balanced: toInteger(payload.transfer_balanced) || 0,
        transfer_needs_review: toInteger(payload.transfer_needs_review) || 0,
        transfer_confirmed: toInteger(payload.transfer_confirmed) || 0,
        total_rows: toInteger(payload.total_rows) || 0,
        batch_code: toText(payload.batch_code ?? null, ""),
        module,
        status,
        source_type: sourceType,
      });
      setPeriodType(resumePeriodType);
      setReturnPeriod(toText(payload.return_period ?? null, filters.returnPeriod));
      setStartDate(toText(payload.start_date ?? null, filters.startDate));
      setEndDate(toText(payload.end_date ?? null, filters.endDate));
      setSelectedFile(null);
      setReviewMode("entries");
      setActiveCategory("matched");
      setActiveTransferStatus((toInteger(payload.transfer_balanced) || 0) > 0 ? "balanced" : "needs_review");
      setSelectedIds(new Set());
      setDryRun(null);
      setApplyResult(null);
      setPage(1);
      setSearch("");
      setShowOnlyIssues(false);
      setDetailRow(null);
      setActiveStep(2);
      setMessage(`Resumed staged import batch ${toText(payload.batch_code ?? null, `#${nextBatchId}`)}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to continue import batch."));
    } finally {
      setLoading(false);
    }
  }, [filters.endDate, filters.returnPeriod, filters.startDate, module]);

  useEffect(() => {
    if (!open) return;
    if (resumeBatchId) {
      void loadBatchForResume(resumeBatchId);
      return;
    }
    resetWizardState();
  }, [loadBatchForResume, open, resetWizardState, resumeBatchId, sessionKey]);

  const loadReviewRecords = useCallback(async () => {
    if (!batchId || activeStep < 2) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const missingMode = activeCategory === "missing_in_upload";
      const endpoint =
        reviewMode === "transfers"
          ? `/compliance/gst/books-import/batch/${batchId}/transfers`
          : missingMode
            ? `/compliance/gst/books-import/batch/${batchId}/missing`
            : `/compliance/gst/books-import/batch/${batchId}/staged`;
      const params: Record<string, unknown> = {
        page,
        limit: pageSize,
      };
      if (reviewMode === "transfers") {
        params.status = activeTransferStatus;
      } else if (!missingMode) {
        params.category = activeCategory;
        if (showOnlyIssues) params.showOnlyIssues = true;
      }
      if (search) params.search = search;
      const response = await api.get(endpoint, { params });
      const payload = extractData(response.data);
      setRecords(toTableRows(getAtPath(payload, ["records"])));
      setTotalRecords(toInteger(getAtPath(payload, ["total"])) ?? 0);
    } catch (error: unknown) {
      setRecords([]);
      setTotalRecords(0);
      setErrorMessage(toErrorMessage(error, "Failed to load review records."));
    } finally {
      setLoading(false);
    }
  }, [activeCategory, activeStep, activeTransferStatus, batchId, page, pageSize, reviewMode, search, showOnlyIssues]);

  useEffect(() => {
    void loadReviewRecords();
  }, [loadReviewRecords]);

  const selectedFinancialYear = useMemo(
    () => context?.financialYears.find((year) => String(year.id) === filters.financialYearId) || null,
    [context?.financialYears, filters.financialYearId]
  );

  const connectorDateRange = useMemo(() => {
    if (periodType === "month" && returnPeriod) {
      return resolveReturnPeriodBounds(returnPeriod);
    }
    if (periodType === "range" && startDate && endDate) {
      return { startDate, endDate };
    }
    if (selectedFinancialYear) {
      const bounds = resolveFinancialYearBounds(selectedFinancialYear);
      if (bounds) return { startDate: toIsoDateOnly(bounds.start), endDate: toIsoDateOnly(bounds.end) };
    }
    return null;
  }, [endDate, periodType, returnPeriod, selectedFinancialYear, startDate]);

  const categoryTabs = useMemo(
    () => BOOKS_CATEGORIES.map((item) => ({ ...item, label: booksCategoryLabel(item.key, importSource) })),
    [importSource]
  );

  const validateSetupBeforeUploadStep = useCallback(() => {
    if (!context?.clientId || !filters.financialYearId) {
      setErrorMessage("Select entity and financial year before starting Books import.");
      return false;
    }
    if (periodType === "range" && (!startDate || !endDate)) {
      setErrorMessage("Start date and end date are required for range import.");
      return false;
    }
    setErrorMessage("");
    return true;
  }, [context?.clientId, endDate, filters.financialYearId, periodType, startDate]);

  const stageUpload = async () => {
    if (!selectedFile || !context?.clientId || !filters.financialYearId) {
      setErrorMessage("File, entity, and financial year are required.");
      return;
    }
    const body = new FormData();
    body.append("file", selectedFile);
    body.append("clientId", String(context.clientId));
    body.append("financialYearId", filters.financialYearId);
    body.append("module", module);
    body.append("importMode", "strict");
    body.append("periodType", periodType);
    if (context.entityGstinId) body.append("gstinId", String(context.entityGstinId));
    if (periodType === "month" && returnPeriod) body.append("returnPeriod", returnPeriod);
    if (periodType === "range" && startDate) body.append("startDate", startDate);
    if (periodType === "range" && endDate) body.append("endDate", endDate);

    setLoading(true);
    setErrorMessage("");
    setMessage("");
    setConnectorRedirectSuggested(false);
    try {
      const response = await api.post("/compliance/gst/books-import/upload", body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const batch = isRecord(payload) ? payload : {};
      const id = toInteger(batch.batchId);
      if (!id) {
        throw new Error("Batch ID missing in response.");
      }
      setBatchId(id);
      setBatchSummary({
        matched_count: toInteger(batch.matched) || 0,
        conflict_count: toInteger(batch.conflicts) || 0,
        missing_count: toInteger(batch.missingInUpload) || 0,
        new_count: toInteger(batch.newRecords) || 0,
        transfer_count: 0,
        transfer_balanced: 0,
        transfer_needs_review: 0,
        total_rows: toInteger(batch.totalRows) || 0,
        module,
        source_type: "file",
      });
      setMessage(parseImportMessage(response.data, "File staged successfully."));
      setActiveStep(2);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to stage upload."));
    } finally {
      setLoading(false);
    }
  };

  const stageConnectorFetch = async () => {
    if (!context?.clientId || !filters.financialYearId) {
      setErrorMessage("Entity and financial year are required.");
      return;
    }
    if (!connectorDateRange) {
      setErrorMessage("Select a return period, date range, or financial year before fetching connector data.");
      return;
    }

    const selectedCompanyId = getSelectedCompanyIdFromStorage();
    const effectivePeriodType = periodType === "month" && returnPeriod ? "month" : "range";
    const effectiveStartDate = effectivePeriodType === "range" ? connectorDateRange.startDate : "";
    const effectiveEndDate = effectivePeriodType === "range" ? connectorDateRange.endDate : "";

    setLoading(true);
    setErrorMessage("");
    setMessage("");
    setConnectorRedirectSuggested(false);
    try {
      const response = await api.post(
        "/compliance/gst/books-import/from-connector",
        {
          clientId: context.clientId,
          financialYearId: filters.financialYearId,
          module,
          importMode: "strict",
          periodType: effectivePeriodType,
          returnPeriod: effectivePeriodType === "month" ? returnPeriod : "",
          startDate: effectiveStartDate,
          endDate: effectiveEndDate,
          dateFrom: connectorDateRange.startDate,
          dateTo: connectorDateRange.endDate,
          gstinId: context.entityGstinId ?? undefined,
          ...(selectedBookId ? { entityBookId: selectedBookId } : {}),
          transferTolerance: Number(transferTolerance) || 0,
        },
        {
          params: selectedCompanyId ? { company_id: selectedCompanyId } : undefined,
        }
      );
      const payload = extractData(response.data);
      const batch = isRecord(payload) ? payload : {};
      const id = toInteger(batch.batchId);
      if (!id) {
        throw new Error("Batch ID missing in response.");
      }
      setImportSource("tally_connector");
      setBatchId(id);
      setBatchSummary({
        matched_count: toInteger(batch.matched) || 0,
        conflict_count: toInteger(batch.conflicts) || 0,
        missing_count: toInteger(batch.missingInUpload) || 0,
        new_count: toInteger(batch.newRecords) || 0,
        transfer_count: toInteger(batch.transferCount) || 0,
        transfer_balanced: toInteger(batch.transferBalanced) || 0,
        transfer_needs_review: toInteger(batch.transferNeedsReview) || 0,
        total_rows: toInteger(batch.totalRows) || 0,
        module,
        source_type: "tally_connector",
      });
      if (
        (toInteger(batch.transferCount) || 0) > 0 &&
        (toInteger(batch.matched) || 0) +
          (toInteger(batch.conflicts) || 0) +
          (toInteger(batch.missingInUpload) || 0) +
          (toInteger(batch.newRecords) || 0) === 0
      ) {
        setReviewMode("transfers");
        setActiveTransferStatus((toInteger(batch.transferBalanced) || 0) > 0 ? "balanced" : "needs_review");
      }
      setMessage(parseImportMessage(response.data, "Tally connector data staged successfully."));
      setActiveStep(2);
    } catch (error: unknown) {
      const text = toErrorMessage(error, "Failed to fetch connector data.");
      if (/connector|sync|mapping|tally|book|gstin master/i.test(text)) {
        setConnectorRedirectSuggested(true);
      }
      setErrorMessage(text);
    } finally {
      setLoading(false);
    }
  };

  const resolveDecisionForCategory = useCallback((category: BooksCategoryKey) => {
    const options = booksDecisionOptions(category, importSource);
    const configured = categoryDecisionDefaults[category];
    if (options.some((option) => option.value === configured)) {
      return configured;
    }
    return options[0]?.value || "pending";
  }, [categoryDecisionDefaults, importSource]);

  const confirmLargeBulkAction = useCallback((actionLabel: string, rowCount: number) => {
    if (rowCount <= BOOKS_BULK_CONFIRM_THRESHOLD) return true;
    return window.confirm(
      `${actionLabel} ${formatMetricNumber(rowCount)} rows.\n\nThis is a bulk operation. Do you want to continue?`
    );
  }, []);

  const loadSelectableIds = useCallback(async (
    category: BooksCategoryKey,
    options?: { includeSearch?: boolean; includeIssueFilter?: boolean }
  ) => {
    if (!batchId) return [];
    if (reviewMode === "transfers") {
      const params: Record<string, unknown> = { status: activeTransferStatus };
      if (options?.includeSearch && search) params.search = search;
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/transfers/ids`, { params });
      const payload = extractData(response.data);
      const idsRaw = Array.isArray(getAtPath(payload, ["ids"])) ? (getAtPath(payload, ["ids"]) as unknown[]) : [];
      return idsRaw.map((item) => toInteger(item)).filter((id): id is number => id !== null);
    }
    const missingMode = category === "missing_in_upload";
    const endpoint = missingMode
      ? `/compliance/gst/books-import/batch/${batchId}/missing/ids`
      : `/compliance/gst/books-import/batch/${batchId}/staged/ids`;
    const params: Record<string, unknown> = {};
    if (!missingMode) {
      params.category = category;
      if (options?.includeIssueFilter && showOnlyIssues) params.showOnlyIssues = true;
    }
    if (options?.includeSearch && search) params.search = search;
    const response = await api.get(endpoint, { params });
    const payload = extractData(response.data);
    const idsRaw = Array.isArray(getAtPath(payload, ["ids"])) ? (getAtPath(payload, ["ids"]) as unknown[]) : [];
    return idsRaw.map((item) => toInteger(item)).filter((id): id is number => id !== null);
  }, [activeTransferStatus, batchId, reviewMode, search, showOnlyIssues]);

  const applyDecisionToIds = useCallback(async (recordIds: number[], decisionValue: string) => {
    if (!batchId) return;
    if (!recordIds.length) {
      setErrorMessage("No rows found for the selected filters.");
      return;
    }
    if (!confirmLargeBulkAction("Apply decision to", recordIds.length)) {
      return;
    }
    setLoading(true);
    setBulkProgress({ label: "Applying decision", current: 0, total: recordIds.length });
    setErrorMessage("");
    try {
      await api.put(`/compliance/gst/books-import/batch/${batchId}/decision`, {
        recordIds,
        decision: decisionValue,
        reason: decisionReason || undefined,
        isMissing: reviewMode === "entries" && activeCategory === "missing_in_upload",
        isTransfer: reviewMode === "transfers",
      });
      setBulkProgress({ label: "Applying decision", current: recordIds.length, total: recordIds.length });
      setMessage(`Updated ${recordIds.length} row(s) to '${decisionValue}'.`);
      setSelectedIds(new Set());
      await loadReviewRecords();
      await loadBatchSummary();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update decision."));
    } finally {
      setBulkProgress(null);
      setLoading(false);
    }
  }, [activeCategory, batchId, confirmLargeBulkAction, decisionReason, loadBatchSummary, loadReviewRecords, reviewMode]);

  const applyDecision = async () => {
    if (selectedIds.size === 0) {
      setErrorMessage("Select at least one row.");
      return;
    }
    await applyDecisionToIds(Array.from(selectedIds), decision);
  };

  const selectAllRows = async () => {
    if (!batchId) return;
    setLoading(true);
    setBulkProgress({ label: "Loading all row IDs", current: 0, total: 1 });
    setErrorMessage("");
    try {
      let allIds = await loadSelectableIds(activeCategory, { includeSearch: true, includeIssueFilter: true });
      if (!allIds.length && pageRecordIds.length) {
        allIds = pageRecordIds;
      }
      setSelectedIds(new Set(allIds));
      setBulkProgress({ label: "Loading all row IDs", current: 1, total: 1 });
      setMessage(`Selected ${allIds.length} row(s).`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to select all rows."));
    } finally {
      setBulkProgress(null);
      setLoading(false);
    }
  };

  const applyDefaultToAllRows = async () => {
    if (!batchId) return;
    const defaultDecision =
      reviewMode === "transfers"
        ? activeTransferStatus === "needs_review" ? "needs_review" : "confirm_transfer"
        : resolveDecisionForCategory(activeCategory);
    setLoading(true);
    setBulkProgress({ label: "Applying default decision", current: 0, total: 2 });
    setErrorMessage("");
    try {
      const allIds = await loadSelectableIds(activeCategory, { includeSearch: true, includeIssueFilter: true });
      setBulkProgress({ label: "Applying default decision", current: 1, total: 2 });
      if (!allIds.length) {
        setErrorMessage("No rows found for the selected filters.");
        return;
      }
      if (!confirmLargeBulkAction("Apply default decision to", allIds.length)) {
        return;
      }
      await api.put(`/compliance/gst/books-import/batch/${batchId}/decision`, {
        recordIds: allIds,
        decision: defaultDecision,
        reason: decisionReason || undefined,
        isMissing: reviewMode === "entries" && activeCategory === "missing_in_upload",
        isTransfer: reviewMode === "transfers",
      });
      setBulkProgress({ label: "Applying default decision", current: 2, total: 2 });
      setSelectedIds(new Set());
      setMessage(`Applied default '${defaultDecision}' to ${allIds.length} row(s).`);
      await loadReviewRecords();
      await loadBatchSummary();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to apply default decision."));
    } finally {
      setBulkProgress(null);
      setLoading(false);
    }
  };

  const applyDefaultsForAllCategories = async () => {
    if (!batchId) return;
    if (reviewMode === "transfers") {
      await applyDefaultToAllRows();
      return;
    }
    const categories = BOOKS_CATEGORIES.filter((item) => categoryCount(item.key) > 0);
    if (!categories.length) {
      setErrorMessage("No rows available to apply defaults.");
      return;
    }
    const estimatedRows = categories.reduce((sum, item) => sum + categoryCount(item.key), 0);
    if (!confirmLargeBulkAction("Apply category defaults to", estimatedRows)) {
      return;
    }
    setLoading(true);
    setBulkProgress({ label: "Applying defaults by category", current: 0, total: categories.length });
    setErrorMessage("");
    try {
      for (let index = 0; index < categories.length; index += 1) {
        const category = categories[index].key;
        const ids = await loadSelectableIds(category, { includeSearch: false, includeIssueFilter: false });
        const defaultDecision = resolveDecisionForCategory(category);
        if (ids.length > 0) {
          await api.put(`/compliance/gst/books-import/batch/${batchId}/decision`, {
            recordIds: ids,
            decision: defaultDecision,
            reason: decisionReason || undefined,
            isMissing: category === "missing_in_upload",
          });
        }
        setBulkProgress({ label: "Applying defaults by category", current: index + 1, total: categories.length });
      }
      setSelectedIds(new Set());
      setMessage("Applied default decisions across all categories.");
      await loadReviewRecords();
      await loadBatchSummary();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to apply defaults for all categories."));
    } finally {
      setBulkProgress(null);
      setLoading(false);
    }
  };

  const previewApply = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/dry-run`);
      const payload = extractData(response.data);
      const preview = getAtPath(payload, ["preview"]);
      setDryRun((isRecord(preview) ? preview : {}) as BooksDryRunPreview);
      setActiveStep(3);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to generate preview."));
    } finally {
      setLoading(false);
    }
  };

  const applyImport = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.post(`/compliance/gst/books-import/batch/${batchId}/apply`);
      const payload = extractData(response.data);
      setApplyResult((isRecord(payload) ? payload : {}) as BooksApplyResult);
      setMessage(parseImportMessage(response.data, "Import applied successfully."));
      await loadBatchSummary();
      await onApplied();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to apply import."));
    } finally {
      setLoading(false);
    }
  };

  const cancelCurrentBatch = async () => {
    if (!batchId) {
      resetWizardState();
      onClose();
      return;
    }
    if (!window.confirm("Cancel this import job? This staged batch will be deleted and cannot be continued.")) return;
    setLoading(true);
    setErrorMessage("");
    try {
      await api.delete(`/compliance/gst/books-import/batch/${batchId}`);
      resetWizardState();
      await onCancelled?.();
      onClose();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to cancel import job."));
    } finally {
      setLoading(false);
    }
  };

  const downloadConflicts = async () => {
    if (!batchId) return;
    setLoading(true);
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-conflicts`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `conflicts_batch_${batchId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export conflicts."));
    } finally {
      setLoading(false);
    }
  };

  const downloadReviewWorkbook = async () => {
    if (!batchId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-review-workbook`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `review_workbook_batch_${batchId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download review workbook."));
    } finally {
      setLoading(false);
    }
  };

  const uploadReviewWorkbook = async (file: File | null) => {
    if (!batchId || !file) return;
    const body = new FormData();
    body.append("file", file);
    setLoading(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.post(`/compliance/gst/books-import/batch/${batchId}/import-review-workbook`, body, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      const payload = extractData(response.data);
      const updated = toInteger(getAtPath(payload, ["updated"])) || 0;
      const skipped = toInteger(getAtPath(payload, ["skipped"])) || 0;
      setMessage(`Review workbook updated ${formatMetricNumber(updated)} decision(s).${skipped ? ` Skipped ${formatMetricNumber(skipped)} blank row(s).` : ""}`);
      setSelectedIds(new Set());
      setDryRun(null);
      await loadReviewRecords();
      await loadBatchSummary();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to upload review workbook."));
    } finally {
      setLoading(false);
      if (reviewWorkbookInputRef.current) {
        reviewWorkbookInputRef.current.value = "";
      }
    }
  };

  const categoryCount = (category: BooksCategoryKey) => {
    if (!batchSummary) return 0;
    if (category === "matched") return batchSummary.matched_count || 0;
    if (category === "conflict") return batchSummary.conflict_count || 0;
    if (category === "missing_in_upload") return batchSummary.missing_count || 0;
    return batchSummary.new_count || 0;
  };

  const transferCount = (status: BooksTransferStatus) => {
    if (!batchSummary) return 0;
    if (status === "balanced") return batchSummary.transfer_balanced || 0;
    if (status === "needs_review") return batchSummary.transfer_needs_review || 0;
    return batchSummary.transfer_count || 0;
  };

  const pageRecordIds = useMemo(
    () => records.map((row) => toInteger(row.id)).filter((id): id is number => id !== null),
    [records]
  );
  const isPageFullySelected = pageRecordIds.length > 0 && pageRecordIds.every((id) => selectedIds.has(id));
  const reviewColumns = useMemo(() => {
    const available = new Set<string>();
    records.forEach((row) => {
      Object.keys(row).forEach((key) => available.add(key));
    });
    return booksReviewColumnKeys(module, activeCategory, reviewMode).filter((column) => available.has(column));
  }, [activeCategory, module, records, reviewMode]);

  const getDecisionLabel = useCallback((row: TableRow) => {
    if (reviewMode === "transfers") {
      const value = toText(row.decision ?? null, "pending");
      if (value === "pending") return "Pending Confirmation";
      return BOOKS_TRANSFER_DECISION_OPTIONS.find((option) => option.value === value)?.label || humanize(value);
    }
    const rawCategory =
      activeCategory === "missing_in_upload"
        ? "missing_in_upload"
        : toText(row.match_category ?? null, activeCategory);
    const rowCategory: BooksCategoryKey = BOOKS_CATEGORIES.some((item) => item.key === rawCategory)
      ? (rawCategory as BooksCategoryKey)
      : activeCategory;
    const options = booksDecisionOptions(rowCategory, importSource);
    const value = toText(row.decision ?? null, "pending");
    return options.find((option) => option.value === value)?.label || humanize(value);
  }, [activeCategory, importSource, reviewMode]);

  const buildRowDetail = useCallback((row: TableRow) => {
    const parsedWarnings = parseJsonCell(row.validation_warnings);
    const warnings = Array.isArray(parsedWarnings) ? [...parsedWarnings] : parsedWarnings;
    if (reviewMode === "transfers" && isRecord(row.source_details)) {
      const warningList = Array.isArray(warnings) ? warnings : [];
      warningList.push({
        field: "connector_source",
        message: "Tally transfer voucher staged from connector data.",
        details: row.source_details,
      });
      const ledgerWarnings = Array.isArray(row.unknown_ledgers) && row.unknown_ledgers.length > 0
        ? row.unknown_ledgers
        : [];
      if (ledgerWarnings.length) {
        warningList.push({
          field: "ledger_tax_map",
          message: "Ledger Tax Map is incomplete for one or more GST-looking ledgers.",
          ledgers: ledgerWarnings,
        });
      }
      return {
        row,
        warnings: warningList,
        differences: [],
        existingRecord: null,
      };
    }
    const differences = parseJsonCell(row.differences);
    const existing = parseJsonCell(row.existing_record);
    return {
      row,
      warnings,
      differences,
      existingRecord: existing,
    };
  }, [reviewMode]);

  const toggleRowSelection = (id: number) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const togglePageSelection = (checked: boolean) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      pageRecordIds.forEach((id) => {
        if (checked) next.add(id);
        else next.delete(id);
      });
      return next;
    });
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
      <div
        className="w-full overflow-hidden bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col"
        style={{ maxWidth: "96vw", maxHeight: "92vh" }}
      >
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Books Import Wizard ({module})</h3>
            <p className="text-xs text-slate-500">
              Step {activeStep + 1} of 4 {batchSummary?.batch_code ? `• ${batchSummary.batch_code}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {batchId && !applyResult ? (
              <button
                onClick={() => void cancelCurrentBatch()}
                disabled={loading}
                className="h-8 px-3 rounded-lg border border-red-200 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Cancel Job
              </button>
            ) : null}
            <button
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
          </div>
        </div>

        <div
          className="min-h-0 min-w-0 flex-1 space-y-3 p-4"
          style={{ overflowY: "auto", overflowX: "hidden" }}
        >
          <div className="flex items-center gap-2">
            {["Setup", "Upload", "Review", "Apply"].map((step, index) => (
              <div
                key={step}
                className={`h-8 px-3 rounded-full text-xs font-medium border ${
                  activeStep === index
                    ? "bg-primary-600 text-white border-primary-600"
                    : index < activeStep
                      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                      : "bg-slate-50 text-slate-500 border-slate-200"
                }`}
              >
                {step}
              </div>
            ))}
          </div>

          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          {activeStep === 0 ? (
            <Section title="Import Setup" subtitle="Choose period scope and import behavior">
              <div className="grid md:grid-cols-4 gap-3">
                <Field label="Source">
                  <select
                    value={importSource}
                    onChange={(event) => {
                      const next = event.target.value as BooksImportSource;
                      setImportSource(next);
                      setSelectedFile(null);
                      setConnectorRedirectSuggested(false);
                    }}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                  >
                    <option value="file">Excel / CSV Upload</option>
                    <option value="tally_connector">Tally Connector</option>
                  </select>
                </Field>
                <Field label="Period Type">
                  <select
                    value={periodType}
                    onChange={(event) => setPeriodType(event.target.value as "month" | "range")}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                  >
                    <option value="month">Month</option>
                    <option value="range">Range</option>
                  </select>
                </Field>
                {periodType === "month" ? (
                  <Field label="Return Period">
                    <select
                      value={returnPeriod}
                      onChange={(event) => setReturnPeriod(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      disabled={filters.returnPeriodOptions.length === 0}
                    >
                      <option value="">Select Period</option>
                      {filters.returnPeriodOptions.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : (
                  <>
                    <Field label="Start Date">
                      <input
                        type="date"
                        value={startDate}
                        onChange={(event) => setStartDate(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      />
                    </Field>
                    <Field label="End Date">
                      <input
                        type="date"
                        value={endDate}
                        onChange={(event) => setEndDate(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                      />
                    </Field>
                  </>
                )}
                {importSource === "tally_connector" ? (
                  <Field label="Transfer Balance Tolerance">
                    <select
                      value={transferTolerance}
                      onChange={(event) => setTransferTolerance(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full"
                    >
                      {BOOKS_TRANSFER_TOLERANCE_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </Field>
                ) : null}
              </div>
              <div className="pt-2">
                <button
                  onClick={() => {
                    if (validateSetupBeforeUploadStep()) setActiveStep(1);
                  }}
                  className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
                >
                  Continue
                </button>
              </div>
            </Section>
          ) : null}

          {activeStep === 1 ? (
            <Section
              title={importSource === "tally_connector" ? "Fetch from Tally Connector" : "Upload File"}
              subtitle={
                importSource === "tally_connector"
                  ? "Fetch already-synced Tally data into a Books review batch"
                  : "Upload Excel/CSV and stage records for validation"
              }
            >
              <div className="space-y-3">
                {importSource === "tally_connector" ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <div className="grid sm:grid-cols-4 gap-2">
                      <ContextTag label="Connector Book" value={selectedBookId ? `Book #${selectedBookId}` : "Auto from GSTIN master"} />
                      <ContextTag label="From" value={connectorDateRange?.startDate || "-"} />
                      <ContextTag label="To" value={connectorDateRange?.endDate || "-"} />
                      <ContextTag label="Transfer Tolerance" value={transferTolerance === "0" ? "Exact zero" : transferTolerance} />
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap items-center gap-2">
                  {importSource === "file" ? (
                    <>
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        {selectedFile ? `Selected: ${selectedFile.name}` : "Select File"}
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        className="hidden"
                        accept=".xlsx,.xls,.csv"
                        onChange={(event) => setSelectedFile(event.target.files?.[0] || null)}
                      />
                      <button
                        onClick={() => void stageUpload()}
                        disabled={!selectedFile || loading}
                        className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                      >
                        {loading ? "Staging..." : "Stage Upload"}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() => void stageConnectorFetch()}
                        disabled={!connectorDateRange || loading}
                        className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                      >
                        {loading ? "Fetching..." : "Fetch from Tally Connector"}
                      </button>
                      <button
                        onClick={() => navigate("/module/connectors/sync")}
                        className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                      >
                        Open Connectors
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => setActiveStep(0)}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Back
                  </button>
                </div>
                {connectorRedirectSuggested ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Connector data, GSTIN Book link, or mapping is not ready for this scope. Open Masters to link the GSTIN to a Book, or open Connectors to sync data/complete mapping.
                  </div>
                ) : null}
              </div>
            </Section>
          ) : null}

          {activeStep === 2 ? (
            <div className="min-w-0 space-y-3">
              <Section title="Batch Summary" subtitle="Matched, conflict, missing, and new counts">
                <div className="space-y-3">
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                    {(["entries", "transfers"] as BooksReviewMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setReviewMode(mode)}
                        className={`h-8 rounded-md px-3 text-xs font-medium ${
                          reviewMode === mode
                            ? "bg-white text-primary-700 shadow-sm"
                            : "text-slate-600 hover:text-slate-900"
                        }`}
                      >
                        {mode === "entries" ? "Entries" : `Transfers (${formatMetricNumber(transferCount("all"))})`}
                      </button>
                    ))}
                  </div>
                  {reviewMode === "entries" ? (
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-2">
                      {categoryTabs.map((item) => (
                        <button
                          key={item.key}
                          onClick={() => setActiveCategory(item.key)}
                          className={`rounded-lg border px-3 py-2 text-left ${
                            activeCategory === item.key
                              ? "border-primary-600 bg-primary-50"
                              : "border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <p className="text-[11px] uppercase tracking-wide text-slate-500">{item.label}</p>
                          <p className="text-sm font-semibold text-slate-900 mt-1">{formatMetricNumber(categoryCount(item.key))}</p>
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      {BOOKS_TRANSFER_TABS.map((item) => (
                        <button
                          key={item.key}
                          onClick={() => setActiveTransferStatus(item.key)}
                          className={`rounded-lg border px-3 py-2 text-left ${
                            activeTransferStatus === item.key
                              ? "border-primary-600 bg-primary-50"
                              : "border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <p className="text-[11px] uppercase tracking-wide text-slate-500">{item.label}</p>
                          <p className="text-sm font-semibold text-slate-900 mt-1">{formatMetricNumber(transferCount(item.key))}</p>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </Section>

              <Section
                title="Review Records"
                subtitle={`${
                  reviewMode === "transfers"
                    ? BOOKS_TRANSFER_TABS.find((item) => item.key === activeTransferStatus)?.label || "Transfers"
                    : booksCategoryLabel(activeCategory, importSource)
                } - Page ${page}`}
                actions={
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={reviewWorkbookInputRef}
                      type="file"
                      accept=".xlsx"
                      className="hidden"
                      onChange={(event) => void uploadReviewWorkbook(event.target.files?.[0] || null)}
                    />
                    <button
                      onClick={() => void downloadReviewWorkbook()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Download Review Workbook
                    </button>
                    <button
                      onClick={() => reviewWorkbookInputRef.current?.click()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Upload Review Workbook
                    </button>
                    {reviewMode === "entries" ? (
                      <button
                        onClick={() => void downloadConflicts()}
                        disabled={!batchId || loading}
                        className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Export Conflicts
                      </button>
                    ) : null}
                    <button
                      onClick={() => void previewApply()}
                      disabled={!batchId || loading}
                      className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-50"
                    >
                      Next
                    </button>
                  </div>
                }
              >
                <div className="min-w-0 space-y-3">
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Search">
                      <input
                        type="text"
                        value={search}
                        onChange={(event) => {
                          setSearch(event.target.value);
                          setPage(1);
                        }}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                      />
                    </Field>
                    <Field label={reviewMode === "transfers" ? "Transfer Decision" : "Decision (Category Default)"}>
                      <select
                        value={decision}
                        onChange={(event) => {
                          const value = event.target.value;
                          setDecision(value);
                          if (reviewMode === "entries") {
                            setCategoryDecisionDefaults((current) => ({
                              ...current,
                              [activeCategory]: value,
                            }));
                          }
                        }}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                      >
                        {(reviewMode === "transfers" ? BOOKS_TRANSFER_DECISION_OPTIONS : booksDecisionOptions(activeCategory, importSource)).map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="Reason (Optional)">
                      <input
                        type="text"
                        value={decisionReason}
                        onChange={(event) => setDecisionReason(event.target.value)}
                        className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                      />
                    </Field>
                    {reviewMode === "entries" ? (
                      <label className="inline-flex items-center gap-2 text-xs text-slate-600 pb-2">
                        <input
                          type="checkbox"
                          checked={showOnlyIssues}
                          onChange={(event) => setShowOnlyIssues(event.target.checked)}
                          disabled={activeCategory === "missing_in_upload"}
                        />
                        Show only issues
                      </label>
                    ) : null}
                    <button
                      onClick={() => void applyDecision()}
                      disabled={selectedIds.size === 0 || loading}
                      className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                    >
                      Apply to {selectedIds.size || 0} {reviewMode === "transfers" ? "Voucher(s)" : "Row(s)"}
                    </button>
                    <button
                      onClick={() => void selectAllRows()}
                      disabled={loading || totalRecords === 0}
                      className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Select All {formatMetricNumber(totalRecords)} {reviewMode === "transfers" ? "Vouchers" : "Rows"}
                    </button>
                    <button
                      onClick={() => setSelectedIds(new Set())}
                      disabled={loading || selectedIds.size === 0}
                      className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      Clear Selection
                    </button>
                    <button
                      onClick={() => void applyDefaultToAllRows()}
                      disabled={loading || totalRecords === 0}
                      className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
                    >
                      Apply Default to All {reviewMode === "transfers" ? "Vouchers" : "Rows"}
                    </button>
                    {reviewMode === "entries" ? (
                      <button
                        onClick={() => void applyDefaultsForAllCategories()}
                        disabled={loading || !batchSummary}
                        className="h-9 px-4 rounded-lg bg-indigo-600 text-white text-sm font-medium hover:bg-indigo-700 disabled:opacity-50"
                      >
                        Apply Defaults For All Categories
                      </button>
                    ) : null}
                    {reviewMode === "transfers" ? (
                      <button
                        onClick={() => navigate("/module/connectors/masters/ledger-tax-map")}
                        className="h-9 px-4 rounded-lg border border-amber-200 bg-amber-50 text-sm text-amber-900 hover:bg-amber-100"
                      >
                        Open Ledger Tax Map
                      </button>
                    ) : null}
                  </div>

                  {bulkProgress ? (
                    <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                      <div className="flex items-center justify-between gap-2">
                        <span>{bulkProgress.label}</span>
                        <span>
                          {formatMetricNumber(bulkProgress.current)} / {formatMetricNumber(bulkProgress.total)}
                        </span>
                      </div>
                      <div className="mt-1 h-1.5 rounded bg-sky-100 overflow-hidden">
                        <div
                          className="h-full bg-sky-500"
                          style={{
                            width: `${bulkProgress.total > 0 ? Math.min(100, (bulkProgress.current / bulkProgress.total) * 100) : 0}%`,
                          }}
                        />
                      </div>
                    </div>
                  ) : null}

                  <div className="w-full min-w-0 max-w-full overflow-hidden rounded-lg border border-slate-200">
                    <div
                      className="w-full pb-2"
                      style={{
                        maxHeight: "42vh",
                        minHeight: "18rem",
                        overflowX: "auto",
                        overflowY: "auto",
                      }}
                    >
                      <table
                        className="w-max table-auto text-xs whitespace-nowrap"
                        style={{ minWidth: `${Math.max(2200, reviewColumns.length * 150 + 520)}px` }}
                      >
                      <thead className="sticky top-0 z-10 bg-slate-50 shadow-sm">
                        <tr>
                          <th className="px-2 py-2 text-left">
                            <input
                              type="checkbox"
                              checked={isPageFullySelected}
                              onChange={(event) => togglePageSelection(event.target.checked)}
                            />
                          </th>
                          <th className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">Details</th>
                          {reviewColumns.map((column) => (
                            <th key={column} className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">
                              {booksColumnLabel(column)}
                            </th>
                          ))}
                          <th className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">Decision</th>
                          <th className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">Reason</th>
                          <th className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">Updated By</th>
                          <th className="px-2 py-2 text-left font-semibold text-slate-600 whitespace-nowrap">Updated At</th>
                        </tr>
                      </thead>
                      <tbody>
                        {records.map((row, index) => {
                          const rowId = toInteger(row.id);
                          const checked = rowId ? selectedIds.has(rowId) : false;
                          const decisionLabel = getDecisionLabel(row);
                          return (
                            <tr key={`${index}-${rowId || "x"}`} className="border-t border-slate-100">
                              <td className="px-2 py-2">
                                <input
                                  type="checkbox"
                                  disabled={!rowId}
                                  checked={checked}
                                  onChange={() => rowId && toggleRowSelection(rowId)}
                                />
                              </td>
                              <td className="px-2 py-2 align-top">
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setDetailRow(row);
                                  }}
                                  className="h-7 px-2 rounded border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50"
                                >
                                  View
                                </button>
                              </td>
                              {reviewColumns.map((column) => (
                                <td key={column} className="max-w-[240px] px-2 py-2 align-top">
                                  {(() => {
                                    const rawValue = row[column] ?? null;
                                    const value = Array.isArray(rawValue) || isRecord(rawValue)
                                      ? formatDetailValue(rawValue)
                                      : formatCell(rawValue as Primitive);
                                    return (
                                      <span className="block truncate" title={value}>
                                        {value}
                                      </span>
                                    );
                                  })()}
                                </td>
                              ))}
                              <td className="px-2 py-2 align-top">
                                <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-700">
                                  {decisionLabel}
                                </span>
                              </td>
                              <td className="px-2 py-2 align-top">{formatCell(row.decision_reason ?? null)}</td>
                              <td className="px-2 py-2 align-top">
                                {formatCell(row.decision_by_name ?? row.decision_by ?? null)}
                              </td>
                              <td className="px-2 py-2 align-top">{formatDateLabel(row.decision_at ?? null)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <div>
                      Showing {records.length} of {formatMetricNumber(totalRecords)}
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex items-center gap-1">
                        Page size
                        <select
                          value={pageSize}
                          onChange={(event) => {
                            setPageSize(Number(event.target.value));
                            setPage(1);
                          }}
                          className="h-8 rounded-lg border border-slate-200 px-2"
                        >
                          <option value={20}>20</option>
                          <option value={50}>50</option>
                          <option value={100}>100</option>
                        </select>
                      </label>
                      <button
                        onClick={() => setPage((current) => Math.max(1, current - 1))}
                        disabled={page <= 1}
                        className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Previous
                      </button>
                      <button
                        onClick={() => setPage((current) => (current * pageSize >= totalRecords ? current : current + 1))}
                        disabled={page * pageSize >= totalRecords}
                        className="h-8 px-3 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                </div>
              </Section>
            </div>
          ) : null}

          {activeStep === 3 ? (
            <Section title="Apply Import" subtitle="Review preview and commit decisions">
              <div className="space-y-3">
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  <ContextTag label="Insert" value={formatMetricNumber(dryRun?.willInsert || 0)} />
                  <ContextTag label="Update" value={formatMetricNumber(dryRun?.willUpdate || 0)} />
                  <ContextTag label="Ignore" value={formatMetricNumber(dryRun?.willIgnore || 0)} />
                  <ContextTag label="Flag" value={formatMetricNumber(dryRun?.willFlag || 0)} />
                </div>
                {applyResult ? (
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2">
                    <ContextTag label="Inserted" value={formatMetricNumber(applyResult.inserted || 0)} />
                    <ContextTag label="Updated" value={formatMetricNumber(applyResult.updated || 0)} />
                    <ContextTag label="Ignored" value={formatMetricNumber(applyResult.ignored || 0)} />
                    <ContextTag label="Flagged" value={formatMetricNumber(applyResult.flagged || 0)} />
                  </div>
                ) : null}
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => setActiveStep(2)}
                    className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Back to Review
                  </button>
                  <button
                    onClick={() => void applyImport()}
                    disabled={loading || Boolean(applyResult)}
                    className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
                  >
                    {loading ? "Applying..." : applyResult ? "Applied" : "Apply Import"}
                  </button>
                </div>
              </div>
            </Section>
          ) : null}

          {detailRow ? (
            <BooksImportDetailDialog
              module={module}
              row={detailRow}
              detail={buildRowDetail(detailRow)}
              onClose={() => setDetailRow(null)}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

function BooksPage({
  title,
  endpoint,
  deleteEndpoint,
}: {
  title: string;
  endpoint: "sales" | "purchases";
  deleteEndpoint: "sales" | "purchases";
}) {
  const navigate = useNavigate();
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [rows, setRows] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const [gstr1JsonLoading, setGstr1JsonLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [wizardOpen, setWizardOpen] = useState(false);
  const [wizardSessionKey, setWizardSessionKey] = useState(0);
  const [resumeBatchId, setResumeBatchId] = useState<number | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(new Set());

  const [searchInput, setSearchInput] = useState("");
  const [invoiceInput, setInvoiceInput] = useState("");
  const [partyInput, setPartyInput] = useState("");
  const [gstinInput, setGstinInput] = useState("");
  const [voucherInput, setVoucherInput] = useState("");
  const [minTaxableInput, setMinTaxableInput] = useState("");
  const [maxTaxableInput, setMaxTaxableInput] = useState("");
  const [itcEligibleInput, setItcEligibleInput] = useState("all");
  const [gstinScopeInput, setGstinScopeInput] = useState("");
  const [searchFilter, setSearchFilter] = useState("");
  const [invoiceFilter, setInvoiceFilter] = useState("");
  const [partyFilter, setPartyFilter] = useState("");
  const [gstinFilter, setGstinFilter] = useState("");
  const [voucherFilter, setVoucherFilter] = useState("");
  const [minTaxableFilter, setMinTaxableFilter] = useState("");
  const [maxTaxableFilter, setMaxTaxableFilter] = useState("");
  const [itcEligibleFilter, setItcEligibleFilter] = useState("all");
  const [gstinScopeFilter, setGstinScopeFilter] = useState("");
  const [sortBy, setSortBy] = useState(endpoint === "sales" ? "book_date" : "book_voucher_date");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const [gstinOptions, setGstinOptions] = useState<Array<{ id: number; label: string }>>([]);
  const [columnsOpen, setColumnsOpen] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<string[]>([]);

  const [batches, setBatches] = useState<TableRow[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [selectedBatch, setSelectedBatch] = useState<TableRow | null>(null);
  const [selectedBatchReview, setSelectedBatchReview] = useState<TableRow | null>(null);
  const [batchPage, setBatchPage] = useState(1);
  const [batchPageSize, setBatchPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [batchTotal, setBatchTotal] = useState(0);
  const [batchSearchInput, setBatchSearchInput] = useState("");
  const [batchSearch, setBatchSearch] = useState("");
  const [batchStatusFilter, setBatchStatusFilter] = useState("all");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [totalRecords, setTotalRecords] = useState(0);
  const booksViewStorageKey = `edox:gst:books:view:${endpoint}`;
  const allColumns = useMemo(() => {
    return Array.from(
      rows.reduce((set, row) => {
        Object.keys(row).forEach((key) => set.add(key));
        return set;
      }, new Set<string>())
    );
  }, [rows]);

  const defaultVisibleColumns = useMemo(() => {
    const priority = endpoint === "sales"
      ? [
          "return_period",
          "invoice_number",
          "book_date",
          "invoice_date",
          "customer_name",
          "customer_gstin",
          "voucher_reference",
          "vch_type",
          "taxable_value",
          "igst",
          "cgst",
          "sgst",
          "cess",
          "invoice_value",
        ]
      : [
          "return_period",
          "invoice_number",
          "book_voucher_date",
          "invoice_date",
          "supplier_name",
          "supplier_gstin",
          "book_voucher_number",
          "voucher_type",
          "taxable_value",
          "igst",
          "cgst",
          "sgst",
          "cess",
          "invoice_value",
          "itc_eligible",
        ];
    const present = priority.filter((column) => allColumns.includes(column));
    const extras = allColumns.filter((column) => !present.includes(column));
    return [...present, ...extras].slice(0, 18);
  }, [allColumns, endpoint]);

  const normalizeSavedBooksColumns = useCallback(
    (columns: string[]) => {
      const available = new Set(allColumns);
      const insertAfter = (items: string[], column: string, anchor: string) => {
        if (!available.has(column)) return items;
        const next = items.filter((item) => item !== column);
        const anchorIndex = next.indexOf(anchor);
        next.splice(anchorIndex >= 0 ? anchorIndex + 1 : next.length, 0, column);
        return next;
      };
      let next = columns.filter((column) => available.has(column));
      if (endpoint === "sales") {
        next = insertAfter(next, "voucher_reference", "customer_gstin");
        next = insertAfter(next, "vch_type", "voucher_reference");
      } else {
        next = insertAfter(next, "book_voucher_number", "supplier_gstin");
        next = insertAfter(next, "voucher_type", "book_voucher_number");
      }
      return next;
    },
    [allColumns, endpoint]
  );

  useEffect(() => {
    if (!allColumns.length) return;
    if (visibleColumns.length === 0) {
      try {
        const raw = window.localStorage.getItem(booksViewStorageKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const filtered = normalizeSavedBooksColumns(parsed.map((item) => toText(item, "")));
            if (filtered.length > 0) {
              setVisibleColumns(filtered);
              return;
            }
          }
        }
      } catch {
        // ignore
      }
      setVisibleColumns(defaultVisibleColumns);
      return;
    }
    const filtered = visibleColumns.filter((column) => allColumns.includes(column));
    if (!filtered.length) {
      setVisibleColumns(defaultVisibleColumns);
    } else if (filtered.length !== visibleColumns.length) {
      setVisibleColumns(filtered);
    }
  }, [allColumns, booksViewStorageKey, defaultVisibleColumns, normalizeSavedBooksColumns, visibleColumns]);

  useEffect(() => {
    try {
      if (visibleColumns.length > 0) {
        window.localStorage.setItem(booksViewStorageKey, JSON.stringify(visibleColumns));
      }
    } catch {
      // ignore storage failures
    }
  }, [booksViewStorageKey, visibleColumns]);

  const buildBooksParams = useCallback(
    (withPagination: boolean, selectedOnly = false) => {
      const params: Record<string, string | number | boolean> = {
        ...buildParams(filters, { withPeriod: true, withRange: true }),
        sort_by: sortBy,
        sort_dir: sortDir,
      };
      if (withPagination) {
        params.page = page;
        params.limit = pageSize;
      }
      if (searchFilter) params.search = searchFilter;
      if (invoiceFilter) params.invoice_number = invoiceFilter;
      if (partyFilter) params.party_name = partyFilter;
      if (gstinFilter) params.gstin = gstinFilter;
      if (voucherFilter) params.voucher_type = voucherFilter;
      if (minTaxableFilter) params.min_taxable = minTaxableFilter;
      if (maxTaxableFilter) params.max_taxable = maxTaxableFilter;
      if (gstinScopeFilter) params.gstin_id = gstinScopeFilter;
      if (endpoint === "purchases" && itcEligibleFilter !== "all") {
        params.itc_eligible = itcEligibleFilter === "true";
      }
      if (selectedOnly && selectedRowIds.size > 0) {
        params.ids = Array.from(selectedRowIds).join(",");
      }
      return params;
    },
    [
      endpoint,
      filters,
      gstinFilter,
      gstinScopeFilter,
      invoiceFilter,
      itcEligibleFilter,
      maxTaxableFilter,
      minTaxableFilter,
      page,
      pageSize,
      partyFilter,
      searchFilter,
      selectedRowIds,
      sortBy,
      sortDir,
      voucherFilter,
    ]
  );

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/${endpoint}/client/${context.clientId}`, {
        params: buildBooksParams(true),
      });
      const data = extractData(response.data);
      const nextRows = toTableRows(getAtPath(data, ["records"]));
      setRows(nextRows);
      setSummary(getAtPath(data, ["summary"]) ?? null);
      setTotalRecords(
        toInteger(getAtPath(data, ["pagination", "totalRecords"])) ??
          toInteger(getAtPath(data, ["total"])) ??
          0
      );
    } catch (error: unknown) {
      setRows([]);
      setSummary(null);
      setTotalRecords(0);
      setErrorMessage(toErrorMessage(error, `Failed to load ${title}.`));
    } finally {
      setLoading(false);
    }
  }, [buildBooksParams, context?.clientId, endpoint, filters.financialYearId, title]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    setPage(1);
  }, [
    context?.clientId,
    endpoint,
    filters.financialYearId,
    filters.returnPeriod,
    filters.startDate,
    filters.endDate,
    searchFilter,
    invoiceFilter,
    partyFilter,
    gstinFilter,
    voucherFilter,
    minTaxableFilter,
    maxTaxableFilter,
    itcEligibleFilter,
    gstinScopeFilter,
    sortBy,
    sortDir,
  ]);

  useEffect(() => {
    setSelectedRowIds(new Set());
  }, [context?.clientId, endpoint, page, pageSize, rows.length]);

  useEffect(() => {
    const loadGstins = async () => {
      if (!context?.clientId) return;
      try {
        const response = await api.get(`/compliance/gst/clients/${context.clientId}/gstins`);
        const payload = extractData(response.data);
        const gstinsRaw = Array.isArray(getAtPath(payload, ["gstins"])) ? (getAtPath(payload, ["gstins"]) as unknown[]) : [];
        const options = gstinsRaw
          .filter((item): item is JsonRecord => isRecord(item) && toInteger(item.id) !== null)
          .map((item) => ({
            id: toInteger(item.id) as number,
            label: `${toText(item.gstin ?? null, "")}${toText(item.trade_name ?? null, "") ? ` - ${toText(item.trade_name ?? null, "")}` : ""}`,
          }));
        setGstinOptions(options);
      } catch {
        setGstinOptions([]);
      }
    };
    void loadGstins();
  }, [context?.clientId]);

  const loadBatches = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setBatchesLoading(true);
    try {
      const params: Record<string, string | number> = {
        clientId: context.clientId,
        financialYearId: filters.financialYearId,
        module: endpoint,
        page: batchPage,
        limit: batchPageSize,
      };
      if (batchStatusFilter !== "all") params.status = batchStatusFilter;
      if (batchSearch) params.search = batchSearch;
      const response = await api.get("/compliance/gst/books-import/batches", { params });
      const payload = extractData(response.data);
      const rowsPayload = toTableRows(getAtPath(payload, ["rows"]));
      setBatches(rowsPayload);
      setBatchTotal(
        toInteger(getAtPath(payload, ["total"])) ??
          toInteger(getAtPath(payload, ["paging", "totalRecords"])) ??
          rowsPayload.length
      );
    } catch (error: unknown) {
      setBatches([]);
      setBatchTotal(0);
      setErrorMessage(toErrorMessage(error, "Failed to load import batch history."));
    } finally {
      setBatchesLoading(false);
    }
  }, [batchPage, batchPageSize, batchSearch, batchStatusFilter, context?.clientId, endpoint, filters.financialYearId]);

  useEffect(() => {
    void loadBatches();
  }, [loadBatches]);

  useEffect(() => {
    setBatchPage(1);
  }, [context?.clientId, endpoint, filters.financialYearId, batchSearch, batchStatusFilter]);

  const metrics = useMemo(() => inferMetrics(summary, 12), [summary]);
  const pageRecordIds = useMemo(
    () => rows.map((row) => toInteger(row.id)).filter((id): id is number => id !== null),
    [rows]
  );
  const allRowsSelected = useMemo(
    () => pageRecordIds.length > 0 && pageRecordIds.every((id) => selectedRowIds.has(id)),
    [pageRecordIds, selectedRowIds]
  );

  const toggleRowSelection = (rowId: number, checked: boolean) => {
    setSelectedRowIds((current) => {
      const next = new Set(current);
      if (checked) {
        next.add(rowId);
      } else {
        next.delete(rowId);
      }
      return next;
    });
  };

  const toggleAllRows = (checked: boolean) => {
    setSelectedRowIds((current) => {
      const next = new Set(current);
      pageRecordIds.forEach((id) => {
        if (checked) next.add(id);
        else next.delete(id);
      });
      return next;
    });
  };

  const applyBooksFilters = () => {
    setSearchFilter(searchInput.trim());
    setInvoiceFilter(invoiceInput.trim());
    setPartyFilter(partyInput.trim());
    setGstinFilter(gstinInput.trim().toUpperCase());
    setVoucherFilter(voucherInput.trim());
    setMinTaxableFilter(minTaxableInput.trim());
    setMaxTaxableFilter(maxTaxableInput.trim());
    setItcEligibleFilter(itcEligibleInput);
    setGstinScopeFilter(gstinScopeInput);
    setPage(1);
  };

  const clearBooksFilters = () => {
    setSearchInput("");
    setInvoiceInput("");
    setPartyInput("");
    setGstinInput("");
    setVoucherInput("");
    setMinTaxableInput("");
    setMaxTaxableInput("");
    setItcEligibleInput("all");
    setGstinScopeInput("");
    setSearchFilter("");
    setInvoiceFilter("");
    setPartyFilter("");
    setGstinFilter("");
    setVoucherFilter("");
    setMinTaxableFilter("");
    setMaxTaxableFilter("");
    setItcEligibleFilter("all");
    setGstinScopeFilter("");
    setPage(1);
  };

  const deletePeriod = async () => {
    if (!context?.clientId || !filters.returnPeriod) return;
    if (!window.confirm(`Delete ${title} period ${filters.returnPeriod}?`)) return;
    try {
      await api.delete(`/compliance/gst/books/${deleteEndpoint}/client/${context.clientId}/period/${filters.returnPeriod}`, {
        params: filters.financialYearId ? { financialYearId: filters.financialYearId } : {},
      });
      setMessage(`Deleted period ${filters.returnPeriod}.`);
      setErrorMessage("");
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Delete failed."));
    }
  };

  const downloadTemplate = async () => {
    try {
      const response = await api.get(`/compliance/gst/books-import/template/${endpoint}`, { responseType: "blob" });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `books_${endpoint}_template.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download template."));
    }
  };

  const exportBooks = async (selectedOnly: boolean, format: "csv" | "xlsx") => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (selectedOnly && selectedRowIds.size === 0) return;
    try {
      const response = await api.get(`/compliance/gst/books/${endpoint}/client/${context.clientId}/export`, {
        params: {
          ...buildBooksParams(false, selectedOnly),
          format,
        },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `books_${endpoint}_${selectedOnly ? "selected" : "filtered"}.${format}`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export books data."));
    }
  };

  const generateGstr1Json = async () => {
    if (endpoint !== "sales" || !context?.clientId || !filters.financialYearId) return;
    if (selectedRowIds.size === 0) {
      setErrorMessage("Select Books Sales transactions before generating GSTR-1 JSON.");
      return;
    }
    setGstr1JsonLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/sales/client/${context.clientId}/gstr1-json`, {
        params: buildBooksParams(false, true),
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `gstr1_books_${filters.returnPeriod || "selected"}.json`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(await toDownloadErrorMessage(error, "Failed to generate GSTR-1 JSON."));
    } finally {
      setGstr1JsonLoading(false);
    }
  };

  const openBatch = async (batchId: number) => {
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}`);
      const detail = extractData(response.data);
      setSelectedBatch(isRecord(detail) ? (Object.fromEntries(Object.entries(detail).map(([k, v]) => [k, normalizeCell(v)])) as TableRow) : null);
    } catch (error: unknown) {
      setSelectedBatch(null);
      setErrorMessage(toErrorMessage(error, "Failed to load batch details."));
    }
  };

  const rollbackBatch = async (batchId: number) => {
    if (!window.confirm("Rollback this completed batch?")) return;
    try {
      await api.post(`/compliance/gst/books-import/batch/${batchId}/rollback`);
      setMessage("Batch rolled back.");
      await load();
      await loadBatches();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to rollback batch."));
    }
  };

  const deleteBatch = async (batchId: number) => {
    if (!window.confirm("Delete this batch?")) return;
    try {
      await api.delete(`/compliance/gst/books-import/batch/${batchId}`);
      setMessage("Batch deleted.");
      if (toInteger(selectedBatch?.id ?? null) === batchId) {
        setSelectedBatch(null);
      }
      if (toInteger(selectedBatchReview?.id ?? null) === batchId) {
        setSelectedBatchReview(null);
      }
      await loadBatches();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to delete batch."));
    }
  };

  const exportBatchIssues = async (batchId: number) => {
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-errors`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `books_import_issues_${batchId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export import issues."));
    }
  };

  const exportBatchResults = async (batchId: number) => {
    try {
      const response = await api.get(`/compliance/gst/books-import/batch/${batchId}/export-results`, {
        params: { status: "all" },
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `books_import_results_${batchId}.xlsx`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to export batch import results."));
    }
  };

  const toggleColumn = (column: string, checked: boolean) => {
    setVisibleColumns((current) => {
      if (checked) {
        if (current.includes(column)) return current;
        return [...current, column];
      }
      if (current.length <= 1) return current;
      return current.filter((item) => item !== column);
    });
  };

  const sortedColumns = useMemo(() => {
    const resolved = visibleColumns.filter((column) => allColumns.includes(column));
    return resolved.length ? resolved : defaultVisibleColumns;
  }, [allColumns, defaultVisibleColumns, visibleColumns]);

  const stickyPriority = endpoint === "sales"
    ? ["invoice_number", "book_date", "customer_name"]
    : ["invoice_number", "book_voucher_date", "supplier_name"];

  const gotoReconciliation = (row: TableRow) => {
    const period = toText(row.return_period ?? null, "").trim();
    if (period) {
      filters.setFilterMode("period");
      filters.setReturnPeriod(period);
    }
    navigate(endpoint === "sales" ? "/module/compliance/gst/reconciliation/sales" : "/module/compliance/gst/reconciliation/purchases");
  };

  const openNewImportWizard = () => {
    setResumeBatchId(null);
    setWizardSessionKey((current) => current + 1);
    setWizardOpen(true);
  };

  const continueImportBatch = (batchId: number) => {
    setResumeBatchId(batchId);
    setWizardSessionKey((current) => current + 1);
    setWizardOpen(true);
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={title}
        subtitle={`${title} with staged import validation and categorization workflow.`}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load()}
            refreshing={loading}
          />
          <button
            onClick={openNewImportWizard}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700"
          >
            Import with Validation
          </button>
          <button
            onClick={() => void downloadTemplate()}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50"
          >
            Download Template
          </button>
          <button
            onClick={() => void exportBooks(false, "csv")}
            disabled={loading || totalRecords <= 0}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Filtered CSV
          </button>
          <button
            onClick={() => void exportBooks(false, "xlsx")}
            disabled={loading || totalRecords <= 0}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Filtered Excel
          </button>
          <button
            onClick={() => void exportBooks(true, "csv")}
            disabled={selectedRowIds.size === 0}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Selected CSV
          </button>
          <button
            onClick={() => void exportBooks(true, "xlsx")}
            disabled={selectedRowIds.size === 0}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Export Selected Excel
          </button>
          {endpoint === "sales" ? (
            <button
              onClick={() => void generateGstr1Json()}
              disabled={selectedRowIds.size === 0 || gstr1JsonLoading}
              className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
            >
              {gstr1JsonLoading ? "Generating JSON..." : "Generate GSTR-1 JSON"}
            </button>
          ) : null}
          <PeriodDeleteButton disabled={!filters.returnPeriod || loading} onDelete={() => void deletePeriod()} />
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title={`${title} Summary`} subtitle="Aggregated from current filter selection">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section title={`${title} Quick Filters`} subtitle="Search and refine books records">
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Search">
              <input value={searchInput} onChange={(event) => setSearchInput(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px]" />
            </Field>
            <Field label="Invoice #">
              <input value={invoiceInput} onChange={(event) => setInvoiceInput(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]" />
            </Field>
            <Field label="Party">
              <input value={partyInput} onChange={(event) => setPartyInput(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px]" />
            </Field>
            <Field label="GSTIN">
              <input value={gstinInput} onChange={(event) => setGstinInput(event.target.value.toUpperCase())} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[170px]" maxLength={15} />
            </Field>
            <Field label="Voucher Type">
              <input value={voucherInput} onChange={(event) => setVoucherInput(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[150px]" />
            </Field>
            <Field label="Min Taxable">
              <input value={minTaxableInput} onChange={(event) => setMinTaxableInput(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[130px]" />
            </Field>
            <Field label="Max Taxable">
              <input value={maxTaxableInput} onChange={(event) => setMaxTaxableInput(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[130px]" />
            </Field>
            <Field label="GSTIN Scope">
              <select
                value={gstinScopeInput}
                onChange={(event) => setGstinScopeInput(event.target.value)}
                className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
              >
                <option value="">All GSTINs</option>
                {gstinOptions.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </Field>
            {endpoint === "purchases" ? (
              <Field label="ITC Eligible">
                <select
                  value={itcEligibleInput}
                  onChange={(event) => setItcEligibleInput(event.target.value)}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[130px]"
                >
                  <option value="all">All</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </Field>
            ) : null}
            <Field label="Sort By">
              <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[150px]">
                {(endpoint === "sales"
                  ? ["book_date", "invoice_date", "invoice_number", "customer_name", "voucher_reference", "vch_type", "taxable_value", "invoice_value", "return_period"]
                  : ["book_voucher_date", "invoice_date", "invoice_number", "supplier_name", "book_voucher_number", "voucher_type", "taxable_value", "invoice_value", "return_period"]
                ).map((key) => (
                  <option key={key} value={key}>
                    {booksColumnLabel(key)}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Direction">
              <select value={sortDir} onChange={(event) => setSortDir(event.target.value === "asc" ? "asc" : "desc")} className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[100px]">
                <option value="desc">Desc</option>
                <option value="asc">Asc</option>
              </select>
            </Field>
            <button onClick={applyBooksFilters} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700">
              Apply Filters
            </button>
            <button onClick={clearBooksFilters} className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50">
              Clear
            </button>
          </div>
        </div>
      </Section>

      <Section
        title={`${title} Records`}
        subtitle={`Live rows from sidecar | Selected ${selectedRowIds.size}`}
        actions={
          <div className="flex items-center gap-2 relative">
            <button
              onClick={() => setColumnsOpen((current) => !current)}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
            >
              Columns
            </button>
            {columnsOpen ? (
              <div className="absolute top-9 right-0 z-20 w-[280px] max-h-[380px] overflow-auto rounded-lg border border-slate-200 bg-white shadow-lg p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-700">Visible Columns</p>
                  <button
                    className="text-[11px] text-primary-600 hover:underline"
                    onClick={() => setVisibleColumns(defaultVisibleColumns)}
                  >
                    Reset
                  </button>
                </div>
                {allColumns.map((column) => (
                  <label key={column} className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={sortedColumns.includes(column)}
                      onChange={(event) => toggleColumn(column, event.target.checked)}
                    />
                    {booksColumnLabel(column)}
                  </label>
                ))}
              </div>
            ) : null}
          </div>
        }
      >
        {rows.length === 0 ? (
          <p className="text-sm text-slate-500">{loading ? "Loading records..." : "No records found."}</p>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-auto">
              <table className="min-w-full text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-2 text-left font-semibold w-10 sticky left-0 bg-slate-50 z-10">
                      <input type="checkbox" checked={allRowsSelected} onChange={(event) => toggleAllRows(event.target.checked)} />
                    </th>
                    <th className="px-2 py-2 text-left font-semibold">Checks</th>
                    {sortedColumns.map((column) => {
                      const stickyIndex = stickyPriority.indexOf(column);
                      const stickyClass = stickyIndex >= 0 ? `sticky bg-slate-50 z-[9]` : "";
                      const leftPx = stickyIndex === 0 ? 80 : stickyIndex === 1 ? 220 : stickyIndex === 2 ? 360 : 0;
                      return (
                        <th
                          key={column}
                          className={`px-2 py-2 text-left font-semibold ${stickyClass}`}
                          style={stickyIndex >= 0 ? { left: `${leftPx}px` } : undefined}
                        >
                          {booksColumnLabel(column)}
                        </th>
                      );
                    })}
                    <th className="px-2 py-2 text-left font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => {
                    const rowId = toInteger(row.id) ?? -1;
                    const checked = rowId > 0 && selectedRowIds.has(rowId);
                    const badges: string[] = [];
                    if (row.invalid_gstin === true || toText(row.invalid_gstin ?? null, "").toLowerCase() === "true") badges.push("Invalid GSTIN");
                    if (row.out_of_period === true || toText(row.out_of_period ?? null, "").toLowerCase() === "true") badges.push("Period Mismatch");
                    if (row.amount_mismatch === true || toText(row.amount_mismatch ?? null, "").toLowerCase() === "true") badges.push("Amount Mismatch");
                    if ((toInteger(row.duplicate_count) ?? 0) > 1) badges.push("Duplicate");
                    if (endpoint === "purchases" && (row.itc_eligible === false || toText(row.itc_eligible ?? null, "").toLowerCase() === "false")) badges.push("ITC No");
                    return (
                      <tr key={`${rowId}-${index}`} className="border-t border-slate-100">
                        <td className="px-2 py-2 sticky left-0 bg-white z-10">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={rowId <= 0}
                            onChange={(event) => rowId > 0 && toggleRowSelection(rowId, event.target.checked)}
                          />
                        </td>
                        <td className="px-2 py-2">
                          {badges.length ? (
                            <div className="flex flex-wrap gap-1">
                              {badges.map((badge) => (
                                <span key={badge} className="inline-flex items-center rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[10px] text-amber-700">
                                  {badge}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-emerald-700">OK</span>
                          )}
                        </td>
                        {sortedColumns.map((column) => {
                          const stickyIndex = stickyPriority.indexOf(column);
                          const stickyClass = stickyIndex >= 0 ? "sticky bg-white z-[8]" : "";
                          const leftPx = stickyIndex === 0 ? 80 : stickyIndex === 1 ? 220 : stickyIndex === 2 ? 360 : 0;
                          return (
                            <td
                              key={`${rowId}-${column}`}
                              className={`px-2 py-2 text-slate-700 align-top ${stickyClass}`}
                              style={stickyIndex >= 0 ? { left: `${leftPx}px` } : undefined}
                              title={formatCell(row[column] ?? null)}
                            >
                              {formatCell(row[column] ?? null)}
                            </td>
                          );
                        })}
                        <td className="px-2 py-2 align-top">
                          <button
                            onClick={() => gotoReconciliation(row)}
                            className="h-7 px-2 rounded border border-primary-200 text-primary-700 hover:bg-primary-50 text-[11px]"
                          >
                            Open Reco
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalRows={Math.max(totalRecords, rows.length)}
              hideWhenSinglePage
              onPageChange={setPage}
              onPageSizeChange={(nextPageSize) => {
                setPageSize(nextPageSize);
                setPage(1);
              }}
            />
          </div>
        )}
      </Section>

      <Section
        title="Import Batch History"
        subtitle="Batch list, rollback, delete, issue export, and details"
        actions={
          <button
            onClick={() => void loadBatches()}
            disabled={batchesLoading}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {batchesLoading ? "Refreshing..." : "Refresh Batches"}
          </button>
        }
      >
        <div className="mb-2 flex flex-wrap items-end gap-2">
          <Field label="Batch Search">
            <input value={batchSearchInput} onChange={(event) => setBatchSearchInput(event.target.value)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs min-w-[220px]" />
          </Field>
          <Field label="Status">
            <select value={batchStatusFilter} onChange={(event) => setBatchStatusFilter(event.target.value)} className="h-8 rounded-lg border border-slate-200 px-3 text-xs min-w-[120px]">
              <option value="all">All</option>
              <option value="staged">Staged</option>
              <option value="applying">Applying</option>
              <option value="completed">Completed</option>
              <option value="error">Error</option>
            </select>
          </Field>
          <button
            onClick={() => {
              setBatchSearch(batchSearchInput.trim());
              setBatchPage(1);
            }}
            className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
          >
            Apply
          </button>
          <button
            onClick={() => {
              setBatchSearchInput("");
              setBatchSearch("");
              setBatchStatusFilter("all");
              setBatchPage(1);
            }}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            Clear
          </button>
        </div>
        {batches.length ? (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-auto">
              <table className="min-w-full text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-2 text-left font-semibold">Batch</th>
                    <th className="px-2 py-2 text-left font-semibold">How Imported</th>
                    <th className="px-2 py-2 text-left font-semibold">Source</th>
                    <th className="px-2 py-2 text-left font-semibold">Status</th>
                    <th className="px-2 py-2 text-left font-semibold">Rows</th>
                    <th className="px-2 py-2 text-left font-semibold">Inserted</th>
                    <th className="px-2 py-2 text-left font-semibold">Updated</th>
                    <th className="px-2 py-2 text-left font-semibold">Ignored</th>
                    <th className="px-2 py-2 text-left font-semibold">Flagged</th>
                    <th className="px-2 py-2 text-left font-semibold">Updated By</th>
                    <th className="px-2 py-2 text-left font-semibold">Updated At</th>
                    <th className="px-2 py-2 text-left font-semibold">Created</th>
                    <th className="px-2 py-2 text-left font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {batches.map((batch, index) => {
                    const batchId = toInteger(batch.id);
                    const status = toText(batch.status ?? null, "unknown").toLowerCase();
                    const source = getBooksBatchSourceInfo(batch);
                    return (
                      <tr key={`${batchId || index}`} className="border-t border-slate-100">
                        <td className="px-2 py-2">{formatCell(batch.batch_code ?? batch.id ?? null)}</td>
                        <td className="px-2 py-2">{source.howImported}</td>
                        <td className="max-w-[220px] px-2 py-2">
                          <span className="block truncate" title={source.sourceLabel}>
                            {source.sourceLabel}
                          </span>
                        </td>
                        <td className="px-2 py-2">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded border ${statusBadgeClass(status)}`}>
                            {status}
                          </span>
                        </td>
                        <td className="px-2 py-2">{formatCell(batch.total_rows ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.inserted_count ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.updated_count ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.ignored_count ?? null)}</td>
                        <td className="px-2 py-2">{formatCell(batch.flagged_count ?? null)}</td>
                        <td className="px-2 py-2">{getBooksBatchUpdatedBy(batch)}</td>
                        <td className="px-2 py-2">{getBooksBatchUpdatedAt(batch)}</td>
                        <td className="px-2 py-2">{formatCell(batch.created_at ?? null)}</td>
                        <td className="px-2 py-2">
                          <div className="flex items-center gap-2">
                            {status === "staged" && batchId ? (
                              <button
                                onClick={() => continueImportBatch(batchId)}
                                className="h-7 px-2 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                              >
                                Continue
                              </button>
                            ) : null}
                            <button
                              onClick={() => setSelectedBatchReview(batch)}
                              className="h-7 px-2 rounded border border-primary-200 text-primary-700 hover:bg-primary-50"
                            >
                              View Import
                            </button>
                            <button
                              onClick={() => batchId && void openBatch(batchId)}
                              className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                            >
                              Details
                            </button>
                            <button
                              onClick={() => batchId && void rollbackBatch(batchId)}
                              disabled={status !== "completed"}
                              className="h-7 px-2 rounded border border-amber-200 text-amber-700 hover:bg-amber-50 disabled:opacity-40"
                            >
                              Rollback
                            </button>
                            <button
                              onClick={() => batchId && void exportBatchIssues(batchId)}
                              className="h-7 px-2 rounded border border-sky-200 text-sky-700 hover:bg-sky-50"
                            >
                              Export Issues
                            </button>
                            <button
                              onClick={() => batchId && void exportBatchResults(batchId)}
                              className="h-7 px-2 rounded border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                            >
                              Export Import
                            </button>
                            <button
                              onClick={() => batchId && void deleteBatch(batchId)}
                              className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={batchPage}
              pageSize={batchPageSize}
              totalRows={batchTotal}
              hideWhenSinglePage
              onPageChange={setBatchPage}
              onPageSizeChange={(nextPageSize) => {
                setBatchPageSize(nextPageSize);
                setBatchPage(1);
              }}
            />
          </div>
        ) : (
          <p className="text-sm text-slate-500">{batchesLoading ? "Loading batch history..." : "No batches found."}</p>
        )}
      </Section>

      {selectedBatch ? (
        <Section title="Selected Batch Details" subtitle="Latest opened batch">
          <DataTable rows={[selectedBatch]} emptyMessage="No batch selected." />
        </Section>
      ) : null}

      {selectedBatchReview ? (
        <BooksImportBatchHistoryModal
          module={endpoint}
          batch={selectedBatchReview}
          onClose={() => setSelectedBatchReview(null)}
        />
      ) : null}

      <BooksImportWizardModal
        open={wizardOpen}
        module={endpoint}
        context={context}
        filters={filters}
        sessionKey={wizardSessionKey}
        resumeBatchId={resumeBatchId}
        onClose={() => setWizardOpen(false)}
        onApplied={async () => {
          await load();
          await loadBatches();
        }}
        onCancelled={async () => {
          setMessage("Import job cancelled.");
          await loadBatches();
        }}
      />
    </div>
  );
}

export function GstBooksSalesPage() {
  return <BooksPage title="Books Sales" endpoint="sales" deleteEndpoint="sales" />;
}

type FileGstr1PeriodOption = {
  returnPeriod: string;
  label: string;
  filingStatus?: string;
  filed?: boolean;
};

type FileGstr1Issue = {
  code: string;
  severity: string;
  message: string;
  rowId: number | null;
  invoiceNumber?: string | null;
  party?: string | null;
};

type FileGstr1Preview = {
  gstin: JsonRecord | null;
  returnPeriod: string;
  label: string;
  month: string;
  records: TableRow[];
  summary: JsonRecord | null;
  total: number;
  pagination: { page?: number; limit?: number; totalRecords?: number; totalPages?: number } | null;
  issues: FileGstr1Issue[];
  issueCounts: { errors: number; warnings: number };
  canGenerate: boolean;
  noTransactions: boolean;
  jsonPreview: JsonRecord | null;
};

type FileGstr1Generated = {
  downloadId: string;
  filename: string;
  payload: JsonRecord;
  recordCount: number;
  sectionSummary: JsonRecord | null;
  totals: JsonRecord | null;
};

type FileGstr1AutomationRun = {
  id: string;
  status: string;
  progress: number;
  messages: string[];
  error?: string;
  upload_records?: JsonRecord[];
  tracker?: JsonRecord;
  updated_at?: string;
};

function normalizeFileGstr1Periods(value: unknown): FileGstr1PeriodOption[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((item) => ({
    returnPeriod: toText(item.returnPeriod ?? item.return_period ?? null, ""),
    label: toText(item.label ?? item.returnPeriod ?? item.return_period ?? null, ""),
    filingStatus: toText(item.filingStatus ?? item.filing_status ?? null, ""),
    filed: Boolean(item.filed),
  })).filter((item) => Boolean(item.returnPeriod));
}

function normalizeFileGstr1Issues(value: unknown): FileGstr1Issue[] {
  if (!Array.isArray(value)) return [];
  return value.filter(isRecord).map((item) => ({
    code: toText(item.code ?? null, "ISSUE"),
    severity: toText(item.severity ?? null, "warning"),
    message: toText(item.message ?? null, "Review this transaction."),
    rowId: toInteger(item.rowId ?? item.row_id ?? null),
    invoiceNumber: toText(item.invoiceNumber ?? item.invoice_number ?? null, ""),
    party: toText(item.party ?? null, ""),
  }));
}

function normalizeFileGstr1Preview(value: unknown): FileGstr1Preview | null {
  if (!isRecord(value)) return null;
  const issueCounts = isRecord(value.issueCounts) ? value.issueCounts : {};
  const pagination = isRecord(value.pagination) ? value.pagination : null;
  return {
    gstin: isRecord(value.gstin) ? value.gstin : null,
    returnPeriod: toText(value.returnPeriod ?? value.return_period ?? null, ""),
    label: toText(value.label ?? value.returnPeriod ?? value.return_period ?? null, ""),
    month: toText(value.month ?? null, ""),
    records: toTableRows(value.records),
    summary: isRecord(value.summary) ? value.summary : null,
    total: toInteger(value.total ?? value.totalRecords ?? null) ?? 0,
    pagination: pagination
      ? {
          page: toInteger(pagination.page ?? null) ?? undefined,
          limit: toInteger(pagination.limit ?? pagination.pageSize ?? null) ?? undefined,
          totalRecords: toInteger(pagination.totalRecords ?? pagination.total ?? null) ?? undefined,
          totalPages: toInteger(pagination.totalPages ?? null) ?? undefined,
        }
      : null,
    issues: normalizeFileGstr1Issues(value.issues),
    issueCounts: {
      errors: toInteger(issueCounts.errors ?? null) ?? 0,
      warnings: toInteger(issueCounts.warnings ?? null) ?? 0,
    },
    canGenerate: Boolean(value.canGenerate),
    noTransactions: Boolean(value.noTransactions),
    jsonPreview: isRecord(value.jsonPreview) ? value.jsonPreview : null,
  };
}

function normalizeFileGstr1Run(value: unknown): FileGstr1AutomationRun | null {
  if (!isRecord(value)) return null;
  return {
    id: toText(value.id ?? null, ""),
    status: toText(value.status ?? null, "queued"),
    progress: toInteger(value.progress ?? null) ?? 0,
    messages: Array.isArray(value.messages) ? value.messages.map((item) => toText(item, "")).filter(Boolean) : [],
    error: toText(value.error ?? null, ""),
    upload_records: Array.isArray(value.upload_records) ? value.upload_records.filter(isRecord) : [],
    tracker: isRecord(value.tracker) ? value.tracker : undefined,
    updated_at: toText(value.updated_at ?? null, ""),
  };
}

function fileGstr1SummaryMetrics(preview: FileGstr1Preview | null): Metric[] {
  const summary = preview?.summary || {};
  return [
    { label: "Rows", value: formatMetricNumber(preview?.total || 0) },
    { label: "Taxable", value: formatMetricNumber(toNumber(summary.total_taxable) ?? 0) },
    { label: "IGST", value: formatMetricNumber(toNumber(summary.total_igst) ?? 0) },
    { label: "CGST", value: formatMetricNumber(toNumber(summary.total_cgst) ?? 0) },
    { label: "SGST", value: formatMetricNumber(toNumber(summary.total_sgst) ?? 0) },
    { label: "CESS", value: formatMetricNumber(toNumber(summary.total_cess) ?? 0) },
    { label: "Invoice Value", value: formatMetricNumber(toNumber(summary.total_value) ?? 0) },
  ];
}

type FileGstr1ViewSectionKey =
  | "b2b"
  | "b2cl"
  | "b2cs"
  | "cdnr"
  | "cdnur"
  | "exp"
  | "at"
  | "txpd"
  | "nil"
  | "hsn"
  | "docs"
  | "eco"
  | "u9_5";

type FileGstr1ViewSection = {
  key: FileGstr1ViewSectionKey;
  code: string;
  title: string;
  rows: TableRow[];
  count: number;
  loadedCount: number;
  taxable: number;
  tax: number;
  invoiceValue: number;
  type?: "hsn" | "docs";
};

type FileGstr1ManualDocumentRow = {
  id: string;
  docNum: number;
  from: string;
  to: string;
  total: number;
  cancelled: number;
};

type FileGstr1ManualHsnRow = {
  id: string;
  supplyType: "B2B" | "B2C";
  hsnCode: string;
  description: string;
  productName: string;
  uqc: string;
  quantity: number;
  rate: number;
  taxableValue: number;
  igst: number;
  cgst: number;
  sgst: number;
  cess: number;
};

type FileGstr1ViewTotals = {
  taxable: number;
  tax: number;
  invoiceValue: number;
};

const FILE_GSTR1_VIEW_SECTIONS: Array<{ key: FileGstr1ViewSectionKey; code: string; title: string; type?: "hsn" | "docs" }> = [
  { key: "b2b", code: "4A, 4B, 6B, 6C - B2B, SEZ, DE Invoices", title: "B2B, SEZ, and deemed export invoices" },
  { key: "b2cl", code: "5 - B2C (Large) Invoices", title: "Large B2C invoices" },
  { key: "exp", code: "6A - Exports Invoices", title: "Export invoices" },
  { key: "b2cs", code: "7 - B2C (Others)", title: "Other B2C supplies" },
  { key: "nil", code: "8A, 8B, 8C, 8D - Nil Rated Supplies", title: "Nil rated, exempt, and non-GST supplies" },
  { key: "cdnr", code: "9B - Credit / Debit Notes (Registered)", title: "Registered credit and debit notes" },
  { key: "cdnur", code: "9B - Credit / Debit Notes (Unregistered)", title: "Unregistered credit and debit notes" },
  { key: "at", code: "11A(1), 11A(2) - Tax Liability (Advances Received)", title: "Advance tax liability" },
  { key: "txpd", code: "11B(1), 11B(2) - Adjustment of Advances", title: "Adjustment of advances" },
  { key: "hsn", code: "12 - HSN-wise summary of outward supplies", title: "HSN summary", type: "hsn" },
  { key: "docs", code: "13 - Documents Issued", title: "Document summary", type: "docs" },
  { key: "eco", code: "14 - Supplies made through ECO", title: "Supplies made through e-commerce operators" },
  { key: "u9_5", code: "15 - Supplies U/s 9(5)", title: "Supplies under section 9(5)" },
];

const FILE_GSTR1_DOCUMENT_TYPES = [
  { docNum: 1, label: "Invoices for outward supply" },
  { docNum: 2, label: "Invoices for inward supply from unregistered person" },
  { docNum: 3, label: "Revised Invoice" },
  { docNum: 4, label: "Debit Note" },
  { docNum: 5, label: "Credit Note" },
  { docNum: 6, label: "Receipt voucher" },
  { docNum: 7, label: "Payment Voucher" },
  { docNum: 8, label: "Refund voucher" },
  { docNum: 9, label: "Delivery Challan for job work" },
  { docNum: 10, label: "Delivery Challan for supply on approval" },
  { docNum: 11, label: "Delivery Challan in case of liquid gas" },
  { docNum: 12, label: "Delivery Challan in cases other than by way of supply (excluding at S no. 9 to 11)" },
];

const FILE_GSTR1_HSN_UQC_OPTIONS = ["NA", "NOS", "PCS", "KGS", "LTR", "MTR", "BOX", "BAG"];
const FILE_GSTR1_HSN_RATE_OPTIONS = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28];

function fileGstr1ManualRowId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function fileGstr1DocumentLabel(docNum: number): string {
  return FILE_GSTR1_DOCUMENT_TYPES.find((item) => item.docNum === docNum)?.label || `Document ${docNum}`;
}

function fileGstr1ManualDocumentTableRows(rows: FileGstr1ManualDocumentRow[]): TableRow[] {
  return rows.map((row) => ({
    doc_num: row.docNum,
    doc_type: fileGstr1DocumentLabel(row.docNum),
    from: row.from,
    to: row.to,
    total: row.total,
    cancelled: row.cancelled,
    net_issued: Math.max(0, row.total - row.cancelled),
  }));
}

function fileGstr1ManualHsnTableRows(rows: FileGstr1ManualHsnRow[]): TableRow[] {
  return rows.map((row) => ({
    id: row.id,
    supply_type: row.supplyType,
    hsn_code: row.hsnCode,
    description: row.description,
    product_name: row.productName,
    uqc: row.uqc,
    quantity: row.quantity,
    rate: row.rate,
    taxable_value: row.taxableValue,
    igst: row.igst,
    cgst: row.cgst,
    sgst: row.sgst,
    cess: row.cess,
    transaction_count: 1,
  }));
}

function fileGstr1Number(row: TableRow, key: string): number {
  return toNumber(row[key] ?? null) ?? 0;
}

function fileGstr1Tax(row: TableRow): number {
  return fileGstr1Number(row, "igst") + fileGstr1Number(row, "cgst") + fileGstr1Number(row, "sgst") + fileGstr1Number(row, "cess");
}

function fileGstr1Gstin(row: TableRow): string {
  return toText(row.customer_gstin ?? row.receiver_gstin ?? row.party_gstin ?? null, "").trim().toUpperCase();
}

function fileGstr1Party(row: TableRow): string {
  return toText(row.customer_name ?? row.receiver_name ?? row.party_name ?? null, "") || fileGstr1Gstin(row) || "Unregistered";
}

function fileGstr1Normalized(value: Primitive): string {
  return toText(value, "").toUpperCase().replace(/[-_/]/g, " ").replace(/\s+/g, " ").trim();
}

function isFileGstr1Note(row: TableRow): boolean {
  const note = fileGstr1Normalized(row.note_type ?? null);
  const type = fileGstr1Normalized(row.invoice_type ?? null);
  return note.includes("CREDIT") || note.includes("DEBIT") || type.includes("CDNR") || type.includes("CDNUR");
}

function classifyFileGstr1Row(row: TableRow): FileGstr1ViewSectionKey {
  const type = fileGstr1Normalized(row.invoice_type ?? null);
  const raw = fileGstr1Normalized([
    row.invoice_type,
    row.note_type,
    row.supply_type,
    row.transaction_type,
    row.section,
    row.gstr1_section,
  ].map((value) => toText(value ?? null, "")).join(" "));
  const hasGstin = Boolean(fileGstr1Gstin(row));
  if (isFileGstr1Note(row)) return hasGstin ? "cdnr" : "cdnur";
  if (raw.includes("9 5") || raw.includes("9(5)") || raw.includes("SECTION 9")) return "u9_5";
  if (raw.includes("ECO") || raw.includes("ECOM") || raw.includes("E COMMERCE")) return "eco";
  if (type.includes("EXPORT")) return "exp";
  if (type.includes("B2CL")) return "b2cl";
  if (type.includes("B2CS")) return "b2cs";
  if (type.includes("NIL") || type.includes("EXEMPT") || type.includes("NON GST")) return "nil";
  if (type.includes("TXPD") || type.includes("ADJUST") || type.includes("ATADJ")) return "txpd";
  if (type.includes("ADVANCE") || type === "AT") return "at";
  if (hasGstin || type.includes("B2B") || type.includes("REVERSE CHARGE") || type.includes("SEZ") || type.includes("DEEMED")) return "b2b";
  return "b2cs";
}

function summarizeFileGstr1Rows(rows: TableRow[]): FileGstr1ViewTotals {
  return rows.reduce<FileGstr1ViewTotals>(
    (totals, row) => ({
      taxable: totals.taxable + fileGstr1Number(row, "taxable_value"),
      tax: totals.tax + fileGstr1Tax(row),
      invoiceValue: totals.invoiceValue + (fileGstr1Number(row, "invoice_value") || fileGstr1Number(row, "taxable_value")),
    }),
    { taxable: 0, tax: 0, invoiceValue: 0 }
  );
}

function buildFileGstr1HsnRows(rows: TableRow[]): TableRow[] {
  const map = new Map<string, { row: TableRow; count: number }>();
  rows.forEach((source) => {
    const hsn = toText(source.hsn_code ?? source.hsn ?? null, "").trim();
    if (!hsn) return;
    const supply = fileGstr1Gstin(source) ? "B2B" : "B2C";
    const rate = fileGstr1Number(source, "rate");
    const key = `${supply}|${hsn}|${rate}`;
    const existing = map.get(key) || {
      count: 0,
      row: {
        supply_type: supply,
        hsn_code: hsn,
        description: toText(source.description ?? null, ""),
        uqc: toText(source.uqc ?? source.unit ?? null, "NA") || "NA",
        rate,
        quantity: 0,
        taxable_value: 0,
        igst: 0,
        cgst: 0,
        sgst: 0,
        cess: 0,
      },
    };
    existing.count += 1;
    existing.row.quantity = (toNumber(existing.row.quantity) ?? 0) + (fileGstr1Number(source, "quantity") || 1);
    existing.row.taxable_value = (toNumber(existing.row.taxable_value) ?? 0) + fileGstr1Number(source, "taxable_value");
    existing.row.igst = (toNumber(existing.row.igst) ?? 0) + fileGstr1Number(source, "igst");
    existing.row.cgst = (toNumber(existing.row.cgst) ?? 0) + fileGstr1Number(source, "cgst");
    existing.row.sgst = (toNumber(existing.row.sgst) ?? 0) + fileGstr1Number(source, "sgst");
    existing.row.cess = (toNumber(existing.row.cess) ?? 0) + fileGstr1Number(source, "cess");
    existing.row.transaction_count = existing.count;
    map.set(key, existing);
  });
  return Array.from(map.values()).map((entry) => entry.row);
}

function buildFileGstr1DocRows(rows: TableRow[]): TableRow[] {
  const makeDocRow = (docType: string, sourceRows: TableRow[]): TableRow | null => {
    const numbers = sourceRows.map((row) => toText(row.invoice_number ?? null, "")).filter(Boolean).sort();
    if (!numbers.length) return null;
    return {
      doc_type: docType,
      from: numbers[0],
      to: numbers[numbers.length - 1],
      total: numbers.length,
      cancelled: 0,
    };
  };
  return [
    makeDocRow("Invoices", rows.filter((row) => !isFileGstr1Note(row))),
    makeDocRow("Credit/Debit Notes", rows.filter(isFileGstr1Note)),
  ].filter((row): row is TableRow => Boolean(row));
}

function fileGstr1SectionCountFromPreview(preview: FileGstr1Preview | null, key: FileGstr1ViewSectionKey, fallback: number): number {
  const jsonPreview = preview?.jsonPreview;
  const sections = isRecord(jsonPreview?.sections) ? jsonPreview.sections : null;
  if (!sections) return fallback;
  const value =
    key === "b2b" ? sections.b2b_invoices :
    key === "b2cl" ? sections.b2cl_invoices :
    key === "b2cs" ? sections.b2cs_rows :
    key === "cdnr" ? sections.cdnr_notes :
    key === "cdnur" ? sections.cdnur_notes :
    key === "exp" ? sections.exp_invoices :
    key === "at" ? sections.at_rows :
    key === "txpd" ? sections.txpd_rows :
    key === "nil" ? sections.nil_rows :
    key === "hsn" ? (toNumber(sections.hsn_b2b_rows) ?? 0) + (toNumber(sections.hsn_b2c_rows) ?? 0) :
    key === "docs" ? sections.doc_issue_rows :
    key === "eco" ? sections.eco_rows :
    key === "u9_5" ? sections.u9_5_rows :
    null;
  return toInteger(value ?? null) ?? fallback;
}

function buildFileGstr1ViewSections(preview: FileGstr1Preview | null): FileGstr1ViewSection[] {
  const rows = preview?.records || [];
  const sectionRows = new Map<FileGstr1ViewSectionKey, TableRow[]>();
  FILE_GSTR1_VIEW_SECTIONS.forEach((section) => sectionRows.set(section.key, []));
  rows.forEach((row) => {
    const key = classifyFileGstr1Row(row);
    sectionRows.get(key)?.push(row);
  });
  sectionRows.set("hsn", buildFileGstr1HsnRows(rows));
  sectionRows.set("docs", buildFileGstr1DocRows(rows));

  return FILE_GSTR1_VIEW_SECTIONS.map((section) => {
    const rowsForSection = sectionRows.get(section.key) || [];
    const summary = section.type === "docs" ? { taxable: 0, tax: 0, invoiceValue: 0 } : summarizeFileGstr1Rows(rowsForSection);
    const fallbackCount =
      section.type === "docs"
        ? rowsForSection.reduce((sum, row) => sum + (toInteger(row.total ?? null) ?? 0), 0)
        : rowsForSection.length;
    return {
      ...section,
      rows: rowsForSection,
      loadedCount: fallbackCount,
      count: fileGstr1SectionCountFromPreview(preview, section.key, fallbackCount),
      taxable: summary.taxable,
      tax: summary.tax,
      invoiceValue: summary.invoiceValue,
    };
  });
}

type FileGstr1ViewGroup = {
  key: string;
  gstin: string;
  label: string;
  rows: TableRow[];
  taxable: number;
  tax: number;
};

type FileGstr1ViewSortState = {
  key: string;
  direction: "asc" | "desc";
};

const FILE_GSTR1_TRANSACTION_COLUMNS = [
  "invoice_number",
  "book_date",
  "customer_name",
  "customer_gstin",
  "place_of_supply",
  "invoice_type",
  "note_type",
  "taxable_value",
  "igst",
  "cgst",
  "sgst",
  "cess",
  "invoice_value",
];

const FILE_GSTR1_HSN_COLUMNS = [
  "supply_type",
  "hsn_code",
  "description",
  "rate",
  "quantity",
  "taxable_value",
  "igst",
  "cgst",
  "sgst",
  "cess",
  "transaction_count",
];

const FILE_GSTR1_DOC_COLUMNS = ["doc_type", "from", "to", "total", "cancelled"];

const FILE_GSTR1_NUMERIC_SORT_COLUMNS = new Set([
  "rate",
  "quantity",
  "taxable_value",
  "igst",
  "cgst",
  "sgst",
  "cess",
  "invoice_value",
  "transaction_count",
  "total",
  "cancelled",
  "other_amount",
  "applicable_tax_rate_pct",
  "nil_rated_value",
  "exempted_value",
  "non_gst_value",
  "advance_amount",
  "gross_advance_received",
  "adjusted_amount",
]);

const FILE_GSTR1_SECTION_COLUMNS: Record<FileGstr1ViewSectionKey, string[]> = {
  b2b: [
    "invoice_number",
    "book_date",
    "customer_gstin",
    "customer_name",
    "place_of_supply",
    "invoice_type",
    "reverse_charge",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
  b2cl: [
    "invoice_number",
    "book_date",
    "customer_name",
    "place_of_supply",
    "invoice_type",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
  b2cs: [
    "place_of_supply",
    "supply_type",
    "invoice_type",
    "rate",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
  cdnr: [
    "invoice_number",
    "book_date",
    "customer_gstin",
    "customer_name",
    "note_type",
    "place_of_supply",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
  cdnur: [
    "invoice_number",
    "book_date",
    "customer_name",
    "note_type",
    "place_of_supply",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
  exp: [
    "invoice_number",
    "book_date",
    "invoice_type",
    "shipping_bill_no",
    "shipping_bill_date",
    "port_code",
    "taxable_value",
    "igst",
    "cess",
    "invoice_value",
  ],
  at: [
    "place_of_supply",
    "rate",
    "advance_amount",
    "gross_advance_received",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
  ],
  txpd: [
    "place_of_supply",
    "rate",
    "adjusted_amount",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
  ],
  nil: [
    "invoice_number",
    "book_date",
    "customer_gstin",
    "customer_name",
    "place_of_supply",
    "supply_type",
    "invoice_type",
    "nil_rated_value",
    "exempted_value",
    "non_gst_value",
    "taxable_value",
  ],
  hsn: FILE_GSTR1_HSN_COLUMNS,
  docs: FILE_GSTR1_DOC_COLUMNS,
  eco: [
    "invoice_number",
    "book_date",
    "ecommerce_gstin",
    "customer_gstin",
    "customer_name",
    "place_of_supply",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
  u9_5: [
    "invoice_number",
    "book_date",
    "ecommerce_gstin",
    "customer_name",
    "place_of_supply",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ],
};

const FILE_GSTR1_CORE_COLUMNS_BY_SECTION: Partial<Record<FileGstr1ViewSectionKey, string[]>> = {
  b2b: ["invoice_number", "book_date", "customer_gstin", "customer_name"],
  b2cl: ["invoice_number", "book_date", "customer_name", "place_of_supply"],
  b2cs: ["place_of_supply", "taxable_value"],
  cdnr: ["invoice_number", "book_date", "customer_gstin", "note_type"],
  cdnur: ["invoice_number", "book_date", "note_type"],
  exp: ["invoice_number", "book_date", "invoice_type"],
  at: ["place_of_supply", "taxable_value"],
  txpd: ["place_of_supply", "taxable_value"],
  nil: ["place_of_supply", "taxable_value"],
  hsn: ["supply_type", "hsn_code", "description"],
  docs: ["doc_type", "total"],
  eco: ["invoice_number", "book_date", "ecommerce_gstin"],
  u9_5: ["invoice_number", "book_date", "ecommerce_gstin"],
};

function fileGstr1SafeFilenamePart(value: string): string {
  return value.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 80) || "gstr1";
}

function fileGstr1SectionMetricText(section: FileGstr1ViewSection): string {
  if (section.type === "docs") return `Loaded ${formatMetricNumber(section.loadedCount)} docs`;
  const pieces: string[] = [];
  if (section.taxable) pieces.push(`Taxable ${formatMetricNumber(section.taxable)}`);
  if (section.tax) pieces.push(`Tax ${formatMetricNumber(section.tax)}`);
  if (section.invoiceValue) pieces.push(`Value ${formatMetricNumber(section.invoiceValue)}`);
  return pieces.length ? pieces.join(" | ") : `Loaded ${formatMetricNumber(section.loadedCount)}`;
}

function fileGstr1HasRenderableColumn(rows: TableRow[], column: string): boolean {
  return rows.some((row) => hasRenderableValue(row[column] ?? null));
}

function fileGstr1ColumnsForSection(section: FileGstr1ViewSection): string[] {
  const configured = FILE_GSTR1_SECTION_COLUMNS[section.key] || FILE_GSTR1_TRANSACTION_COLUMNS;
  if (section.rows.length === 0) return configured;
  const coreColumns = new Set(FILE_GSTR1_CORE_COLUMNS_BY_SECTION[section.key] || []);
  const visible = configured.filter((column) => coreColumns.has(column) || fileGstr1HasRenderableColumn(section.rows, column));
  return visible.length ? visible : configured;
}

function fileGstr1DefaultSortForSection(section: { key?: FileGstr1ViewSectionKey; type?: "hsn" | "docs" }): FileGstr1ViewSortState {
  if (section.type === "hsn") return { key: "hsn_code", direction: "asc" };
  if (section.type === "docs") return { key: "doc_type", direction: "asc" };
  if (section.key === "b2cs" || section.key === "at" || section.key === "txpd") return { key: "place_of_supply", direction: "asc" };
  return { key: "book_date", direction: "asc" };
}

function fileGstr1MatchesSearch(row: TableRow, columns: string[], search: string): boolean {
  const query = search.trim().toLowerCase();
  if (!query) return true;
  return columns.some((column) => formatCell(row[column] ?? null).toLowerCase().includes(query));
}

function compareFileGstr1Rows(a: TableRow, b: TableRow, sort: FileGstr1ViewSortState): number {
  const direction = sort.direction === "asc" ? 1 : -1;
  if (FILE_GSTR1_NUMERIC_SORT_COLUMNS.has(sort.key)) {
    const left = toNumber(a[sort.key] ?? null) ?? 0;
    const right = toNumber(b[sort.key] ?? null) ?? 0;
    return (left - right) * direction;
  }
  const left = formatCell(a[sort.key] ?? null).toLowerCase();
  const right = formatCell(b[sort.key] ?? null).toLowerCase();
  return left.localeCompare(right, undefined, { numeric: true, sensitivity: "base" }) * direction;
}

function buildFileGstr1ViewGroups(rows: TableRow[]): FileGstr1ViewGroup[] {
  const groups = new Map<string, FileGstr1ViewGroup>();
  rows.forEach((row) => {
    const gstin = fileGstr1Gstin(row);
    const placeOfSupply = toText(row.place_of_supply ?? null, "Unregistered") || "Unregistered";
    const key = gstin || `UNREGISTERED:${placeOfSupply}`;
    const existing = groups.get(key) || {
      key,
      gstin: gstin || "Unregistered",
      label: gstin ? fileGstr1Party(row) : placeOfSupply,
      rows: [],
      taxable: 0,
      tax: 0,
    };
    existing.rows.push(row);
    existing.taxable += fileGstr1Number(row, "taxable_value");
    existing.tax += fileGstr1Tax(row);
    groups.set(key, existing);
  });
  return Array.from(groups.values()).sort((a, b) => a.gstin.localeCompare(b.gstin));
}

function FileGstr1ViewDialog({
  preview,
  selectedGstin,
  manualDocumentRows,
  manualHsnRows,
  onManualDocumentRowsChange,
  onManualHsnRowsChange,
  sourcePage,
  sourcePageSize,
  sourceTotalRows,
  sourceLoading,
  onSourcePageChange,
  onSourcePageSizeChange,
  onClose,
}: {
  preview: FileGstr1Preview | null;
  selectedGstin: string;
  manualDocumentRows: FileGstr1ManualDocumentRow[];
  manualHsnRows: FileGstr1ManualHsnRow[];
  onManualDocumentRowsChange: (rows: FileGstr1ManualDocumentRow[]) => void;
  onManualHsnRowsChange: (rows: FileGstr1ManualHsnRow[]) => void;
  sourcePage: number;
  sourcePageSize: number;
  sourceTotalRows: number;
  sourceLoading: boolean;
  onSourcePageChange: (page: number) => void;
  onSourcePageSizeChange: (pageSize: number) => void;
  onClose: () => void;
}) {
  const autoSections = useMemo(() => buildFileGstr1ViewSections(preview), [preview]);
  const previewSectionCounts = isRecord(preview?.jsonPreview?.sections) ? preview?.jsonPreview?.sections : null;
  const previewAutoHsnCount =
    (toNumber(previewSectionCounts?.["hsn_b2b_rows"] ?? null) ?? 0) +
    (toNumber(previewSectionCounts?.["hsn_b2c_rows"] ?? null) ?? 0);
  const hasAutoHsnRows = previewAutoHsnCount > 0 || Boolean(autoSections.find((section) => section.key === "hsn")?.rows.length);
  const sections = useMemo(() => autoSections.map((section) => {
    if (section.key === "docs") {
      const manualRows = fileGstr1ManualDocumentTableRows(manualDocumentRows);
      const netIssued = manualRows.reduce((sum, row) => sum + (toNumber(row.net_issued ?? null) ?? 0), 0);
      return {
        ...section,
        rows: manualRows,
        count: netIssued,
        loadedCount: netIssued,
        taxable: 0,
        tax: 0,
        invoiceValue: 0,
      };
    }
    if (section.key === "hsn" && !hasAutoHsnRows && manualHsnRows.length > 0) {
      const manualRows = fileGstr1ManualHsnTableRows(manualHsnRows);
      const summary = summarizeFileGstr1Rows(manualRows);
      return {
        ...section,
        rows: manualRows,
        count: manualRows.length,
        loadedCount: manualRows.length,
        taxable: summary.taxable,
        tax: summary.tax,
        invoiceValue: summary.invoiceValue,
      };
    }
    return section;
  }), [autoSections, hasAutoHsnRows, manualDocumentRows, manualHsnRows]);
  const initialSection = sections.find((section) => section.count > 0) || sections[0];
  const [selectedSectionKey, setSelectedSectionKey] = useState<FileGstr1ViewSectionKey>(() => (
    initialSection?.key || "b2b"
  ));
  const [detailSectionKey, setDetailSectionKey] = useState<FileGstr1ViewSectionKey | null>(null);
  const [tableSearch, setTableSearch] = useState("");
  const [tableSort, setTableSort] = useState<FileGstr1ViewSortState>(() => (
    fileGstr1DefaultSortForSection(initialSection || FILE_GSTR1_VIEW_SECTIONS[0])
  ));
  const [tablePage, setTablePage] = useState(1);
  const [tablePageSize, setTablePageSize] = useState(25);
  const [exportingFormat, setExportingFormat] = useState<GstExportFormat | "">("");
  const [exportError, setExportError] = useState("");
  const [entryError, setEntryError] = useState("");
  const [editingDocNum, setEditingDocNum] = useState<number | null>(null);
  const [editingDocId, setEditingDocId] = useState("");
  const [docDraft, setDocDraft] = useState({ from: "", to: "", total: "", cancelled: "0" });
  const [activeHsnSupply, setActiveHsnSupply] = useState<"B2B" | "B2C">("B2B");
  const [hsnDraft, setHsnDraft] = useState({
    hsnCode: "",
    description: "",
    productName: "",
    uqc: "NA",
    quantity: "",
    rate: "",
    taxableValue: "",
    igst: "",
    cgst: "",
    sgst: "",
    cess: "",
  });

  useEffect(() => {
    const firstPopulated = sections.find((section) => section.count > 0)?.key || "b2b";
    setSelectedSectionKey((current) => sections.some((section) => section.key === current) ? current : firstPopulated);
    setDetailSectionKey((current) => current && sections.some((section) => section.key === current) ? current : null);
  }, [sections]);

  const selectedSection = sections.find((section) => section.key === selectedSectionKey) || sections[0];
  const detailColumns = useMemo(() => fileGstr1ColumnsForSection(selectedSection), [selectedSection]);
  const filteredRows = useMemo(() => (
    selectedSection.rows.filter((row) => fileGstr1MatchesSearch(row, detailColumns, tableSearch))
  ), [detailColumns, selectedSection.rows, tableSearch]);
  const sortedRows = useMemo(() => (
    [...filteredRows].sort((a, b) => compareFileGstr1Rows(a, b, tableSort))
  ), [filteredRows, tableSort]);
  const filteredTotals = useMemo(() => summarizeFileGstr1Rows(filteredRows), [filteredRows]);
  const tableTotalPages = Math.max(1, Math.ceil(sortedRows.length / tablePageSize));
  const sourceLoadedRows = preview?.records.length || 0;
  const sourceTotalPages = Math.max(1, Math.ceil(Math.max(0, sourceTotalRows) / Math.max(1, sourcePageSize)));
  const safeSourcePage = Math.min(Math.max(1, sourcePage), sourceTotalPages);
  const sourceFirstRow = sourceTotalRows === 0 ? 0 : (safeSourcePage - 1) * sourcePageSize + 1;
  const sourceLastRow = Math.min(sourceTotalRows, safeSourcePage * sourcePageSize);
  const sourceIsPartial = sourceTotalRows > sourceLoadedRows;
  const pagedRows = useMemo(() => {
    const start = (tablePage - 1) * tablePageSize;
    return sortedRows.slice(start, start + tablePageSize);
  }, [sortedRows, tablePage, tablePageSize]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  useEffect(() => {
    setTablePage((current) => Math.min(Math.max(1, current), tableTotalPages));
  }, [tableTotalPages]);

  useEffect(() => {
    if (detailColumns.length > 0 && !detailColumns.includes(tableSort.key)) {
      setTableSort(fileGstr1DefaultSortForSection(selectedSection));
    }
  }, [detailColumns, selectedSection, tableSort.key]);

  const openSection = (section: FileGstr1ViewSection) => {
    setSelectedSectionKey(section.key);
    setDetailSectionKey(section.key);
    setTableSearch("");
    setTableSort(fileGstr1DefaultSortForSection(section));
    setTablePage(1);
    setExportError("");
    setEntryError("");
  };

  const backToBlocks = () => {
    setDetailSectionKey(null);
    setTableSearch("");
    setTablePage(1);
    setExportError("");
    setEntryError("");
    setEditingDocNum(null);
    setEditingDocId("");
  };

  const changeSourcePage = (nextPage: number) => {
    onSourcePageChange(Math.min(sourceTotalPages, Math.max(1, nextPage)));
  };

  const changeSourcePageSize = (nextPageSize: number) => {
    onSourcePageSizeChange(nextPageSize);
  };

  const exportDetailRows = async (format: GstExportFormat) => {
    if (!sortedRows.length || !detailColumns.length) return;
    const stem = [
      "gstr1",
      fileGstr1SafeFilenamePart(preview?.returnPeriod || preview?.label || "period"),
      fileGstr1SafeFilenamePart(selectedSection.key),
    ].join("_");
    setExportError("");
    setExportingFormat(format);
    try {
      if (format === "csv") {
        downloadRowsAsCsvWithColumns(`${stem}.csv`, sortedRows, detailColumns);
      } else {
        await downloadRowsAsXlsxWithColumns(`${stem}.xlsx`, sortedRows, detailColumns, selectedSection.key.toUpperCase());
      }
    } catch (error: unknown) {
      setExportError(toErrorMessage(error, "Failed to export this GSTR-1 section."));
    } finally {
      setExportingFormat("");
    }
  };

  const resetDocumentDraft = () => {
    setEditingDocNum(null);
    setEditingDocId("");
    setDocDraft({ from: "", to: "", total: "", cancelled: "0" });
  };

  const startAddDocument = (docNum: number) => {
    setEntryError("");
    setEditingDocNum(docNum);
    setEditingDocId("");
    setDocDraft({ from: "", to: "", total: "", cancelled: "0" });
  };

  const startEditDocument = (row: FileGstr1ManualDocumentRow) => {
    setEntryError("");
    setEditingDocNum(row.docNum);
    setEditingDocId(row.id);
    setDocDraft({
      from: row.from,
      to: row.to,
      total: String(row.total),
      cancelled: String(row.cancelled),
    });
  };

  const saveDocumentDraft = () => {
    if (!editingDocNum) return;
    const total = toInteger(docDraft.total) ?? 0;
    const cancelled = toInteger(docDraft.cancelled) ?? 0;
    if (!docDraft.from.trim() || !docDraft.to.trim()) {
      setEntryError("Enter both document serial number From and To.");
      return;
    }
    if (total <= 0) {
      setEntryError("Enter total number greater than zero.");
      return;
    }
    if (cancelled > total) {
      setEntryError("Cancelled number cannot be greater than total number.");
      return;
    }
    const nextRow: FileGstr1ManualDocumentRow = {
      id: editingDocId || fileGstr1ManualRowId("doc"),
      docNum: editingDocNum,
      from: docDraft.from.trim(),
      to: docDraft.to.trim(),
      total,
      cancelled,
    };
    const nextRows = editingDocId
      ? manualDocumentRows.map((row) => (row.id === editingDocId ? nextRow : row))
      : [...manualDocumentRows, nextRow];
    onManualDocumentRowsChange(nextRows.sort((a, b) => a.docNum - b.docNum || a.from.localeCompare(b.from, undefined, { numeric: true })));
    resetDocumentDraft();
    setEntryError("");
  };

  const deleteDocumentRow = (rowId: string) => {
    onManualDocumentRowsChange(manualDocumentRows.filter((row) => row.id !== rowId));
    if (editingDocId === rowId) resetDocumentDraft();
  };

  const resetHsnDraft = () => {
    setHsnDraft({
      hsnCode: "",
      description: "",
      productName: "",
      uqc: "NA",
      quantity: "",
      rate: "",
      taxableValue: "",
      igst: "",
      cgst: "",
      sgst: "",
      cess: "",
    });
  };

  const saveHsnDraft = () => {
    const hsnCode = hsnDraft.hsnCode.trim();
    const quantity = toNumber(hsnDraft.quantity) ?? 0;
    const taxableValue = toNumber(hsnDraft.taxableValue) ?? 0;
    const rate = toNumber(hsnDraft.rate) ?? 0;
    if (!hsnCode) {
      setEntryError("Enter HSN/SAC before adding the HSN summary row.");
      return;
    }
    if (!hsnDraft.uqc) {
      setEntryError("Select UQC before adding the HSN summary row.");
      return;
    }
    if (taxableValue <= 0) {
      setEntryError("Enter total taxable value greater than zero.");
      return;
    }
    const row: FileGstr1ManualHsnRow = {
      id: fileGstr1ManualRowId("hsn"),
      supplyType: activeHsnSupply,
      hsnCode,
      description: hsnDraft.description.trim(),
      productName: hsnDraft.productName.trim(),
      uqc: hsnDraft.uqc,
      quantity,
      rate,
      taxableValue,
      igst: toNumber(hsnDraft.igst) ?? 0,
      cgst: toNumber(hsnDraft.cgst) ?? 0,
      sgst: toNumber(hsnDraft.sgst) ?? 0,
      cess: toNumber(hsnDraft.cess) ?? 0,
    };
    onManualHsnRowsChange([...manualHsnRows, row]);
    resetHsnDraft();
    setEntryError("");
  };

  const toggleSort = (column: string) => {
    setTableSort((current) => (
      current.key === column
        ? { key: column, direction: current.direction === "asc" ? "desc" : "asc" }
        : { key: column, direction: "asc" }
    ));
    setTablePage(1);
  };

  const renderSortMark = (column: string) => {
    if (tableSort.key !== column) return <span className="text-[10px] text-slate-300">SORT</span>;
    return <span className="text-[10px] text-primary-600">{tableSort.direction === "asc" ? "ASC" : "DESC"}</span>;
  };

  const renderSourcePager = () => (
    <div className="flex flex-wrap items-center justify-end gap-2 text-xs text-slate-600">
      <span className="whitespace-nowrap">
        Source rows {formatMetricNumber(sourceFirstRow)}-{formatMetricNumber(sourceLastRow)} of {formatMetricNumber(sourceTotalRows)}
      </span>
      <select
        value={sourcePageSize}
        onChange={(event) => changeSourcePageSize(Number(event.target.value) || 50)}
        disabled={sourceLoading}
        className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs disabled:opacity-50"
      >
        {[50, 100, 250, 500].map((size) => (
          <option key={size} value={size}>{size} / source page</option>
        ))}
      </select>
      <button
        type="button"
        onClick={() => changeSourcePage(safeSourcePage - 1)}
        disabled={sourceLoading || safeSourcePage <= 1}
        className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        Previous Source
      </button>
      <span className="whitespace-nowrap">
        Page {formatMetricNumber(safeSourcePage)} of {formatMetricNumber(sourceTotalPages)}
      </span>
      <button
        type="button"
        onClick={() => changeSourcePage(safeSourcePage + 1)}
        disabled={sourceLoading || safeSourcePage >= sourceTotalPages}
        className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
      >
        Next Source
      </button>
    </div>
  );

  const renderDetailTable = () => {
    const firstRow = sortedRows.length === 0 ? 0 : (tablePage - 1) * tablePageSize + 1;
    const lastRow = Math.min(sortedRows.length, tablePage * tablePageSize);
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200">
        <div className="min-h-0 flex-1 overflow-auto">
          <table className="min-w-full text-xs whitespace-nowrap">
            <thead className="sticky top-0 z-10 bg-slate-50 text-slate-600 shadow-sm">
              <tr>
                {detailColumns.map((column) => (
                  <th key={column} className="px-2 py-2 text-left font-semibold">
                    <button
                      type="button"
                      onClick={() => toggleSort(column)}
                      className="inline-flex items-center gap-1 text-left font-semibold hover:text-primary-700"
                    >
                      <span>{booksColumnLabel(column)}</span>
                      {renderSortMark(column)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sortedRows.length === 0 ? (
                <tr>
                  <td colSpan={detailColumns.length} className="px-3 py-8 text-center text-sm text-slate-500">
                    No records found for this section.
                  </td>
                </tr>
              ) : (
                pagedRows.map((row, index) => (
                  <tr key={`${selectedSection.key}-${toText(row.id ?? null, String(index))}`} className="border-t border-slate-100 hover:bg-slate-50">
                    {detailColumns.map((column) => (
                      <td key={`${index}-${column}`} className="px-2 py-2 text-slate-700">
                        {formatCell(row[column] ?? null)}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <div>
            Showing {formatMetricNumber(firstRow)}-{formatMetricNumber(lastRow)} of {formatMetricNumber(sortedRows.length)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={tablePageSize}
              onChange={(event) => {
                setTablePageSize(Number(event.target.value) || 25);
                setTablePage(1);
              }}
              className="h-8 rounded border border-slate-200 bg-white px-2 text-xs"
            >
              {[10, 25, 50, 100].map((size) => (
                <option key={size} value={size}>{size} / page</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setTablePage((current) => Math.max(1, current - 1))}
              disabled={tablePage <= 1}
              className="h-8 px-3 rounded border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Previous
            </button>
            <span>Page {formatMetricNumber(tablePage)} of {formatMetricNumber(tableTotalPages)}</span>
            <button
              type="button"
              onClick={() => setTablePage((current) => Math.min(tableTotalPages, current + 1))}
              disabled={tablePage >= tableTotalPages}
              className="h-8 px-3 rounded border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderDocumentSummaryView = () => (
    <div className="flex h-full min-h-0 flex-col">
      <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={backToBlocks}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            Back
          </button>
          <div>
            <h4 className="text-sm font-semibold text-slate-900">13 - Documents Issued</h4>
            <p className="text-xs text-slate-500">Manual document count entry</p>
          </div>
        </div>
        <span className="text-xs text-slate-600">
          Net issued {formatMetricNumber(manualDocumentRows.reduce((sum, row) => sum + Math.max(0, row.total - row.cancelled), 0))}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto border border-slate-200 bg-white">
        <div className="sticky top-0 z-10 flex h-12 items-center justify-between px-4 text-white" style={{ backgroundColor: "#1fbfb8" }}>
          <h4 className="text-lg font-semibold">13 - Documents issued during the tax period</h4>
          <button type="button" title="Refresh document summary" className="h-8 w-8 bg-[#2f5591] text-sm font-bold text-white">R</button>
        </div>
        <div className="space-y-5 p-5">
          <p className="text-sm text-slate-700">
            Note: Kindly click on save button after any modification( add, edit, delete ) to save the changes
          </p>
          <MessageBanner message={entryError} type="error" />
          {FILE_GSTR1_DOCUMENT_TYPES.map((docType, typeIndex) => {
            const rows = manualDocumentRows.filter((row) => row.docNum === docType.docNum);
            const editingThisType = editingDocNum === docType.docNum;
            return (
              <div key={docType.docNum} className="border-b border-slate-200 pb-4 last:border-b-0">
                <h5 className="mb-3 text-lg font-medium text-[#001b5d]">
                  {typeIndex + 1}. {docType.label}
                </h5>
                <div className="overflow-auto border border-slate-200">
                  <table className="min-w-full border-collapse text-sm">
                    <thead className="bg-slate-100 text-slate-900">
                      <tr>
                        <th rowSpan={2} className="border border-slate-200 px-3 py-2 text-center">No.</th>
                        <th colSpan={2} className="border border-slate-200 px-3 py-2 text-center">Sr. No.<span className="text-red-600">•</span></th>
                        <th rowSpan={2} className="border border-slate-200 px-3 py-2 text-center">Total number<span className="text-red-600">•</span></th>
                        <th rowSpan={2} className="border border-slate-200 px-3 py-2 text-center">Cancelled<span className="text-red-600">•</span></th>
                        <th rowSpan={2} className="border border-slate-200 px-3 py-2 text-center">Net issued<span className="text-red-600">•</span></th>
                        <th rowSpan={2} className="border border-slate-200 px-3 py-2 text-center">Action</th>
                      </tr>
                      <tr>
                        <th className="border border-slate-200 px-3 py-2 text-center">From</th>
                        <th className="border border-slate-200 px-3 py-2 text-center">To</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.length === 0 && !editingThisType ? (
                        <tr>
                          <td colSpan={7} className="p-2">
                            <div className="border border-sky-100 bg-sky-100 px-4 py-3 text-sm text-sky-700">
                              There are no documents to be displayed.
                            </div>
                          </td>
                        </tr>
                      ) : null}
                      {rows.map((row, index) => (
                        <tr key={row.id}>
                          <td className="border border-slate-200 px-3 py-2 text-center">{index + 1}</td>
                          <td className="border border-slate-200 px-3 py-2">{row.from}</td>
                          <td className="border border-slate-200 px-3 py-2">{row.to}</td>
                          <td className="border border-slate-200 px-3 py-2 text-right">{formatMetricNumber(row.total)}</td>
                          <td className="border border-slate-200 px-3 py-2 text-right">{formatMetricNumber(row.cancelled)}</td>
                          <td className="border border-slate-200 px-3 py-2 text-right">{formatMetricNumber(Math.max(0, row.total - row.cancelled))}</td>
                          <td className="border border-slate-200 px-3 py-2">
                            <div className="flex justify-center gap-2">
                              <button type="button" onClick={() => startEditDocument(row)} className="h-7 px-2 rounded border border-slate-200 text-xs text-slate-700 hover:bg-slate-50">
                                Edit
                              </button>
                              <button type="button" onClick={() => deleteDocumentRow(row.id)} className="h-7 px-2 rounded border border-red-200 text-xs text-red-700 hover:bg-red-50">
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                      {editingThisType ? (
                        <tr>
                          <td className="border border-slate-200 px-3 py-2 text-center">{editingDocId ? "Edit" : rows.length + 1}</td>
                          <td className="border border-slate-200 px-2 py-2">
                            <input value={docDraft.from} onChange={(event) => setDocDraft((current) => ({ ...current, from: event.target.value }))} className="h-8 w-full border border-slate-300 px-2 text-sm" />
                          </td>
                          <td className="border border-slate-200 px-2 py-2">
                            <input value={docDraft.to} onChange={(event) => setDocDraft((current) => ({ ...current, to: event.target.value }))} className="h-8 w-full border border-slate-300 px-2 text-sm" />
                          </td>
                          <td className="border border-slate-200 px-2 py-2">
                            <input type="number" min={0} value={docDraft.total} onChange={(event) => setDocDraft((current) => ({ ...current, total: event.target.value }))} className="h-8 w-full border border-slate-300 px-2 text-right text-sm" />
                          </td>
                          <td className="border border-slate-200 px-2 py-2">
                            <input type="number" min={0} value={docDraft.cancelled} onChange={(event) => setDocDraft((current) => ({ ...current, cancelled: event.target.value }))} className="h-8 w-full border border-slate-300 px-2 text-right text-sm" />
                          </td>
                          <td className="border border-slate-200 px-3 py-2 text-right">
                            {formatMetricNumber(Math.max(0, (toInteger(docDraft.total) ?? 0) - (toInteger(docDraft.cancelled) ?? 0)))}
                          </td>
                          <td className="border border-slate-200 px-2 py-2">
                            <div className="flex justify-center gap-2">
                              <button type="button" onClick={saveDocumentDraft} className="h-8 px-3 bg-[#2f5591] text-xs font-medium text-white">
                                Save
                              </button>
                              <button type="button" onClick={resetDocumentDraft} className="h-8 px-3 border border-slate-200 text-xs text-slate-700">
                                Cancel
                              </button>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
                <div className="mt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => startAddDocument(docType.docNum)}
                    className="h-9 min-w-[170px] bg-[#2f5591] px-4 text-sm font-medium text-white hover:bg-[#244474]"
                  >
                    ADD DOCUMENT
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  const renderHsnRowsTable = (rows: TableRow[], manualMode: boolean) => (
    <div className="overflow-auto border border-slate-200">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-100 text-slate-900">
          <tr>
            <th className="border border-slate-200 px-2 py-2 text-left">HSN<span className="text-red-600">•</span></th>
            <th className="border border-slate-200 px-2 py-2 text-left">Description</th>
            <th className="border border-slate-200 px-2 py-2 text-left">UQC<span className="text-red-600">•</span></th>
            <th className="border border-slate-200 px-2 py-2 text-right">Total Quantity<span className="text-red-600">•</span></th>
            <th className="border border-slate-200 px-2 py-2 text-right">Rate (%)<span className="text-red-600">•</span></th>
            <th className="border border-slate-200 px-2 py-2 text-right">Taxable Value</th>
            <th className="border border-slate-200 px-2 py-2 text-right">IGST</th>
            <th className="border border-slate-200 px-2 py-2 text-right">CGST</th>
            <th className="border border-slate-200 px-2 py-2 text-right">SGST</th>
            <th className="border border-slate-200 px-2 py-2 text-right">Cess</th>
            {manualMode ? <th className="border border-slate-200 px-2 py-2 text-center">Action</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={manualMode ? 11 : 10} className="p-2">
                <div className="border border-sky-100 bg-sky-100 px-4 py-3 text-sm text-sky-700">
                  There are no saved records to be displayed.
                </div>
              </td>
            </tr>
          ) : rows.map((row, index) => (
            <tr key={`${row.hsn_code}-${row.supply_type}-${index}`}>
              <td className="border border-slate-200 px-2 py-2">{formatCell(row.hsn_code ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2">{formatCell(row.description ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2">{formatCell(row.uqc ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.quantity ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.rate ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.taxable_value ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.igst ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.cgst ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.sgst ?? null)}</td>
              <td className="border border-slate-200 px-2 py-2 text-right">{formatCell(row.cess ?? null)}</td>
              {manualMode ? (
                <td className="border border-slate-200 px-2 py-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = toText(row.id ?? null, "");
                      onManualHsnRowsChange(manualHsnRows.filter((manualRow) => manualRow.id !== targetId));
                    }}
                    className="h-7 px-2 rounded border border-red-200 text-xs text-red-700 hover:bg-red-50"
                  >
                    Delete
                  </button>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  const renderHsnSummaryView = () => {
    const manualMode = !hasAutoHsnRows;
    const visibleRows = manualMode
      ? fileGstr1ManualHsnTableRows(manualHsnRows.filter((row) => row.supplyType === activeHsnSupply))
      : selectedSection.rows.filter((row) => toText(row.supply_type ?? null, "").toUpperCase() === activeHsnSupply);
    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="mb-3 flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={backToBlocks}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Back
            </button>
            <div>
              <h4 className="text-sm font-semibold text-slate-900">12 - HSN-wise summary of outward supplies</h4>
              <p className="text-xs text-slate-500">{manualMode ? "Manual HSN entry" : "Auto-filled from Books Sales HSN/SAC data"}</p>
            </div>
          </div>
          <span className="text-xs text-slate-600">{formatMetricNumber(visibleRows.length)} row(s)</span>
        </div>
        <div className="min-h-0 flex-1 overflow-auto border border-slate-200 bg-white">
          <div className="sticky top-0 z-10 flex min-h-14 flex-wrap items-center justify-between gap-3 px-4 text-white" style={{ backgroundColor: "#1fbfb8" }}>
            <h4 className="text-lg font-semibold">12 - HSN - wise summary of outward supplies</h4>
            <div className="flex items-center gap-2">
              <button type="button" className="h-8 bg-[#2f5591] px-3 text-xs font-medium text-white">HELP ?</button>
              <button type="button" title="Refresh HSN summary" className="h-8 w-8 bg-[#2f5591] text-sm font-bold text-white">R</button>
            </div>
          </div>
          <div className="flex border-b border-[#2f5591] bg-[#1fbfb8] px-1">
            {(["B2B", "B2C"] as const).map((supplyType) => (
              <button
                key={supplyType}
                type="button"
                onClick={() => setActiveHsnSupply(supplyType)}
                className={`px-5 py-3 text-sm text-slate-900 ${activeHsnSupply === supplyType ? "border-b-4 border-[#2f5591] font-semibold" : ""}`}
              >
                {supplyType} Supplies
              </button>
            ))}
          </div>
          <div className="space-y-5 p-5">
            <div className="flex justify-end text-sm">
              <span><span className="text-red-600">•</span> Indicates Mandatory Fields</span>
            </div>
            <div className="text-sm text-slate-700">
              <p>Note:</p>
              {manualMode ? (
                <>
                  <p>1. No saved HSN/SAC summary was found for this period. Enter the HSN summary manually.</p>
                  <p>2. Description can be entered manually under "Description" field.</p>
                  <p>3. Kindly click on save button after any modification( add, edit) to save the changes</p>
                </>
              ) : (
                <>
                  <p>1. HSN summary is auto-filled from Books Sales HSN/SAC data.</p>
                  <p>2. If corrections are needed, update the source transaction HSN/SAC details and refresh the preview.</p>
                  <p>3. Kindly click on save button after any modification( add, edit) to save the changes</p>
                </>
              )}
            </div>
            <MessageBanner message={entryError} type="error" />
            {renderHsnRowsTable(visibleRows, manualMode)}
            {manualMode ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h5 className="text-lg font-medium text-[#001b5d]">Add/Edit Details</h5>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled title="HSN code list download is not connected in this popup" className="h-9 bg-[#2f5591] px-4 text-sm font-medium text-white opacity-60">DOWNLOAD HSN CODES LIST</button>
                    <button type="button" disabled title="E-invoice HSN download is not connected in this popup" className="h-9 bg-[#2f5591] px-4 text-sm font-medium text-white opacity-60">DOWNLOAD HSN SUMMARY FROM E-INVOICES</button>
                  </div>
                </div>
                <div className="grid gap-4 border-t border-slate-200 pt-4 md:grid-cols-3">
                  <Field label="HSN •">
                    <input value={hsnDraft.hsnCode} onChange={(event) => setHsnDraft((current) => ({ ...current, hsnCode: event.target.value }))} placeholder="Enter Product Name as in Master/HSN Code" className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="Description">
                    <input value={hsnDraft.description} onChange={(event) => setHsnDraft((current) => ({ ...current, description: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="Product Name as in My Master">
                    <input value={hsnDraft.productName} onChange={(event) => setHsnDraft((current) => ({ ...current, productName: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="UQC •">
                    <select value={hsnDraft.uqc} onChange={(event) => setHsnDraft((current) => ({ ...current, uqc: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm">
                      {FILE_GSTR1_HSN_UQC_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </Field>
                  <Field label="Total Quantity •">
                    <input type="number" value={hsnDraft.quantity} onChange={(event) => setHsnDraft((current) => ({ ...current, quantity: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="Total taxable value (₹) •">
                    <input type="number" value={hsnDraft.taxableValue} onChange={(event) => setHsnDraft((current) => ({ ...current, taxableValue: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="Rate (%) •">
                    <select value={hsnDraft.rate} onChange={(event) => setHsnDraft((current) => ({ ...current, rate: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm">
                      <option value="">Select</option>
                      {FILE_GSTR1_HSN_RATE_OPTIONS.map((rate) => <option key={rate} value={rate}>{rate}</option>)}
                    </select>
                  </Field>
                  <Field label="Integrated tax (₹) •">
                    <input type="number" value={hsnDraft.igst} onChange={(event) => setHsnDraft((current) => ({ ...current, igst: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="Central tax (₹) •">
                    <input type="number" value={hsnDraft.cgst} onChange={(event) => setHsnDraft((current) => ({ ...current, cgst: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="State/UT tax (₹) •">
                    <input type="number" value={hsnDraft.sgst} onChange={(event) => setHsnDraft((current) => ({ ...current, sgst: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                  <Field label="Cess (₹)">
                    <input type="number" value={hsnDraft.cess} onChange={(event) => setHsnDraft((current) => ({ ...current, cess: event.target.value }))} className="h-9 w-full border border-slate-300 px-3 text-sm" />
                  </Field>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={backToBlocks} className="h-9 min-w-[92px] border border-[#2f5591] text-sm text-[#001b5d]">BACK</button>
                  <button type="button" onClick={resetHsnDraft} className="h-9 min-w-[92px] border border-slate-200 text-sm text-slate-500">RESET</button>
                  <button type="button" onClick={saveHsnDraft} className="h-9 min-w-[92px] bg-[#2f5591] text-sm font-medium text-white">ADD</button>
                  <button type="button" disabled title="E-invoice import is not connected in this popup" className="h-9 bg-[#2f5591] px-4 text-sm font-medium text-white opacity-60">IMPORT HSN DATA FROM E-INVOICES</button>
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>
    );
  };

  const renderDetailView = () => {
    if (selectedSection.key === "docs") return renderDocumentSummaryView();
    if (selectedSection.key === "hsn") return renderHsnSummaryView();
    const isSummarySection = selectedSection.type === "hsn" || selectedSection.type === "docs";
    return (
      <div className="flex h-full min-h-0 flex-col gap-3">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={backToBlocks}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Back
            </button>
            <div className="min-w-0">
              <h4 className="text-sm font-semibold text-slate-900">{selectedSection.code}</h4>
              <p className="text-xs text-slate-500">{selectedSection.title}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="text-xs text-slate-600">
              Showing {formatMetricNumber(sortedRows.length)} of {formatMetricNumber(selectedSection.rows.length)} loaded row(s)
            </span>
            <button
              type="button"
              onClick={() => void exportDetailRows("csv")}
              disabled={!sortedRows.length || Boolean(exportingFormat)}
              className="h-8 rounded-lg border border-sky-200 bg-white px-3 text-xs font-medium text-sky-700 hover:bg-sky-50 disabled:opacity-50"
            >
              {exportingFormat === "csv" ? "Exporting..." : "Export CSV"}
            </button>
            <button
              type="button"
              onClick={() => void exportDetailRows("xlsx")}
              disabled={!sortedRows.length || Boolean(exportingFormat)}
              className="h-8 rounded-lg border border-emerald-200 bg-white px-3 text-xs font-medium text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
            >
              {exportingFormat === "xlsx" ? "Exporting..." : "Export Excel"}
            </button>
          </div>
        </div>

        <div className="grid shrink-0 gap-3 md:grid-cols-5">
          <ContextTag label={isSummarySection ? "Summary Rows" : "Transactions"} value={formatMetricNumber(selectedSection.loadedCount)} />
          <ContextTag label="Filtered Rows" value={formatMetricNumber(sortedRows.length)} />
          <ContextTag label="Taxable" value={formatMetricNumber(filteredTotals.taxable)} />
          <ContextTag label="Tax" value={formatMetricNumber(filteredTotals.tax)} />
          <ContextTag label="Invoice Value" value={formatMetricNumber(filteredTotals.invoiceValue)} />
        </div>

        {sourceIsPartial ? (
          <div className="shrink-0 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            This popup is showing source page {formatMetricNumber(safeSourcePage)} of {formatMetricNumber(sourceTotalPages)}.
            Use the source pager in the header to load more records.
          </div>
        ) : null}
        <MessageBanner message={exportError} type="error" />

        <div className="flex shrink-0 flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
          <Field label="Search">
            <input
              type="text"
              value={tableSearch}
              onChange={(event) => {
                setTableSearch(event.target.value);
                setTablePage(1);
              }}
              placeholder="Search transactions"
              className="h-9 min-w-[260px] rounded-lg border border-slate-200 px-3 text-sm"
            />
          </Field>
          <button
            type="button"
            onClick={() => {
              setTableSearch("");
              setTablePage(1);
            }}
            disabled={!tableSearch}
            className="h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Clear Search
          </button>
        </div>

        {renderDetailTable()}
      </div>
    );
  };

  const modal = (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center overflow-hidden bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        className="flex overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        style={{ width: "calc(100vw - 32px)", height: "calc(100vh - 32px)" }}
      >
        <div className="flex min-h-0 w-full flex-col">
          <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900">GSTR 1 View</h3>
              <p className="mt-0.5 text-xs text-slate-500">
                {preview?.label || "Selected period"} | {selectedGstin || "GSTIN not selected"}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3">
              {renderSourcePager()}
              <button
                type="button"
                onClick={onClose}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden p-4">
            {detailSectionKey ? (
              renderDetailView()
            ) : (
              <div className="h-full overflow-auto border border-slate-300" style={{ backgroundColor: "#e5e8eb" }}>
                <div
                  className="sticky top-0 z-10 flex h-11 items-center justify-between px-3 text-white"
                  style={{ backgroundColor: "#2f5591" }}
                >
                  <h4 className="text-lg font-semibold tracking-wide">ADD RECORD DETAILS</h4>
                  <span className="text-2xl font-bold leading-none">^</span>
                </div>
                <div
                  className="grid"
                  style={{
                    gap: "18px 28px",
                    gridTemplateColumns: "repeat(auto-fill, minmax(240px, 263px))",
                    padding: "28px 28px 24px",
                  }}
                >
                  {sections.map((section) => {
                    const selected = section.key === selectedSectionKey;
                    return (
                      <button
                        key={section.key}
                        type="button"
                        onClick={() => openSection(section)}
                        title={`${section.code} | Count ${formatMetricNumber(section.count)} | Loaded ${formatMetricNumber(section.loadedCount)} | ${fileGstr1SectionMetricText(section)}`}
                        aria-label={`${section.code}. ${formatMetricNumber(section.count)} records.`}
                        className="overflow-hidden rounded-md border border-slate-500 text-left transition hover:-translate-y-0.5"
                        style={{
                          height: 146,
                          backgroundColor: "#f8f9fc",
                          boxShadow: selected
                            ? "0 0 0 2px #2f5591, 0 4px 10px rgba(15, 23, 42, 0.35)"
                            : "0 4px 10px rgba(15, 23, 42, 0.35)",
                        }}
                      >
                        <div
                          className="flex items-center justify-center px-2 py-2 text-center"
                          style={{ backgroundColor: "#2f5591", height: 68 }}
                        >
                          <div className="text-[17px] font-bold leading-snug text-white">{section.code}</div>
                        </div>
                        <div
                          className="flex flex-col items-center justify-center gap-1 px-3"
                          style={{ backgroundColor: "#f8f9fc", height: 78 }}
                        >
                          <div className="flex items-center justify-center gap-2">
                            <span className="text-[30px] font-normal leading-none" style={{ color: "#72bf44" }}>{"\u2713"}</span>
                            <span className="text-xl font-bold leading-none" style={{ color: "#008000" }}>{formatMetricNumber(section.count)}</span>
                          </div>
                          <div className="max-w-full truncate text-center text-[11px] font-semibold text-slate-600">
                            {fileGstr1SectionMetricText(section)}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modal, document.body) : modal;
}

function selectedFinancialYearLabel(context: GstContext | null, financialYearId: string): string {
  const row = context?.financialYears.find((item) => String(item.id) === financialYearId);
  return row?.name || "";
}

export function GstFileGstr1Page() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [markingFiled, setMarkingFiled] = useState(false);
  const [periodOptions, setPeriodOptions] = useState<FileGstr1PeriodOption[]>([]);
  const [allPeriods, setAllPeriods] = useState<FileGstr1PeriodOption[]>([]);
  const [selectedPeriod, setSelectedPeriod] = useState("");
  const [preview, setPreview] = useState<FileGstr1Preview | null>(null);
  const [selectedRowIds, setSelectedRowIds] = useState<Set<number>>(() => new Set());
  const [useSelectedRows, setUseSelectedRows] = useState(false);
  const [generated, setGenerated] = useState<FileGstr1Generated | null>(null);
  const [run, setRun] = useState<FileGstr1AutomationRun | null>(null);
  const [filedDate, setFiledDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [arn, setArn] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [gstr1ViewOpen, setGstr1ViewOpen] = useState(false);
  const [manualDocumentRows, setManualDocumentRows] = useState<FileGstr1ManualDocumentRow[]>([]);
  const [manualHsnRows, setManualHsnRows] = useState<FileGstr1ManualHsnRow[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const financialYearLabel = selectedFinancialYearLabel(context, filters.financialYearId);
  const periodIssueMap = useMemo(() => {
    const map = new Map<number, FileGstr1Issue[]>();
    (preview?.issues || []).forEach((issue) => {
      if (!issue.rowId) return;
      const existing = map.get(issue.rowId) || [];
      existing.push(issue);
      map.set(issue.rowId, existing);
    });
    return map;
  }, [preview?.issues]);

  const visibleRows = preview?.records || [];
  const allVisibleSelected = visibleRows.length > 0 && visibleRows.every((row) => {
    const rowId = toInteger(row.id);
    return rowId ? selectedRowIds.has(rowId) : false;
  });
  const canGenerate = Boolean(preview?.canGenerate && !preview.noTransactions && !generating && !previewLoading);
  const uploadDisabled = uploading || !generated || Boolean(run && !["completed", "failed"].includes(run.status));

  useEffect(() => {
    if (!filters.financialYearId && context?.activeFinancialYearId) {
      filters.setFinancialYearId(String(context.activeFinancialYearId));
    }
  }, [context?.activeFinancialYearId, filters]);

  const gstinParams = useCallback(() => {
    const params: Record<string, string> = {};
    const selectedGstin = context?.selectedGstin || context?.entityGstin || "";
    if (selectedGstin) params.selectedGstin = selectedGstin;
    return params;
  }, [context?.entityGstin, context?.selectedGstin]);

  const loadOptions = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) {
      setPeriodOptions([]);
      setAllPeriods([]);
      setSelectedPeriod("");
      return;
    }
    setOptionsLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/sales/client/${context.clientId}/file-gstr1/options`, {
        params: {
          financialYearId: filters.financialYearId,
          ...gstinParams(),
        },
      });
      const data = extractData(response.data);
      const options = isRecord(data) ? normalizeFileGstr1Periods(data.eligiblePeriods) : [];
      const periods = isRecord(data) ? normalizeFileGstr1Periods(data.periods) : [];
      setPeriodOptions(options);
      setAllPeriods(periods);
      setSelectedPeriod((current) => {
        if (options.some((item) => item.returnPeriod === current)) return current;
        return options[0]?.returnPeriod || "";
      });
    } catch (error: unknown) {
      setPeriodOptions([]);
      setAllPeriods([]);
      setSelectedPeriod("");
      setErrorMessage(toErrorMessage(error, "Failed to load File GSTR-1 options."));
    } finally {
      setOptionsLoading(false);
    }
  }, [context?.clientId, filters.financialYearId, gstinParams]);

  const loadPreview = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId || !selectedPeriod) {
      setPreview(null);
      return;
    }
    setPreviewLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/sales/client/${context.clientId}/file-gstr1/preview`, {
        params: {
          financialYearId: filters.financialYearId,
          returnPeriod: selectedPeriod,
          page,
          limit: pageSize,
          ...gstinParams(),
        },
      });
      const normalized = normalizeFileGstr1Preview(extractData(response.data));
      setPreview(normalized);
      setSelectedRowIds(new Set());
      setGenerated(null);
      setRun(null);
    } catch (error: unknown) {
      setPreview(null);
      setErrorMessage(toErrorMessage(error, "Failed to preview File GSTR-1 period."));
    } finally {
      setPreviewLoading(false);
    }
  }, [context?.clientId, filters.financialYearId, selectedPeriod, page, pageSize, gstinParams]);

  useEffect(() => {
    void loadOptions();
  }, [loadOptions]);

  useEffect(() => {
    setPage(1);
    setGenerated(null);
    setRun(null);
    setManualDocumentRows([]);
    setManualHsnRows([]);
  }, [selectedPeriod, filters.financialYearId, context?.entityGstinId]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  useEffect(() => {
    if (!run?.id || ["completed", "failed"].includes(run.status)) return;
    const timer = window.setInterval(() => {
      void (async () => {
        try {
          const response = await api.get(`/gst-portal/automation/runs/${run.id}`);
          const nextRun = normalizeFileGstr1Run(response.data);
          if (nextRun) setRun(nextRun);
        } catch (error: unknown) {
          setErrorMessage(toErrorMessage(error, "Failed to refresh GSTR-1 upload run."));
        }
      })();
    }, 2500);
    return () => window.clearInterval(timer);
  }, [run?.id, run?.status]);

  const toggleVisibleRows = (checked: boolean) => {
    setSelectedRowIds((current) => {
      const next = new Set(current);
      visibleRows.forEach((row) => {
        const rowId = toInteger(row.id);
        if (!rowId) return;
        if (checked) next.add(rowId);
        else next.delete(rowId);
      });
      return next;
    });
  };

  const toggleRow = (rowId: number, checked: boolean) => {
    setSelectedRowIds((current) => {
      const next = new Set(current);
      if (checked) next.add(rowId);
      else next.delete(rowId);
      return next;
    });
  };

  const generateJson = async () => {
    if (!context?.clientId || !filters.financialYearId || !selectedPeriod) return;
    if (useSelectedRows && selectedRowIds.size === 0) {
      setErrorMessage("Select at least one row or switch off selected-row testing mode.");
      return;
    }
    setGenerating(true);
    setErrorMessage("");
    setMessage("");
    try {
      const previewSections = isRecord(preview?.jsonPreview?.sections) ? preview?.jsonPreview?.sections : null;
      const autoHsnCount =
        (toNumber(previewSections?.["hsn_b2b_rows"] ?? null) ?? 0) +
        (toNumber(previewSections?.["hsn_b2c_rows"] ?? null) ?? 0);
      const response = await api.post(`/compliance/gst/books/sales/client/${context.clientId}/file-gstr1/generate`, {
        financialYearId: filters.financialYearId,
        returnPeriod: selectedPeriod,
        selectedGstin: context.selectedGstin || context.entityGstin || undefined,
        selectedIds: useSelectedRows ? Array.from(selectedRowIds) : [],
        documentSummary: manualDocumentRows.map((row) => ({
          docNum: row.docNum,
          from: row.from,
          to: row.to,
          total: row.total,
          cancelled: row.cancelled,
        })),
        ...(autoHsnCount === 0 && manualHsnRows.length > 0 ? {
          hsnSummary: manualHsnRows.map((row) => ({
            supplyType: row.supplyType,
            hsnCode: row.hsnCode,
            description: row.description,
            productName: row.productName,
            uqc: row.uqc,
            quantity: row.quantity,
            rate: row.rate,
            taxableValue: row.taxableValue,
            igst: row.igst,
            cgst: row.cgst,
            sgst: row.sgst,
            cess: row.cess,
          })),
        } : {}),
      });
      const data = extractData(response.data);
      if (!isRecord(data) || !isRecord(data.payload)) {
        throw new Error("Generated JSON payload was not returned.");
      }
      setGenerated({
        downloadId: toText(data.downloadId ?? "", ""),
        filename: toText(data.filename ?? null, `gstr1_books_${selectedPeriod}.json`),
        payload: data.payload,
        recordCount: toInteger(data.recordCount ?? null) ?? 0,
        sectionSummary: isRecord(data.sectionSummary) ? data.sectionSummary : null,
        totals: isRecord(data.totals) ? data.totals : null,
      });
      setRun(null);
      setMessage("GSTR-1 JSON generated.");
    } catch (error: unknown) {
      setGenerated(null);
      setErrorMessage(toErrorMessage(error, "Failed to generate GSTR-1 JSON."));
    } finally {
      setGenerating(false);
    }
  };

  const downloadGeneratedJson = () => {
    if (!generated) return;
    downloadBlob(
      JSON.stringify(generated.payload, null, 2),
      generated.filename,
      "application/json; charset=utf-8"
    );
  };

  const uploadGeneratedJson = async () => {
    if (!generated || !filters.financialYearId || !selectedPeriod) return;
    setUploading(true);
    setErrorMessage("");
    setMessage("");
    try {
      const jsonText = JSON.stringify(generated.payload, null, 2);
      const file = new File([jsonText], generated.filename, { type: "application/json" });
      const formData = new FormData();
      formData.append("file", file);
      formData.append("financialYearId", filters.financialYearId);
      formData.append("financial_year", financialYearLabel);
      formData.append("returnPeriod", selectedPeriod);
      if (generated.downloadId) formData.append("download_id", generated.downloadId);
      const response = await api.post(`/gst-portal/automation/gstr1-json-upload`, formData, {
        timeout: GST_INTERACTIVE_PORTAL_TIMEOUT_MS,
      });
      const nextRun = normalizeFileGstr1Run(response.data);
      if (nextRun) setRun(nextRun);
      setMessage("GST Portal upload automation started. Complete CAPTCHA in the opened browser.");
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to start GSTR-1 JSON upload."));
    } finally {
      setUploading(false);
    }
  };

  const markFiled = async () => {
    if (!context?.clientId || !filters.financialYearId || !selectedPeriod || !filedDate) return;
    setMarkingFiled(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.post(`/compliance/gst/books/sales/client/${context.clientId}/file-gstr1/mark-filed`, {
        financialYearId: filters.financialYearId,
        returnPeriod: selectedPeriod,
        filedDate,
        arn,
      });
      const data = extractData(response.data);
      setMessage(isRecord(data) ? toText(data.message ?? null, "GSTR-1 filed status updated.") : "GSTR-1 filed status updated.");
      await loadOptions();
      await loadPreview();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update GSTR-1 filed status."));
    } finally {
      setMarkingFiled(false);
    }
  };

  const latestRunMessages = run?.messages.slice(-8) || [];
  const tableColumns = [
    "invoice_number",
    "book_date",
    "customer_name",
    "customer_gstin",
    "place_of_supply",
    "invoice_type",
    "taxable_value",
    "igst",
    "cgst",
    "sgst",
    "cess",
    "invoice_value",
  ];

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="File GSTR-1"
        subtitle="Generate Books Sales JSON and upload it to GST Portal for the selected GSTIN."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Financial Year">
            <select
              value={filters.financialYearId}
              onChange={(event) => filters.setFinancialYearId(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
            >
              <option value="">Select FY</option>
              {(context?.financialYears || []).map((year) => (
                <option key={year.id} value={year.id}>{year.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Eligible Filing Period">
            <select
              value={selectedPeriod}
              onChange={(event) => setSelectedPeriod(event.target.value)}
              disabled={optionsLoading || periodOptions.length === 0}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[190px] disabled:bg-slate-50 disabled:text-slate-400"
            >
              {periodOptions.length === 0 ? <option value="">No open period</option> : null}
              {periodOptions.map((item) => (
                <option key={item.returnPeriod} value={item.returnPeriod}>{item.label}</option>
              ))}
            </select>
          </Field>
          <button
            onClick={() => void loadOptions()}
            disabled={optionsLoading}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {optionsLoading ? "Refreshing..." : "Refresh"}
          </button>
          <button
            onClick={() => setGstr1ViewOpen(true)}
            disabled={!preview}
            className="h-9 px-4 rounded-lg border border-primary-200 bg-primary-50 text-sm font-medium text-primary-700 hover:bg-primary-100 disabled:opacity-50"
          >
            GSTR 1 View
          </button>
        </div>
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Filing Scope" subtitle="Only the next unfiled GSTR-1 period is enabled">
        <div className="grid gap-3 md:grid-cols-4">
          <ContextTag label="Entity" value={context?.clientName || "-"} />
          <ContextTag label="GSTIN" value={context?.selectedGstin || context?.entityGstin || "-"} />
          <ContextTag label="Financial Year" value={financialYearLabel || "-"} />
          <ContextTag label="Open Period" value={periodOptions[0]?.label || "No open period"} />
        </div>
        {allPeriods.length ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {allPeriods.map((item) => (
              <span
                key={item.returnPeriod}
                className={`inline-flex items-center rounded border px-2 py-1 text-[11px] ${
                  item.filed ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"
                }`}
              >
                {item.label}: {item.filed ? "Filed" : "Open"}
              </span>
            ))}
          </div>
        ) : null}
      </Section>

      <Section
        title="Preview"
        subtitle={preview ? `${preview.label} Books Sales records for selected GSTIN` : "Select financial year and period"}
        actions={
          <button
            onClick={() => void loadPreview()}
            disabled={previewLoading || !selectedPeriod}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            {previewLoading ? "Loading..." : "Preview Again"}
          </button>
        }
      >
        <MetricGrid metrics={fileGstr1SummaryMetrics(preview)} />
        {preview?.noTransactions ? (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            No Books Sales transactions found for this period and GSTIN. JSON generation is disabled.
          </div>
        ) : null}
        {preview?.issues.length ? (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
            <div className="text-sm font-semibold text-amber-900">
              Validation Issues: {preview.issueCounts.errors} error(s), {preview.issueCounts.warnings} warning(s)
            </div>
            <div className="mt-2 max-h-36 overflow-auto space-y-1">
              {preview.issues.slice(0, 20).map((issue, index) => (
                <div key={`${issue.code}-${issue.rowId || index}`} className="text-xs text-amber-800">
                  <span className="font-semibold">{issue.severity.toUpperCase()}</span> {issue.code}: {issue.message}
                  {issue.invoiceNumber ? ` | Invoice ${issue.invoiceNumber}` : ""}
                </div>
              ))}
            </div>
          </div>
        ) : preview && !preview.noTransactions ? (
          <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            No blocking validation issues detected.
          </div>
        ) : null}
      </Section>

      <Section
        title="Books Sales For Filing"
        subtitle={`Selected rows ${selectedRowIds.size}; full period is used unless testing mode is enabled`}
        actions={
          <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={useSelectedRows}
              onChange={(event) => setUseSelectedRows(event.target.checked)}
            />
            Use selected rows only
          </label>
        }
      >
        {visibleRows.length === 0 ? (
          <p className="text-sm text-slate-500">{previewLoading ? "Loading records..." : "No records found."}</p>
        ) : (
          <div className="border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-auto">
              <table className="min-w-full text-xs whitespace-nowrap">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-2 py-2 text-left font-semibold w-10">
                      <input type="checkbox" checked={allVisibleSelected} onChange={(event) => toggleVisibleRows(event.target.checked)} />
                    </th>
                    <th className="px-2 py-2 text-left font-semibold">Checks</th>
                    {tableColumns.map((column) => (
                      <th key={column} className="px-2 py-2 text-left font-semibold">{booksColumnLabel(column)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visibleRows.map((row, index) => {
                    const rowId = toInteger(row.id) ?? -1;
                    const rowIssues = rowId > 0 ? periodIssueMap.get(rowId) || [] : [];
                    return (
                      <tr key={`${rowId}-${index}`} className="border-t border-slate-100">
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={rowId > 0 && selectedRowIds.has(rowId)}
                            disabled={rowId <= 0}
                            onChange={(event) => rowId > 0 && toggleRow(rowId, event.target.checked)}
                          />
                        </td>
                        <td className="px-2 py-2">
                          {rowIssues.length ? (
                            <div className="flex flex-wrap gap-1">
                              {rowIssues.map((issue) => (
                                <span
                                  key={`${issue.code}-${issue.rowId}`}
                                  className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] ${
                                    issue.severity === "error"
                                      ? "border-red-200 bg-red-50 text-red-700"
                                      : "border-amber-200 bg-amber-50 text-amber-700"
                                  }`}
                                >
                                  {issue.code}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-emerald-700">OK</span>
                          )}
                        </td>
                        {tableColumns.map((column) => (
                          <td key={`${rowId}-${column}`} className="px-2 py-2 text-slate-700" title={formatCell(row[column] ?? null)}>
                            {formatCell(row[column] ?? null)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={page}
              pageSize={pageSize}
              totalRows={preview?.pagination?.totalRecords || preview?.total || visibleRows.length}
              hideWhenSinglePage
              onPageChange={setPage}
              onPageSizeChange={(nextPageSize) => {
                setPageSize(nextPageSize);
                setPage(1);
              }}
            />
          </div>
        )}
      </Section>

      <Section title="JSON And GST Portal Upload" subtitle="Generate JSON first, then upload it through GST Portal automation">
        <div className="flex flex-wrap items-end gap-2">
          <button
            onClick={() => void generateJson()}
            disabled={!canGenerate}
            className="h-9 px-4 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50"
          >
            {generating ? "Generating..." : "Generate JSON"}
          </button>
          <button
            onClick={downloadGeneratedJson}
            disabled={!generated}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Download JSON
          </button>
          <button
            onClick={() => void uploadGeneratedJson()}
            disabled={uploadDisabled}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-50"
          >
            {uploading ? "Starting Upload..." : "Upload To GST Portal"}
          </button>
        </div>
        {generated ? (
          <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            Generated {generated.filename} from {formatMetricNumber(generated.recordCount)} record(s).
          </div>
        ) : null}
        {run ? (
          <div className="mt-3 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-slate-800">Upload Run: {run.status}</div>
              <div className="text-xs text-slate-500">{run.progress}%</div>
            </div>
            <div className="mt-2 h-2 rounded-full bg-slate-100">
              <div className="h-2 rounded-full bg-primary-500" style={{ width: `${Math.max(0, Math.min(100, run.progress))}%` }} />
            </div>
            {run.error ? <div className="mt-2 text-xs text-red-700">{run.error}</div> : null}
            {latestRunMessages.length ? (
              <div className="mt-2 max-h-40 overflow-auto space-y-1 text-xs text-slate-600">
                {latestRunMessages.map((item, index) => <div key={`${index}-${item}`}>{item}</div>)}
              </div>
            ) : null}
          </div>
        ) : null}
      </Section>

      <Section title="Update Return Filed" subtitle="Use this after confirming the return has been filed on GST Portal">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Filed Date">
            <input
              type="date"
              value={filedDate}
              onChange={(event) => setFiledDate(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
            />
          </Field>
          <Field label="ARN">
            <input
              value={arn}
              onChange={(event) => setArn(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[240px]"
              maxLength={64}
            />
          </Field>
          <button
            onClick={() => void markFiled()}
            disabled={markingFiled || !selectedPeriod || !filters.financialYearId}
            className="h-9 px-4 rounded-lg border border-emerald-200 bg-emerald-50 text-sm font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
          >
            {markingFiled ? "Updating..." : "Update Return Filed"}
          </button>
        </div>
      </Section>

      {gstr1ViewOpen ? (
        <FileGstr1ViewDialog
          preview={preview}
          selectedGstin={context?.selectedGstin || context?.entityGstin || ""}
          manualDocumentRows={manualDocumentRows}
          manualHsnRows={manualHsnRows}
          onManualDocumentRowsChange={setManualDocumentRows}
          onManualHsnRowsChange={setManualHsnRows}
          sourcePage={page}
          sourcePageSize={pageSize}
          sourceTotalRows={preview?.pagination?.totalRecords || preview?.total || preview?.records.length || 0}
          sourceLoading={previewLoading}
          onSourcePageChange={setPage}
          onSourcePageSizeChange={(nextPageSize) => {
            setPageSize(nextPageSize);
            setPage(1);
          }}
          onClose={() => setGstr1ViewOpen(false)}
        />
      ) : null}
    </div>
  );
}

export function GstBooksPurchasesPage() {
  return <BooksPage title="Books Purchases" endpoint="purchases" deleteEndpoint="purchases" />;
}

type ReconciliationTaggingMode = "sales" | "purchases" | "einvoice";
type ReconciliationTaggingTabKey = "tagged-matched" | "tagged-mismatched" | "untagged" | "b2c" | "b2c-tagged";

function ReconciliationTaggingModal({
  open,
  mode,
  context,
  filters,
  externalRefreshKey = 0,
  onClose,
  onTaggingComplete,
  onOpenB2cDetail,
}: {
  open: boolean;
  mode: ReconciliationTaggingMode;
  context: GstContext | null;
  filters: GstFilters;
  externalRefreshKey?: number;
  onClose: () => void;
  onTaggingComplete: () => Promise<void>;
  onOpenB2cDetail?: (row: TableRow) => void;
}) {
  const [activeTab, setActiveTab] = useState<ReconciliationTaggingTabKey>("tagged-matched");
  const [loading, setLoading] = useState(false);
  const [manualBusy, setManualBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [message, setMessage] = useState("");
  const [taggedMatchedRows, setTaggedMatchedRows] = useState<TableRow[]>([]);
  const [taggedMismatchedRows, setTaggedMismatchedRows] = useState<TableRow[]>([]);
  const [untaggedSourceRows, setUntaggedSourceRows] = useState<TableRow[]>([]);
  const [untaggedBooksRows, setUntaggedBooksRows] = useState<TableRow[]>([]);
  const [selectedSourceIds, setSelectedSourceIds] = useState<number[]>([]);
  const [selectedBooksIds, setSelectedBooksIds] = useState<number[]>([]);
  const [sourcePage, setSourcePage] = useState(1);
  const [sourcePageSize, setSourcePageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [booksPage, setBooksPage] = useState(1);
  const [booksPageSize, setBooksPageSize] = useState(DEFAULT_GST_PAGE_SIZE);
  const [b2cSummary, setB2cSummary] = useState<JsonRecord | null>(null);
  const [b2cDetailedRows, setB2cDetailedRows] = useState<TableRow[]>([]);
  const [b2cTaggedRows, setB2cTaggedRows] = useState<TableRow[]>([]);
  const [b2cErrorMessage, setB2cErrorMessage] = useState("");
  const [bothSearchDraft, setBothSearchDraft] = useState("");
  const [bothSearch, setBothSearch] = useState("");
  const [sourceSearchDraft, setSourceSearchDraft] = useState("");
  const [sourceSearch, setSourceSearch] = useState("");
  const [booksSearchDraft, setBooksSearchDraft] = useState("");
  const [booksSearch, setBooksSearch] = useState("");
  const [ignoreBusy, setIgnoreBusy] = useState(false);
  const [ignoreDialogOpen, setIgnoreDialogOpen] = useState(false);
  const [ignoreTargetBooksIds, setIgnoreTargetBooksIds] = useState<number[]>([]);
  const [ignoreRemarks, setIgnoreRemarks] = useState("");
  const [ignoreError, setIgnoreError] = useState("");

  const config = useMemo(() => {
    if (mode === "sales") {
      return {
        sourcePrefix: "gstr1" as const,
        reconciliationEndpoint: "/compliance/gst/reconciliation/sales",
        autoTagEndpoint: "/compliance/gst/tagging/gstr1-books/auto-tag",
        sourceLabel: "GSTR-1",
        booksLabel: "Books Sales",
        untaggedSourceParam: "gstr1",
        untaggedEndpoint: "/compliance/gst/tagging/gstr1-books/untagged",
        manualEndpoint: "/compliance/gst/tagging/gstr1-books/manual",
        sourcePayloadKey: "gstr1Id" as const,
        booksPayloadKey: "booksSalesId" as const,
        supportsB2c: true,
      };
    }
    if (mode === "purchases") {
      return {
        sourcePrefix: "gstr2b" as const,
        reconciliationEndpoint: "/compliance/gst/reconciliation/purchases",
        autoTagEndpoint: "/compliance/gst/tagging/gstr2b-purchases/auto-tag",
        sourceLabel: "GSTR-2B",
        booksLabel: "Books Purchases",
        untaggedSourceParam: "gstr2b",
        untaggedEndpoint: "/compliance/gst/tagging/gstr2b-purchases/untagged",
        manualEndpoint: "/compliance/gst/tagging/gstr2b-purchases/manual",
        sourcePayloadKey: "gstr2bId" as const,
        booksPayloadKey: "booksPurchasesId" as const,
        supportsB2c: false,
      };
    }
    return {
      sourcePrefix: "einvoice" as const,
      reconciliationEndpoint: "/compliance/gst/reconciliation/einvoice",
      autoTagEndpoint: "/compliance/gst/tagging/einvoice-books/auto-tag",
      sourceLabel: "E-Invoice",
      booksLabel: "Books Sales",
      untaggedSourceParam: "einvoice",
      untaggedEndpoint: "/compliance/gst/tagging/einvoice-books/untagged",
      manualEndpoint: "/compliance/gst/tagging/einvoice-books/manual",
      sourcePayloadKey: "einvoiceId" as const,
      booksPayloadKey: "booksSalesId" as const,
      supportsB2c: false,
    };
  }, [mode]);

  const load = useCallback(async () => {
    if (!open || !context?.clientId || !filters.financialYearId) return;
    const clientId = context.clientId;
    setLoading(true);
    setErrorMessage("");
    setB2cErrorMessage("");
    try {
      const sharedParams = buildParams(filters, { withPeriod: true, withRange: true });
      if (config.supportsB2c) {
        await api.post(`/compliance/gst/tagging/gstr1-books/restore-tags/${clientId}`, {
          financialYearId: Number(filters.financialYearId),
        }).catch(() => undefined);
      }

      const [untaggedSourceRes, untaggedBooksRes] = await Promise.all([
        api.get(`${config.untaggedEndpoint}/${clientId}`, {
          params: { ...sharedParams, source: config.untaggedSourceParam },
        }),
        api.get(`${config.untaggedEndpoint}/${clientId}`, {
          params: { ...sharedParams, source: "books" },
        }),
      ]);

      const untaggedSourceRowsRaw = toTableRows(getAtPath(extractData(untaggedSourceRes.data), ["records"]));
      const untaggedBooksRowsRaw = toTableRows(getAtPath(extractData(untaggedBooksRes.data), ["records"]));

      let taggedIds = { sourceIds: new Set<number>(), booksIds: new Set<number>() };
      let taggedSignatures = { sourceSignatures: new Set<string>(), booksSignatures: new Set<string>() };
      let taggedMatchedDisplayRows: TableRow[] = [];
      let taggedMismatchedDisplayRows: TableRow[] = [];

      const recoRes = await api.get(`${config.reconciliationEndpoint}/${clientId}`, { params: sharedParams });
      const recoData = extractData(recoRes.data);
      const matchedPairs = toRecordArray(getAtPath(recoData, ["matched"]));
      const mismatchedPairs = toRecordArray(getAtPath(recoData, ["mismatched"]));
      const pairedRows = [...matchedPairs, ...mismatchedPairs];
      const taggedMatchedPairs = config.supportsB2c ? matchedPairs.filter((row) => !isSalesB2cPair(row)) : matchedPairs;
      const taggedMismatchedPairs = config.supportsB2c ? mismatchedPairs.filter((row) => !isSalesB2cPair(row)) : mismatchedPairs;
      taggedIds = collectTaggedPairIds(pairedRows, config.sourcePrefix);
      taggedSignatures = collectTaggedSignaturesFromPairs(pairedRows, config.sourcePrefix);
      taggedMatchedDisplayRows = taggedMatchedPairs.map((row) =>
        toReconciliationComparisonRow({
          status: "Tagged & Matched",
          gstRecord: row[config.sourcePrefix],
          booksRecord: row.books,
          tagType: row.tag_type || "exact",
          differences: row.differences,
          booksCount: row.books_count,
        })
      );
      taggedMismatchedDisplayRows = taggedMismatchedPairs.map((row) =>
        toReconciliationComparisonRow({
          status: "Tagged but Mismatch",
          gstRecord: row[config.sourcePrefix],
          booksRecord: row.books,
          tagType: row.tag_type || "exact",
          differences: row.differences,
          booksCount: row.books_count,
        })
      );

      const sourceRows = untaggedSourceRowsRaw.filter((row) => {
        const id = resolveUntaggedId(row);
        if (id !== null && taggedIds.sourceIds.has(id)) return false;
        return !isTaggedSignatureHit(row, taggedSignatures.sourceSignatures);
      });
      const booksRows = untaggedBooksRowsRaw.filter((row) => {
        const id = resolveUntaggedId(row);
        if (id !== null && taggedIds.booksIds.has(id)) return false;
        return !isTaggedSignatureHit(row, taggedSignatures.booksSignatures);
      });

      setUntaggedSourceRows(sourceRows);
      setUntaggedBooksRows(booksRows);
      setSelectedSourceIds([]);
      setSelectedBooksIds([]);
      setSourcePage(1);
      setBooksPage(1);
      setTaggedMatchedRows(taggedMatchedDisplayRows);
      setTaggedMismatchedRows(taggedMismatchedDisplayRows);

      if (config.supportsB2c) {
        try {
          const [b2cSummaryRes, b2cDetailedRes, b2cTaggedRes] = await Promise.all([
            api.get(`/compliance/gst/tagging/b2c/summary/${clientId}`, { params: sharedParams }),
            api.get(`/compliance/gst/tagging/b2c/detailed/${clientId}`, { params: sharedParams }),
            api.get(`/compliance/gst/tagging/b2c/tagged/${clientId}`, { params: sharedParams }),
          ]);
          const b2cSummaryPayload = extractData(b2cSummaryRes.data);
          const b2cSummaryCandidate = getAtPath(b2cSummaryPayload, ["summary"]) ?? b2cSummaryPayload;
          setB2cSummary(isRecord(b2cSummaryCandidate) ? (b2cSummaryCandidate as JsonRecord) : null);

          const b2cDetailedPayload = extractData(b2cDetailedRes.data);
          const b2cDetailedCandidate =
            getAtPath(b2cDetailedPayload, ["records"]) ?? getAtPath(b2cDetailedPayload, ["rows"]) ?? b2cDetailedPayload;
          setB2cDetailedRows(toTableRows(b2cDetailedCandidate));
          const b2cTaggedPayload = extractData(b2cTaggedRes.data);
          const b2cTaggedCandidate =
            getAtPath(b2cTaggedPayload, ["records"]) ?? getAtPath(b2cTaggedPayload, ["rows"]) ?? b2cTaggedPayload;
          setB2cTaggedRows(toTableRows(b2cTaggedCandidate));
          setB2cErrorMessage("");
        } catch (error: unknown) {
          setB2cSummary(null);
          setB2cDetailedRows([]);
          setB2cTaggedRows([]);
          setB2cErrorMessage(toErrorMessage(error, "Failed to load B2C tagging data."));
        }
      } else {
        setB2cSummary(null);
        setB2cDetailedRows([]);
        setB2cTaggedRows([]);
        setB2cErrorMessage("");
      }
    } catch (error: unknown) {
      setTaggedMatchedRows([]);
      setTaggedMismatchedRows([]);
      setUntaggedSourceRows([]);
      setUntaggedBooksRows([]);
      setSelectedSourceIds([]);
      setSelectedBooksIds([]);
      setB2cSummary(null);
      setB2cDetailedRows([]);
      setB2cTaggedRows([]);
      setB2cErrorMessage("");
      setErrorMessage(toErrorMessage(error, "Failed to load tagging window data."));
    } finally {
      setLoading(false);
    }
  }, [config, context?.clientId, filters, open]);

  useEffect(() => {
    void load();
  }, [load, externalRefreshKey]);

  useEffect(() => {
    if (!open) {
      setActiveTab("tagged-matched");
      setLoading(false);
      setManualBusy(false);
      setErrorMessage("");
      setMessage("");
      setTaggedMatchedRows([]);
      setTaggedMismatchedRows([]);
      setUntaggedSourceRows([]);
      setUntaggedBooksRows([]);
      setSelectedSourceIds([]);
      setSelectedBooksIds([]);
      setSourcePage(1);
      setSourcePageSize(DEFAULT_GST_PAGE_SIZE);
      setBooksPage(1);
      setBooksPageSize(DEFAULT_GST_PAGE_SIZE);
      setB2cSummary(null);
      setB2cDetailedRows([]);
      setB2cTaggedRows([]);
      setB2cErrorMessage("");
      setBothSearchDraft("");
      setBothSearch("");
      setSourceSearchDraft("");
      setSourceSearch("");
      setBooksSearchDraft("");
      setBooksSearch("");
      setIgnoreBusy(false);
      setIgnoreDialogOpen(false);
      setIgnoreTargetBooksIds([]);
      setIgnoreRemarks("");
      setIgnoreError("");
    }
  }, [open]);

  useEffect(() => {
    if (!open || typeof window === "undefined" || typeof document === "undefined") return;
    const previousOverflow = document.body.style.overflow;
    const previousPaddingRight = document.body.style.paddingRight;
    const scrollBarWidth = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollBarWidth > 0) {
      document.body.style.paddingRight = `${scrollBarWidth}px`;
    }
    return () => {
      document.body.style.overflow = previousOverflow;
      document.body.style.paddingRight = previousPaddingRight;
    };
  }, [open]);

  useEffect(() => {
    if ((activeTab === "b2c" || activeTab === "b2c-tagged") && !config.supportsB2c) {
      setActiveTab("tagged-matched");
    }
  }, [activeTab, config.supportsB2c]);

  const clearSelections = useCallback(() => {
    setSelectedSourceIds([]);
    setSelectedBooksIds([]);
  }, []);

  const openB2cDetailRow = useCallback((row: TableRow) => {
    onOpenB2cDetail?.({ ...row });
  }, [onOpenB2cDetail]);

  const b2cManualSourceRows = useMemo(
    () => (config.supportsB2c ? untaggedSourceRows.filter((row) => isGstr1B2cRecord(row)) : []),
    [config.supportsB2c, untaggedSourceRows]
  );
  const b2cManualBooksRows = useMemo(
    () => (config.supportsB2c ? untaggedBooksRows.filter((row) => isBooksB2cRecord(row)) : []),
    [config.supportsB2c, untaggedBooksRows]
  );
  const b2bManualSourceRows = useMemo(
    () => (config.supportsB2c ? untaggedSourceRows.filter((row) => !isGstr1B2cRecord(row)) : untaggedSourceRows),
    [config.supportsB2c, untaggedSourceRows]
  );
  const b2bManualBooksRows = useMemo(
    () => (config.supportsB2c ? untaggedBooksRows.filter((row) => !isBooksB2cRecord(row)) : untaggedBooksRows),
    [config.supportsB2c, untaggedBooksRows]
  );
  const manualTaggingActive = activeTab === "untagged" || (activeTab === "b2c" && config.supportsB2c);
  const b2cManualActive = activeTab === "b2c" && config.supportsB2c;
  const activeManualSourceRows = b2cManualActive ? b2cManualSourceRows : b2bManualSourceRows;
  const activeManualBooksRows = b2cManualActive ? b2cManualBooksRows : b2bManualBooksRows;
  const filteredManualSourceRows = useMemo(
    () => activeManualSourceRows.filter((row) => rowMatchesSearch(row, bothSearch) && rowMatchesSearch(row, sourceSearch)),
    [activeManualSourceRows, bothSearch, sourceSearch]
  );
  const filteredManualBooksRows = useMemo(
    () => activeManualBooksRows.filter((row) => rowMatchesSearch(row, bothSearch) && rowMatchesSearch(row, booksSearch)),
    [activeManualBooksRows, booksSearch, bothSearch]
  );
  const sourceSearchActive = Boolean(bothSearch || sourceSearch);
  const booksSearchActive = Boolean(bothSearch || booksSearch);
  const sourceB2cTotals = useMemo(() => calculateUntaggedTotals(filteredManualSourceRows), [filteredManualSourceRows]);
  const booksB2cTotals = useMemo(() => calculateUntaggedTotals(filteredManualBooksRows), [filteredManualBooksRows]);

  const sourceTotalPages = totalPagesFor(filteredManualSourceRows.length, sourcePageSize);
  const safeSourcePage = Math.min(sourcePage, sourceTotalPages);
  useEffect(() => {
    if (safeSourcePage !== sourcePage) setSourcePage(safeSourcePage);
  }, [safeSourcePage, sourcePage]);
  const visibleSourceRows = useMemo(() => {
    const start = (safeSourcePage - 1) * sourcePageSize;
    return filteredManualSourceRows.slice(start, start + sourcePageSize);
  }, [filteredManualSourceRows, safeSourcePage, sourcePageSize]);

  const booksTotalPages = totalPagesFor(filteredManualBooksRows.length, booksPageSize);
  const safeBooksPage = Math.min(booksPage, booksTotalPages);
  useEffect(() => {
    if (safeBooksPage !== booksPage) setBooksPage(safeBooksPage);
  }, [safeBooksPage, booksPage]);
  const visibleBooksRows = useMemo(() => {
    const start = (safeBooksPage - 1) * booksPageSize;
    return filteredManualBooksRows.slice(start, start + booksPageSize);
  }, [filteredManualBooksRows, safeBooksPage, booksPageSize]);

  const sourcePageIds = useMemo(
    () => visibleSourceRows.map((row) => resolveUntaggedId(row)).filter((id): id is number => id !== null),
    [visibleSourceRows]
  );
  const booksPageIds = useMemo(
    () => visibleBooksRows.map((row) => resolveUntaggedId(row)).filter((id): id is number => id !== null),
    [visibleBooksRows]
  );
  const allSourcePageSelected =
    sourcePageIds.length > 0 && sourcePageIds.every((id) => selectedSourceIds.includes(id));
  const allBooksPageSelected = booksPageIds.length > 0 && booksPageIds.every((id) => selectedBooksIds.includes(id));

  const b2cSummaryMetrics = useMemo(() => inferMetrics(b2cSummary, 16), [b2cSummary]);
  const sourceHasRows = filteredManualSourceRows.length > 0;
  const booksHasRows = filteredManualBooksRows.length > 0;
  const sourceRowsLabel = sourceSearchActive
    ? `Rows: ${formatMetricNumber(filteredManualSourceRows.length)} of ${formatMetricNumber(activeManualSourceRows.length)}`
    : `Total rows: ${formatMetricNumber(activeManualSourceRows.length)}`;
  const booksRowsLabel = booksSearchActive
    ? `Rows: ${formatMetricNumber(filteredManualBooksRows.length)} of ${formatMetricNumber(activeManualBooksRows.length)}`
    : `Total rows: ${formatMetricNumber(activeManualBooksRows.length)}`;
  const manualTaggingTitle = b2cManualActive ? "B2C Manual Tagging" : "Manual Tagging";
  const manualTaggingSubtitle = b2cManualActive
    ? "Select B2C source and books transactions, then create tags for each selected combination"
    : "Select source and books transactions, then create tags for each selected combination";
  const sourceEmptyMessage = b2cManualActive
    ? loading
      ? "Loading source B2C rows..."
      : "No source B2C rows found."
    : loading
    ? "Loading source untagged rows..."
    : "No source untagged rows found.";
  const booksEmptyMessage = b2cManualActive
    ? loading
      ? "Loading books B2C rows..."
      : "No books B2C rows found."
    : loading
    ? "Loading books untagged rows..."
    : "No books untagged rows found.";

  const applyBothSearch = () => {
    setBothSearch(bothSearchDraft.trim());
    setSourcePage(1);
    setBooksPage(1);
  };

  const applySourceSearch = () => {
    setSourceSearch(sourceSearchDraft.trim());
    setSourcePage(1);
  };

  const applyBooksSearch = () => {
    setBooksSearch(booksSearchDraft.trim());
    setBooksPage(1);
  };

  const clearManualSearches = () => {
    setBothSearchDraft("");
    setBothSearch("");
    setSourceSearchDraft("");
    setSourceSearch("");
    setBooksSearchDraft("");
    setBooksSearch("");
    setSourcePage(1);
    setBooksPage(1);
  };

  const runAutoTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    try {
      setErrorMessage("");
      setMessage("");
      await api.post(`${config.autoTagEndpoint}/${context.clientId}`, {
        financialYearId: Number(filters.financialYearId),
        ...buildPeriodPayload(filters),
      });
      setMessage(`Auto-tag completed for ${config.sourceLabel}.`);
      await load();
      await onTaggingComplete();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Auto-tag failed."));
    }
  };

  const createManualTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const sourceIds = Array.from(new Set<number>(selectedSourceIds));
    const booksIds = Array.from(new Set<number>(selectedBooksIds));

    if (sourceIds.length === 0 || booksIds.length === 0) {
      setErrorMessage("Select at least one row from both source and books before tagging.");
      return;
    }

    const totalLinks = sourceIds.length * booksIds.length;
    if (
      totalLinks > 200 &&
      !window.confirm(
        `This will create ${formatMetricNumber(totalLinks)} tags (${sourceIds.length} x ${booksIds.length}). Continue?`
      )
    ) {
      return;
    }

    setManualBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const links: Array<{ sourceId: number; booksId: number }> = [];
      sourceIds.forEach((sourceId) => {
        booksIds.forEach((booksId) => links.push({ sourceId, booksId }));
      });

      let created = 0;
      let failed = 0;
      const batchSize = 15;
      for (let index = 0; index < links.length; index += batchSize) {
        const chunk = links.slice(index, index + batchSize);
        const settled = await Promise.allSettled(
          chunk.map((link) => {
            const payload: Record<string, unknown> = {
              clientId: context.clientId,
              financialYearId: Number(filters.financialYearId),
              [config.sourcePayloadKey]: link.sourceId,
              [config.booksPayloadKey]: link.booksId,
            };
            return api.post(config.manualEndpoint, payload);
          })
        );
        settled.forEach((item) => {
          if (item.status === "fulfilled") created += 1;
          else failed += 1;
        });
      }

      if (created === 0) {
        setErrorMessage("No tags were created. Selected pairs may already be tagged or invalid.");
        return;
      }

      setMessage(
        failed > 0
          ? `Created ${formatMetricNumber(created)} tag link(s). ${formatMetricNumber(failed)} failed (duplicate/invalid).`
          : `Created ${formatMetricNumber(created)} tag link(s).`
      );
      clearSelections();
      await load();
      await onTaggingComplete();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to create manual tag."));
    } finally {
      setManualBusy(false);
    }
  };

  const closeIgnoreDialog = () => {
    if (ignoreBusy) return;
    setIgnoreDialogOpen(false);
    setIgnoreTargetBooksIds([]);
    setIgnoreRemarks("");
    setIgnoreError("");
  };

  const openIgnoreBooksDialog = (ids: number[]) => {
    if (!b2cManualActive) return;
    const uniqueIds = Array.from(new Set(ids.filter((id) => Number.isFinite(id) && id > 0)));
    if (uniqueIds.length === 0) {
      setErrorMessage("Select at least one Books Sales B2C row to ignore.");
      return;
    }
    setIgnoreTargetBooksIds(uniqueIds);
    setIgnoreRemarks("");
    setIgnoreError("");
    setIgnoreDialogOpen(true);
  };

  const ignoreBooksB2cRows = async () => {
    if (!context?.clientId || !filters.financialYearId || !b2cManualActive) return;
    const remarks = ignoreRemarks.trim();
    if (!remarks) {
      setIgnoreError("Remarks are required before ignoring Books Sales B2C rows.");
      return;
    }
    if (ignoreTargetBooksIds.length === 0) {
      setIgnoreError("Select at least one Books Sales B2C row to ignore.");
      return;
    }

    setIgnoreBusy(true);
    setErrorMessage("");
    setMessage("");
    setIgnoreError("");
    try {
      const response = await api.post("/compliance/gst/tagging/gstr1-books/books-sales/ignore", {
        clientId: context.clientId,
        financialYearId: Number(filters.financialYearId),
        booksSalesIds: ignoreTargetBooksIds,
        remarks,
      });
      const payload = extractData(response.data);
      const ignoredCount = Number(getAtPath(payload, ["ignoredCount"]) ?? ignoreTargetBooksIds.length);
      if (!ignoredCount) {
        setErrorMessage("No selected Books Sales B2C rows were ignored. They may already be tagged or not B2C.");
      } else {
        setMessage(`Ignored ${formatMetricNumber(ignoredCount)} Books Sales B2C row(s).`);
      }
      setSelectedBooksIds((current) => current.filter((id) => !ignoreTargetBooksIds.includes(id)));
      setIgnoreDialogOpen(false);
      setIgnoreTargetBooksIds([]);
      setIgnoreRemarks("");
      await load();
      await onTaggingComplete();
    } catch (error: unknown) {
      setIgnoreError(toErrorMessage(error, "Failed to ignore selected Books Sales B2C rows."));
    } finally {
      setIgnoreBusy(false);
    }
  };

  const tagB2cDetailedRows = async (targetRows: TableRow[]) => {
    if (!context?.clientId || !filters.financialYearId || !config.supportsB2c) return;
    const selectedRows = targetRows.filter(canTagB2cDetailRow);

    if (selectedRows.length === 0) {
      setErrorMessage("Select at least one B2C row with both GSTR-1 and Books transactions before tagging.");
      return;
    }

    const linksByKey = new Map<string, { sourceId: number; booksId: number }>();
    selectedRows.forEach((row) => {
      const sourceIds = uniqueB2cTransactionIds(parseB2cTransactionRows(row, "gstr1_transactions"));
      const booksIds = uniqueB2cTransactionIds(parseB2cTransactionRows(row, "books_transactions"));
      sourceIds.forEach((sourceId) => {
        booksIds.forEach((booksId) => {
          linksByKey.set(`${sourceId}:${booksId}`, { sourceId, booksId });
        });
      });
    });

    const links = Array.from(linksByKey.values());
    const totalLinks = links.length;

    if (totalLinks === 0) {
      setErrorMessage("B2C tag requires at least one GSTR-1 row and one Books row for the selected place of supply.");
      return;
    }

    if (
      totalLinks > 200 &&
      !window.confirm(
        `This will create ${formatMetricNumber(totalLinks)} B2C tag links from ${formatMetricNumber(selectedRows.length)} selected row(s). Continue?`
      )
    ) {
      return;
    }

    setManualBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      let created = 0;
      let failed = 0;
      const batchSize = 15;
      for (let index = 0; index < links.length; index += batchSize) {
        const chunk = links.slice(index, index + batchSize);
        const settled = await Promise.allSettled(
          chunk.map((link) => {
            const payload: Record<string, unknown> = {
              clientId: context.clientId,
              financialYearId: Number(filters.financialYearId),
              [config.sourcePayloadKey]: link.sourceId,
              [config.booksPayloadKey]: link.booksId,
            };
            return api.post(config.manualEndpoint, payload);
          })
        );
        settled.forEach((item) => {
          if (item.status === "fulfilled") created += 1;
          else failed += 1;
        });
      }

      if (created === 0) {
        setErrorMessage("No B2C tags were created. The selected transactions may already be tagged.");
        return;
      }

      setMessage(
        failed > 0
          ? `Created ${formatMetricNumber(created)} B2C tag link(s) from ${formatMetricNumber(selectedRows.length)} selected row(s). ${formatMetricNumber(failed)} failed (duplicate/invalid).`
          : `Created ${formatMetricNumber(created)} B2C tag link(s) from ${formatMetricNumber(selectedRows.length)} selected row(s).`
      );
      clearSelections();
      await load();
      await onTaggingComplete();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to tag selected B2C detailed rows."));
    } finally {
      setManualBusy(false);
    }
  };

  const toggleSourceSelection = (id: number) => {
    setSelectedSourceIds((current) =>
      current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id]
    );
  };

  const toggleBooksSelection = (id: number) => {
    setSelectedBooksIds((current) =>
      current.includes(id) ? current.filter((existing) => existing !== id) : [...current, id]
    );
  };

  const toggleSourcePageSelection = () => {
    if (sourcePageIds.length === 0) return;
    setSelectedSourceIds((current) => {
      if (sourcePageIds.every((id) => current.includes(id))) {
        return current.filter((id) => !sourcePageIds.includes(id));
      }
      return Array.from(new Set([...current, ...sourcePageIds]));
    });
  };

  const toggleBooksPageSelection = () => {
    if (booksPageIds.length === 0) return;
    setSelectedBooksIds((current) => {
      if (booksPageIds.every((id) => current.includes(id))) {
        return current.filter((id) => !booksPageIds.includes(id));
      }
      return Array.from(new Set([...current, ...booksPageIds]));
    });
  };

  const tabs = [
    { key: "tagged-matched", label: config.supportsB2c ? "B2B Tagged & Matching" : "Tagged & Matching", count: taggedMatchedRows.length },
    { key: "tagged-mismatched", label: config.supportsB2c ? "B2B Tagged but Mismatch" : "Tagged but Mismatch", count: taggedMismatchedRows.length },
    { key: "untagged", label: config.supportsB2c ? "B2B Untagged" : "Untagged", count: b2bManualSourceRows.length + b2bManualBooksRows.length },
    ...(config.supportsB2c ? [
      { key: "b2c", label: "B2C Tagging", count: b2cManualSourceRows.length + b2cManualBooksRows.length },
      { key: "b2c-tagged", label: "B2C Tagged", count: b2cTaggedRows.length },
    ] : []),
  ];

  if (!open) return null;

  const modal = (
    <div className="fixed inset-0 z-[80] bg-slate-900/40 flex items-start justify-center overflow-y-auto p-3 sm:p-4">
      <div className="w-full max-w-[96vw] max-h-[calc(100vh-1.5rem)] overflow-hidden bg-white rounded-xl border border-slate-200 shadow-2xl flex flex-col">
        <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{config.sourceLabel} vs {config.booksLabel} Tagging</h3>
            <p className="text-xs text-slate-500">Tagged matching, mismatch, and untagged manual mapping</p>
          </div>
          <button
            onClick={onClose}
            className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
          >
            Close
          </button>
        </div>

        <div className="p-4 space-y-3 overflow-y-auto overflow-x-hidden overscroll-contain">
          <MessageBanner message={errorMessage} type="error" />
          <MessageBanner message={message} type="success" />

          <TabStrip
            tabs={tabs}
            activeKey={activeTab}
            onChange={(key) => {
              clearSelections();
              clearManualSearches();
              setActiveTab(key as ReconciliationTaggingTabKey);
            }}
          />
          <div className="flex justify-end">
            <button
              onClick={() => void runAutoTag()}
              disabled={loading || manualBusy}
              className="h-8 px-3 rounded-lg border border-primary-200 text-primary-700 text-xs font-medium hover:bg-primary-50 disabled:opacity-50"
            >
              {loading ? "Refreshing..." : `Run Auto Tag (${config.sourceLabel})`}
            </button>
          </div>

          {activeTab === "tagged-matched" ? (
            <Section
              title={config.supportsB2c ? "B2B Tagged & Matching" : "Tagged & Matching"}
              subtitle="Confirmed tags with matching tax values"
            >
              <DataTable
                rows={taggedMatchedRows}
                emptyMessage={loading ? "Loading tagged matching rows..." : "No tagged matching rows found."}
                maxColumns={30}
                rowClassName={gstCreditNoteRowClassName}
                cellClassName={gstCreditNoteCellClassName}
              />
            </Section>
          ) : null}

          {activeTab === "tagged-mismatched" ? (
            <Section
              title={config.supportsB2c ? "B2B Tagged but Mismatch" : "Tagged but Mismatch"}
              subtitle="Confirmed tags where values still differ"
            >
              <DataTable
                rows={taggedMismatchedRows}
                emptyMessage={loading ? "Loading tagged mismatch rows..." : "No tagged mismatch rows found."}
                maxColumns={30}
                rowClassName={gstCreditNoteRowClassName}
                cellClassName={gstCreditNoteCellClassName}
              />
            </Section>
          ) : null}

          {manualTaggingActive ? (
            <div className="space-y-4">
              <Section
                title={manualTaggingTitle}
                subtitle={manualTaggingSubtitle}
              >
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-primary-200 bg-primary-50 px-2 py-1 text-primary-700">
                    {config.sourceLabel}: {formatMetricNumber(selectedSourceIds.length)} selected
                  </span>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-700">
                    {config.booksLabel}: {formatMetricNumber(selectedBooksIds.length)} selected
                  </span>
                  <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700">
                    Links: {formatMetricNumber(selectedSourceIds.length * selectedBooksIds.length)}
                  </span>
                </div>
                <div className="pt-3 flex flex-col sm:flex-row gap-2">
                  <input
                    type="search"
                    value={bothSearchDraft}
                    onChange={(event) => setBothSearchDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") applyBothSearch();
                    }}
                    placeholder={`Search ${config.sourceLabel} and ${config.booksLabel}`}
                    className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 outline-none focus:border-primary-300"
                  />
                  <button
                    onClick={applyBothSearch}
                    className="h-8 px-3 rounded-lg border border-primary-200 text-primary-700 text-xs font-medium hover:bg-primary-50"
                  >
                    Search Both
                  </button>
                </div>
                <div className="pt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={clearSelections}
                    disabled={manualBusy || ignoreBusy || (selectedSourceIds.length === 0 && selectedBooksIds.length === 0)}
                    className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Clear Selection
                  </button>
                  <button
                    onClick={() => void createManualTag()}
                    disabled={manualBusy || ignoreBusy || selectedSourceIds.length === 0 || selectedBooksIds.length === 0}
                    className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
                  >
                    {manualBusy ? "Tagging..." : "Create Manual Tag"}
                  </button>
                </div>
              </Section>

              <div className="flex flex-col lg:flex-row gap-4 w-full">
                <div
                  className={`w-full min-w-0 ${
                    sourceHasRows && booksHasRows ? "lg:flex-1" : sourceHasRows ? "lg:flex-[2]" : "lg:flex-1"
                  }`}
                >
                  <Section
                    title={`${config.sourceLabel} ${b2cManualActive ? "B2C Untagged" : "Untagged"}`}
                    subtitle="Select source-side rows to tag"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="search"
                          value={sourceSearchDraft}
                          onChange={(event) => setSourceSearchDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") applySourceSearch();
                          }}
                          placeholder={`Search ${config.sourceLabel}`}
                          className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 outline-none focus:border-primary-300"
                        />
                        <button
                          onClick={applySourceSearch}
                          className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          Search GST
                        </button>
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span>{sourceRowsLabel}</span>
                        <button
                          onClick={toggleSourcePageSelection}
                          disabled={sourcePageIds.length === 0}
                          className="h-7 px-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          {allSourcePageSelected ? "Unselect Page" : "Select Page"}
                        </button>
                      </div>
                      {b2cManualActive ? <UntaggedTotalsBar totals={sourceB2cTotals} filtered={sourceSearchActive} /> : null}
                      {visibleSourceRows.length > 0 ? (
                        <div className="border border-slate-200 rounded-lg overflow-auto max-h-[52vh] w-full">
                          <table className="min-w-full text-xs whitespace-nowrap">
                            <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
                              <tr>
                                <th className="px-2 py-2 text-left w-8">#</th>
                                <th className="px-3 py-2 text-left font-semibold">Invoice</th>
                                <th className="px-3 py-2 text-left font-semibold">Date</th>
                                <th className="px-3 py-2 text-left font-semibold">Period</th>
                                <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                                <th className="px-3 py-2 text-left font-semibold">Party</th>
                                <th className="px-3 py-2 text-left font-semibold">Place of Supply</th>
                                <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                                <th className="px-3 py-2 text-right font-semibold">IGST</th>
                                <th className="px-3 py-2 text-right font-semibold">CGST</th>
                                <th className="px-3 py-2 text-right font-semibold">SGST</th>
                                <th className="px-3 py-2 text-right font-semibold">CESS</th>
                                <th className="px-3 py-2 text-right font-semibold">Tax</th>
                                <th className="px-3 py-2 text-right font-semibold">Total</th>
                              </tr>
                            </thead>
                            <tbody>
                              {visibleSourceRows.map((row, index) => {
                                const rowId = resolveUntaggedId(row);
                                const selected = rowId !== null && selectedSourceIds.includes(rowId);
                                return (
                                  <tr
                                    key={`${rowId ?? `source-${index}`}`}
                                    onClick={() => {
                                      if (rowId !== null) toggleSourceSelection(rowId);
                                    }}
                                    className={`border-t border-slate-100 ${rowId !== null ? "cursor-pointer" : ""} ${
                                      selected ? "bg-primary-50" : ""
                                    }`}
                                  >
                                    <td className="px-2 py-2 align-top">
                                      <input
                                        type="checkbox"
                                        checked={selected}
                                        disabled={rowId === null}
                                        onClick={(event) => event.stopPropagation()}
                                        onChange={() => {
                                          if (rowId !== null) toggleSourceSelection(rowId);
                                        }}
                                        className="h-3.5 w-3.5 rounded border-slate-300"
                                      />
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedInvoice(row)}>
                                      {resolveUntaggedInvoice(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedDate(row)}</td>
                                    <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedPeriod(row)}</td>
                                    <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedGstin(row)}>
                                      {resolveUntaggedGstin(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedParty(row)}>
                                      {resolveUntaggedParty(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedPlaceOfSupply(row)}>
                                      {resolveUntaggedPlaceOfSupply(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedTaxable(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedIgst(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedCgst(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedSgst(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedCess(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedTax(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedTotalValue(row))}
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-sm text-slate-500">{sourceEmptyMessage}</p>
                      )}
                      <TablePagination
                        page={safeSourcePage}
                        pageSize={sourcePageSize}
                        totalRows={filteredManualSourceRows.length}
                        hideWhenSinglePage
                        onPageChange={setSourcePage}
                        onPageSizeChange={(nextPageSize) => {
                          setSourcePageSize(nextPageSize);
                          setSourcePage(1);
                        }}
                      />
                    </div>
                  </Section>
                </div>

                <div
                  className={`w-full min-w-0 ${
                    sourceHasRows && booksHasRows ? "lg:flex-1" : booksHasRows ? "lg:flex-[2]" : "lg:flex-1"
                  }`}
                >
                  <Section
                    title={`${config.booksLabel} ${b2cManualActive ? "B2C Untagged" : "Untagged"}`}
                    subtitle="Select books-side rows to tag"
                  >
                    <div className="space-y-2">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="search"
                          value={booksSearchDraft}
                          onChange={(event) => setBooksSearchDraft(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") applyBooksSearch();
                          }}
                          placeholder={`Search ${config.booksLabel}`}
                          className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 outline-none focus:border-emerald-300"
                        />
                        <button
                          onClick={applyBooksSearch}
                          className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
                        >
                          Search Books
                        </button>
                      </div>
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span>{booksRowsLabel}</span>
                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {b2cManualActive ? (
                            <button
                              onClick={() => openIgnoreBooksDialog(selectedBooksIds)}
                              disabled={ignoreBusy || selectedBooksIds.length === 0}
                              className="h-7 px-2 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                            >
                              Ignore Selected
                            </button>
                          ) : null}
                          <button
                            onClick={toggleBooksPageSelection}
                            disabled={booksPageIds.length === 0}
                            className="h-7 px-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                          >
                            {allBooksPageSelected ? "Unselect Page" : "Select Page"}
                          </button>
                        </div>
                      </div>
                      {b2cManualActive ? <UntaggedTotalsBar totals={booksB2cTotals} filtered={booksSearchActive} /> : null}
                      {visibleBooksRows.length > 0 ? (
                        <div className="border border-slate-200 rounded-lg overflow-auto max-h-[52vh] w-full">
                          <table className="min-w-full text-xs whitespace-nowrap">
                            <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
                              <tr>
                                <th className="px-2 py-2 text-left w-8">#</th>
                                <th className="px-3 py-2 text-left font-semibold">Invoice</th>
                                <th className="px-3 py-2 text-left font-semibold">Date</th>
                                <th className="px-3 py-2 text-left font-semibold">Period</th>
                                <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                                <th className="px-3 py-2 text-left font-semibold">Party</th>
                                <th className="px-3 py-2 text-left font-semibold">Place of Supply</th>
                                <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                                <th className="px-3 py-2 text-right font-semibold">IGST</th>
                                <th className="px-3 py-2 text-right font-semibold">CGST</th>
                                <th className="px-3 py-2 text-right font-semibold">SGST</th>
                                <th className="px-3 py-2 text-right font-semibold">CESS</th>
                                <th className="px-3 py-2 text-right font-semibold">Tax</th>
                                <th className="px-3 py-2 text-right font-semibold">Total</th>
                                {b2cManualActive ? <th className="px-3 py-2 text-left font-semibold">Action</th> : null}
                              </tr>
                            </thead>
                            <tbody>
                              {visibleBooksRows.map((row, index) => {
                                const rowId = resolveUntaggedId(row);
                                const selected = rowId !== null && selectedBooksIds.includes(rowId);
                                return (
                                  <tr
                                    key={`${rowId ?? `books-${index}`}`}
                                    onClick={() => {
                                      if (rowId !== null) toggleBooksSelection(rowId);
                                    }}
                                    className={`border-t border-slate-100 ${rowId !== null ? "cursor-pointer" : ""} ${
                                      selected ? "bg-emerald-50" : ""
                                    }`}
                                  >
                                    <td className="px-2 py-2 align-top">
                                      <input
                                        type="checkbox"
                                        checked={selected}
                                        disabled={rowId === null}
                                        onClick={(event) => event.stopPropagation()}
                                        onChange={() => {
                                          if (rowId !== null) toggleBooksSelection(rowId);
                                        }}
                                        className="h-3.5 w-3.5 rounded border-slate-300"
                                      />
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedInvoice(row)}>
                                      {resolveUntaggedInvoice(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedDate(row)}</td>
                                    <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedPeriod(row)}</td>
                                    <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedGstin(row)}>
                                      {resolveUntaggedGstin(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedParty(row)}>
                                      {resolveUntaggedParty(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedPlaceOfSupply(row)}>
                                      {resolveUntaggedPlaceOfSupply(row)}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedTaxable(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedIgst(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedCgst(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedSgst(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedCess(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedTax(row))}
                                    </td>
                                    <td className="px-3 py-2 align-top text-right text-slate-700">
                                      {formatMetricNumber(resolveUntaggedTotalValue(row))}
                                    </td>
                                    {b2cManualActive ? (
                                      <td className="px-3 py-2 align-top">
                                        <button
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            if (rowId !== null) openIgnoreBooksDialog([rowId]);
                                          }}
                                          disabled={ignoreBusy || rowId === null}
                                          className="h-7 px-2 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                                        >
                                          Ignore
                                        </button>
                                      </td>
                                    ) : null}
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      ) : (
                        <p className="text-sm text-slate-500">{booksEmptyMessage}</p>
                      )}
                      <TablePagination
                        page={safeBooksPage}
                        pageSize={booksPageSize}
                        totalRows={filteredManualBooksRows.length}
                        hideWhenSinglePage
                        onPageChange={setBooksPage}
                        onPageSizeChange={(nextPageSize) => {
                          setBooksPageSize(nextPageSize);
                          setBooksPage(1);
                        }}
                      />
                    </div>
                  </Section>
                </div>
              </div>
            </div>
          ) : null}

          {activeTab === "b2c" ? (
            <div className="space-y-4">
              {b2cErrorMessage ? <MessageBanner message={b2cErrorMessage} type="error" /> : null}
              <Section title="B2C Summary" subtitle="GSTR-1 B2C vs Books B2C metrics">
                {b2cSummary ? (
                  b2cSummaryMetrics.length ? (
                    <MetricGrid metrics={b2cSummaryMetrics} />
                  ) : (
                    <DataTable rows={[toTableRow(b2cSummary) || {}]} emptyMessage="No B2C summary metrics available." maxColumns={12} />
                  )
                ) : (
                  <p className="text-sm text-slate-500">
                    {loading ? "Loading B2C summary..." : "No B2C summary available for selected filters."}
                  </p>
                )}
              </Section>
              <Section title="B2C Detailed Rows" subtitle="Detailed B2C reconciliation output">
                <B2cDetailedRowsTable
                  rows={b2cDetailedRows}
                  loading={loading}
                  onView={openB2cDetailRow}
                  onTag={(row) => void tagB2cDetailedRows([row])}
                  onBulkTag={(rows) => void tagB2cDetailedRows(rows)}
                  tagging={manualBusy}
                />
              </Section>
            </div>
          ) : null}

          {activeTab === "b2c-tagged" ? (
            <div className="space-y-4">
              {b2cErrorMessage ? <MessageBanner message={b2cErrorMessage} type="error" /> : null}
              <Section title="B2C Tagged" subtitle="Confirmed B2C tags grouped by place of supply">
                <B2cDetailedRowsTable rows={b2cTaggedRows} loading={loading} onView={openB2cDetailRow} />
              </Section>
            </div>
          ) : null}
        </div>

        {ignoreDialogOpen ? (
          <div className="fixed inset-0 z-[95] bg-slate-900/50 flex items-center justify-center p-4">
            <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-2xl">
              <div className="px-4 py-3 border-b border-slate-200">
                <h4 className="text-sm font-semibold text-slate-900">Ignore Books Sales B2C Rows</h4>
                <p className="text-xs text-slate-500">
                  {formatMetricNumber(ignoreTargetBooksIds.length)} selected row(s) will be excluded from B2C tagging and sales reconciliation.
                </p>
              </div>
              <div className="p-4 space-y-3">
                <label className="block text-xs font-medium text-slate-600" htmlFor="books-b2c-ignore-remarks">
                  Remarks
                </label>
                <textarea
                  id="books-b2c-ignore-remarks"
                  value={ignoreRemarks}
                  onChange={(event) => {
                    setIgnoreRemarks(event.target.value);
                    if (ignoreError) setIgnoreError("");
                  }}
                  rows={4}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-rose-300"
                  placeholder="Enter reason for ignoring these rows"
                />
                {ignoreError ? <p className="text-xs text-rose-600">{ignoreError}</p> : null}
              </div>
              <div className="px-4 py-3 border-t border-slate-200 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeIgnoreDialog}
                  disabled={ignoreBusy}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void ignoreBooksB2cRows()}
                  disabled={ignoreBusy || !ignoreRemarks.trim()}
                  className="h-8 px-3 rounded-lg bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-60"
                >
                  {ignoreBusy ? "Ignoring..." : "Ignore Rows"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );

  if (typeof document === "undefined") {
    return modal;
  }

  return createPortal(modal, document.body);
}

type GstReconciliationMode = "sales" | "purchases" | "einvoice" | "gstr3b";

export function GstReconciliationPage({ fixedMode }: { fixedMode?: GstReconciliationMode } = {}) {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [mode, setMode] = useState<GstReconciliationMode>(fixedMode || "sales");
  const [taggingOpen, setTaggingOpen] = useState(false);
  const [exportingWorkbook, setExportingWorkbook] = useState(false);
  const [exportError, setExportError] = useState("");
  const [summary, setSummary] = useState<unknown>(null);
  const [allSections, setAllSections] = useState<Array<{ key: string; rows: TableRow[] }>>([]);
  const [sections, setSections] = useState<Array<{ key: string; rows: TableRow[] }>>([]);
  const [selectedSection, setSelectedSection] = useState("");
  const [b2cDetailRow, setB2cDetailRow] = useState<TableRow | null>(null);
  const [taggingRefreshKey, setTaggingRefreshKey] = useState(0);
  const showModeTabs = !fixedMode;

  useEffect(() => {
    if (fixedMode && mode !== fixedMode) setMode(fixedMode);
  }, [fixedMode, mode]);

  const load = useCallback(async (withAutoTag = false) => {
    if (!context?.clientId || !filters.financialYearId) return;
    list.start();
    setExportError("");
    try {
      if (withAutoTag && mode !== "gstr3b") {
        const autoTagEndpoint =
          mode === "sales"
            ? "/compliance/gst/tagging/gstr1-books/auto-tag"
            : mode === "purchases"
            ? "/compliance/gst/tagging/gstr2b-purchases/auto-tag"
            : "/compliance/gst/tagging/einvoice-books/auto-tag";
        await api.post(`${autoTagEndpoint}/${context.clientId}`, {
          financialYearId: Number(filters.financialYearId),
          ...buildPeriodPayload(filters),
        });
      }
      const endpoint = `/compliance/gst/reconciliation/${mode}/${context.clientId}`;
      const response = await api.get(endpoint, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const data = extractData(response.data);

      const builtSections: Array<{ key: string; rows: TableRow[] }> = [];
      if (mode === "sales") {
        builtSections.push({
          key: "matched",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["matched"]), "gstr1", "matched"),
        });
        builtSections.push({
          key: "mismatched",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["mismatched"]), "gstr1", "mismatched"),
        });
        builtSections.push({
          key: "missingInGstr1",
          rows: toReconciliationRowsFromSingleSide(getAtPath(data, ["missingInGstr1"]), "books", "Missing in GST"),
        });
        builtSections.push({
          key: "missingInBooks",
          rows: toReconciliationRowsFromSingleSide(getAtPath(data, ["missingInBooks"]), "gst", "Missing in Books"),
        });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else if (mode === "purchases") {
        builtSections.push({
          key: "matched",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["matched"]), "gstr2b", "matched"),
        });
        builtSections.push({
          key: "mismatched",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["mismatched"]), "gstr2b", "mismatched"),
        });
        builtSections.push({
          key: "needCorrection",
          rows: toReconciliationRowsFromMixed(getAtPath(data, ["needCorrection"]), "gstr2b", "Need Correction"),
        });
        builtSections.push({
          key: "itcAtRisk",
          rows: toReconciliationRowsFromMixed(getAtPath(data, ["itcAtRisk"]), "gstr2b", "ITC At Risk"),
        });
        builtSections.push({
          key: "itcOpportunity",
          rows: toReconciliationRowsFromMixed(getAtPath(data, ["itcOpportunity"]), "gstr2b", "ITC Opportunity"),
        });
        builtSections.push({
          key: "classificationIssues",
          rows: toReconciliationRowsFromMixed(getAtPath(data, ["classificationIssues"]), "gstr2b", "Classification Issue"),
        });
        builtSections.push({
          key: "missingIn2B",
          rows: toReconciliationRowsFromSingleSide(getAtPath(data, ["missingIn2B"]), "books", "Missing in GST"),
        });
        builtSections.push({
          key: "missingInBooks",
          rows: toReconciliationRowsFromSingleSide(getAtPath(data, ["missingInBooks"]), "gst", "Missing in Books"),
        });
        builtSections.push({
          key: "itcMismatches",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["itcMismatches"]), "gstr2b", "itc-mismatch"),
        });
        builtSections.push({
          key: "reviewRequired",
          rows: toReconciliationRowsFromMixed(getAtPath(data, ["reviewRequired"]), "gstr2b", "Review Required"),
        });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else if (mode === "einvoice") {
        builtSections.push({
          key: "matched",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["matched"]), "einvoice", "matched"),
        });
        builtSections.push({
          key: "mismatched",
          rows: toReconciliationRowsFromPairs(getAtPath(data, ["mismatched"]), "einvoice", "mismatched"),
        });
        builtSections.push({
          key: "missingInEinvoice",
          rows: toReconciliationRowsFromSingleSide(getAtPath(data, ["missingInEinvoice"]), "books", "Missing in GST"),
        });
        builtSections.push({
          key: "missingInBooks",
          rows: toReconciliationRowsFromSingleSide(getAtPath(data, ["missingInBooks"]), "gst", "Missing in Books"),
        });
        setSummary(getAtPath(data, ["summary"]) ?? null);
      } else {
        builtSections.push({ key: "gstr1Summary", rows: toTableRows(getAtPath(data, ["gstr1Summary"])) });
        builtSections.push({ key: "gstr2bSummary", rows: toTableRows(getAtPath(data, ["gstr2bSummary"])) });
        builtSections.push({
          key: "outwardComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "outwardSupplies", "comparisons"])),
        });
        builtSections.push({
          key: "itcComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "itcComparison", "comparisons"])),
        });
        builtSections.push({
          key: "taxLiabilityComparisons",
          rows: toTableRows(getAtPath(data, ["reconciliation", "taxLiability", "comparisons"])),
        });
        setSummary(getAtPath(data, ["reconciliation"]) ?? null);
      }

      const nonEmpty = builtSections.filter((section) => section.rows.length > 0);
      const visibleSections = builtSections.filter((section) => section.key === "matched" || section.rows.length > 0);
      setAllSections(builtSections);
      setSections(visibleSections.length ? visibleSections : builtSections.slice(0, 1));
      setSelectedSection((current) => {
        if (visibleSections.some((item) => item.key === current)) return current;
        const fallback = nonEmpty[0]?.key || visibleSections[0]?.key || builtSections[0]?.key || "";
        return fallback;
      });
      list.done();
    } catch (error: unknown) {
      setSummary(null);
      setAllSections([]);
      setSections([]);
      setSelectedSection("");
      list.fail(toErrorMessage(error, "Failed to load reconciliation data."));
    }
  }, [context?.clientId, filters, list, mode]);

  const handleUntagB2cTag = useCallback(async (tagId: number) => {
    await api.delete(`/compliance/gst/tagging/gstr1-books/${tagId}`);
    setB2cDetailRow(null);
    setTaggingRefreshKey((current) => current + 1);
    await load();
  }, [load]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (mode === "gstr3b" && taggingOpen) {
      setTaggingOpen(false);
      setB2cDetailRow(null);
    }
  }, [mode, taggingOpen]);

  const selectedRows = useMemo(() => {
    return sections.find((section) => section.key === selectedSection)?.rows || [];
  }, [sections, selectedSection]);

  const handleExportWorkbook = useCallback(async () => {
    const baseSections = allSections.length ? allSections : sections;
    const orderedKeys = mode === "einvoice"
      ? ["matched", "mismatched", "missingInEinvoice", "missingInBooks"]
      : baseSections.map((section) => section.key);
    const sheetNames: Record<string, string> = mode === "einvoice"
      ? {
          matched: "Matched",
          mismatched: "Mismatched",
          missingInEinvoice: "Missing in E-Invoice",
          missingInBooks: "Missing in Books",
        }
      : {};
    const exportSections = orderedKeys.map((key) => {
      const section = baseSections.find((item) => item.key === key);
      return {
        sheetName: sheetNames[key] || humanize(key),
        rows: section?.rows || [],
      };
    });

    if (!exportSections.length) {
      setExportError("No reconciliation data is available to export.");
      return;
    }

    setExportError("");
    setExportingWorkbook(true);
    try {
      const client = safeFilenamePart(context?.clientName, "client");
      const fy = safeFilenamePart(filters.financialYearId, "fy");
      const period = filters.filterMode === "range"
        ? `${safeFilenamePart(filters.startDate, "from")}_${safeFilenamePart(filters.endDate, "to")}`
        : safeFilenamePart(filters.returnPeriod, "period");
      const modeName = mode === "einvoice" ? "einvoice_vs_sales" : `${mode}_reconciliation`;
      await downloadWorkbookWithSections(`${modeName}_${client}_${fy}_${period}.xlsx`, exportSections);
    } catch (error: unknown) {
      setExportError(toErrorMessage(error, "Failed to export reconciliation workbook."));
    } finally {
      setExportingWorkbook(false);
    }
  }, [
    allSections,
    context?.clientName,
    filters.endDate,
    filters.financialYearId,
    filters.filterMode,
    filters.returnPeriod,
    filters.startDate,
    mode,
    sections,
  ]);

  const metrics = useMemo(() => inferMetrics(summary), [summary]);
  const activeModeCount = useMemo(() => sections.reduce((count, section) => count + section.rows.length, 0), [sections]);
  const modeTabs = useMemo(
    () => [
      { key: "sales", label: "Sales vs GSTR-1", count: mode === "sales" ? activeModeCount : 0 },
      { key: "einvoice", label: "E-Invoice vs Sales", count: mode === "einvoice" ? activeModeCount : 0 },
      { key: "purchases", label: "ITC vs GSTR-2B", count: mode === "purchases" ? activeModeCount : 0 },
      { key: "gstr3b", label: "GSTR-3B Control", count: mode === "gstr3b" ? activeModeCount : 0 },
    ],
    [activeModeCount, mode]
  );
  const modeMeta = useMemo(() => {
    if (mode === "sales") return { title: "Sales vs GSTR-1 Reconciliation", subtitle: "Compare GSTR-1 with Books Sales and tag differences." };
    if (mode === "einvoice") return { title: "E-Invoice vs Sales Reconciliation", subtitle: "Compare E-Invoice with Books Sales and tag differences." };
    if (mode === "purchases") return { title: "ITC vs GSTR-2B Reconciliation", subtitle: "Compare GSTR-2B with Books Purchases and tag differences." };
    return { title: "GSTR-3B Reconciliation Control", subtitle: "Cross-check GSTR-3B with GSTR-1 and GSTR-2B summaries." };
  }, [mode]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title={modeMeta.title}
        subtitle={modeMeta.subtitle}
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <div className="space-y-2">
          {showModeTabs ? (
            <TabStrip
              tabs={modeTabs}
              activeKey={mode}
              onChange={(key) => setMode(key as GstReconciliationMode)}
            />
          ) : null}
          <FilterPanel
            filters={filters}
            financialYears={context?.financialYears || []}
            onRefresh={() => void load(true)}
            refreshing={list.state.loading}
          />
        </div>
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {exportError ? <ErrorMessage message={exportError} /> : null}

      <Section title="Summary" subtitle="Computed reconciliation status">
        <MetricGrid metrics={metrics} />
      </Section>

      <Section
        title="Reconciliation Details"
        subtitle="Matched/mismatched and exception buckets"
        actions={
          mode !== "gstr3b" ? (
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => void handleExportWorkbook()}
                disabled={exportingWorkbook || list.state.loading || !(allSections.length || sections.length)}
                className="h-8 px-3 rounded-lg border border-emerald-200 text-emerald-700 text-xs font-medium hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {exportingWorkbook ? "Exporting..." : "Export Excel"}
              </button>
              <button
                type="button"
                onClick={() => setTaggingOpen(true)}
                className="h-8 px-3 rounded-lg border border-primary-200 text-primary-700 text-xs font-medium hover:bg-primary-50"
              >
                Open Tagging Window
              </button>
            </div>
          ) : undefined
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            {sections.map((section) => (
              <button
                key={section.key}
                onClick={() => setSelectedSection(section.key)}
                className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
                  selectedSection === section.key
                    ? "bg-primary-600 border-primary-600 text-white"
                    : "border-slate-200 text-slate-700 hover:bg-slate-50"
                }`}
              >
                {humanize(section.key)} ({section.rows.length})
              </button>
            ))}
          </div>
          <DataTable
            rows={selectedRows}
            emptyMessage={list.state.loading ? "Loading..." : "No reconciliation rows found for selected filters."}
            maxColumns={30}
            rowClassName={gstCreditNoteRowClassName}
            cellClassName={gstCreditNoteCellClassName}
          />
        </div>
      </Section>

      {mode !== "gstr3b" ? (
        <ReconciliationTaggingModal
          open={taggingOpen}
          mode={mode as ReconciliationTaggingMode}
          context={context}
          filters={filters}
          externalRefreshKey={taggingRefreshKey}
          onClose={() => {
            setTaggingOpen(false);
            setB2cDetailRow(null);
          }}
          onTaggingComplete={load}
          onOpenB2cDetail={setB2cDetailRow}
        />
      ) : null}
      {b2cDetailRow ? (
        <B2cTransactionsDialog
          row={b2cDetailRow}
          onClose={() => setB2cDetailRow(null)}
          onUntagB2cTag={handleUntagB2cTag}
        />
      ) : null}
    </div>
  );
}

export function GstReconciliationSalesPage() {
  return <GstReconciliationPage fixedMode="sales" />;
}

export function GstReconciliationEinvoicePage() {
  return <GstReconciliationPage fixedMode="einvoice" />;
}

export function GstReconciliationPurchasesPage() {
  return <GstReconciliationPage fixedMode="purchases" />;
}

export function GstReconciliationGstr3bPage() {
  return <GstReconciliationPage fixedMode="gstr3b" />;
}

export function GstReportsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const overview = useListState();
  const explorer = useListState();
  const [totals, setTotals] = useState<unknown>(null);
  const [complianceSummary, setComplianceSummary] = useState<unknown>(null);
  const [complianceStatusRows, setComplianceStatusRows] = useState<TableRow[]>([]);
  const [periods, setPeriods] = useState<TableRow[]>([]);
  const [pendingActions, setPendingActions] = useState<TableRow[]>([]);
  const [controlSummary, setControlSummary] = useState<unknown>(null);
  const [controlSettings, setControlSettings] = useState<unknown>(null);
  const [qualitySummary, setQualitySummary] = useState<unknown>(null);
  const [qualityDuplicates, setQualityDuplicates] = useState<TableRow[]>([]);
  const [auditRows, setAuditRows] = useState<TableRow[]>([]);
  const [overrideRows, setOverrideRows] = useState<TableRow[]>([]);
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideDecisionBusyId, setOverrideDecisionBusyId] = useState<number | null>(null);
  const [overrideReturnPeriod, setOverrideReturnPeriod] = useState("");
  const [overrideModuleKey, setOverrideModuleKey] = useState("gstr1");
  const [overrideStatusText, setOverrideStatusText] = useState("Filed");
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideReviewerNotes, setOverrideReviewerNotes] = useState("");
  const [overrideMessage, setOverrideMessage] = useState("");
  const [overrideError, setOverrideError] = useState("");
  const [view, setView] = useState<"overview" | "advanced" | "core" | "operational" | "filing" | "compliance-list">(
    "overview"
  );

  const [advancedGroup, setAdvancedGroup] = useState("outward");
  const [coreGroup, setCoreGroup] = useState("gstr1-books");
  const [operationalGroup, setOperationalGroup] = useState("action-lists");
  const [selectedReportKey, setSelectedReportKey] = useState("customer-variance");
  const [reportPayload, setReportPayload] = useState<unknown>(null);
  const [reportDatasets, setReportDatasets] = useState<DatasetView[]>([]);
  const [activeReportDataset, setActiveReportDataset] = useState("");
  const [reportMessage, setReportMessage] = useState("");

  const [filingType, setFilingType] = useState<"gstr1" | "gstr3b">("gstr1");
  const [filingPayload, setFilingPayload] = useState<unknown>(null);
  const [filingDatasets, setFilingDatasets] = useState<DatasetView[]>([]);
  const [activeFilingDataset, setActiveFilingDataset] = useState("");
  const [filingDrillRows, setFilingDrillRows] = useState<TableRow[]>([]);
  const [filingBusy, setFilingBusy] = useState(false);
  const [filingMessage, setFilingMessage] = useState("");
  const [filingError, setFilingError] = useState("");
  const [drillSchedule, setDrillSchedule] = useState("b2b");
  const [drillTable, setDrillTable] = useState("3.1");
  const [drillSection, setDrillSection] = useState("");
  const [drillGstin, setDrillGstin] = useState("");
  const [drillHsn, setDrillHsn] = useState("");
  const [drillRate, setDrillRate] = useState("");

  const advancedGroups = useMemo(
    () => ({
      outward: [
        { key: "customer-variance", label: "Customer Variance", endpoint: "/compliance/gst/advanced-reports/outward/customer-variance" },
        { key: "invoice-gaps", label: "Invoice Gaps", endpoint: "/compliance/gst/advanced-reports/outward/invoice-gaps" },
        { key: "rate-summary", label: "Rate Summary", endpoint: "/compliance/gst/advanced-reports/outward/rate-summary" },
        { key: "tax-head-variance", label: "Tax Head Variance", endpoint: "/compliance/gst/advanced-reports/outward/tax-head-variance" },
        { key: "hsn-mismatch", label: "HSN Mismatch", endpoint: "/compliance/gst/advanced-reports/outward/hsn-mismatch" },
        { key: "credit-notes", label: "Credit Notes", endpoint: "/compliance/gst/advanced-reports/outward/credit-notes" },
        { key: "rounding-diffs", label: "Rounding Diffs", endpoint: "/compliance/gst/advanced-reports/outward/rounding-diffs" },
        { key: "pos-mismatch", label: "POS Mismatch", endpoint: "/compliance/gst/advanced-reports/outward/pos-mismatch" },
      ],
      gstr3b: [
        { key: "liability-variance", label: "Liability Variance", endpoint: "/compliance/gst/advanced-reports/gstr3b/liability-variance" },
        { key: "tax-utilisation", label: "Tax Utilisation", endpoint: "/compliance/gst/advanced-reports/gstr3b/tax-utilisation" },
        { key: "trend", label: "Trend", endpoint: "/compliance/gst/advanced-reports/gstr3b/trend" },
      ],
      inward: [
        { key: "vendor-scorecard", label: "Vendor Scorecard", endpoint: "/compliance/gst/advanced-reports/inward/vendor-scorecard" },
        { key: "itc-at-risk", label: "ITC At Risk", endpoint: "/compliance/gst/advanced-reports/inward/itc-at-risk" },
        { key: "duplicate-itc", label: "Duplicate ITC", endpoint: "/compliance/gst/advanced-reports/inward/duplicate-itc" },
        { key: "vendor-gstin-mismatch", label: "Vendor GSTIN Mismatch", endpoint: "/compliance/gst/advanced-reports/inward/vendor-gstin-mismatch" },
      ],
      "itc-control": [
        {
          key: "available-vs-claimed",
          label: "Available vs Claimed",
          endpoint: "/compliance/gst/advanced-reports/itc-control/available-vs-claimed",
        },
        { key: "heatmap", label: "Heatmap", endpoint: "/compliance/gst/advanced-reports/itc-control/heatmap" },
      ],
      audit: [
        { key: "three-way-outward", label: "Three-way Outward", endpoint: "/compliance/gst/advanced-reports/audit/three-way-outward" },
        { key: "three-way-inward", label: "Three-way Inward", endpoint: "/compliance/gst/advanced-reports/audit/three-way-inward" },
        { key: "duplicate-outward", label: "Duplicate Outward", endpoint: "/compliance/gst/advanced-reports/audit/duplicate-outward" },
        { key: "unusual-patterns", label: "Unusual Patterns", endpoint: "/compliance/gst/advanced-reports/audit/unusual-patterns" },
        { key: "gstin-validity", label: "GSTIN Validity", endpoint: "/compliance/gst/advanced-reports/audit/gstin-validity" },
      ],
    }),
    []
  );

  const coreGroups = useMemo(
    () => ({
      "gstr1-books": [
        { key: "missing-in-gstr1", label: "Missing in GSTR-1", endpoint: "/compliance/gst/core-reports/gstr1-books/missing-in-gstr1" },
        { key: "missing-in-books", label: "Missing in Books", endpoint: "/compliance/gst/core-reports/gstr1-books/missing-in-books" },
        { key: "value-mismatch", label: "Value Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/value-mismatch" },
        { key: "pos-mismatch", label: "POS Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/pos-mismatch" },
        { key: "tax-type-mismatch", label: "Tax Type Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/tax-type-mismatch" },
        { key: "rate-mismatch", label: "Rate Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/rate-mismatch" },
        { key: "date-mismatch", label: "Date Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/date-mismatch" },
        { key: "cdn-mismatch", label: "CDN Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/cdn-mismatch" },
        { key: "b2b-b2c-mismatch", label: "B2B/B2C Mismatch", endpoint: "/compliance/gst/core-reports/gstr1-books/b2b-b2c-mismatch" },
        { key: "hsn-summary", label: "HSN Summary", endpoint: "/compliance/gst/core-reports/gstr1-books/hsn-summary" },
      ],
      "gstr3b-gstr1": [
        { key: "liability-variance", label: "Liability Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/liability-variance" },
        { key: "rate-wise", label: "Rate-wise", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/rate-wise" },
        { key: "section-wise", label: "Section-wise", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/section-wise" },
        { key: "top-variance", label: "Top Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr1/top-variance" },
      ],
      "gstr2b-books": [
        { key: "missing-in-2b", label: "Missing in 2B", endpoint: "/compliance/gst/core-reports/gstr2b-books/missing-in-2b" },
        { key: "missing-in-books", label: "Missing in Books", endpoint: "/compliance/gst/core-reports/gstr2b-books/missing-in-books" },
        { key: "amount-mismatch", label: "Amount Mismatch", endpoint: "/compliance/gst/core-reports/gstr2b-books/amount-mismatch" },
        { key: "supplier-missing", label: "Supplier Missing", endpoint: "/compliance/gst/core-reports/gstr2b-books/supplier-missing" },
        { key: "itc-ageing", label: "ITC Ageing", endpoint: "/compliance/gst/core-reports/gstr2b-books/itc-ageing" },
      ],
      "gstr3b-gstr2b": [
        { key: "itc-comparison", label: "ITC Comparison", endpoint: "/compliance/gst/core-reports/gstr3b-gstr2b/itc-comparison" },
        { key: "vendor-variance", label: "Vendor Variance", endpoint: "/compliance/gst/core-reports/gstr3b-gstr2b/vendor-variance" },
      ],
      "books-gstr3b": [
        { key: "output-comparison", label: "Output Comparison", endpoint: "/compliance/gst/core-reports/books-gstr3b/output-comparison" },
        { key: "net-payable", label: "Net Payable", endpoint: "/compliance/gst/core-reports/books-gstr3b/net-payable" },
      ],
    }),
    []
  );

  const operationalGroups = useMemo(
    () => ({
      "action-lists": [
        { key: "vendor-followup", label: "Vendor Follow-up", endpoint: "/compliance/gst/operational-reports/vendor-followup" },
        { key: "customer-followup", label: "Customer Follow-up", endpoint: "/compliance/gst/operational-reports/customer-followup" },
        { key: "invoice-errors", label: "Invoice Errors", endpoint: "/compliance/gst/operational-reports/invoice-errors" },
        { key: "audit-trail", label: "Audit Trail", endpoint: "/compliance/gst/operational-reports/audit-trail" },
      ],
      dashboard: [
        { key: "health-score", label: "Health Score", endpoint: "/compliance/gst/operational-reports/dashboard/health-score" },
        { key: "monthly-trend", label: "Monthly Trend", endpoint: "/compliance/gst/operational-reports/dashboard/monthly-trend" },
        { key: "top-vendors-gaps", label: "Top Vendor Gaps", endpoint: "/compliance/gst/operational-reports/dashboard/top-vendors-gaps" },
        { key: "top-customers-gaps", label: "Top Customer Gaps", endpoint: "/compliance/gst/operational-reports/dashboard/top-customers-gaps" },
      ],
    }),
    []
  );

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    overview.start();
    try {
      const sharedParams = buildParams(filters, { withPeriod: true, withRange: true });
      const [recoRes, complianceRes, controlRes, qualityRes, auditRes, overrideRes] = await Promise.all([
        api.get(`/compliance/gst/reports/reconciliation-summary/${context.clientId}`, {
          params: sharedParams,
        }),
        api.get(`/compliance/gst/reports/compliance/${context.clientId}`, {
          params: sharedParams,
        }),
        api.get(`/compliance/gst/reports/compliance-control/${context.clientId}`, {
          params: {
            financialYearId: filters.financialYearId,
          },
        }),
        api.get(`/compliance/gst/reports/data-quality/${context.clientId}`, {
          params: sharedParams,
        }),
        api.get(`/compliance/gst/reports/audit-events/${context.clientId}`, {
          params: {
            financialYearId: filters.financialYearId,
            limit: 250,
          },
        }),
        api.get(`/compliance/gst/reports/compliance-overrides/${context.clientId}`, {
          params: {
            financialYearId: filters.financialYearId,
            status: "ALL",
          },
        }),
      ]);

      const recoData = extractData(recoRes.data);
      const complianceData = extractData(complianceRes.data);
      const controlData = extractData(controlRes.data);
      const qualityData = extractData(qualityRes.data);
      const auditData = extractData(auditRes.data);
      const overrideData = extractData(overrideRes.data);

      setTotals(getAtPath(recoData, ["totals"]) ?? null);
      setComplianceSummary(getAtPath(complianceData, ["summary"]) ?? null);
      setComplianceStatusRows(toComplianceListRows(getAtPath(complianceData, ["complianceStatus"])));
      setPeriods(toTableRows(getAtPath(recoData, ["periods"])));
      setPendingActions(toTableRows(getAtPath(complianceData, ["pendingActions"])));
      setControlSummary(getAtPath(controlData, ["summary"]) ?? null);
      setControlSettings(getAtPath(controlData, ["settings"]) ?? null);
      setQualitySummary(getAtPath(qualityData, ["summary"]) ?? null);
      setQualityDuplicates(toTableRows(getAtPath(qualityData, ["duplicates"])));
      setAuditRows(toTableRows(getAtPath(auditData, ["rows"])));
      setOverrideRows(toTableRows(getAtPath(overrideData, ["rows"])));
      setOverrideReturnPeriod((current) => current || filters.returnPeriod || "");
      overview.done();
    } catch (error: unknown) {
      setTotals(null);
      setComplianceSummary(null);
      setComplianceStatusRows([]);
      setPeriods([]);
      setPendingActions([]);
      setControlSummary(null);
      setControlSettings(null);
      setQualitySummary(null);
      setQualityDuplicates([]);
      setAuditRows([]);
      setOverrideRows([]);
      overview.fail(toErrorMessage(error, "Failed to load reports data."));
    }
  }, [context?.clientId, filters, overview]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentAdvancedReports = advancedGroups[advancedGroup as keyof typeof advancedGroups] || [];
  const currentCoreReports = coreGroups[coreGroup as keyof typeof coreGroups] || [];
  const currentOperationalReports = operationalGroups[operationalGroup as keyof typeof operationalGroups] || [];

  useEffect(() => {
    if (view === "advanced") {
      const first = currentAdvancedReports[0];
      if (first && !currentAdvancedReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    } else if (view === "core") {
      const first = currentCoreReports[0];
      if (first && !currentCoreReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    } else if (view === "operational") {
      const first = currentOperationalReports[0];
      if (first && !currentOperationalReports.some((item) => item.key === selectedReportKey)) {
        setSelectedReportKey(first.key);
      }
    }
  }, [currentAdvancedReports, currentCoreReports, currentOperationalReports, selectedReportKey, view]);

  const selectedReport = useMemo(() => {
    if (view === "advanced") return currentAdvancedReports.find((item) => item.key === selectedReportKey) || null;
    if (view === "core") return currentCoreReports.find((item) => item.key === selectedReportKey) || null;
    if (view === "operational") return currentOperationalReports.find((item) => item.key === selectedReportKey) || null;
    return null;
  }, [currentAdvancedReports, currentCoreReports, currentOperationalReports, selectedReportKey, view]);

  const runSelectedReport = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId || !selectedReport) return;
    explorer.start();
    setReportMessage("");
    try {
      const response = await api.get(`${selectedReport.endpoint}/${context.clientId}`, {
        params: buildParams(filters, { withPeriod: true, withRange: true }),
      });
      const payload = extractData(response.data);
      const datasets = collectReportDatasets(payload);
      setReportPayload(payload);
      setReportDatasets(datasets);
      setActiveReportDataset((current) => {
        if (datasets.some((item) => item.key === current)) return current;
        return datasets[0]?.key || "";
      });
      explorer.done();
      setReportMessage(`Loaded ${selectedReport.label}.`);
    } catch (error: unknown) {
      setReportPayload(null);
      setReportDatasets([]);
      setActiveReportDataset("");
      explorer.fail(toErrorMessage(error, `Failed to load ${selectedReport.label}.`));
    }
  }, [context?.clientId, explorer, filters, selectedReport]);

  useEffect(() => {
    if (view !== "advanced" && view !== "core" && view !== "operational") return;
    if (!selectedReport) return;
    void runSelectedReport();
  }, [runSelectedReport, selectedReport, view]);

  const loadFiling = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    setFilingBusy(true);
    setFilingError("");
    setFilingMessage("");
    try {
      const endpoint =
        filingType === "gstr1"
          ? `/compliance/gst/reports/gstr1-filing/${context.clientId}`
          : `/compliance/gst/reports/gstr3b-filing/${context.clientId}`;
      const params = buildParams(filters, { withPeriod: true, withRange: true });
      const response = await api.get(endpoint, { params });
      const payload = extractData(response.data);
      const datasets = collectReportDatasets(payload).filter((item) => !item.key.startsWith("_raw"));
      setFilingPayload(payload);
      setFilingDatasets(datasets);
      setActiveFilingDataset((current) => {
        if (datasets.some((item) => item.key === current)) return current;
        return datasets[0]?.key || "";
      });
      setFilingDrillRows([]);
      setFilingMessage(`Loaded ${filingType.toUpperCase()} filing view.`);
    } catch (error: unknown) {
      setFilingPayload(null);
      setFilingDatasets([]);
      setActiveFilingDataset("");
      setFilingDrillRows([]);
      setFilingError(toErrorMessage(error, "Failed to load filing report."));
    } finally {
      setFilingBusy(false);
    }
  }, [context?.clientId, filingType, filters.endDate, filters.financialYearId, filters.returnPeriod, filters.startDate]);

  useEffect(() => {
    if (view !== "filing") return;
    void loadFiling();
  }, [loadFiling, view]);

  const loadFilingDrilldown = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!filters.returnPeriod) {
      setFilingError("Return period is required for drilldown.");
      return;
    }
    setFilingBusy(true);
    setFilingError("");
    try {
      if (filingType === "gstr1") {
        const response = await api.get(`/compliance/gst/reports/gstr1-filing/${context.clientId}/drilldown`, {
          params: {
            financialYearId: filters.financialYearId,
            returnPeriod: filters.returnPeriod,
            schedule: drillSchedule,
            gstin: drillGstin || undefined,
            hsn: drillHsn || undefined,
            rate: drillRate || undefined,
          },
        });
        setFilingDrillRows(toTableRows(getAtPath(extractData(response.data), ["records"])));
      } else {
        const response = await api.get(`/compliance/gst/reports/gstr3b-filing/${context.clientId}/drilldown`, {
          params: {
            financialYearId: filters.financialYearId,
            returnPeriod: filters.returnPeriod,
            table: drillTable,
            section: drillSection || undefined,
          },
        });
        setFilingDrillRows(toTableRows(getAtPath(extractData(response.data), ["records"])));
      }
      setFilingMessage("Drilldown loaded.");
    } catch (error: unknown) {
      setFilingDrillRows([]);
      setFilingError(toErrorMessage(error, "Failed to load drilldown."));
    } finally {
      setFilingBusy(false);
    }
  };

  const submitComplianceOverride = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const moduleKey = overrideModuleKey.trim();
    const overrideStatus = overrideStatusText.trim();
    const reason = overrideReason.trim();
    const returnPeriod = overrideReturnPeriod.trim() || filters.returnPeriod;
    if (!returnPeriod) {
      setOverrideError("Return period is required to create override.");
      return;
    }
    if (!overrideStatus) {
      setOverrideError("Override status is required.");
      return;
    }
    if (!reason) {
      setOverrideError("Reason is required.");
      return;
    }
    setOverrideBusy(true);
    setOverrideError("");
    setOverrideMessage("");
    try {
      const response = await api.post(`/compliance/gst/reports/compliance-overrides/${context.clientId}`, {
        financialYearId: Number(filters.financialYearId),
        returnPeriod,
        moduleKey,
        overrideStatus,
        reason,
      });
      setOverrideMessage(parseImportMessage(response.data, "Compliance override submitted."));
      setOverrideReason("");
      await load();
    } catch (error: unknown) {
      setOverrideError(toErrorMessage(error, "Failed to submit compliance override."));
    } finally {
      setOverrideBusy(false);
    }
  };

  const decideOverride = async (overrideId: number, decision: "APPROVE" | "REJECT") => {
    if (!context?.clientId || overrideId <= 0) return;
    setOverrideDecisionBusyId(overrideId);
    setOverrideError("");
    setOverrideMessage("");
    try {
      const response = await api.post(`/compliance/gst/reports/compliance-overrides/${context.clientId}/${overrideId}/decision`, {
        decision,
        reviewerNotes: overrideReviewerNotes.trim() || undefined,
      });
      setOverrideMessage(parseImportMessage(response.data, decision === "APPROVE" ? "Override approved." : "Override rejected."));
      await load();
    } catch (error: unknown) {
      setOverrideError(toErrorMessage(error, "Failed to process override decision."));
    } finally {
      setOverrideDecisionBusyId(null);
    }
  };

  const deleteOverride = async (overrideId: number) => {
    if (!context?.clientId || overrideId <= 0) return;
    setOverrideDecisionBusyId(overrideId);
    setOverrideError("");
    setOverrideMessage("");
    try {
      const response = await api.delete(`/compliance/gst/reports/compliance-overrides/${context.clientId}/${overrideId}`);
      setOverrideMessage(parseImportMessage(response.data, "Override removed."));
      await load();
    } catch (error: unknown) {
      setOverrideError(toErrorMessage(error, "Failed to remove override."));
    } finally {
      setOverrideDecisionBusyId(null);
    }
  };

  const metrics = useMemo(() => [...inferMetrics(totals, 6), ...inferMetrics(complianceSummary, 6)], [totals, complianceSummary]);
  const controlMetrics = useMemo(
    () => [...inferMetrics(controlSummary, 8), ...inferMetrics(controlSettings, 6)],
    [controlSettings, controlSummary]
  );
  const qualityMetrics = useMemo(() => inferMetrics(qualitySummary, 12), [qualitySummary]);
  const selectedReportRows = useMemo(
    () => reportDatasets.find((item) => item.key === activeReportDataset)?.rows ?? [],
    [activeReportDataset, reportDatasets]
  );
  const selectedFilingRows = useMemo(
    () => filingDatasets.find((item) => item.key === activeFilingDataset)?.rows ?? [],
    [activeFilingDataset, filingDatasets]
  );
  const reportMetrics = useMemo(() => inferMetrics(reportPayload, 16), [reportPayload]);
  const filingMetrics = useMemo(() => inferMetrics(filingPayload, 16), [filingPayload]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Reports"
        subtitle="Overview, advanced/core/operational reports, and filing drilldowns."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange
          onRefresh={() => void load()}
          refreshing={overview.state.loading}
        />
      </Header>

      <Section title="Report Suites" subtitle="Choose report family">
        <TabStrip
          tabs={[
            { key: "overview", label: "Overview", count: periods.length },
            { key: "compliance-list", label: "Compliance List", count: complianceStatusRows.length },
            { key: "advanced", label: "Advanced", count: reportDatasets.length },
            { key: "core", label: "Core", count: reportDatasets.length },
            { key: "operational", label: "Operational", count: reportDatasets.length },
            { key: "filing", label: "Filing", count: filingDatasets.length },
          ]}
          activeKey={view}
          onChange={(key) => setView(key as "overview" | "advanced" | "core" | "operational" | "filing" | "compliance-list")}
        />
      </Section>

      {view === "overview" ? (
        <div className="space-y-4">
          {overview.state.error ? <ErrorMessage message={overview.state.error} /> : null}
          <Section title="Report Metrics" subtitle="Combined totals from reconciliation and compliance reports">
            <MetricGrid metrics={metrics} />
          </Section>
          <Section title="Period Totals" subtitle="From `/reports/reconciliation-summary/:clientId`">
            <DataTable
              rows={periods}
              emptyMessage={overview.state.loading ? "Loading period totals..." : "No period totals found."}
            />
          </Section>
          <Section title="Pending Actions" subtitle="From `/reports/compliance/:clientId`">
            <DataTable
              rows={pendingActions}
              emptyMessage={overview.state.loading ? "Loading pending actions..." : "No pending actions."}
            />
          </Section>
          <Section title="Compliance Controls" subtitle="Policy controls and pending workflow counts">
            <MetricGrid metrics={controlMetrics} />
          </Section>
          <Section title="Data Quality" subtitle="Validation issues and duplicate detection">
            <MetricGrid metrics={qualityMetrics} />
            <div className="mt-3">
              <DataTable
                rows={qualityDuplicates}
                emptyMessage={overview.state.loading ? "Loading duplicate groups..." : "No duplicate groups found."}
              />
            </div>
          </Section>
          <Section title="Compliance Overrides" subtitle="Submit and approve period-level status overrides">
            <MessageBanner message={overrideError} type="error" />
            <MessageBanner message={overrideMessage} type="success" />
            <div className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Return Period">
                  <select
                    value={overrideReturnPeriod}
                    onChange={(event) => setOverrideReturnPeriod(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                  >
                    <option value="">Select</option>
                    {filters.returnPeriodOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Module">
                  <select
                    value={overrideModuleKey}
                    onChange={(event) => setOverrideModuleKey(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                  >
                    <option value="gstr1">GSTR-1</option>
                    <option value="gstr2b">GSTR-2B</option>
                    <option value="ims">IMS</option>
                    <option value="gstr3b">GSTR-3B</option>
                    <option value="books">Books</option>
                  </select>
                </Field>
                <Field label="Override Status">
                  <input
                    type="text"
                    value={overrideStatusText}
                    onChange={(event) => setOverrideStatusText(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                  />
                </Field>
              </div>
              <textarea
                value={overrideReason}
                onChange={(event) => setOverrideReason(event.target.value)}
                placeholder="Reason for override (mandatory)"
                className="w-full min-h-[84px] rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => void submitComplianceOverride()}
                  disabled={overrideBusy}
                  className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
                >
                  {overrideBusy ? "Submitting..." : "Submit Override"}
                </button>
              </div>
              <textarea
                value={overrideReviewerNotes}
                onChange={(event) => setOverrideReviewerNotes(event.target.value)}
                placeholder="Optional reviewer notes for approve/reject"
                className="w-full min-h-[64px] rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-800"
              />
              <DataTable
                rows={overrideRows}
                emptyMessage={overview.state.loading ? "Loading overrides..." : "No overrides found."}
              />
              {overrideRows.length ? (
                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <div className="overflow-auto">
                    <table className="min-w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 text-left font-semibold">Request</th>
                          <th className="px-3 py-2 text-left font-semibold">Period</th>
                          <th className="px-3 py-2 text-left font-semibold">Module</th>
                          <th className="px-3 py-2 text-left font-semibold">Status</th>
                          <th className="px-3 py-2 text-left font-semibold">Approval</th>
                          <th className="px-3 py-2 text-left font-semibold">Reason</th>
                          <th className="px-3 py-2 text-left font-semibold">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {overrideRows.slice(0, 200).map((row, index) => {
                          const overrideId = toInteger(row.id) ?? -1;
                          const approvalStatus = toText(row.approval_status ?? null, "").toUpperCase();
                          const pending = approvalStatus === "PENDING";
                          return (
                            <tr key={`${overrideId}-${index}`} className="border-t border-slate-100">
                              <td className="px-3 py-2 text-slate-700">#{overrideId > 0 ? overrideId : "-"}</td>
                              <td className="px-3 py-2 text-slate-700">{formatPeriodLabel(row.return_period ?? null)}</td>
                              <td className="px-3 py-2 text-slate-700">{toText(row.module_key ?? null, "-")}</td>
                              <td className="px-3 py-2 text-slate-700">{toText(row.override_status ?? null, "-")}</td>
                              <td className="px-3 py-2 text-slate-700">{toText(row.approval_status ?? null, "-")}</td>
                              <td className="px-3 py-2 text-slate-700 max-w-[300px]" title={toText(row.reason ?? null, "")}>
                                {toText(row.reason ?? null, "-")}
                              </td>
                              <td className="px-3 py-2">
                                <div className="flex items-center gap-2">
                                  <button
                                    onClick={() => void decideOverride(overrideId, "APPROVE")}
                                    disabled={!pending || overrideDecisionBusyId === overrideId}
                                    className="h-7 px-2 rounded border border-emerald-200 text-[11px] text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                                  >
                                    {overrideDecisionBusyId === overrideId ? "Working..." : "Approve"}
                                  </button>
                                  <button
                                    onClick={() => void decideOverride(overrideId, "REJECT")}
                                    disabled={!pending || overrideDecisionBusyId === overrideId}
                                    className="h-7 px-2 rounded border border-red-200 text-[11px] text-red-700 hover:bg-red-50 disabled:opacity-50"
                                  >
                                    {overrideDecisionBusyId === overrideId ? "Working..." : "Reject"}
                                  </button>
                                  <button
                                    onClick={() => void deleteOverride(overrideId)}
                                    disabled={overrideId <= 0 || overrideDecisionBusyId === overrideId}
                                    className="h-7 px-2 rounded border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                                  >
                                    {overrideDecisionBusyId === overrideId ? "Working..." : "Remove"}
                                  </button>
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
          </Section>
          <Section title="Recent Audit Events" subtitle="Unified GST activity stream">
            <DataTable
              rows={auditRows}
              emptyMessage={overview.state.loading ? "Loading audit events..." : "No audit events found."}
            />
          </Section>
        </div>
      ) : null}

      {view === "compliance-list" ? (
        <div className="space-y-4">
          {overview.state.error ? <ErrorMessage message={overview.state.error} /> : null}
          <Section
            title="Compliance Filing List"
            subtitle="Filed status, ARN references, due dates, and filed dates by return period"
          >
            <DataTable
              rows={complianceStatusRows}
              emptyMessage={overview.state.loading ? "Loading compliance filing list..." : "No compliance filing rows found."}
            />
          </Section>
        </div>
      ) : null}

      {view === "advanced" || view === "core" || view === "operational" ? (
        <div className="space-y-4">
          {explorer.state.error ? <ErrorMessage message={explorer.state.error} /> : null}
          <MessageBanner message={reportMessage} type="success" />
          <Section title="Explorer" subtitle="Select group and report endpoint">
            <div className="flex flex-wrap items-end gap-2">
              {view === "advanced" ? (
                <Field label="Group">
                  <select
                    value={advancedGroup}
                    onChange={(event) => setAdvancedGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="outward">Outward</option>
                    <option value="gstr3b">GSTR-3B Control</option>
                    <option value="inward">Inward</option>
                    <option value="itc-control">ITC Control</option>
                    <option value="audit">Audit</option>
                  </select>
                </Field>
              ) : null}
              {view === "core" ? (
                <Field label="Group">
                  <select
                    value={coreGroup}
                    onChange={(event) => setCoreGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="gstr1-books">GSTR1 vs Books</option>
                    <option value="gstr3b-gstr1">GSTR3B vs GSTR1</option>
                    <option value="gstr2b-books">GSTR2B vs Books</option>
                    <option value="gstr3b-gstr2b">GSTR3B vs GSTR2B</option>
                    <option value="books-gstr3b">Books vs GSTR3B</option>
                  </select>
                </Field>
              ) : null}
              {view === "operational" ? (
                <Field label="Group">
                  <select
                    value={operationalGroup}
                    onChange={(event) => setOperationalGroup(event.target.value)}
                    className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                  >
                    <option value="action-lists">Action Lists</option>
                    <option value="dashboard">Dashboard</option>
                  </select>
                </Field>
              ) : null}
              <Field label="Report">
                <select
                  value={selectedReportKey}
                  onChange={(event) => setSelectedReportKey(event.target.value)}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[280px]"
                >
                  {(view === "advanced" ? currentAdvancedReports : view === "core" ? currentCoreReports : currentOperationalReports).map(
                    (item) => (
                      <option key={item.key} value={item.key}>
                        {item.label}
                      </option>
                    )
                  )}
                </select>
              </Field>
              <button
                onClick={() => void runSelectedReport()}
                disabled={explorer.state.loading}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {explorer.state.loading ? "Loading..." : "Load Report"}
              </button>
            </div>
          </Section>
          <Section title="Metrics" subtitle="Inferred metrics from response payload">
            <MetricGrid metrics={reportMetrics} />
          </Section>
          <Section title="Datasets" subtitle="Rows extracted from endpoint response">
            {reportDatasets.length ? (
              <div className="space-y-3">
                <TabStrip
                  tabs={reportDatasets.map((dataset) => ({
                    key: dataset.key,
                    label: dataset.label,
                    count: dataset.rows.length,
                  }))}
                  activeKey={activeReportDataset}
                  onChange={setActiveReportDataset}
                />
                <DataTable
                  rows={selectedReportRows}
                  emptyMessage={explorer.state.loading ? "Loading dataset..." : "No rows available for selected dataset."}
                />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Load a report to view datasets.</p>
            )}
          </Section>
        </div>
      ) : null}

      {view === "filing" ? (
        <div className="space-y-4">
          <MessageBanner message={filingError} type="error" />
          <MessageBanner message={filingMessage} type="success" />
          <Section title="Filing Views" subtitle="GSTR-1 filing and GSTR-3B filing screens">
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Filing Type">
                <select
                  value={filingType}
                  onChange={(event) => setFilingType(event.target.value as "gstr1" | "gstr3b")}
                  className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
                >
                  <option value="gstr1">GSTR-1 Filing</option>
                  <option value="gstr3b">GSTR-3B Filing</option>
                </select>
              </Field>
              <button
                onClick={() => void loadFiling()}
                disabled={filingBusy}
                className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
              >
                {filingBusy ? "Loading..." : "Load Filing"}
              </button>
            </div>
          </Section>
          <Section title="Filing Metrics" subtitle="Inferred from filing payload">
            <MetricGrid metrics={filingMetrics} />
          </Section>
          <Section title="Filing Datasets" subtitle="Schedules/tables extracted from response">
            {filingDatasets.length ? (
              <div className="space-y-3">
                <TabStrip
                  tabs={filingDatasets.map((dataset) => ({
                    key: dataset.key,
                    label: dataset.label,
                    count: dataset.rows.length,
                  }))}
                  activeKey={activeFilingDataset}
                  onChange={setActiveFilingDataset}
                />
                <DataTable
                  rows={selectedFilingRows}
                  emptyMessage={filingBusy ? "Loading..." : "No filing rows available for selected dataset."}
                />
              </div>
            ) : (
              <p className="text-sm text-slate-500">Load filing data to inspect schedules/tables.</p>
            )}
          </Section>
          <Section title="Drilldown" subtitle="Filing drilldown endpoints">
            <div className="space-y-3">
              {filingType === "gstr1" ? (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Schedule">
                    <select
                      value={drillSchedule}
                      onChange={(event) => setDrillSchedule(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    >
                      <option value="b2b">B2B</option>
                      <option value="b2cLarge">B2C Large</option>
                      <option value="b2cSmall">B2C Small</option>
                      <option value="cdnr">CDNR</option>
                      <option value="cdnur">CDNUR</option>
                      <option value="exports">Exports</option>
                      <option value="nilRated">Nil Rated</option>
                      <option value="hsn">HSN</option>
                    </select>
                  </Field>
                  <Field label="GSTIN (optional)">
                    <input
                      type="text"
                      value={drillGstin}
                      onChange={(event) => setDrillGstin(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    />
                  </Field>
                  <Field label="HSN (optional)">
                    <input
                      type="text"
                      value={drillHsn}
                      onChange={(event) => setDrillHsn(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[140px]"
                    />
                  </Field>
                  <Field label="Rate (optional)">
                    <input
                      type="text"
                      value={drillRate}
                      onChange={(event) => setDrillRate(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[120px]"
                    />
                  </Field>
                </div>
              ) : (
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="Table">
                    <select
                      value={drillTable}
                      onChange={(event) => setDrillTable(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[160px]"
                    >
                      <option value="3.1">Table 3.1</option>
                      <option value="3.2">Table 3.2</option>
                      <option value="4">Table 4</option>
                    </select>
                  </Field>
                  <Field label="Section (optional)">
                    <input
                      type="text"
                      value={drillSection}
                      onChange={(event) => setDrillSection(event.target.value)}
                      className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[180px]"
                    />
                  </Field>
                </div>
              )}
              <button
                onClick={() => void loadFilingDrilldown()}
                disabled={filingBusy}
                className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                {filingBusy ? "Loading Drilldown..." : "Load Drilldown"}
              </button>
              <DataTable rows={filingDrillRows} emptyMessage={filingBusy ? "Loading drilldown..." : "No drilldown rows loaded."} />
            </div>
          </Section>
        </div>
      ) : null}
    </div>
  );
}

export function GstTaggingPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const [module, setModule] = useState<GstTaggingModuleKey>("gstr1");
  const [taggingView, setTaggingView] = useState<"tagged-matched" | "tagged-mismatch" | "untagged">("tagged-matched");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [message, setMessage] = useState("");
  const [summaries, setSummaries] = useState<SummaryByModule>({
    gstr1: null,
    einvoice: null,
    gstr2b: null,
  });
  const [untaggedByModule, setUntaggedByModule] = useState<Record<GstTaggingModuleKey, { source: TableRow[]; books: TableRow[] }>>({
    gstr1: { source: [], books: [] },
    gstr2b: { source: [], books: [] },
    einvoice: { source: [], books: [] },
  });
  const [taggedBucketsByModule, setTaggedBucketsByModule] = useState<Record<GstTaggingModuleKey, { matched: TableRow[]; mismatched: TableRow[] }>>({
    gstr1: { matched: [], mismatched: [] },
    gstr2b: { matched: [], mismatched: [] },
    einvoice: { matched: [], mismatched: [] },
  });
  const [selectionByModule, setSelectionByModule] = useState<Record<GstTaggingModuleKey, TaggingSelectionState>>({
    gstr1: { sourceIds: [], booksIds: [] },
    gstr2b: { sourceIds: [], booksIds: [] },
    einvoice: { sourceIds: [], booksIds: [] },
  });
  const [sourcePagingByModule, setSourcePagingByModule] = useState<Record<GstTaggingModuleKey, TaggingPagingState>>({
    gstr1: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
    gstr2b: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
    einvoice: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
  });
  const [booksPagingByModule, setBooksPagingByModule] = useState<Record<GstTaggingModuleKey, TaggingPagingState>>({
    gstr1: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
    gstr2b: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
    einvoice: { page: 1, pageSize: DEFAULT_GST_PAGE_SIZE },
  });

  const moduleConfig = useMemo(() => {
    if (module === "gstr1") {
      return {
        label: "GSTR-1 to Books Sales",
        sourceLabel: "GSTR-1",
        booksLabel: "Books Sales",
        sourcePrefix: "gstr1" as const,
        manualEndpoint: "/compliance/gst/tagging/gstr1-books/manual",
        autoTagEndpoint: "/compliance/gst/tagging/gstr1-books/auto-tag",
        restoreEndpoint: "/compliance/gst/tagging/gstr1-books/restore-tags",
        sourcePayloadKey: "gstr1Id" as const,
        booksPayloadKey: "booksSalesId" as const,
      };
    }
    if (module === "gstr2b") {
      return {
        label: "GSTR-2B to Books Purchases",
        sourceLabel: "GSTR-2B",
        booksLabel: "Books Purchases",
        sourcePrefix: "gstr2b" as const,
        manualEndpoint: "/compliance/gst/tagging/gstr2b-purchases/manual",
        autoTagEndpoint: "/compliance/gst/tagging/gstr2b-purchases/auto-tag",
        restoreEndpoint: "/compliance/gst/tagging/gstr2b-purchases/restore-tags",
        sourcePayloadKey: "gstr2bId" as const,
        booksPayloadKey: "booksPurchasesId" as const,
      };
    }
    return {
      label: "E-Invoice to Books Sales",
      sourceLabel: "E-Invoice",
      booksLabel: "Books Sales",
      sourcePrefix: "einvoice" as const,
      manualEndpoint: "/compliance/gst/tagging/einvoice-books/manual",
      autoTagEndpoint: "/compliance/gst/tagging/einvoice-books/auto-tag",
      restoreEndpoint: "",
      sourcePayloadKey: "einvoiceId" as const,
      booksPayloadKey: "booksSalesId" as const,
    };
  }, [module]);

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const clientId = context.clientId;
    const fy = Number(filters.financialYearId);
    setLoading(true);
    setErrorMessage("");
    try {
      const sharedPeriodParams = buildParams(filters, { withPeriod: true, withRange: true });

      const [g1Summary, g2Summary, eSummary] = await Promise.all([
        api.get(`/compliance/gst/tagging/gstr1-books/summary/${clientId}`, { params: sharedPeriodParams }),
        api.get(`/compliance/gst/tagging/gstr2b-purchases/summary/${clientId}`, { params: sharedPeriodParams }),
        api.get(`/compliance/gst/tagging/einvoice-books/summary/${clientId}`, { params: sharedPeriodParams }),
      ]);

      const [g1UntaggedSource, g1UntaggedBooks, g2UntaggedSource, g2UntaggedBooks, eUntaggedSource, eUntaggedBooks] =
        await Promise.all([
          api.get(`/compliance/gst/tagging/gstr1-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "gstr1" },
          }),
          api.get(`/compliance/gst/tagging/gstr1-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "books" },
          }),
          api.get(`/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "gstr2b" },
          }),
          api.get(`/compliance/gst/tagging/gstr2b-purchases/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "books" },
          }),
          api.get(`/compliance/gst/tagging/einvoice-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "einvoice" },
          }),
          api.get(`/compliance/gst/tagging/einvoice-books/untagged/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy, source: "books" },
          }),
        ]);

      const gstr1UntaggedSourceRows = toTableRows(getAtPath(extractData(g1UntaggedSource.data), ["records"]));
      const gstr1UntaggedBooksRows = toTableRows(getAtPath(extractData(g1UntaggedBooks.data), ["records"]));
      const gstr2bUntaggedSourceRows = toTableRows(getAtPath(extractData(g2UntaggedSource.data), ["records"]));
      const gstr2bUntaggedBooksRows = toTableRows(getAtPath(extractData(g2UntaggedBooks.data), ["records"]));
      const einvoiceUntaggedSourceRows = toTableRows(getAtPath(extractData(eUntaggedSource.data), ["records"]));
      const einvoiceUntaggedBooksRows = toTableRows(getAtPath(extractData(eUntaggedBooks.data), ["records"]));

      const moduleDefs: Array<{
        key: GstTaggingModuleKey;
        sourcePrefix: "gstr1" | "gstr2b" | "einvoice";
        reconciliationEndpoint: string;
      }> = [
        {
          key: "gstr1",
          sourcePrefix: "gstr1",
          reconciliationEndpoint: "/compliance/gst/reconciliation/sales",
        },
        {
          key: "gstr2b",
          sourcePrefix: "gstr2b",
          reconciliationEndpoint: "/compliance/gst/reconciliation/purchases",
        },
        {
          key: "einvoice",
          sourcePrefix: "einvoice",
          reconciliationEndpoint: "/compliance/gst/reconciliation/einvoice",
        },
      ];

      const taggedByModuleEntries = await Promise.all(
        moduleDefs.map(async (def) => {
          const recoRes = await api.get(`${def.reconciliationEndpoint}/${clientId}`, {
            params: { ...sharedPeriodParams, financialYearId: fy },
          });
          const recoData = extractData(recoRes.data);
          const matchedPairs = toRecordArray(getAtPath(recoData, ["matched"]));
          const mismatchedPairs = toRecordArray(getAtPath(recoData, ["mismatched"]));
          const taggedPairs = [...matchedPairs, ...mismatchedPairs];
          return [
            def.key,
            {
              ids: collectTaggedPairIds(taggedPairs, def.sourcePrefix),
              signatures: collectTaggedSignaturesFromPairs(taggedPairs, def.sourcePrefix),
              buckets: {
                matched: matchedPairs.map((row) =>
                  toReconciliationComparisonRow({
                    status: "Tagged & Matched",
                    gstRecord: row[def.sourcePrefix],
                    booksRecord: row.books,
                    tagType: row.tag_type || "exact",
                    differences: row.differences,
                    booksCount: row.books_count,
                  })
                ),
                mismatched: mismatchedPairs.map((row) =>
                  toReconciliationComparisonRow({
                    status: "Tagged but Mismatch",
                    gstRecord: row[def.sourcePrefix],
                    booksRecord: row.books,
                    tagType: row.tag_type || "exact",
                    differences: row.differences,
                    booksCount: row.books_count,
                  })
                ),
              },
            },
          ] as const;
        })
      );

      const taggedByModule = Object.fromEntries(taggedByModuleEntries) as Record<
        GstTaggingModuleKey,
        {
          ids: { sourceIds: Set<number>; booksIds: Set<number> };
          signatures: { sourceSignatures: Set<string>; booksSignatures: Set<string> };
          buckets: { matched: TableRow[]; mismatched: TableRow[] };
        }
      >;

      setSummaries({
        gstr1: isRecord(extractData(g1Summary.data)) ? (extractData(g1Summary.data) as JsonRecord) : null,
        gstr2b: isRecord(extractData(g2Summary.data)) ? (extractData(g2Summary.data) as JsonRecord) : null,
        einvoice: isRecord(extractData(eSummary.data)) ? (extractData(eSummary.data) as JsonRecord) : null,
      });

      setUntaggedByModule({
        gstr1: {
          source: gstr1UntaggedSourceRows.filter((row) => {
            const id = resolveUntaggedId(row);
            if (id !== null && taggedByModule.gstr1.ids.sourceIds.has(id)) return false;
            return !isTaggedSignatureHit(row, taggedByModule.gstr1.signatures.sourceSignatures);
          }),
          books: gstr1UntaggedBooksRows.filter((row) => {
            const id = resolveUntaggedId(row);
            if (id !== null && taggedByModule.gstr1.ids.booksIds.has(id)) return false;
            return !isTaggedSignatureHit(row, taggedByModule.gstr1.signatures.booksSignatures);
          }),
        },
        gstr2b: {
          source: gstr2bUntaggedSourceRows.filter((row) => {
            const id = resolveUntaggedId(row);
            if (id !== null && taggedByModule.gstr2b.ids.sourceIds.has(id)) return false;
            return !isTaggedSignatureHit(row, taggedByModule.gstr2b.signatures.sourceSignatures);
          }),
          books: gstr2bUntaggedBooksRows.filter((row) => {
            const id = resolveUntaggedId(row);
            if (id !== null && taggedByModule.gstr2b.ids.booksIds.has(id)) return false;
            return !isTaggedSignatureHit(row, taggedByModule.gstr2b.signatures.booksSignatures);
          }),
        },
        einvoice: {
          source: einvoiceUntaggedSourceRows.filter((row) => {
            const id = resolveUntaggedId(row);
            if (id !== null && taggedByModule.einvoice.ids.sourceIds.has(id)) return false;
            return !isTaggedSignatureHit(row, taggedByModule.einvoice.signatures.sourceSignatures);
          }),
          books: einvoiceUntaggedBooksRows.filter((row) => {
            const id = resolveUntaggedId(row);
            if (id !== null && taggedByModule.einvoice.ids.booksIds.has(id)) return false;
            return !isTaggedSignatureHit(row, taggedByModule.einvoice.signatures.booksSignatures);
          }),
        },
      });

      setTaggedBucketsByModule({
        gstr1: taggedByModule.gstr1.buckets,
        gstr2b: taggedByModule.gstr2b.buckets,
        einvoice: taggedByModule.einvoice.buckets,
      });
      setSelectionByModule({
        gstr1: { sourceIds: [], booksIds: [] },
        gstr2b: { sourceIds: [], booksIds: [] },
        einvoice: { sourceIds: [], booksIds: [] },
      });
      setSourcePagingByModule((current) => ({
        gstr1: { ...current.gstr1, page: 1 },
        gstr2b: { ...current.gstr2b, page: 1 },
        einvoice: { ...current.einvoice, page: 1 },
      }));
      setBooksPagingByModule((current) => ({
        gstr1: { ...current.gstr1, page: 1 },
        gstr2b: { ...current.gstr2b, page: 1 },
        einvoice: { ...current.einvoice, page: 1 },
      }));
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to load tagging data."));
    } finally {
      setLoading(false);
    }
  }, [context?.clientId, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const runAutoTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    try {
      setErrorMessage("");
      setMessage("");
      await api.post(`${moduleConfig.autoTagEndpoint}/${context.clientId}`, {
        financialYearId: Number(filters.financialYearId),
        ...buildPeriodPayload(filters),
      });
      setMessage(`Auto-tag completed for ${moduleConfig.sourceLabel}.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Auto-tag failed."));
    }
  };

  const restoreTags = async () => {
    if (!context?.clientId || !filters.financialYearId || !moduleConfig.restoreEndpoint) return;
    try {
      setErrorMessage("");
      setMessage("");
      const response = await api.post(`${moduleConfig.restoreEndpoint}/${context.clientId}`, {
        financialYearId: Number(filters.financialYearId),
      });
      const restored = toInteger(getAtPath(extractData(response.data), ["restoredTags"])) ?? 0;
      setMessage(`Restored ${restored} ${moduleConfig.sourceLabel} tags.`);
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Restore tags failed."));
    }
  };

  const manualTag = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    const selected = selectionByModule[module];
    const sourceIds = Array.from(new Set<number>(selected.sourceIds));
    const booksIds = Array.from(new Set<number>(selected.booksIds));
    if (sourceIds.length === 0 || booksIds.length === 0) {
      setErrorMessage("Select at least one row from both source and books before tagging.");
      return;
    }

    const totalLinks = sourceIds.length * booksIds.length;
    if (
      totalLinks > 200 &&
      !window.confirm(
        `This will create ${formatMetricNumber(totalLinks)} tags (${sourceIds.length} x ${booksIds.length}). Continue?`
      )
    ) {
      return;
    }

    try {
      setErrorMessage("");
      setMessage("");
      const links: Array<{ sourceId: number; booksId: number }> = [];
      sourceIds.forEach((sourceId) => {
        booksIds.forEach((booksId) => links.push({ sourceId, booksId }));
      });

      let created = 0;
      let failed = 0;
      const batchSize = 15;
      for (let index = 0; index < links.length; index += batchSize) {
        const chunk = links.slice(index, index + batchSize);
        const settled = await Promise.allSettled(
          chunk.map((link) =>
            api.post(moduleConfig.manualEndpoint, {
              clientId: context.clientId,
              financialYearId: Number(filters.financialYearId),
              [moduleConfig.sourcePayloadKey]: link.sourceId,
              [moduleConfig.booksPayloadKey]: link.booksId,
            })
          )
        );
        settled.forEach((result) => {
          if (result.status === "fulfilled") created += 1;
          else failed += 1;
        });
      }

      if (created === 0) {
        setErrorMessage("No tags were created. Selected pairs may already be tagged or invalid.");
        return;
      }

      setMessage(
        failed > 0
          ? `Created ${formatMetricNumber(created)} tag link(s). ${formatMetricNumber(failed)} failed (duplicate/invalid).`
          : `Created ${formatMetricNumber(created)} tag link(s).`
      );
      setSelectionByModule((current) => ({
        ...current,
        [module]: { sourceIds: [], booksIds: [] },
      }));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Manual tag failed."));
    }
  };

  const moduleMetrics = {
    gstr1: useMemo(() => inferMetrics(summaries.gstr1, 12), [summaries.gstr1]),
    gstr2b: useMemo(() => inferMetrics(summaries.gstr2b, 12), [summaries.gstr2b]),
    einvoice: useMemo(() => inferMetrics(summaries.einvoice, 12), [summaries.einvoice]),
  };

  const currentTaggedMatched = taggedBucketsByModule[module].matched;
  const currentTaggedMismatch = taggedBucketsByModule[module].mismatched;
  const currentUntagged = untaggedByModule[module];
  const currentSourceHasRows = currentUntagged.source.length > 0;
  const currentBooksHasRows = currentUntagged.books.length > 0;
  const currentSelection = selectionByModule[module];
  const sourcePaging = sourcePagingByModule[module];
  const booksPaging = booksPagingByModule[module];

  const sourceTotalPages = totalPagesFor(currentUntagged.source.length, sourcePaging.pageSize);
  const safeSourcePage = Math.min(sourcePaging.page, sourceTotalPages);
  useEffect(() => {
    if (safeSourcePage === sourcePaging.page) return;
    setSourcePagingByModule((current) => ({
      ...current,
      [module]: { ...current[module], page: safeSourcePage },
    }));
  }, [module, safeSourcePage, sourcePaging.page]);
  const visibleSourceRows = useMemo(() => {
    const start = (safeSourcePage - 1) * sourcePaging.pageSize;
    return currentUntagged.source.slice(start, start + sourcePaging.pageSize);
  }, [currentUntagged.source, safeSourcePage, sourcePaging.pageSize]);

  const booksTotalPages = totalPagesFor(currentUntagged.books.length, booksPaging.pageSize);
  const safeBooksPage = Math.min(booksPaging.page, booksTotalPages);
  useEffect(() => {
    if (safeBooksPage === booksPaging.page) return;
    setBooksPagingByModule((current) => ({
      ...current,
      [module]: { ...current[module], page: safeBooksPage },
    }));
  }, [booksPaging.page, module, safeBooksPage]);
  const visibleBooksRows = useMemo(() => {
    const start = (safeBooksPage - 1) * booksPaging.pageSize;
    return currentUntagged.books.slice(start, start + booksPaging.pageSize);
  }, [booksPaging.pageSize, currentUntagged.books, safeBooksPage]);

  const sourcePageIds = useMemo(
    () => visibleSourceRows.map((row) => resolveUntaggedId(row)).filter((id): id is number => id !== null),
    [visibleSourceRows]
  );
  const booksPageIds = useMemo(
    () => visibleBooksRows.map((row) => resolveUntaggedId(row)).filter((id): id is number => id !== null),
    [visibleBooksRows]
  );
  const allSourcePageSelected =
    sourcePageIds.length > 0 && sourcePageIds.every((id) => currentSelection.sourceIds.includes(id));
  const allBooksPageSelected =
    booksPageIds.length > 0 && booksPageIds.every((id) => currentSelection.booksIds.includes(id));

  const clearCurrentSelection = () => {
    setSelectionByModule((current) => ({
      ...current,
      [module]: { sourceIds: [], booksIds: [] },
    }));
  };

  const toggleSourceSelection = (id: number) => {
    setSelectionByModule((current) => ({
      ...current,
      [module]: {
        ...current[module],
        sourceIds: current[module].sourceIds.includes(id)
          ? current[module].sourceIds.filter((existingId) => existingId !== id)
          : [...current[module].sourceIds, id],
      },
    }));
  };

  const toggleBooksSelection = (id: number) => {
    setSelectionByModule((current) => ({
      ...current,
      [module]: {
        ...current[module],
        booksIds: current[module].booksIds.includes(id)
          ? current[module].booksIds.filter((existingId) => existingId !== id)
          : [...current[module].booksIds, id],
      },
    }));
  };

  const toggleSourcePageSelection = () => {
    if (sourcePageIds.length === 0) return;
    setSelectionByModule((current) => {
      const currentIds = current[module].sourceIds;
      const nextIds = sourcePageIds.every((id) => currentIds.includes(id))
        ? currentIds.filter((id) => !sourcePageIds.includes(id))
        : Array.from(new Set([...currentIds, ...sourcePageIds]));
      return {
        ...current,
        [module]: {
          ...current[module],
          sourceIds: nextIds,
        },
      };
    });
  };

  const toggleBooksPageSelection = () => {
    if (booksPageIds.length === 0) return;
    setSelectionByModule((current) => {
      const currentIds = current[module].booksIds;
      const nextIds = booksPageIds.every((id) => currentIds.includes(id))
        ? currentIds.filter((id) => !booksPageIds.includes(id))
        : Array.from(new Set([...currentIds, ...booksPageIds]));
      return {
        ...current,
        [module]: {
          ...current[module],
          booksIds: nextIds,
        },
      };
    });
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Tagging"
        subtitle="Tagging redesigned with focused matched/mismatch/untagged flows."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange={false}
          onRefresh={() => void load()}
          refreshing={loading}
        />
      </Header>

      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Modules" subtitle="Choose reconciliation pair for tagging">
        <TabStrip
          tabs={[
            {
              key: "gstr1",
              label: "GSTR-1 to Books",
              count: taggedBucketsByModule.gstr1.matched.length + taggedBucketsByModule.gstr1.mismatched.length,
            },
            {
              key: "gstr2b",
              label: "GSTR-2B to Purchases",
              count: taggedBucketsByModule.gstr2b.matched.length + taggedBucketsByModule.gstr2b.mismatched.length,
            },
            {
              key: "einvoice",
              label: "E-Invoice to Books",
              count: taggedBucketsByModule.einvoice.matched.length + taggedBucketsByModule.einvoice.mismatched.length,
            },
          ]}
          activeKey={module}
          onChange={(key) => {
            setModule(key as GstTaggingModuleKey);
            setTaggingView("tagged-matched");
          }}
        />
      </Section>

      <Section
        title={moduleConfig.label}
        subtitle="Auto-tagging and summary for selected module"
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void runAutoTag()}
              className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
            >
              Auto Tag
            </button>
            {moduleConfig.restoreEndpoint ? (
              <button
                onClick={() => void restoreTags()}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
              >
                Restore Tags
              </button>
            ) : null}
          </div>
        }
      >
        <MetricGrid metrics={moduleMetrics[module]} />
      </Section>

      <Section title="Tagging Views" subtitle="Tagged and untagged workflow">
        <TabStrip
          tabs={[
            { key: "tagged-matched", label: "Tagged & Matched", count: currentTaggedMatched.length },
            { key: "tagged-mismatch", label: "Tagged but Mismatch", count: currentTaggedMismatch.length },
            { key: "untagged", label: "Untagged", count: currentUntagged.source.length + currentUntagged.books.length },
          ]}
          activeKey={taggingView}
          onChange={(key) => setTaggingView(key as "tagged-matched" | "tagged-mismatch" | "untagged")}
        />
      </Section>

      {taggingView === "tagged-matched" ? (
        <Section title="Tagged & Matched" subtitle="Tagged records with matching tax values">
          <DataTable
            rows={currentTaggedMatched}
            emptyMessage={loading ? "Loading tagged matched rows..." : "No tagged matched rows found."}
            maxColumns={30}
            rowClassName={gstCreditNoteRowClassName}
            cellClassName={gstCreditNoteCellClassName}
          />
        </Section>
      ) : null}

      {taggingView === "tagged-mismatch" ? (
        <Section title="Tagged but Mismatch" subtitle="Tagged records with value mismatch">
          <DataTable
            rows={currentTaggedMismatch}
            emptyMessage={loading ? "Loading tagged mismatched rows..." : "No tagged mismatched rows found."}
            maxColumns={30}
            rowClassName={gstCreditNoteRowClassName}
            cellClassName={gstCreditNoteCellClassName}
          />
        </Section>
      ) : null}

      {taggingView === "untagged" ? (
        <div className="space-y-4">
          <Section
            title="Manual Tagging"
            subtitle="Select source and books transactions, then create tags for each selected combination"
          >
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-primary-200 bg-primary-50 px-2 py-1 text-primary-700">
                {moduleConfig.sourceLabel}: {formatMetricNumber(currentSelection.sourceIds.length)} selected
              </span>
              <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2 py-1 text-emerald-700">
                {moduleConfig.booksLabel}: {formatMetricNumber(currentSelection.booksIds.length)} selected
              </span>
              <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-1 text-slate-700">
                Links: {formatMetricNumber(currentSelection.sourceIds.length * currentSelection.booksIds.length)}
              </span>
            </div>
            <div className="pt-3 flex flex-wrap items-center gap-2">
              <button
                onClick={clearCurrentSelection}
                disabled={currentSelection.sourceIds.length === 0 && currentSelection.booksIds.length === 0}
                className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Clear Selection
              </button>
              <button
                onClick={() => void manualTag()}
                disabled={currentSelection.sourceIds.length === 0 || currentSelection.booksIds.length === 0}
                className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700"
              >
                Create Manual Tag
              </button>
            </div>
          </Section>

          <div className="flex flex-col lg:flex-row gap-4">
            <div
              className={`w-full min-w-0 ${
                currentSourceHasRows && currentBooksHasRows
                  ? "lg:flex-1"
                  : currentSourceHasRows
                  ? "lg:flex-[2]"
                  : "lg:flex-1"
              }`}
            >
              <Section title={`${moduleConfig.sourceLabel} Untagged`} subtitle="Select source-side rows to tag">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Total rows: {formatMetricNumber(currentUntagged.source.length)}</span>
                  <button
                    onClick={toggleSourcePageSelection}
                    disabled={sourcePageIds.length === 0}
                    className="h-7 px-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {allSourcePageSelected ? "Unselect Page" : "Select Page"}
                  </button>
                </div>
                {visibleSourceRows.length > 0 ? (
                  <div className="border border-slate-200 rounded-lg overflow-auto max-h-[52vh]">
                    <table className="min-w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
                        <tr>
                          <th className="px-2 py-2 text-left w-8">#</th>
                          <th className="px-3 py-2 text-left font-semibold">Invoice</th>
                          <th className="px-3 py-2 text-left font-semibold">Date</th>
                          <th className="px-3 py-2 text-left font-semibold">Period</th>
                          <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                          <th className="px-3 py-2 text-left font-semibold">Party</th>
                          <th className="px-3 py-2 text-left font-semibold">Place of Supply</th>
                          <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                          <th className="px-3 py-2 text-right font-semibold">IGST</th>
                          <th className="px-3 py-2 text-right font-semibold">CGST</th>
                          <th className="px-3 py-2 text-right font-semibold">SGST</th>
                          <th className="px-3 py-2 text-right font-semibold">CESS</th>
                          <th className="px-3 py-2 text-right font-semibold">Tax</th>
                          <th className="px-3 py-2 text-right font-semibold">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleSourceRows.map((row, index) => {
                          const rowId = resolveUntaggedId(row);
                          const selected = rowId !== null && currentSelection.sourceIds.includes(rowId);
                          return (
                            <tr
                              key={`${rowId ?? `source-${index}`}`}
                              onClick={() => {
                                if (rowId !== null) toggleSourceSelection(rowId);
                              }}
                              className={`border-t border-slate-100 ${rowId !== null ? "cursor-pointer" : ""} ${
                                selected ? "bg-primary-50" : ""
                              }`}
                            >
                              <td className="px-2 py-2 align-top">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  disabled={rowId === null}
                                  onClick={(event) => event.stopPropagation()}
                                  onChange={() => {
                                    if (rowId !== null) toggleSourceSelection(rowId);
                                  }}
                                  className="h-3.5 w-3.5 rounded border-slate-300"
                                />
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedInvoice(row)}>
                                {resolveUntaggedInvoice(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedDate(row)}</td>
                              <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedPeriod(row)}</td>
                              <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedGstin(row)}>
                                {resolveUntaggedGstin(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedParty(row)}>
                                {resolveUntaggedParty(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedPlaceOfSupply(row)}>
                                {resolveUntaggedPlaceOfSupply(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedTaxable(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedIgst(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedCgst(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedSgst(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedCess(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedTax(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedTotalValue(row))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">
                    {loading ? "Loading source untagged rows..." : "No source untagged rows found."}
                  </p>
                )}
                <TablePagination
                  page={safeSourcePage}
                  pageSize={sourcePaging.pageSize}
                  totalRows={currentUntagged.source.length}
                  hideWhenSinglePage
                  onPageChange={(nextPage) =>
                    setSourcePagingByModule((current) => ({ ...current, [module]: { ...current[module], page: nextPage } }))
                  }
                  onPageSizeChange={(nextPageSize) =>
                    setSourcePagingByModule((current) => ({
                      ...current,
                      [module]: { page: 1, pageSize: nextPageSize },
                    }))
                  }
                />
              </div>
            </Section>
            </div>

            <div
              className={`w-full min-w-0 ${
                currentSourceHasRows && currentBooksHasRows
                  ? "lg:flex-1"
                  : currentBooksHasRows
                  ? "lg:flex-[2]"
                  : "lg:flex-1"
              }`}
            >
              <Section title={`${moduleConfig.booksLabel} Untagged`} subtitle="Select books-side rows to tag">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>Total rows: {formatMetricNumber(currentUntagged.books.length)}</span>
                  <button
                    onClick={toggleBooksPageSelection}
                    disabled={booksPageIds.length === 0}
                    className="h-7 px-2 rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    {allBooksPageSelected ? "Unselect Page" : "Select Page"}
                  </button>
                </div>
                {visibleBooksRows.length > 0 ? (
                  <div className="border border-slate-200 rounded-lg overflow-auto max-h-[52vh]">
                    <table className="min-w-full text-xs whitespace-nowrap">
                      <thead className="bg-slate-50 text-slate-600 sticky top-0 z-10">
                        <tr>
                          <th className="px-2 py-2 text-left w-8">#</th>
                          <th className="px-3 py-2 text-left font-semibold">Invoice</th>
                          <th className="px-3 py-2 text-left font-semibold">Date</th>
                          <th className="px-3 py-2 text-left font-semibold">Period</th>
                          <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                          <th className="px-3 py-2 text-left font-semibold">Party</th>
                          <th className="px-3 py-2 text-left font-semibold">Place of Supply</th>
                          <th className="px-3 py-2 text-right font-semibold">Taxable</th>
                          <th className="px-3 py-2 text-right font-semibold">IGST</th>
                          <th className="px-3 py-2 text-right font-semibold">CGST</th>
                          <th className="px-3 py-2 text-right font-semibold">SGST</th>
                          <th className="px-3 py-2 text-right font-semibold">CESS</th>
                          <th className="px-3 py-2 text-right font-semibold">Tax</th>
                          <th className="px-3 py-2 text-right font-semibold">Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {visibleBooksRows.map((row, index) => {
                          const rowId = resolveUntaggedId(row);
                          const selected = rowId !== null && currentSelection.booksIds.includes(rowId);
                          return (
                            <tr
                              key={`${rowId ?? `books-${index}`}`}
                              onClick={() => {
                                if (rowId !== null) toggleBooksSelection(rowId);
                              }}
                              className={`border-t border-slate-100 ${rowId !== null ? "cursor-pointer" : ""} ${
                                selected ? "bg-emerald-50" : ""
                              }`}
                            >
                              <td className="px-2 py-2 align-top">
                                <input
                                  type="checkbox"
                                  checked={selected}
                                  disabled={rowId === null}
                                  onClick={(event) => event.stopPropagation()}
                                  onChange={() => {
                                    if (rowId !== null) toggleBooksSelection(rowId);
                                  }}
                                  className="h-3.5 w-3.5 rounded border-slate-300"
                                />
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedInvoice(row)}>
                                {resolveUntaggedInvoice(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedDate(row)}</td>
                              <td className="px-3 py-2 align-top text-slate-700">{resolveUntaggedPeriod(row)}</td>
                              <td className="px-3 py-2 align-top text-slate-700 font-mono" title={resolveUntaggedGstin(row)}>
                                {resolveUntaggedGstin(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedParty(row)}>
                                {resolveUntaggedParty(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-slate-700" title={resolveUntaggedPlaceOfSupply(row)}>
                                {resolveUntaggedPlaceOfSupply(row)}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedTaxable(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedIgst(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedCgst(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedSgst(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedCess(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedTax(row))}
                              </td>
                              <td className="px-3 py-2 align-top text-right text-slate-700">
                                {formatMetricNumber(resolveUntaggedTotalValue(row))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-sm text-slate-500">
                    {loading ? "Loading books untagged rows..." : "No books untagged rows found."}
                  </p>
                )}
                <TablePagination
                  page={safeBooksPage}
                  pageSize={booksPaging.pageSize}
                  totalRows={currentUntagged.books.length}
                  hideWhenSinglePage
                  onPageChange={(nextPage) =>
                    setBooksPagingByModule((current) => ({ ...current, [module]: { ...current[module], page: nextPage } }))
                  }
                  onPageSizeChange={(nextPageSize) =>
                    setBooksPagingByModule((current) => ({
                      ...current,
                      [module]: { page: 1, pageSize: nextPageSize },
                    }))
                  }
                />
              </div>
            </Section>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function GstUploadsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const [page, setPage] = useState(1);
  const [uploads, setUploads] = useState<TableRow[]>([]);
  const [summary, setSummary] = useState<unknown>(null);
  const [totalPages, setTotalPages] = useState(1);
  const [selectedUploadId, setSelectedUploadId] = useState<number | null>(null);
  const [selectedUpload, setSelectedUpload] = useState<TableRow | null>(null);
  const [validations, setValidations] = useState<TableRow[]>([]);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [activeTab, setActiveTab] = useState<GstUploadsTabKey>("uploads");
  const [downloadPage, setDownloadPage] = useState(1);
  const [downloadRows, setDownloadRows] = useState<TableRow[]>([]);
  const [downloadSummary, setDownloadSummary] = useState<unknown>(null);
  const [downloadTotalPages, setDownloadTotalPages] = useState(1);
  const [downloadLoading, setDownloadLoading] = useState(false);
  const [portalFetchPage, setPortalFetchPage] = useState(1);
  const [portalFetchRows, setPortalFetchRows] = useState<TableRow[]>([]);
  const [portalFetchSummary, setPortalFetchSummary] = useState<unknown>(null);
  const [portalFetchTotalPages, setPortalFetchTotalPages] = useState(1);
  const [portalFetchLoading, setPortalFetchLoading] = useState(false);
  const uploadLoadTokenRef = useRef(0);
  const downloadLoadTokenRef = useRef(0);
  const portalFetchLoadTokenRef = useRef(0);

  useEffect(() => {
    uploadLoadTokenRef.current += 1;
    downloadLoadTokenRef.current += 1;
    portalFetchLoadTokenRef.current += 1;
    setPage(1);
    setUploads([]);
    setSummary(null);
    setTotalPages(1);
    setSelectedUploadId(null);
    setSelectedUpload(null);
    setValidations([]);
    setMessage("");
    setErrorMessage("");
    setActiveTab("uploads");
    setDownloadPage(1);
    setDownloadRows([]);
    setDownloadSummary(null);
    setDownloadTotalPages(1);
    setDownloadLoading(false);
    setPortalFetchPage(1);
    setPortalFetchRows([]);
    setPortalFetchSummary(null);
    setPortalFetchTotalPages(1);
    setPortalFetchLoading(false);
    list.done();
  }, [context?.clientId, list]);

  const load = useCallback(async () => {
    const clientId = context?.clientId ?? null;
    if (!clientId) {
      uploadLoadTokenRef.current += 1;
      setUploads([]);
      setSummary(null);
      setTotalPages(1);
      setSelectedUploadId(null);
      setSelectedUpload(null);
      setValidations([]);
      list.done();
      return;
    }
    const loadToken = ++uploadLoadTokenRef.current;
    list.start();
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/uploads/client/${clientId}`, {
        params: {
          page,
          pageSize: 50,
        },
      });
      if (loadToken !== uploadLoadTokenRef.current) {
        return;
      }
      const data = extractData(response.data);
      setUploads(toTableRows(getAtPath(data, ["uploads"])));
      setSummary(getAtPath(data, ["summary"]) ?? null);
      const pages = toInteger(getAtPath(data, ["pagination", "totalPages"])) ?? 1;
      setTotalPages(Math.max(pages, 1));
      list.done();
    } catch (error: unknown) {
      if (loadToken !== uploadLoadTokenRef.current) {
        return;
      }
      setUploads([]);
      setSummary(null);
      setTotalPages(1);
      list.fail(toErrorMessage(error, "Failed to load uploads."));
    }
  }, [context?.clientId, list, page]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadGeneratedDownloads = useCallback(async () => {
    const clientId = context?.clientId ?? null;
    if (!clientId) {
      downloadLoadTokenRef.current += 1;
      setDownloadRows([]);
      setDownloadSummary(null);
      setDownloadTotalPages(1);
      setDownloadLoading(false);
      return;
    }
    const loadToken = ++downloadLoadTokenRef.current;
    setDownloadLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/books/downloads/client/${clientId}`, {
        params: {
          financialYearId: filters.financialYearId || undefined,
          page: downloadPage,
          pageSize: 50,
        },
      });
      if (loadToken !== downloadLoadTokenRef.current) return;
      const data = extractData(response.data);
      setDownloadRows(toGeneratedDownloadRows(getAtPath(data, ["rows"])));
      setDownloadSummary(getAtPath(data, ["summary"]) ?? null);
      const pages = toInteger(getAtPath(data, ["pagination", "totalPages"])) ?? 1;
      setDownloadTotalPages(Math.max(pages, 1));
    } catch (error: unknown) {
      if (loadToken !== downloadLoadTokenRef.current) return;
      setDownloadRows([]);
      setDownloadSummary(null);
      setDownloadTotalPages(1);
      setErrorMessage(toErrorMessage(error, "Failed to load generated GST downloads."));
    } finally {
      if (loadToken === downloadLoadTokenRef.current) {
        setDownloadLoading(false);
      }
    }
  }, [context?.clientId, downloadPage, filters.financialYearId]);

  useEffect(() => {
    if (activeTab === "downloads") {
      void loadGeneratedDownloads();
    }
  }, [activeTab, loadGeneratedDownloads]);

  const loadPortalFetchRequests = useCallback(async () => {
    const clientId = context?.clientId ?? null;
    if (!clientId) {
      portalFetchLoadTokenRef.current += 1;
      setPortalFetchRows([]);
      setPortalFetchSummary(null);
      setPortalFetchTotalPages(1);
      setPortalFetchLoading(false);
      return;
    }
    const loadToken = ++portalFetchLoadTokenRef.current;
    setPortalFetchLoading(true);
    setErrorMessage("");
    try {
      const response = await api.get(`/compliance/gst/ims/portal-fetch-requests/${clientId}`, {
        params: {
          page: portalFetchPage,
          pageSize: 50,
        },
      });
      if (loadToken !== portalFetchLoadTokenRef.current) return;
      const data = extractData(response.data);
      setPortalFetchRows(toPortalFetchRequestRows(getAtPath(data, ["rows"])));
      setPortalFetchSummary(getAtPath(data, ["summary"]) ?? null);
      const pages = toInteger(getAtPath(data, ["pagination", "totalPages"])) ?? 1;
      setPortalFetchTotalPages(Math.max(pages, 1));
    } catch (error: unknown) {
      if (loadToken !== portalFetchLoadTokenRef.current) return;
      setPortalFetchRows([]);
      setPortalFetchSummary(null);
      setPortalFetchTotalPages(1);
      setErrorMessage(toErrorMessage(error, "Failed to load GST portal fetch requests."));
    } finally {
      if (loadToken === portalFetchLoadTokenRef.current) {
        setPortalFetchLoading(false);
      }
    }
  }, [context?.clientId, portalFetchPage]);

  useEffect(() => {
    if (activeTab === "portal_fetch") {
      void loadPortalFetchRequests();
    }
  }, [activeTab, loadPortalFetchRequests]);

  const loadUploadDetails = useCallback(async (uploadId: number) => {
    try {
      const response = await api.get(`/compliance/gst/uploads/${uploadId}`);
      const data = extractData(response.data);
      const uploadRaw = getAtPath(data, ["upload"]);
      const uploadRecord = isRecord(uploadRaw)
        ? (Object.fromEntries(Object.entries(uploadRaw).map(([key, value]) => [key, normalizeCell(value)])) as TableRow)
        : null;
      setSelectedUpload(uploadRecord);
      setValidations(toTableRows(getAtPath(data, ["validations"])));
      setSelectedUploadId(uploadId);
    } catch (error: unknown) {
      setSelectedUpload(null);
      setValidations([]);
      setSelectedUploadId(null);
      setErrorMessage(toErrorMessage(error, "Failed to load upload details."));
    }
  }, []);

  const downloadUpload = async (uploadId: number) => {
    try {
      const response = await api.get(`/compliance/gst/uploads/${uploadId}/download`, { responseType: "blob" });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `upload_${uploadId}`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to download uploaded file."));
    }
  };

  const downloadGeneratedFile = async (downloadId: number) => {
    const clientId = context?.clientId ?? null;
    if (!clientId) return;
    try {
      const response = await api.get(`/compliance/gst/books/downloads/client/${clientId}/${downloadId}/download`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `generated_gst_download_${downloadId}.json`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(await toDownloadErrorMessage(error, "Failed to download generated GST file."));
    }
  };

  const downloadPortalFetchFile = async (requestId: number) => {
    const clientId = context?.clientId ?? null;
    if (!clientId) return;
    try {
      const response = await api.get(`/compliance/gst/ims/portal-fetch-requests/${clientId}/${requestId}/download`, {
        responseType: "blob",
      });
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `ims_portal_fetch_${requestId}.json`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(await toDownloadErrorMessage(error, "Failed to download GST portal fetch file."));
    }
  };

  const reprocessUpload = async (uploadId: number) => {
    try {
      await api.patch(`/compliance/gst/uploads/${uploadId}/status`, { status: "processing" });
      setMessage("Upload marked for reprocess.");
      await load();
      await loadUploadDetails(uploadId);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to mark upload for reprocess."));
    }
  };

  const deleteUpload = async (uploadId: number) => {
    if (!window.confirm("Delete this upload record?")) return;
    try {
      await api.delete(`/compliance/gst/uploads/${uploadId}`);
      setMessage("Upload deleted.");
      if (selectedUploadId === uploadId) {
        setSelectedUpload(null);
        setValidations([]);
        setSelectedUploadId(null);
      }
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to delete upload."));
    }
  };

  const metrics = useMemo(() => inferMetrics(summary, 8), [summary]);
  const downloadMetrics = useMemo(() => inferMetrics(downloadSummary, 8), [downloadSummary]);
  const portalFetchMetrics = useMemo(() => inferMetrics(portalFetchSummary, 8), [portalFetchSummary]);
  const uploadTabCount = toInteger(getAtPath(summary, ["total"])) ?? uploads.length;
  const downloadTabCount = toInteger(getAtPath(downloadSummary, ["total"])) ?? downloadRows.length;
  const portalFetchTabCount = toInteger(getAtPath(portalFetchSummary, ["total"])) ?? portalFetchRows.length;
  const refreshCurrentTab = useCallback(() => {
    if (activeTab === "downloads") {
      void loadGeneratedDownloads();
      return;
    }
    if (activeTab === "portal_fetch") {
      void loadPortalFetchRequests();
      return;
    }
    void load();
  }, [activeTab, load, loadGeneratedDownloads, loadPortalFetchRequests]);

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Uploads"
        subtitle="Upload audit trail and processing status."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showFinancialYear={false}
          showPeriod={false}
          showRange={false}
          onRefresh={refreshCurrentTab}
          refreshing={activeTab === "portal_fetch" ? portalFetchLoading : activeTab === "downloads" ? downloadLoading : list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <TabStrip
        tabs={[
          { key: "uploads", label: "Uploads", count: uploadTabCount },
          { key: "downloads", label: "Downloads", count: downloadTabCount },
          { key: "portal_fetch", label: "GST Portal Fetch Requests", count: portalFetchTabCount },
        ]}
        activeKey={activeTab}
        onChange={(key) => setActiveTab(key as GstUploadsTabKey)}
      />

      {activeTab === "uploads" ? (
        <>
          <Section title="Upload Summary" subtitle="Processed/error/pending counts">
            <MetricGrid metrics={metrics} />
          </Section>

          <Section
            title="Uploads"
            subtitle={`Page ${page} of ${totalPages}`}
            actions={
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                  disabled={page <= 1}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                  disabled={page >= totalPages}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            }
          >
            {uploads.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-2 py-2 text-left font-semibold">ID</th>
                      <th className="px-2 py-2 text-left font-semibold">File</th>
                      <th className="px-2 py-2 text-left font-semibold">Type</th>
                      <th className="px-2 py-2 text-left font-semibold">Status</th>
                      <th className="px-2 py-2 text-left font-semibold">Created</th>
                      <th className="px-2 py-2 text-left font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {uploads.map((row, index) => {
                      const uploadId = toInteger(row.id);
                      const status = toText(row.status ?? null, "unknown");
                      return (
                        <tr key={`${uploadId || index}`} className="border-t border-slate-100">
                          <td className="px-2 py-2">{formatCell(uploadId)}</td>
                          <td className="px-2 py-2">{formatCell(row.original_filename ?? row.file_name ?? null)}</td>
                          <td className="px-2 py-2">{formatCell(row.upload_type ?? null)}</td>
                          <td className="px-2 py-2">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded border ${statusBadgeClass(status)}`}>
                              {status}
                            </span>
                          </td>
                          <td className="px-2 py-2">{formatCell(row.created_at ?? null)}</td>
                          <td className="px-2 py-2">
                            <div className="flex items-center gap-2">
                              <button
                                onClick={() => uploadId && void loadUploadDetails(uploadId)}
                                className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                              >
                                Details
                              </button>
                              <button
                                onClick={() => uploadId && void downloadUpload(uploadId)}
                                className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50"
                              >
                                Download
                              </button>
                              <button
                                onClick={() => uploadId && void reprocessUpload(uploadId)}
                                className="h-7 px-2 rounded border border-amber-200 text-amber-700 hover:bg-amber-50"
                              >
                                Reprocess
                              </button>
                              <button
                                onClick={() => uploadId && void deleteUpload(uploadId)}
                                className="h-7 px-2 rounded border border-red-200 text-red-700 hover:bg-red-50"
                              >
                                Delete
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {list.state.loading ? "Loading uploads..." : "No uploads found for selected filters."}
              </p>
            )}
          </Section>

          {selectedUpload ? (
            <>
              <Section title={`Upload #${selectedUploadId || ""} Details`} subtitle="Metadata and processing details">
                <DataTable rows={[selectedUpload]} emptyMessage="No upload selected." />
              </Section>
              <Section title="Validation Errors" subtitle="Row-level validations from upload pipeline">
                <DataTable
                  rows={validations}
                  emptyMessage={list.state.loading ? "Loading validations..." : "No validation errors recorded."}
                />
              </Section>
            </>
          ) : null}
        </>
      ) : null}

      {activeTab === "downloads" ? (
        <>
          <Section title="Downloads Summary" subtitle="Generated GST files available for re-download">
            <MetricGrid metrics={downloadMetrics} />
          </Section>

          <Section
            title="Downloads"
            subtitle={`Page ${downloadPage} of ${downloadTotalPages}`}
            actions={
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void loadGeneratedDownloads()}
                  disabled={downloadLoading}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Refresh
                </button>
                <button
                  onClick={() => setDownloadPage((current) => Math.max(1, current - 1))}
                  disabled={downloadPage <= 1 || downloadLoading}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  onClick={() => setDownloadPage((current) => Math.min(downloadTotalPages, current + 1))}
                  disabled={downloadPage >= downloadTotalPages || downloadLoading}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            }
          >
            {downloadRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-[1280px] w-full table-fixed text-xs">
                  <colgroup>
                    <col className="w-[190px]" />
                    <col className="w-[300px]" />
                    <col className="w-[210px]" />
                    <col className="w-[250px]" />
                    <col className="w-[270px]" />
                    <col className="w-[120px]" />
                    <col className="w-[120px]" />
                  </colgroup>
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Generated</th>
                      <th className="px-3 py-2 text-left font-semibold">File</th>
                      <th className="px-3 py-2 text-left font-semibold">Return</th>
                      <th className="px-3 py-2 text-left font-semibold">Totals</th>
                      <th className="px-3 py-2 text-left font-semibold">Sections</th>
                      <th className="px-2 py-2 text-left font-semibold">Actor</th>
                      <th className="px-2 py-2 text-left font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {downloadRows.map((row, index) => {
                      const downloadId = toInteger(row.id);
                      const hasDownload = row.has_download === true || toText(row.has_download ?? null, "").toLowerCase() === "true";
                      const fileText = formatCell(row.filename ?? null);
                      const sections = [
                        { label: "B2B", value: row.b2b_invoices },
                        { label: "B2CS", value: row.b2cs_rows },
                        { label: "B2CL", value: row.b2cl_invoices },
                        { label: "CDNR", value: row.cdnr_notes },
                        { label: "CDNUR", value: row.cdnur_notes },
                        { label: "HSN B2B", value: row.hsn_b2b_rows },
                        { label: "HSN B2C", value: row.hsn_b2c_rows },
                        { label: "Docs", value: row.doc_issue_rows },
                      ];
                      const totals = [
                        { label: "Taxable", value: row.taxable },
                        { label: "IGST", value: row.igst },
                        { label: "CGST", value: row.cgst },
                        { label: "SGST", value: row.sgst },
                        { label: "CESS", value: row.cess },
                        { label: "Invoice", value: row.invoice_value },
                      ];
                      return (
                        <tr key={`${downloadId || "generated-download"}-${index}`} className="border-t border-slate-100 align-top">
                          <td className="px-3 py-3 text-slate-700">
                            <div className="space-y-1">
                              <div className="font-semibold text-slate-900">#{formatCell(row.id ?? null)}</div>
                              <div className="text-slate-500">{formatDateTimeLabel(row.generated_at ?? null)}</div>
                              <div className="text-[11px] text-slate-500">{formatCell(row.financial_year ?? null)}</div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="space-y-1 min-w-0">
                              <div className="truncate font-medium text-slate-900" title={fileText}>
                                {fileText}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                <span className="inline-flex max-w-full items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  <span className="truncate">Source: {formatCell(row.source ?? null)}</span>
                                </span>
                                <span className="inline-flex max-w-full items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  <span className="truncate">Version: {formatCell(row.version ?? null)}</span>
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">Size: {formatCell(row.bytes ?? null)} bytes</div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="space-y-1">
                              <div className="font-mono text-[11px] break-all">{formatCell(row.gstin ?? null)}</div>
                              <div>Period: {formatPeriodLabel(row.return_period ?? null)}</div>
                              <div>Rows: {formatCell(row.selected_count ?? null)}</div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="grid grid-cols-2 gap-1.5">
                              {totals.map((metric) => (
                                <div key={metric.label} className="min-w-0 rounded border border-slate-200 bg-white px-2 py-1">
                                  <div className="text-[10px] uppercase tracking-wide text-slate-400">{metric.label}</div>
                                  <div className="truncate text-right font-semibold text-slate-800">{formatMetricNumber(toFiniteNumber(metric.value))}</div>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="grid grid-cols-4 gap-1.5">
                              {sections.map((section) => (
                                <div key={section.label} className="min-w-0 rounded border border-slate-200 bg-white px-2 py-1">
                                  <div className="truncate text-[10px] uppercase tracking-wide text-slate-400">{section.label}</div>
                                  <div className="truncate text-right font-semibold text-slate-800">{formatCell(section.value ?? null)}</div>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="px-2 py-3 text-slate-700 whitespace-normal break-words">{formatCell(row.actor ?? null)}</td>
                          <td className="px-2 py-3">
                            <button
                              onClick={() => downloadId && void downloadGeneratedFile(downloadId)}
                              disabled={!downloadId || !hasDownload}
                              title={hasDownload ? "Download generated JSON" : "File was not stored for this generated download"}
                              className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:hover:bg-transparent"
                            >
                              Download
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {downloadLoading ? "Loading generated GST downloads..." : "No generated GST downloads found for this client."}
              </p>
            )}
          </Section>
        </>
      ) : null}

      {activeTab === "portal_fetch" ? (
        <>
          <Section title="GST Portal Fetch Summary" subtitle="IMS portal download/import request counts">
            <MetricGrid metrics={portalFetchMetrics} />
          </Section>

          <Section
            title="GST Portal Fetch Requests"
            subtitle={`Page ${portalFetchPage} of ${portalFetchTotalPages}`}
            actions={
              <div className="flex items-center gap-2">
                <button
                  onClick={() => void loadPortalFetchRequests()}
                  disabled={portalFetchLoading}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Refresh
                </button>
                <button
                  onClick={() => setPortalFetchPage((current) => Math.max(1, current - 1))}
                  disabled={portalFetchPage <= 1 || portalFetchLoading}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Previous
                </button>
                <button
                  onClick={() => setPortalFetchPage((current) => Math.min(portalFetchTotalPages, current + 1))}
                  disabled={portalFetchPage >= portalFetchTotalPages || portalFetchLoading}
                  className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Next
                </button>
              </div>
            }
          >
            {portalFetchRows.length ? (
              <div className="overflow-auto border border-slate-200 rounded-lg">
                <table className="min-w-[1120px] w-full table-fixed text-xs">
                  <colgroup>
                    <col className="w-[180px]" />
                    <col className="w-[310px]" />
                    <col className="w-[270px]" />
                    <col className="w-[160px]" />
                    <col className="w-[140px]" />
                    <col className="w-[110px]" />
                    <col className="w-[110px]" />
                  </colgroup>
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Request</th>
                      <th className="px-3 py-2 text-left font-semibold">Portal File</th>
                      <th className="px-3 py-2 text-left font-semibold">Outcome</th>
                      <th className="px-3 py-2 text-left font-semibold">Periods</th>
                      <th className="px-2 py-2 text-left font-semibold">Actor</th>
                      <th className="px-2 py-2 text-left font-semibold">Severity</th>
                      <th className="px-2 py-2 text-left font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {portalFetchRows.map((row, index) => {
                      const requestId = toInteger(row.id);
                      const hasDownload = row.has_download === true || toText(row.has_download ?? null, "").toLowerCase() === "true";
                      const severity = toText(row.severity ?? null, "info");
                      const severityClass =
                        severity.toLowerCase() === "error"
                          ? "bg-red-100 text-red-700 border-red-200"
                          : severity.toLowerCase() === "warning"
                            ? "bg-amber-100 text-amber-700 border-amber-200"
                            : "bg-emerald-100 text-emerald-700 border-emerald-200";
                      const fileText = formatCell(row.portal_download_filename ?? row.portal_file ?? null);
                      const typeText = formatCell(row.portal_file_type ?? null);
                      const sourceText = formatCell(row.download_source ?? null);
                      const modeText = formatCell(row.download_mode ?? null);
                      const generatedText = formatDateTimeLabel(row.generated_at ?? null);
                      const periodsText = formatCell(row.periods ?? null);
                      const outcomeMetrics = [
                        { label: "Rows", value: row.portal_rows ?? null },
                        { label: "Imported", value: row.imported ?? null },
                        { label: "Skipped", value: row.skipped ?? null },
                        { label: "Matched", value: row.matched ?? null },
                        { label: "Updated", value: row.updated ?? null },
                        { label: "Ambiguous", value: row.ambiguous ?? null },
                      ];
                      return (
                        <tr key={`${row.id ?? "portal-fetch"}-${index}`} className="border-t border-slate-100 align-top">
                          <td className="px-3 py-3 text-slate-700">
                            <div className="space-y-1">
                              <div className="font-semibold text-slate-900">#{formatCell(row.id ?? null)}</div>
                              <div className="text-slate-500">{formatDateTimeLabel(row.requested_at ?? null)}</div>
                              <div className="font-mono text-[11px] text-slate-700 break-all">{formatCell(row.gstin ?? null)}</div>
                              <div className="text-slate-500">{formatCell(row.financial_year ?? null)}</div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="space-y-1 min-w-0">
                              <div className="truncate font-medium text-slate-900" title={fileText}>
                                {fileText}
                              </div>
                              <div className="flex flex-wrap gap-1">
                                <span className="inline-flex max-w-full items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  <span className="truncate">Type: {typeText}</span>
                                </span>
                                <span className="inline-flex max-w-full items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  <span className="truncate">Mode: {modeText}</span>
                                </span>
                                <span className="inline-flex max-w-full items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-600">
                                  <span className="truncate">Source: {sourceText}</span>
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">Generated: {generatedText}</div>
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="grid grid-cols-2 gap-1.5">
                              {outcomeMetrics.map((metric) => (
                                <div
                                  key={metric.label}
                                  className="min-w-0 rounded border border-slate-200 bg-white px-2 py-1"
                                >
                                  <div className="text-[10px] uppercase tracking-wide text-slate-400">{metric.label}</div>
                                  <div className="truncate text-right font-semibold text-slate-800">{formatCell(metric.value)}</div>
                                </div>
                              ))}
                            </div>
                          </td>
                          <td className="px-3 py-3 text-slate-700">
                            <div className="max-h-16 overflow-hidden whitespace-normal break-words" title={periodsText}>
                              {periodsText}
                            </div>
                          </td>
                          <td className="px-2 py-3 text-slate-700 whitespace-normal break-words">{formatCell(row.actor ?? null)}</td>
                          <td className="px-2 py-3">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded border ${severityClass}`}>
                              {severity}
                            </span>
                          </td>
                          <td className="px-2 py-3">
                            <button
                              onClick={() => requestId && void downloadPortalFetchFile(requestId)}
                              disabled={!requestId || !hasDownload}
                              title={hasDownload ? "Download portal file" : "File was not stored for this request"}
                              className="h-7 px-2 rounded border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-50 disabled:hover:bg-transparent"
                            >
                              Download
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="text-sm text-slate-500">
                {portalFetchLoading ? "Loading GST portal fetch requests..." : "No IMS portal fetch requests found for this client."}
              </p>
            )}
          </Section>
        </>
      ) : null}
    </div>
  );
}

export function GstLedgersPage() {
  const navigate = useNavigate();
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext, filters } = useGstScope();
  const list = useListState();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [ledgerType, setLedgerType] = useState<"credit" | "cash" | "liability">("credit");
  const [ledgerRows, setLedgerRows] = useState<Record<"credit" | "cash" | "liability", TableRow[]>>({
    credit: [],
    cash: [],
    liability: [],
  });
  const [ledgerSummary, setLedgerSummary] = useState<Record<"credit" | "cash" | "liability", unknown>>({
    credit: null,
    cash: null,
    liability: null,
  });
  const [ledgerControlRows, setLedgerControlRows] = useState<TableRow[]>([]);
  const [ledgerControlSummary, setLedgerControlSummary] = useState<unknown>(null);
  const [message, setMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [maintenanceBusy, setMaintenanceBusy] = useState(false);
  const [ledgerGstin, setLedgerGstin] = useState("");
  const [editRowId, setEditRowId] = useState("");
  const [editPayload, setEditPayload] = useState("{}");

  const load = useCallback(async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    list.start();
    setErrorMessage("");
    try {
      const queryParams = buildParams(filters, { withPeriod: true, withRange: true });
      const [creditRes, cashRes, liabilityRes] = await Promise.all([
        api.get(`/compliance/gst/ledgers/credit/${context.clientId}/${filters.financialYearId}`, { params: queryParams }),
        api.get(`/compliance/gst/ledgers/cash/${context.clientId}/${filters.financialYearId}`, { params: queryParams }),
        api.get(`/compliance/gst/ledgers/liability/${context.clientId}/${filters.financialYearId}`, { params: queryParams }),
      ]);
      const controlsRes = await api.get(`/compliance/gst/ledgers/controls/${context.clientId}/${filters.financialYearId}`, {
        params: queryParams,
      });

      const creditData = isRecord(creditRes.data) ? creditRes.data : {};
      const cashData = isRecord(cashRes.data) ? cashRes.data : {};
      const liabilityData = isRecord(liabilityRes.data) ? liabilityRes.data : {};
      const controlsData = isRecord(controlsRes.data) ? controlsRes.data : {};

      setLedgerRows({
        credit: toTableRows(getAtPath(creditData, ["data"])),
        cash: toTableRows(getAtPath(cashData, ["data"])),
        liability: toTableRows(getAtPath(liabilityData, ["data"])),
      });
      setLedgerSummary({
        credit: getAtPath(creditData, ["summary"]) ?? null,
        cash: getAtPath(cashData, ["summary"]) ?? null,
        liability: getAtPath(liabilityData, ["summary"]) ?? null,
      });
      setLedgerControlRows(toTableRows(getAtPath(controlsData, ["data"])));
      setLedgerControlSummary(getAtPath(controlsData, ["summary"]) ?? null);
      list.done();
    } catch (error: unknown) {
      setLedgerRows({ credit: [], cash: [], liability: [] });
      setLedgerSummary({ credit: null, cash: null, liability: null });
      setLedgerControlRows([]);
      setLedgerControlSummary(null);
      list.fail(toErrorMessage(error, "Failed to load ledgers."));
    }
  }, [context?.clientId, filters, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const currentMetrics = useMemo(() => inferMetrics(ledgerSummary[ledgerType], 10), [ledgerSummary, ledgerType]);
  const currentRows = ledgerRows[ledgerType];
  const controlMetrics = useMemo(() => inferMetrics(ledgerControlSummary, 10), [ledgerControlSummary]);

  const importAccept = ledgerType === "liability" ? ".xlsx,.xls" : ".csv,.txt";

  useEffect(() => {
    const selected = currentRows.find((row) => String(toInteger(row.id) ?? "") === editRowId) || null;
    setEditPayload(JSON.stringify(ledgerDefaultPayload(ledgerType, selected), null, 2));
  }, [currentRows, editRowId, ledgerType]);

  const triggerImport = () => {
    fileInputRef.current?.click();
  };

  const handleImport = async (file: File | null) => {
    if (!file || !context?.clientId || !filters.financialYearId) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("clientId", String(context.clientId));
      form.append("financialYearId", filters.financialYearId);
      if (ledgerGstin.trim()) form.append("gstin", ledgerGstin.trim());
      const response = await api.post(`/compliance/gst/ledgers/${ledgerType}/import`, form, {
        headers: { "Content-Type": "multipart/form-data" },
      });
      setMessage(parseImportMessage(response.data, `${humanize(ledgerType)} ledger import completed.`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to import ${ledgerType} ledger.`));
    } finally {
      setMaintenanceBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const freezeLedger = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!window.confirm(`Freeze all ${ledgerType} ledger rows for this financial year?`)) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.put(
        `/compliance/gst/ledgers/${ledgerType}/freeze/${context.clientId}/${filters.financialYearId}`
      );
      setMessage(parseImportMessage(response.data, `${humanize(ledgerType)} ledger frozen.`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to freeze ${ledgerType} ledger.`));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const deleteLedgerRows = async () => {
    if (!context?.clientId || !filters.financialYearId) return;
    if (!window.confirm(`Delete all non-frozen ${ledgerType} ledger rows for this financial year?`)) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.delete(`/compliance/gst/ledgers/${ledgerType}/${context.clientId}/${filters.financialYearId}`);
      setMessage(parseImportMessage(response.data, `${humanize(ledgerType)} ledger rows deleted.`));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to delete ${ledgerType} ledger rows.`));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const exportLedgerFile = async (format: GstExportFormat = "csv") => {
    if (!context?.clientId || !filters.financialYearId) return;
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.get(
        `/compliance/gst/ledgers/${ledgerType}/export/${context.clientId}/${filters.financialYearId}`,
        {
          params: {
            ...buildParams(filters, { withPeriod: true, withRange: true }),
            format,
          },
          responseType: "blob",
        }
      );
      const filename = getFilenameFromDisposition(
        (response.headers as Record<string, string>)["content-disposition"],
        `ledger_${ledgerType}_${filters.returnPeriod || "all"}.${format}`
      );
      downloadBlob(response.data, filename, (response.headers as Record<string, string>)["content-type"]);
      setMessage(`Downloaded ${filename}.`);
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, `Failed to export ${ledgerType} ledger ${format.toUpperCase()}.`));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  const applyControlPeriod = (periodLike: unknown) => {
    const period = normalizeReturnPeriodCode(periodLike);
    if (!period) return;
    filters.setStartDate("");
    filters.setEndDate("");
    filters.setReturnPeriod(period);
    persistGstFiltersToStorage(context, filters.financialYearId, "period", period, "", "");
  };

  const openImsForPeriod = (periodLike: unknown) => {
    const period = normalizeReturnPeriodCode(periodLike);
    if (!period) return;
    applyControlPeriod(period);
    navigate("/module/compliance/gst/ims");
  };

  const updateLedgerRow = async () => {
    const id = Number(editRowId);
    if (!id) {
      setErrorMessage("Select a row to update.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(editPayload);
    } catch {
      setErrorMessage("Update JSON is invalid.");
      return;
    }
    setMaintenanceBusy(true);
    setErrorMessage("");
    setMessage("");
    try {
      const response = await api.put(`/compliance/gst/ledgers/${ledgerType}/update/${id}`, parsed);
      setMessage(parseImportMessage(response.data, "Ledger row updated."));
      await load();
    } catch (error: unknown) {
      setErrorMessage(toErrorMessage(error, "Failed to update ledger row."));
    } finally {
      setMaintenanceBusy(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Ledgers"
        subtitle="Credit, cash, and liability ledgers for selected FY."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      >
        <FilterPanel
          filters={filters}
          financialYears={context?.financialYears || []}
          showRange
          onRefresh={() => void load()}
          refreshing={list.state.loading}
        />
      </Header>

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      <MessageBanner message={errorMessage} type="error" />
      <MessageBanner message={message} type="success" />

      <Section title="Ledger Type" subtitle="Switch between ledgers">
        <div className="flex flex-wrap gap-2">
          {(["credit", "cash", "liability"] as const).map((item) => (
            <button
              key={item}
              onClick={() => setLedgerType(item)}
              className={`h-8 px-3 rounded-lg border text-xs font-medium transition ${
                ledgerType === item
                  ? "bg-primary-600 border-primary-600 text-white"
                  : "border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {humanize(item)} Ledger
            </button>
          ))}
        </div>
      </Section>

      <Section title="Ledger Maintenance" subtitle="Import, freeze, and delete workflows">
        <div className="flex flex-wrap items-end gap-2">
          <Field label="GSTIN (optional)">
            <input
              type="text"
              value={ledgerGstin}
              onChange={(event) => setLedgerGstin(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
            />
          </Field>
          <button
            onClick={triggerImport}
            disabled={maintenanceBusy}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60"
          >
            {maintenanceBusy ? "Processing..." : `Import ${humanize(ledgerType)} File`}
          </button>
          <button
            onClick={() => void freezeLedger()}
            disabled={maintenanceBusy}
            className="h-9 px-4 rounded-lg border border-amber-200 text-amber-700 text-sm hover:bg-amber-50 disabled:opacity-60"
          >
            Freeze All
          </button>
          <button
            onClick={() => void deleteLedgerRows()}
            disabled={maintenanceBusy}
            className="h-9 px-4 rounded-lg border border-red-200 text-red-700 text-sm hover:bg-red-50 disabled:opacity-60"
          >
            Delete Non-Frozen
          </button>
          <button
            onClick={() => void exportLedgerFile("csv")}
            disabled={maintenanceBusy || currentRows.length === 0}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Export CSV
          </button>
          <button
            onClick={() => void exportLedgerFile("xlsx")}
            disabled={maintenanceBusy || currentRows.length === 0}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            Export Excel
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={importAccept}
            className="hidden"
            onChange={(event) => void handleImport(event.target.files?.[0] || null)}
          />
        </div>
      </Section>

      <Section title={`${humanize(ledgerType)} Ledger Summary`} subtitle="Summary from sidecar response">
        <MetricGrid metrics={currentMetrics} />
      </Section>

      <Section title={`${humanize(ledgerType)} Ledger Records`} subtitle="Live ledger rows">
        <DataTable
          rows={currentRows}
          emptyMessage={list.state.loading ? "Loading ledger rows..." : "No ledger rows available."}
        />
      </Section>

      <Section title="Ledger Reconciliation Controls" subtitle="Liability-vs-books control checks by period">
        <div className="space-y-3">
          <MetricGrid metrics={controlMetrics} />
          {ledgerControlRows.length === 0 ? (
            <p className="text-sm text-slate-500">{list.state.loading ? "Loading control rows..." : "No control rows for selected filters."}</p>
          ) : (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-auto">
                <table className="min-w-full text-xs whitespace-nowrap">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Return Period</th>
                      <th className="px-3 py-2 text-left font-semibold">Control Status</th>
                      <th className="px-3 py-2 text-right font-semibold">GSTR-3B Total</th>
                      <th className="px-3 py-2 text-right font-semibold">GSTR-2B Total</th>
                      <th className="px-3 py-2 text-right font-semibold">Difference</th>
                      <th className="px-3 py-2 text-right font-semibold">Cumulative Difference</th>
                      <th className="px-3 py-2 text-center font-semibold">Frozen</th>
                      <th className="px-3 py-2 text-left font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ledgerControlRows.map((row, rowIndex) => {
                      const periodCode = normalizeReturnPeriodCode(row.return_period_code ?? row.tax_period ?? null);
                      const selected = periodCode && periodCode === filters.returnPeriod;
                      const status = toText(row.control_status ?? null, "Unknown");
                      return (
                        <tr
                          key={`${periodCode || "row"}-${rowIndex}`}
                          className={`border-t border-slate-100 ${selected ? "bg-sky-50" : ""}`}
                        >
                          <td className="px-3 py-2 text-slate-700">{formatPeriodLabel(periodCode || row.tax_period)}</td>
                          <td className="px-3 py-2">
                            <span className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${ledgerControlStatusClass(status)}`}>
                              {status}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right text-slate-700">{formatCell(toNumber(row.gstr3b_total) ?? 0)}</td>
                          <td className="px-3 py-2 text-right text-slate-700">{formatCell(toNumber(row.gstr2b_total) ?? 0)}</td>
                          <td className="px-3 py-2 text-right text-slate-700">{formatCell(toNumber(row.diff_total) ?? 0)}</td>
                          <td className="px-3 py-2 text-right text-slate-700">{formatCell(toNumber(row.cumulative_diff_total) ?? 0)}</td>
                          <td className="px-3 py-2 text-center text-slate-700">{row.is_frozen ? "Yes" : "No"}</td>
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                onClick={() => applyControlPeriod(periodCode)}
                                disabled={!periodCode}
                                className="h-7 px-2 rounded border border-slate-200 text-[11px] text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                Use Period
                              </button>
                              <button
                                onClick={() => {
                                  setLedgerType("liability");
                                  applyControlPeriod(periodCode);
                                }}
                                disabled={!periodCode}
                                className="h-7 px-2 rounded border border-primary-200 text-[11px] text-primary-700 hover:bg-primary-50 disabled:opacity-50"
                              >
                                View Liability
                              </button>
                              <button
                                onClick={() => openImsForPeriod(periodCode)}
                                disabled={!periodCode}
                                className="h-7 px-2 rounded border border-emerald-200 text-[11px] text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                              >
                                Open IMS
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </Section>

      <Section title="Update Ledger Row" subtitle="Select a row and submit update payload">
        <div className="space-y-3">
          <Field label="Row ID">
            <select
              value={editRowId}
              onChange={(event) => setEditRowId(event.target.value)}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm min-w-[220px]"
            >
              <option value="">Select row</option>
              {currentRows.slice(0, 400).map((row, index) => {
                const id = toInteger(row.id);
                return (
                  <option key={`${id || index}`} value={id || ""}>
                    #{id || index + 1} - {toText(row.tax_period ?? row.reference_no ?? row.date ?? null, "")}
                  </option>
                );
              })}
            </select>
          </Field>
          <textarea
            value={editPayload}
            onChange={(event) => setEditPayload(event.target.value)}
            className="w-full min-h-[220px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800"
          />
          <button
            onClick={() => void updateLedgerRow()}
            disabled={maintenanceBusy || !editRowId}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {maintenanceBusy ? "Updating..." : "Update Row"}
          </button>
        </div>
      </Section>
    </div>
  );
}

type GstComplianceSettings = {
  imsApprovalWorkflow: {
    enabled: boolean;
    allowSelfApproval: boolean;
    autoApplyNoAction: boolean;
  };
  complianceOverrideWorkflow: {
    enabled: boolean;
    requireApproval: boolean;
    allowSelfApproval: boolean;
  };
  complianceControl: {
    enforceReturnPeriodSelection: boolean;
    strictPeriodLock: boolean;
    dueAlertDays: number;
  };
  dataQuality: {
    strictGstinValidation: boolean;
    duplicateInvoiceGuard: boolean;
    anomalyAlerts: boolean;
    auditTrailRequired: boolean;
  };
};

const DEFAULT_GST_COMPLIANCE_SETTINGS: GstComplianceSettings = {
  imsApprovalWorkflow: {
    enabled: false,
    allowSelfApproval: false,
    autoApplyNoAction: true,
  },
  complianceOverrideWorkflow: {
    enabled: true,
    requireApproval: true,
    allowSelfApproval: false,
  },
  complianceControl: {
    enforceReturnPeriodSelection: true,
    strictPeriodLock: false,
    dueAlertDays: 5,
  },
  dataQuality: {
    strictGstinValidation: true,
    duplicateInvoiceGuard: true,
    anomalyAlerts: true,
    auditTrailRequired: true,
  },
};

function toBooleanSetting(value: unknown, fallback: boolean): boolean {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (["true", "1", "yes", "y", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "n", "off"].includes(normalized)) return false;
  }
  if (typeof value === "number") return value !== 0;
  return fallback;
}

function toPositiveIntSetting(value: unknown, fallback: number): number {
  const parsed = toInteger(value);
  return parsed !== null && parsed > 0 ? parsed : fallback;
}

function normalizeGstComplianceSettings(raw: unknown): GstComplianceSettings {
  const record = isRecord(raw) ? raw : {};
  const ims = isRecord(record.imsApprovalWorkflow) ? record.imsApprovalWorkflow : {};
  const overrides = isRecord(record.complianceOverrideWorkflow) ? record.complianceOverrideWorkflow : {};
  const control = isRecord(record.complianceControl) ? record.complianceControl : {};
  const quality = isRecord(record.dataQuality) ? record.dataQuality : {};
  return {
    imsApprovalWorkflow: {
      enabled: toBooleanSetting(ims.enabled, DEFAULT_GST_COMPLIANCE_SETTINGS.imsApprovalWorkflow.enabled),
      allowSelfApproval: toBooleanSetting(
        ims.allowSelfApproval,
        DEFAULT_GST_COMPLIANCE_SETTINGS.imsApprovalWorkflow.allowSelfApproval
      ),
      autoApplyNoAction: toBooleanSetting(
        ims.autoApplyNoAction,
        DEFAULT_GST_COMPLIANCE_SETTINGS.imsApprovalWorkflow.autoApplyNoAction
      ),
    },
    complianceOverrideWorkflow: {
      enabled: toBooleanSetting(overrides.enabled, DEFAULT_GST_COMPLIANCE_SETTINGS.complianceOverrideWorkflow.enabled),
      requireApproval: toBooleanSetting(
        overrides.requireApproval,
        DEFAULT_GST_COMPLIANCE_SETTINGS.complianceOverrideWorkflow.requireApproval
      ),
      allowSelfApproval: toBooleanSetting(
        overrides.allowSelfApproval,
        DEFAULT_GST_COMPLIANCE_SETTINGS.complianceOverrideWorkflow.allowSelfApproval
      ),
    },
    complianceControl: {
      enforceReturnPeriodSelection: toBooleanSetting(
        control.enforceReturnPeriodSelection,
        DEFAULT_GST_COMPLIANCE_SETTINGS.complianceControl.enforceReturnPeriodSelection
      ),
      strictPeriodLock: toBooleanSetting(control.strictPeriodLock, DEFAULT_GST_COMPLIANCE_SETTINGS.complianceControl.strictPeriodLock),
      dueAlertDays: toPositiveIntSetting(control.dueAlertDays, DEFAULT_GST_COMPLIANCE_SETTINGS.complianceControl.dueAlertDays),
    },
    dataQuality: {
      strictGstinValidation: toBooleanSetting(
        quality.strictGstinValidation,
        DEFAULT_GST_COMPLIANCE_SETTINGS.dataQuality.strictGstinValidation
      ),
      duplicateInvoiceGuard: toBooleanSetting(
        quality.duplicateInvoiceGuard,
        DEFAULT_GST_COMPLIANCE_SETTINGS.dataQuality.duplicateInvoiceGuard
      ),
      anomalyAlerts: toBooleanSetting(quality.anomalyAlerts, DEFAULT_GST_COMPLIANCE_SETTINGS.dataQuality.anomalyAlerts),
      auditTrailRequired: toBooleanSetting(quality.auditTrailRequired, DEFAULT_GST_COMPLIANCE_SETTINGS.dataQuality.auditTrailRequired),
    },
  };
}

export function GstSettingsPage() {
  const { context, loading: contextLoading, error: contextError, refresh: refreshContext } = useGstScope();
  const list = useListState();
  const [settingsModel, setSettingsModel] = useState<GstComplianceSettings>(DEFAULT_GST_COMPLIANCE_SETTINGS);
  const [settingsText, setSettingsText] = useState(JSON.stringify(DEFAULT_GST_COMPLIANCE_SETTINGS, null, 2));
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);

  const applyModel = useCallback((next: GstComplianceSettings) => {
    setSettingsModel(next);
    setSettingsText(JSON.stringify(next, null, 2));
  }, []);

  const load = useCallback(async () => {
    if (!context?.clientId) return;
    list.start();
    setMessage("");
    setSaveError("");
    try {
      const response = await api.get(`/compliance/gst/reports/compliance-settings/${context.clientId}`);
      const settings = normalizeGstComplianceSettings(extractData(response.data));
      applyModel(settings);
      list.done();
    } catch (error: unknown) {
      list.fail(toErrorMessage(error, "Failed to load compliance settings."));
    }
  }, [applyModel, context?.clientId, list]);

  useEffect(() => {
    void load();
  }, [load]);

  const updateSettings = (mutator: (current: GstComplianceSettings) => GstComplianceSettings) => {
    applyModel(mutator(settingsModel));
  };

  const applyJsonToForm = () => {
    setSaveError("");
    try {
      const parsed = JSON.parse(settingsText);
      const normalized = normalizeGstComplianceSettings(parsed);
      applyModel(normalized);
      setMessage("Applied JSON to structured controls.");
    } catch {
      setSaveError("Settings JSON is invalid.");
    }
  };

  const saveSettings = async () => {
    if (!context?.clientId) return;
    setSaveError("");
    setMessage("");
    let parsed: GstComplianceSettings;
    try {
      parsed = normalizeGstComplianceSettings(JSON.parse(settingsText));
    } catch {
      setSaveError("Settings JSON is invalid.");
      return;
    }
    setSaving(true);
    try {
      await api.put(`/compliance/gst/reports/compliance-settings/${context.clientId}`, parsed);
      applyModel(parsed);
      setMessage("Compliance settings saved.");
      await load();
    } catch (error: unknown) {
      setSaveError(toErrorMessage(error, "Failed to save settings."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <Header
        title="GST Settings"
        subtitle="Approval workflow, compliance controls, and data-quality policy."
        context={context}
        contextLoading={contextLoading}
        contextError={contextError}
        onRefreshContext={refreshContext}
      />

      {list.state.error ? <ErrorMessage message={list.state.error} /> : null}
      {saveError ? <ErrorMessage message={saveError} /> : null}
      {message ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-700">
          {message}
        </div>
      ) : null}

      <Section title="IMS Approval Workflow" subtitle="Maker-checker policy for IMS action updates">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.imsApprovalWorkflow.enabled}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  imsApprovalWorkflow: {
                    ...current.imsApprovalWorkflow,
                    enabled: event.target.checked,
                  },
                }))
              }
            />
            Enable approval queue
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.imsApprovalWorkflow.allowSelfApproval}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  imsApprovalWorkflow: {
                    ...current.imsApprovalWorkflow,
                    allowSelfApproval: event.target.checked,
                  },
                }))
              }
            />
            Allow self approval
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.imsApprovalWorkflow.autoApplyNoAction}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  imsApprovalWorkflow: {
                    ...current.imsApprovalWorkflow,
                    autoApplyNoAction: event.target.checked,
                  },
                }))
              }
            />
            Auto-apply `No Action`
          </label>
        </div>
      </Section>

      <Section title="Compliance Override Workflow" subtitle="Controlled manual status override policy">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.complianceOverrideWorkflow.enabled}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  complianceOverrideWorkflow: {
                    ...current.complianceOverrideWorkflow,
                    enabled: event.target.checked,
                  },
                }))
              }
            />
            Enable overrides
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.complianceOverrideWorkflow.requireApproval}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  complianceOverrideWorkflow: {
                    ...current.complianceOverrideWorkflow,
                    requireApproval: event.target.checked,
                  },
                }))
              }
            />
            Require checker approval
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.complianceOverrideWorkflow.allowSelfApproval}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  complianceOverrideWorkflow: {
                    ...current.complianceOverrideWorkflow,
                    allowSelfApproval: event.target.checked,
                  },
                }))
              }
            />
            Allow self approval
          </label>
        </div>
      </Section>

      <Section title="Compliance Controls" subtitle="Global control behavior">
        <div className="grid gap-3 md:grid-cols-3">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.complianceControl.enforceReturnPeriodSelection}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  complianceControl: {
                    ...current.complianceControl,
                    enforceReturnPeriodSelection: event.target.checked,
                  },
                }))
              }
            />
            Enforce return period selection
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.complianceControl.strictPeriodLock}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  complianceControl: {
                    ...current.complianceControl,
                    strictPeriodLock: event.target.checked,
                  },
                }))
              }
            />
            Strict period lock
          </label>
          <label className="block text-sm text-slate-700">
            <span className="block text-[11px] text-slate-500 mb-1">Due alert days</span>
            <input
              type="number"
              min={1}
              max={31}
              value={settingsModel.complianceControl.dueAlertDays}
              onChange={(event) => {
                const nextValue = Math.min(31, Math.max(1, Number(event.target.value) || 1));
                updateSettings((current) => ({
                  ...current,
                  complianceControl: {
                    ...current.complianceControl,
                    dueAlertDays: nextValue,
                  },
                }));
              }}
              className="h-9 rounded-lg border border-slate-200 px-3 text-sm w-full md:w-[180px]"
            />
          </label>
        </div>
      </Section>

      <Section title="Data Quality and Audit" subtitle="Validation and observability defaults">
        <div className="grid gap-3 md:grid-cols-4">
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.dataQuality.strictGstinValidation}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  dataQuality: {
                    ...current.dataQuality,
                    strictGstinValidation: event.target.checked,
                  },
                }))
              }
            />
            Strict GSTIN validation
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.dataQuality.duplicateInvoiceGuard}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  dataQuality: {
                    ...current.dataQuality,
                    duplicateInvoiceGuard: event.target.checked,
                  },
                }))
              }
            />
            Duplicate guard
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.dataQuality.anomalyAlerts}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  dataQuality: {
                    ...current.dataQuality,
                    anomalyAlerts: event.target.checked,
                  },
                }))
              }
            />
            Anomaly alerts
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={settingsModel.dataQuality.auditTrailRequired}
              onChange={(event) =>
                updateSettings((current) => ({
                  ...current,
                  dataQuality: {
                    ...current.dataQuality,
                    auditTrailRequired: event.target.checked,
                  },
                }))
              }
            />
            Audit trail required
          </label>
        </div>
      </Section>

      <Section
        title="Compliance Settings JSON"
        subtitle="Advanced editor loaded from `/reports/compliance-settings/:clientId`"
        actions={
          <div className="flex items-center gap-2">
            <button
              onClick={() => void load()}
              disabled={list.state.loading}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {list.state.loading ? "Refreshing..." : "Reload"}
            </button>
            <button
              onClick={applyJsonToForm}
              className="h-8 px-3 rounded-lg border border-slate-200 text-xs text-slate-700 hover:bg-slate-50"
            >
              Apply JSON to Form
            </button>
            <button
              onClick={() => void saveSettings()}
              disabled={saving}
              className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save Settings"}
            </button>
          </div>
        }
      >
        <textarea
          value={settingsText}
          onChange={(event) => setSettingsText(event.target.value)}
          className="w-full min-h-[320px] rounded-lg border border-slate-200 px-3 py-2 text-xs font-mono text-slate-800"
        />
      </Section>
    </div>
  );
}

export function GstTab26asPage() {
  return (
    <DatasetPage
      title="26AS"
      subtitle="Annual Information Statement — TDS/TCS credits and tax deducted at source."
      endpoint="26as"
    />
  );
}
