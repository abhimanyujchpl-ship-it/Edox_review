import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import LowerNoDeductionPage from "./LowerNoDeductionPage";
import DeducteePanTracesLoginModal from "../components/DeducteePanTracesLoginModal";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import * as XLSX from "xlsx";

type Area =
  | "deductor"
  | "upload_config"
  | "vendor"
  | "deductee"
  | "lower_no_deduction"
  | "exclusion"
  | "applicability"
  | "person"
  | "keyword"
  | "change_log";

type RecordRow = {
  id?: number;
  record_key: string;
  status: string;
  payload: Record<string, any>;
};

type MasterArea = Parameters<typeof tdsApi.listMaster>[0];

type DeductorForm = {
  tan: string;
  pan: string;
  gstin: string;
  name: string;
  nameAsPerDepartment: string;
  deductorType: string;
  address: string;
  city: string;
  state: string;
  pinCode: string;
  phoneNumber: string;
  email: string;
  authorizedName: string;
  authorizedDesignation: string;
  authorizedEmail: string;
  authorizedMobile: string;
};
type DeducteeForm = {
  name: string;
  pan: string;
  residentialStatus: string;
  personStatus: string;
  employee: "Yes" | "No";
  panValidityStatus: string;
  lastPanValidationDate: string;
};
type DeducteeRowStatus = "New" | "Modified" | "Duplicate" | "Deleted" | "Saved";
type DeducteeRowSource = "manual" | "uploaded";
type DeducteeDisplaySource = DeducteeRowSource | "edited";
type DeducteeUploadPreviewStatus = "valid" | "invalid";
type DeducteeWorkingRow = {
  local_id: string;
  id?: number;
  name: string;
  pan: string;
  residential_status: string;
  person_status: string;
  employee: "Yes" | "No";
  pan_validity_status: string;
  last_pan_validation_date: string;
  marked_deleted?: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: string;
  updated_by?: string;
  source: DeducteeRowSource;
};
type DeducteeEditableValues = Pick<
  DeducteeWorkingRow,
  "name" | "pan" | "residential_status" | "person_status" | "employee" | "pan_validity_status" | "last_pan_validation_date"
>;
type DeducteeUploadPreviewRow = {
  row_number?: number;
  status?: string;
  errors?: string[];
  payload?: Record<string, any>;
};
type DeducteeUploadPreviewResponse = {
  entity_id?: number;
  file_name?: string;
  total_rows?: number;
  valid_rows?: number;
  invalid_rows?: number;
  preview_rows?: DeducteeUploadPreviewRow[];
  errors?: Array<{ row_number?: number; message?: string }>;
};
type DeducteeUploadPreviewGridRow = {
  rowKey: string;
  rowNumber: number;
  status: DeducteeUploadPreviewStatus;
  name: string;
  pan: string;
  residentialStatus: string;
  personStatus: string;
  employee: string;
  panValidityStatus: string;
  lastPanValidationDate: string;
  errorText: string;
};
type DeducteePanValidationUpdate = {
  pan: string;
  panValidityStatus: string;
  validationDate: string;
  portalStatus?: string;
  tokenNumber?: string;
  lastUpdatedAt?: string;
};

type SaveSummaryCategory = "new" | "modified" | "deleted" | "duplicate" | "invalid";
type SaveSummarySortBy = "category" | "name" | "pan" | "status";
type SaveSummarySortDir = "asc" | "desc";
type SaveSummaryLineItem = {
  local_id: string;
  row: DeducteeWorkingRow;
  category: SaveSummaryCategory;
  rowStatus: DeducteeRowStatus;
  validationErrors: string[];
  modifiedFields: Array<{ field: string; oldValue: string; newValue: string }>;
  duplicateReason: string;
  saveable: boolean;
};

type ChangeLogChangeType = "Add" | "Modify" | "Delete";
type ChangeLogLine = {
  eventId: number;
  entityId: number;
  entityKey: string;
  sectionName: string;
  changeType: ChangeLogChangeType;
  fieldName: string;
  oldValue: string;
  newValue: string;
  changedBy: string;
  timestamp: string;
  beforeValues: Record<string, unknown>;
  details: Record<string, unknown>;
};

type ApplicabilityFrequency = "Monthly" | "Quarterly" | "Yearly";
type ApplicabilityFrequencyLimit = {
  frequency: ApplicabilityFrequency;
  limit: string;
};
type ApplicabilityRule = {
  recordKey: string;
  sectionNumber: string;
  sectionName: string;
  deductorType: string;
  deductorResidentialStatus: string;
  deductorCompanyType: string;
  deductorBusinessProfession: string;
  deductorTurnover: string;
  deducteeType: string;
  deducteeResidentialStatus: string;
  deducteeCompanyType: string;
  deducteePoem: string;
  deducteeBusinessProfession: string;
  deducteeTurnover: string;
  natureOfTransaction: string;
  singleThreshold: string;
  aggregateThreshold: string;
  frequencyLimits: ApplicabilityFrequencyLimit[];
  tdsRate: string;
  higherTdsRate: string;
  computationType: "from_zero" | "after_threshold";
  effectiveFrom: string;
  effectiveTo: string;
  expenseCategoriesCsv: string;
  timeOfDeduction: string;
  paymentMode: string;
  status: string;
};
type ApplicabilitySortState = {
  col: keyof ApplicabilityRule;
  dir: "asc" | "desc";
} | null;
type ApplicabilityFilterPopupState = {
  open: boolean;
  col: keyof ApplicabilityRule | "";
  top: number;
  left: number;
};

type PersonConfigDraft = {
  recordKey: string;
  residentPersons: string;
  nonResidentPersons: string;
  companyType: string;
  residencyStatus: string;
  domesticFlag: string;
  businessProfession: string;
  turnover: string;
};

type KeywordEditableRow = {
  local_id: string;
  record_key: string;
  nature: string;
  keywords: string;
  financial_year: string;
  status: "active" | "inactive" | "deleted";
  is_new: boolean;
  is_editing: boolean;
  edit_snapshot?: {
    nature: string;
    keywords: string;
    financial_year: string;
    status: "active" | "inactive" | "deleted";
  };
  pre_delete_status?: "active" | "inactive";
};

type UploadConfigSource = "edox_connector" | "edox_books" | "tally" | "zoho";
type UploadConfigMode = "books_template" | "ledger_upload";
type UploadConfigMultiBranch = "Yes" | "No";
type UploadConfigBranchMode = "single_tally_multiple_branches" | "multiple_tally_per_branch";
type UploadConfigEditableRow = {
  local_id: string;
  record_key: string;
  upload_mode: UploadConfigMode;
  source: UploadConfigSource;
  has_multiple_branches: UploadConfigMultiBranch;
  tally_branch_mode: UploadConfigBranchMode | "";
  branch_name: string;
  tally_name: string;
  status: "active" | "inactive" | "deleted";
  is_new: boolean;
  is_editing: boolean;
  edit_snapshot?: {
    upload_mode: UploadConfigMode;
    source: UploadConfigSource;
    has_multiple_branches: UploadConfigMultiBranch;
    tally_branch_mode: UploadConfigBranchMode | "";
    branch_name: string;
    tally_name: string;
    status: "active" | "inactive" | "deleted";
  };
  pre_delete_status?: "active" | "inactive";
};

const tabs: Array<{ key: Area; label: string }> = [
  { key: "deductor", label: "Deductor" },
  { key: "upload_config", label: "Upload Config" },
  { key: "deductee", label: "Deductee" },
  { key: "lower_no_deduction", label: "Lower / No Deduction" },
  { key: "exclusion", label: "Exclusion" },
  { key: "applicability", label: "Applicability Rules" },
  { key: "person", label: "Person" },
  { key: "keyword", label: "Keyword" },
  { key: "change_log", label: "Change Log" },
];

const personTypesByResidentialStatus: Record<"Resident" | "Non-Resident", string[]> = {
  Resident: [
    "Individual",
    "Hindu Undivided Family (HUF)",
    "Association of Person (AOP)",
    "Body of Individual (BOI)",
    "Trust",
    "Company",
    "Firm",
    "Co-operative Society",
    "Artificial Judiciary Person",
  ],
  "Non-Resident": [
    "Individual",
    "Hindu Undivided Family (HUF)",
    "Association of Person (AOP)",
    "Body of Individual (BOI)",
    "Trust",
    "Company",
    "Firm",
    "Co-operative Society",
    "Artificial Judiciary Person",
  ],
};

const personStatusStyles: Record<"Resident" | "Non-Resident", { wrap: string; title: string; chip: string }> = {
  Resident: {
    wrap: "border-emerald-200 bg-emerald-50",
    title: "text-emerald-900",
    chip: "border-emerald-200 bg-white text-emerald-900",
  },
  "Non-Resident": {
    wrap: "border-orange-200 bg-orange-50",
    title: "text-orange-900",
    chip: "border-orange-200 bg-white text-orange-900",
  },
};

const personConfig = {
  companyType: ["Indian Company", "Foreign Company"],
  residencyStatus: ["Resident", "Non-Resident", "Any"],
  businessProfession: ["Business", "Profession", "Any"],
  turnover: ["No limit", "Below Threshold", "Above Threshold", "Any"],
  domesticFlag: ["Yes", "No"],
} as const;

const personMaster = Array.from(
  new Set([
    ...personTypesByResidentialStatus.Resident,
    ...personTypesByResidentialStatus["Non-Resident"],
  ]),
);

const DEDUCTOR_TYPE_OPTIONS = [
  "Artificial Juridical Person",
  "Association of Person (AOP)",
  "Association of Person (Trust)",
  "Autonomous body (Central Govt.)",
  "Autonomous body (State Govt.)",
  "Body of Individuals",
  "Branch / Division of Company",
  "Central Government",
  "Company",
  "Firm",
  "Individual/HUF",
  "Local Authority (Central Govt.)",
  "Local Authority (State Govt.)",
  "State Government",
];

function normalizePersonType(value: string): string {
  const raw = String(value || "").trim();
  if (!raw) return "Unmapped Person";
  const matched = personMaster.find((p) => p.toLowerCase() === raw.toLowerCase());
  return matched || "Unmapped Person";
}

const defaultApplicabilityNatures = ["Work Contract", "Commission", "Profession fees"];
const applicabilityResidentialOptions = ["Resident", "Non-Resident", "Any"];
const applicabilityCompanyTypeOptions = ["Domestic", "Foreign", "Any", "Not Applicable"];
const applicabilityBusinessProfessionOptions = personConfig.businessProfession as unknown as string[];
const applicabilityTurnoverOptions = personConfig.turnover as unknown as string[];
const applicabilityPoemOptions = ["Yes", "No", "Not Applicable"];
const applicabilityComputationTypeOptions: Array<{ value: "from_zero" | "after_threshold"; label: string }> = [
  { value: "after_threshold", label: "After threshold" },
  { value: "from_zero", label: "From zero" },
];
const applicabilityFrequencyOptions: ApplicabilityFrequency[] = ["Monthly", "Quarterly", "Yearly"];
const applicabilityTimeOfDeductionOptions = [
  "Time of payment",
  "Time of payment or any",
  "Time of credit",
  "Time of credit or payment",
  "Any",
];
const applicabilityPaymentModeOptions = ["Bank", "Cash", "Cheque", "Online", "Any"];
const uploadConfigSourceOptions: Array<{ key: UploadConfigSource; label: string }> = [
  { key: "edox_connector", label: "Edox Connector" },
  { key: "edox_books", label: "Edox Books" },
  { key: "tally", label: "Tally" },
  { key: "zoho", label: "Zoho" },
];
const uploadConfigModeOptions: Array<{ key: UploadConfigMode; label: string }> = [
  { key: "books_template", label: "Books Template" },
  { key: "ledger_upload", label: "Ledger Upload" },
];
const uploadConfigBranchModeOptions: Array<{ key: UploadConfigBranchMode; label: string }> = [
  { key: "single_tally_multiple_branches", label: "Multiple branches in single tally" },
  { key: "multiple_tally_per_branch", label: "Multiple tally for each branch" },
];

const applicabilityColumns: Array<{ key: keyof ApplicabilityRule; label: string; filter: "select" | "text" }> = [
  { key: "sectionNumber", label: "Section Number", filter: "select" },
  { key: "sectionName", label: "Section Name", filter: "text" },
  { key: "deductorType", label: "Deductor Type", filter: "select" },
  { key: "deducteeType", label: "Deductee Type", filter: "select" },
  { key: "deducteePoem", label: "POEM", filter: "select" },
  { key: "natureOfTransaction", label: "Nature of Transaction", filter: "text" },
  { key: "singleThreshold", label: "Threshold (Single)", filter: "text" },
  { key: "aggregateThreshold", label: "Threshold (Aggregate)", filter: "text" },
  { key: "frequencyLimits", label: "Frequency Limit", filter: "text" },
  { key: "tdsRate", label: "TDS Rate (%)", filter: "text" },
  { key: "timeOfDeduction", label: "Time of Deduction", filter: "select" },
  { key: "paymentMode", label: "Payment Mode", filter: "select" },
];

function pick(payload: Record<string, any>, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const value = payload?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value);
    }
  }
  return fallback;
}

function normalizeApplicabilityFrequency(value: unknown): ApplicabilityFrequency | null {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "monthly" || normalized === "month") return "Monthly";
  if (normalized === "quarterly" || normalized === "quarter" || normalized === "qtr") return "Quarterly";
  if (normalized === "yearly" || normalized === "year" || normalized === "annual" || normalized === "annually") return "Yearly";
  return null;
}

function parseApplicabilityFrequencyLimits(payload: Record<string, any>): ApplicabilityFrequencyLimit[] {
  const collected: ApplicabilityFrequencyLimit[] = [];
  const seen = new Set<ApplicabilityFrequency>();
  const pushLimit = (frequencyValue: unknown, limitValue: unknown) => {
    const frequency = normalizeApplicabilityFrequency(frequencyValue);
    if (!frequency || seen.has(frequency)) return;
    const rawLimit = String(limitValue ?? "").replace(/,/g, "").trim();
    if (!rawLimit) return;
    const parsedLimit = Number(rawLimit);
    if (!Number.isFinite(parsedLimit) || parsedLimit < 0) return;
    collected.push({ frequency, limit: String(parsedLimit) });
    seen.add(frequency);
  };

  const rawFrequencyLimits =
    payload?.frequency_limits
    ?? payload?.frequencyLimits
    ?? payload?.frequency_based_limits
    ?? payload?.frequencyBasedLimits
    ?? payload?.frequency_limit_map
    ?? payload?.frequencyLimitMap
    ?? null;

  if (Array.isArray(rawFrequencyLimits)) {
    rawFrequencyLimits.forEach((entry) => {
      if (!entry || typeof entry !== "object") return;
      pushLimit(
        (entry as Record<string, unknown>).frequency
          ?? (entry as Record<string, unknown>).period
          ?? (entry as Record<string, unknown>).type,
        (entry as Record<string, unknown>).limit
          ?? (entry as Record<string, unknown>).amount
          ?? (entry as Record<string, unknown>).threshold,
      );
    });
  } else if (rawFrequencyLimits && typeof rawFrequencyLimits === "object") {
    Object.entries(rawFrequencyLimits as Record<string, unknown>).forEach(([frequencyKey, limitValue]) => {
      pushLimit(frequencyKey, limitValue);
    });
  }

  pushLimit("Monthly", payload?.monthly_frequency_limit ?? payload?.monthly_limit ?? payload?.monthly_threshold);
  pushLimit("Quarterly", payload?.quarterly_frequency_limit ?? payload?.quarterly_limit ?? payload?.quarterly_threshold);
  pushLimit("Yearly", payload?.yearly_frequency_limit ?? payload?.yearly_limit ?? payload?.yearly_threshold ?? payload?.annual_frequency_limit);

  return applicabilityFrequencyOptions
    .map((frequency) => collected.find((item) => item.frequency === frequency))
    .filter((item): item is ApplicabilityFrequencyLimit => Boolean(item));
}

function formatApplicabilityFrequencyLimits(limits: ApplicabilityFrequencyLimit[]): string {
  const valueByFrequency = new Map<ApplicabilityFrequency, string>();
  (limits || []).forEach((item) => {
    const frequency = normalizeApplicabilityFrequency(item.frequency);
    const normalizedLimit = String(item.limit ?? "").trim();
    if (!frequency || !normalizedLimit || valueByFrequency.has(frequency)) return;
    valueByFrequency.set(frequency, normalizedLimit);
  });
  return applicabilityFrequencyOptions
    .map((frequency) => {
      const limit = valueByFrequency.get(frequency);
      return limit ? `${frequency}:${limit}` : "";
    })
    .filter(Boolean)
    .join(", ");
}

function isMasterArea(area: Area): boolean {
  // Deductee uses a dedicated panel + API flow; keep it out of generic master loading.
  return ["deductor", "upload_config", "vendor", "applicability", "exclusion", "person", "keyword"].includes(area);
}

function shouldShowPoem(companyType: string, residentialStatus: string): boolean {
  const normalizedType = String(companyType || "").trim().toLowerCase();
  const normalizedResidential = String(residentialStatus || "").trim().toLowerCase();
  if (normalizedResidential === "" || normalizedResidential === "any") return false;
  return normalizedType.includes("domestic") || normalizedType.includes("foreign");
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: "asc" | "desc" | null }) {
  const tone = active || sortDir ? "text-cyan-700" : "text-slate-500";
  return (
    <span className={`inline-flex items-center gap-0.5 ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" />
      </svg>
      {sortDir && (
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="currentColor">
          {sortDir === "asc" ? <path d="M5 2L8 6H2L5 2z" /> : <path d="M2 4h6L5 8 2 4z" />}
        </svg>
      )}
    </span>
  );
}

function normalizeFilterValue(value: unknown): string {
  return String(value ?? "").trim();
}

function getApplicabilityColumnDisplayValue(rule: ApplicabilityRule, columnKey: keyof ApplicabilityRule): string {
  if (columnKey === "deducteePoem") {
    return shouldShowPoem(rule.deducteeCompanyType, rule.deducteeResidentialStatus)
      ? String(rule.deducteePoem || "Not Set")
      : "-";
  }
  if (columnKey === "frequencyLimits") {
    return formatApplicabilityFrequencyLimits(rule.frequencyLimits);
  }
  if (columnKey === "tdsRate") {
    const normalized = String(rule.tdsRate ?? "").replace(/%/g, "").trim();
    return normalized ? `${normalized}%` : "";
  }
  return String(rule[columnKey] ?? "");
}

function listToCsv(value: string[]): string {
  return value.join(", ");
}

function csvToList(value: string): string[] {
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function keywordCsvToList(value: string): string[] {
  return String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeKeywordCsv(value: string): string {
  return keywordCsvToList(value).join(", ");
}

function mergeKeywordCsv(baseCsv: string, incomingCsv: string): string {
  const merged = keywordCsvToList(baseCsv);
  const seen = new Set(merged.map((item) => item.toLowerCase()));
  keywordCsvToList(incomingCsv).forEach((item) => {
    const key = item.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    merged.push(item);
  });
  return merged.join(", ");
}

function normalizeKeywordStatus(value: unknown): "active" | "inactive" | "deleted" {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "inactive") return "inactive";
  if (normalized === "deleted") return "deleted";
  return "active";
}

function normalizeFinancialYearLabel(value: unknown): string {
  const raw = String(value || "").trim();
  if (!raw) return "";
  const upper = raw.toUpperCase().replace(/^FY\s*/i, "").replace(/\s+/g, "");
  const match = upper.match(/^(\d{4})[-/](\d{2}|\d{4})$/);
  if (match) {
    const start = match[1];
    const endRaw = match[2];
    const end = endRaw.length === 4 ? endRaw.slice(2) : endRaw;
    return `${start}-${end}`;
  }
  return upper;
}

function financialYearStartYear(value: unknown): number | null {
  const normalized = normalizeFinancialYearLabel(value);
  const match = normalized.match(/^(\d{4})-\d{2}$/);
  if (!match) return null;
  return Number(match[1]);
}

function formatFinancialYearLabel(startYear: number): string {
  const endYear = String((startYear + 1) % 100).padStart(2, "0");
  return `FY ${startYear}-${endYear}`;
}

function toDisplayFinancialYearLabel(value: unknown): string {
  const startYear = financialYearStartYear(value);
  if (startYear === null) return String(value || "").trim();
  return formatFinancialYearLabel(startYear);
}

function getCurrentFinancialYearLabel(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth(); // 0-based, April is 3.
  const startYear = month >= 3 ? year : year - 1;
  return formatFinancialYearLabel(startYear);
}

function buildFinancialYearWindow(anchorYear: unknown, yearsBack = 2, yearsAhead = 3): string[] {
  const anchorStart = financialYearStartYear(anchorYear);
  const currentStart = financialYearStartYear(getCurrentFinancialYearLabel());
  const seedStart = anchorStart ?? currentStart ?? new Date().getFullYear();
  const options: string[] = [];
  for (let year = seedStart - yearsBack; year <= seedStart + yearsAhead; year += 1) {
    options.push(formatFinancialYearLabel(year));
  }
  return options;
}

function buildSortedFinancialYearOptions(values: Iterable<unknown>): string[] {
  const set = new Set<string>();
  for (const value of values) {
    const normalized = normalizeFinancialYearLabel(value);
    if (financialYearStartYear(normalized) === null) continue;
    set.add(normalized);
  }
  return Array.from(set).sort((a, b) => {
    const left = financialYearStartYear(a);
    const right = financialYearStartYear(b);
    if (left !== null && right !== null && left !== right) return right - left;
    return a.localeCompare(b);
  });
}

function isSameFinancialYear(a: unknown, b: unknown): boolean {
  const left = normalizeFinancialYearLabel(a);
  const right = normalizeFinancialYearLabel(b);
  if (!left || !right) return false;
  return left === right;
}

function getFinancialYearDateRange(value: unknown): { start: string; end: string } {
  const startYear = financialYearStartYear(value);
  if (startYear !== null) {
    return { start: `${startYear}-04-01`, end: `${startYear + 1}-03-31` };
  }
  const now = new Date();
  const fallbackStart = now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
  return { start: `${fallbackStart}-04-01`, end: `${fallbackStart + 1}-03-31` };
}

function slugifyKey(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

function normalizeUploadConfigSource(value: unknown): UploadConfigSource {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "edox_connector" || raw === "edox connector") return "edox_connector";
  if (raw === "edox_books" || raw === "edox books") return "edox_books";
  if (raw === "zoho") return "zoho";
  return "tally";
}

function normalizeUploadConfigMultiBranch(value: unknown): UploadConfigMultiBranch {
  const raw = String(value || "").trim().toLowerCase();
  if (["yes", "y", "true", "1"].includes(raw)) return "Yes";
  return "No";
}

function normalizeUploadConfigMode(value: unknown): UploadConfigMode {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "ledger_upload" || raw === "ledger upload" || raw === "ledger") return "ledger_upload";
  return "books_template";
}

function normalizeUploadConfigBranchMode(value: unknown): UploadConfigBranchMode | "" {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "single_tally_multiple_branches") return "single_tally_multiple_branches";
  if (raw === "multiple_tally_per_branch") return "multiple_tally_per_branch";
  return "";
}

function normalizeUploadConfigStatus(value: unknown): "active" | "inactive" | "deleted" {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "deleted") return "deleted";
  if (raw === "inactive") return "inactive";
  return "active";
}

function applyUploadConfigDependencies(row: UploadConfigEditableRow): UploadConfigEditableRow {
  const next: UploadConfigEditableRow = { ...row };
  if (next.source !== "tally") {
    next.has_multiple_branches = "No";
    next.tally_branch_mode = "";
    next.branch_name = "";
    next.tally_name = "";
    return next;
  }
  if (next.has_multiple_branches !== "Yes") {
    next.has_multiple_branches = "No";
    next.tally_branch_mode = "";
    next.branch_name = "";
    return next;
  }
  if (next.tally_branch_mode !== "multiple_tally_per_branch") {
    next.branch_name = "";
  }
  if (!next.tally_branch_mode) {
    next.branch_name = "";
  }
  return next;
}

function getEmptyDeductorForm(): DeductorForm {
  return {
    tan: "",
    pan: "",
    gstin: "",
    name: "",
    nameAsPerDepartment: "",
    deductorType: "",
    address: "",
    city: "",
    state: "",
    pinCode: "",
    phoneNumber: "",
    email: "",
    authorizedName: "",
    authorizedDesignation: "",
    authorizedEmail: "",
    authorizedMobile: "",
  };
}

const DEDUCTOR_MASTER_MANDATORY_FIELDS: Array<{ key: keyof DeductorForm; label: string }> = [
  { key: "tan", label: "TAN" },
  { key: "pan", label: "PAN" },
  { key: "name", label: "Deductor Name" },
  { key: "deductorType", label: "Deductor Type" },
  { key: "address", label: "Address" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "pinCode", label: "Pin Code" },
  { key: "phoneNumber", label: "Phone Number" },
  { key: "email", label: "Email" },
  { key: "authorizedName", label: "Authorized Person Name" },
  { key: "authorizedDesignation", label: "Authorized Person Designation" },
  { key: "authorizedEmail", label: "Authorized Person Email" },
  { key: "authorizedMobile", label: "Authorized Person Mobile" },
];

function getDeductorMissingMandatoryFields(form: DeductorForm): string[] {
  return DEDUCTOR_MASTER_MANDATORY_FIELDS
    .filter((field) => !String(form[field.key] || "").trim())
    .map((field) => field.label);
}

function getDefaultPersonConfigDraft(): PersonConfigDraft {
  return {
    recordKey: "person-config",
    residentPersons: listToCsv(personTypesByResidentialStatus.Resident),
    nonResidentPersons: listToCsv(personTypesByResidentialStatus["Non-Resident"]),
    companyType: listToCsv(personConfig.companyType as unknown as string[]),
    residencyStatus: listToCsv(personConfig.residencyStatus as unknown as string[]),
    domesticFlag: listToCsv(personConfig.domesticFlag as unknown as string[]),
    businessProfession: listToCsv(personConfig.businessProfession as unknown as string[]),
    turnover: listToCsv(personConfig.turnover as unknown as string[]),
  };
}

export default function MastersConfigPage() {
  const [active, setActive] = useState<Area>("applicability");
  const [entity, setEntity] = useState(getSelectedEntityContext());
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [deductorForm, setDeductorForm] = useState<DeductorForm>(getEmptyDeductorForm());
  const [deductorMessage, setDeductorMessage] = useState("");
  const [deductorError, setDeductorError] = useState("");
  const [selectedYear, setSelectedYear] = useState(() => normalizeFinancialYearLabel(getCurrentFinancialYearLabel()));
  const [manualApplicabilityRows, setManualApplicabilityRows] = useState<ApplicabilityRule[]>([]);
  const [columnFilters, setColumnFilters] = useState<Record<string, string[]>>({});
  const [applicabilitySortState, setApplicabilitySortState] = useState<ApplicabilitySortState>(null);
  const [filterPopup, setFilterPopup] = useState<ApplicabilityFilterPopupState>({ open: false, col: "", top: 0, left: 0 });
  const [filterSearch, setFilterSearch] = useState("");
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const filterSearchInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedRowKey, setExpandedRowKey] = useState<string>("");
  const [personDraft, setPersonDraft] = useState<PersonConfigDraft>(getDefaultPersonConfigDraft());
  const [personSaving, setPersonSaving] = useState(false);
  const [keywordEditableRows, setKeywordEditableRows] = useState<KeywordEditableRow[]>([]);
  const [keywordNatureOptions, setKeywordNatureOptions] = useState<string[]>([]);
  const [keywordSaving, setKeywordSaving] = useState(false);
  const [keywordInputDrafts, setKeywordInputDrafts] = useState<Record<string, string>>({});
  const [uploadConfigRows, setUploadConfigRows] = useState<UploadConfigEditableRow[]>([]);
  const [uploadConfigSaving, setUploadConfigSaving] = useState(false);
  const [applicabilitySaving, setApplicabilitySaving] = useState(false);
  const currentFinancialYear = useMemo(() => normalizeFinancialYearLabel(getCurrentFinancialYearLabel()), []);
  const selectedYearDisplay = useMemo(() => toDisplayFinancialYearLabel(selectedYear), [selectedYear]);

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const area: MasterArea | null = isMasterArea(active) ? (active as MasterArea) : null;
      if (!area) {
        setRows([]);
        return;
      }
      if (area === "keyword") {
        const res = await tdsApi.listMaster("keyword", { q: query || undefined, status: statusFilter || undefined, entity_id: entity.entityId || undefined });
        setRows(res.rows || []);
        return;
      }
      const res = await tdsApi.listMaster(
        area,
        area === "applicability"
          ? { q: query || undefined, status: statusFilter || undefined }
          : { q: query || undefined, status: statusFilter || undefined, entity_id: entity.entityId || undefined },
      );
      setRows(res.rows || []);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to load records");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMessage("");
    setError("");
    setColumnFilters({});
    setApplicabilitySortState(null);
    setFilterPopup({ open: false, col: "", top: 0, left: 0 });
    setFilterSearch("");
    setFilterTempSelection([]);
    setExpandedRowKey("");
  }, [active]);

  useEffect(() => {
    const syncEntity = () => {
      const next = getSelectedEntityContext();
      setEntity((prev) => {
        if (prev.entityId === next.entityId && prev.entityName === next.entityName) return prev;
        return next;
      });
    };
    const onStorage = () => syncEntity();
    const onSelectedCompanyChange = () => syncEntity();
    const timer = window.setInterval(syncEntity, 1000);
    window.addEventListener("storage", onStorage);
    window.addEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    };
  }, []);

  useEffect(() => {
    setManualApplicabilityRows([]);
  }, [selectedYear]);

  useEffect(() => {
    if (active === "keyword" || isMasterArea(active)) {
      loadData();
      return;
    }
    setRows([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, entity.entityId]);

  const yearOptions = useMemo(() => {
    const fromRows = rows.map((row) => row.payload?.financial_year || row.payload?.financialYear || "");
    const normalized = buildSortedFinancialYearOptions([
      selectedYear,
      currentFinancialYear,
      ...buildFinancialYearWindow(selectedYear),
      ...fromRows,
    ]);
    return normalized.length ? normalized : [selectedYear || currentFinancialYear].filter(Boolean);
  }, [rows, selectedYear, currentFinancialYear]);

  const applicabilityBaseRows = useMemo<ApplicabilityRule[]>(() => {
    const fyDateRange = getFinancialYearDateRange(selectedYear);
    const mapped = rows
      .filter((row) => {
        const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
        return !selectedYear || isSameFinancialYear(fy, selectedYear);
      })
      .map<ApplicabilityRule>((row) => {
        const expenseCategoryValue =
          row.payload?.expense_categories ??
          row.payload?.expenseCategories ??
          row.payload?.ledger_categories ??
          row.payload?.ledgerCategories ??
          "";
        const expenseCategoriesCsv = Array.isArray(expenseCategoryValue)
          ? expenseCategoryValue.map((item: unknown) => String(item || "").trim()).filter(Boolean).join(", ")
          : String(expenseCategoryValue || "").trim();
        return {
          recordKey: row.record_key,
          sectionNumber: pick(row.payload, ["section_code", "section_number", "sectionNumber"]),
          sectionName: pick(row.payload, ["section_name", "sectionName"]),
          deductorType: pick(row.payload, ["deductor_type", "deductorType"]),
          deductorResidentialStatus: pick(row.payload, ["deductor_residential_status", "deductorResidentialStatus"], "Resident"),
          deductorCompanyType: pick(row.payload, ["deductor_company_type", "deductorCompanyType"], "Any"),
          deductorBusinessProfession: pick(row.payload, ["deductor_business_profession", "deductorBusinessProfession"], "Any"),
          deductorTurnover: pick(row.payload, ["deductor_turnover", "deductorTurnover"], "Any"),
          deducteeType: pick(row.payload, ["deductee_type", "deducteeType"]),
          deducteeResidentialStatus: pick(row.payload, ["deductee_residential_status", "deducteeResidentialStatus"], "Resident"),
          deducteeCompanyType: pick(row.payload, ["deductee_company_type", "deducteeCompanyType"], "Any"),
          deducteePoem: pick(row.payload, ["deductee_poem", "deducteePoem", "poem", "poem_status"], "Not Applicable"),
          deducteeBusinessProfession: pick(row.payload, ["deductee_business_profession", "deducteeBusinessProfession"], "Any"),
          deducteeTurnover: pick(row.payload, ["deductee_turnover", "deducteeTurnover"], "Any"),
          natureOfTransaction: pick(row.payload, ["nature_of_transaction", "natureOfTransaction", "transaction_nature"]),
          singleThreshold: pick(row.payload, ["threshold_single_transaction", "single_transaction_threshold", "transaction_threshold"], "0"),
          aggregateThreshold: pick(row.payload, ["threshold_aggregate_transaction", "aggregate_transaction_threshold", "aggregate_threshold", "pan_threshold"], "0"),
          frequencyLimits: parseApplicabilityFrequencyLimits(row.payload || {}),
          tdsRate: pick(row.payload, ["tds_rate", "default_rate", "tdsRate"], "0"),
          higherTdsRate: pick(row.payload, ["higher_rate", "higherRate", "tds_rate", "default_rate"], "0"),
          computationType: pick(row.payload, ["computation_type", "computationType"], "after_threshold") === "from_zero" ? "from_zero" : "after_threshold",
          effectiveFrom: pick(row.payload, ["effective_from", "effectiveFrom"], fyDateRange.start),
          effectiveTo: pick(row.payload, ["effective_to", "effectiveTo"], fyDateRange.end),
          expenseCategoriesCsv,
          timeOfDeduction: pick(row.payload, ["time_of_deduction", "timeOfDeduction"], ""),
          paymentMode: pick(row.payload, ["payment_mode", "paymentMode"], ""),
          status: row.status || "active",
        };
      })
      .map<ApplicabilityRule>((rule) => {
        const resolvedDeductorType = normalizePersonType(rule.deductorType);
        const resolvedDeducteeType = normalizePersonType(rule.deducteeType);

        return {
          ...rule,
          deductorType: resolvedDeductorType,
          deducteeType: resolvedDeducteeType,
        };
      });

    const merged = [...mapped, ...manualApplicabilityRows];

    const has194CCompany = merged.some(
      (rule) => String(rule.sectionNumber).trim() === "194C" && rule.deductorType === "Company" && rule.deducteeType === "Company",
    );
    const has194CIndividual = merged.some(
      (rule) => String(rule.sectionNumber).trim() === "194C" && rule.deductorType === "Company" && rule.deducteeType === "Individual",
    );
    const has194H = merged.some((rule) => String(rule.sectionNumber).trim() === "194H");
    const has194J = merged.some((rule) => String(rule.sectionNumber).trim() === "194J");
    if (!has194CCompany) {
      merged.push({
        recordKey: `seed-194c-company-${selectedYear}`,
        sectionNumber: "194C",
        sectionName: "Payments to Contractors",
        deductorType: "Company",
        deductorResidentialStatus: "Resident",
        deductorCompanyType: "Domestic",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Company",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Domestic",
        deducteePoem: "No",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Work Contract",
        singleThreshold: "30000",
        aggregateThreshold: "100000",
        frequencyLimits: [],
        tdsRate: "2",
        higherTdsRate: "2",
        computationType: "after_threshold",
        effectiveFrom: fyDateRange.start,
        effectiveTo: fyDateRange.end,
        expenseCategoriesCsv: "",
        timeOfDeduction: "Time of payment",
        paymentMode: "Bank",
        status: "active",
      });
    }
    if (!has194CIndividual) {
      merged.push({
        recordKey: `seed-194c-individual-${selectedYear}`,
        sectionNumber: "194C",
        sectionName: "Payments to Contractors",
        deductorType: "Company",
        deductorResidentialStatus: "Resident",
        deductorCompanyType: "Domestic",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Individual",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Not Applicable",
        deducteePoem: "Not Applicable",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Work Contract",
        singleThreshold: "30000",
        aggregateThreshold: "100000",
        frequencyLimits: [],
        tdsRate: "1",
        higherTdsRate: "1",
        computationType: "after_threshold",
        effectiveFrom: fyDateRange.start,
        effectiveTo: fyDateRange.end,
        expenseCategoriesCsv: "",
        timeOfDeduction: "Time of payment",
        paymentMode: "Bank",
        status: "active",
      });
    }
    if (!has194H) {
      merged.push({
        recordKey: `seed-194h-${selectedYear}`,
        sectionNumber: "194H",
        sectionName: "Commission or brokerage",
        deductorType: "Company",
        deductorResidentialStatus: "Any",
        deductorCompanyType: "Any",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Company",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Any",
        deducteePoem: "Not Applicable",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Commission",
        singleThreshold: "20000",
        aggregateThreshold: "20000",
        frequencyLimits: [],
        tdsRate: "2",
        higherTdsRate: "2",
        computationType: "after_threshold",
        effectiveFrom: fyDateRange.start,
        effectiveTo: fyDateRange.end,
        expenseCategoriesCsv: "",
        timeOfDeduction: "Time of payment or any",
        paymentMode: "Bank",
        status: "active",
      });
    }
    if (!has194J) {
      merged.push({
        recordKey: `seed-194j-${selectedYear}`,
        sectionNumber: "194J",
        sectionName: "Fees for professional or technical services",
        deductorType: "Company",
        deductorResidentialStatus: "Any",
        deductorCompanyType: "Any",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Company",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Any",
        deducteePoem: "Not Applicable",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Profession fees",
        singleThreshold: "50000",
        aggregateThreshold: "50000",
        frequencyLimits: [],
        tdsRate: "10",
        higherTdsRate: "10",
        computationType: "after_threshold",
        effectiveFrom: fyDateRange.start,
        effectiveTo: fyDateRange.end,
        expenseCategoriesCsv: "",
        timeOfDeduction: "Time of payment or any",
        paymentMode: "Bank",
        status: "active",
      });
    }

    return merged;
  }, [rows, selectedYear, manualApplicabilityRows]);

  const applicabilityFilterOptions = useMemo(() => {
    const options: Record<string, string[]> = {};
    for (const column of applicabilityColumns) {
      options[column.key] = Array.from(
        new Set(
          applicabilityBaseRows
            .map((rule) => normalizeFilterValue(getApplicabilityColumnDisplayValue(rule, column.key)))
            .filter(Boolean),
        ),
      ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    }
    return options;
  }, [applicabilityBaseRows]);

  const applicabilityRows = useMemo<ApplicabilityRule[]>(() => {
    const filtered = applicabilityBaseRows.filter((rule) =>
      applicabilityColumns.every((column) => {
        const selected = (columnFilters[column.key] || []).map(normalizeFilterValue).filter(Boolean);
        if (!selected.length) return true;
        const value = normalizeFilterValue(getApplicabilityColumnDisplayValue(rule, column.key));
        return selected.includes(value);
      }),
    );

    const sorted = [...filtered];
    if (applicabilitySortState && applicabilitySortState.col) {
      sorted.sort((a, b) => {
        const av = normalizeFilterValue(getApplicabilityColumnDisplayValue(a, applicabilitySortState.col));
        const bv = normalizeFilterValue(getApplicabilityColumnDisplayValue(b, applicabilitySortState.col));
        return applicabilitySortState.dir === "asc"
          ? av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" })
          : bv.localeCompare(av, undefined, { numeric: true, sensitivity: "base" });
      });
    }
    return sorted;
  }, [applicabilityBaseRows, columnFilters, applicabilitySortState]);

  function addApplicabilityUiRow() {
    const now = Date.now();
    const fyDateRange = getFinancialYearDateRange(selectedYear);
    const normalizedYearKey = normalizeFinancialYearLabel(selectedYear).replace(/[^a-zA-Z0-9-]/g, "-") || "fy";
    const newRow: ApplicabilityRule = {
      recordKey: `ui-${normalizedYearKey}-${now}`,
      sectionNumber: "",
      sectionName: "",
      deductorType: "Company",
      deductorResidentialStatus: "Resident",
      deductorCompanyType: "Domestic",
      deductorBusinessProfession: "Any",
      deductorTurnover: "No limit",
      deducteeType: "Company",
      deducteeResidentialStatus: "Resident",
      deducteeCompanyType: "Domestic",
      deducteePoem: "Not Applicable",
      deducteeBusinessProfession: "Any",
      deducteeTurnover: "No limit",
      natureOfTransaction: "",
      singleThreshold: "0",
      aggregateThreshold: "0",
      frequencyLimits: [],
      tdsRate: "0",
      higherTdsRate: "0",
      computationType: "after_threshold",
      effectiveFrom: fyDateRange.start,
      effectiveTo: fyDateRange.end,
      expenseCategoriesCsv: "",
      timeOfDeduction: "",
      paymentMode: "",
      status: "active",
    };
    setManualApplicabilityRows((prev) => [newRow, ...prev]);
    setExpandedRowKey(newRow.recordKey);
    setMessage("Added one row to UI table.");
  }

  function isApplicabilityUiRow(recordKey: string): boolean {
    return String(recordKey || "").startsWith("ui-");
  }

  function updateApplicabilityUiRow(recordKey: string, patch: Partial<ApplicabilityRule>) {
    setManualApplicabilityRows((prev) => prev.map((row) => (row.recordKey === recordKey ? { ...row, ...patch } : row)));
  }

  function addApplicabilityFrequencyLimit(recordKey: string) {
    setManualApplicabilityRows((prev) =>
      prev.map((row) => {
        if (row.recordKey !== recordKey) return row;
        const used = new Set(row.frequencyLimits.map((item) => item.frequency));
        const nextFrequency = applicabilityFrequencyOptions.find((option) => !used.has(option));
        if (!nextFrequency) return row;
        return {
          ...row,
          frequencyLimits: [...row.frequencyLimits, { frequency: nextFrequency, limit: "" }],
        };
      }),
    );
  }

  function updateApplicabilityFrequencyLimit(
    recordKey: string,
    index: number,
    patch: Partial<ApplicabilityFrequencyLimit>,
  ) {
    setManualApplicabilityRows((prev) =>
      prev.map((row) => {
        if (row.recordKey !== recordKey) return row;
        const nextFrequencyLimits = row.frequencyLimits.map((item, itemIndex) => {
          if (itemIndex !== index) return item;
          const nextFrequency = patch.frequency ? normalizeApplicabilityFrequency(patch.frequency) || item.frequency : item.frequency;
          return {
            ...item,
            frequency: nextFrequency,
            limit: patch.limit !== undefined ? patch.limit : item.limit,
          };
        });
        return { ...row, frequencyLimits: nextFrequencyLimits };
      }),
    );
  }

  function removeApplicabilityFrequencyLimit(recordKey: string, index: number) {
    setManualApplicabilityRows((prev) =>
      prev.map((row) => {
        if (row.recordKey !== recordKey) return row;
        return {
          ...row,
          frequencyLimits: row.frequencyLimits.filter((_, itemIndex) => itemIndex !== index),
        };
      }),
    );
  }

  function removeApplicabilityUiRow(recordKey: string) {
    setManualApplicabilityRows((prev) => prev.filter((row) => row.recordKey !== recordKey));
    setExpandedRowKey((prev) => (prev === recordKey ? "" : prev));
    setMessage("Removed unsaved applicability row.");
  }

  function parseApplicabilityNumber(value: string): number | null {
    const normalized = String(value || "").trim();
    if (!normalized) return null;
    const parsed = Number(normalized);
    if (!Number.isFinite(parsed)) return null;
    return parsed;
  }

  function validateApplicabilityRule(rule: ApplicabilityRule): string[] {
    const issues: string[] = [];
    if (!rule.sectionNumber.trim()) issues.push("Section Number is required.");
    if (!rule.sectionName.trim()) issues.push("Section Name is required.");
    if (!rule.deductorType.trim()) issues.push("Deductor Type is required.");
    if (!rule.deducteeType.trim()) issues.push("Deductee Type is required.");
    if (!rule.natureOfTransaction.trim()) issues.push("Nature of Transaction is required.");
    if (!rule.timeOfDeduction.trim()) issues.push("Time of Deduction is required.");
    if (!rule.paymentMode.trim()) issues.push("Payment Mode is required.");

    const singleThreshold = parseApplicabilityNumber(rule.singleThreshold);
    const aggregateThreshold = parseApplicabilityNumber(rule.aggregateThreshold);
    const defaultRate = parseApplicabilityNumber(rule.tdsRate);
    const higherRate = parseApplicabilityNumber(rule.higherTdsRate);
    const frequencyRows = rule.frequencyLimits || [];
    const seenFrequency = new Set<ApplicabilityFrequency>();

    if (singleThreshold === null || singleThreshold < 0) issues.push("Threshold (Single) must be a non-negative number.");
    if (aggregateThreshold === null || aggregateThreshold < 0) issues.push("Threshold (Aggregate) must be a non-negative number.");
    if (defaultRate === null || defaultRate < 0 || defaultRate > 100) issues.push("TDS Rate must be between 0 and 100.");
    if (higherRate === null || higherRate < 0 || higherRate > 100) issues.push("Higher TDS Rate must be between 0 and 100.");
    if (defaultRate !== null && higherRate !== null && higherRate < defaultRate) {
      issues.push("Higher TDS Rate must be greater than or equal to TDS Rate.");
    }

    const isValidDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "").trim()) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
    if (!isValidDate(rule.effectiveFrom)) issues.push("Effective From must be in YYYY-MM-DD format.");
    if (!isValidDate(rule.effectiveTo)) issues.push("Effective To must be in YYYY-MM-DD format.");
    if (isValidDate(rule.effectiveFrom) && isValidDate(rule.effectiveTo)) {
      const startTime = Date.parse(`${rule.effectiveFrom}T00:00:00Z`);
      const endTime = Date.parse(`${rule.effectiveTo}T00:00:00Z`);
      if (endTime < startTime) issues.push("Effective To cannot be earlier than Effective From.");
    }
    if (!["from_zero", "after_threshold"].includes(rule.computationType)) {
      issues.push("Computation Type must be either from_zero or after_threshold.");
    }
    if (frequencyRows.length > applicabilityFrequencyOptions.length) {
      issues.push("Frequency limits can contain only Monthly, Quarterly, and Yearly entries.");
    }
    frequencyRows.forEach((item, index) => {
      const frequency = normalizeApplicabilityFrequency(item.frequency);
      if (!frequency) {
        issues.push(`Frequency row ${index + 1}: choose Monthly, Quarterly, or Yearly.`);
        return;
      }
      if (seenFrequency.has(frequency)) {
        issues.push(`Frequency "${frequency}" can be added only once.`);
        return;
      }
      seenFrequency.add(frequency);
      const parsedFrequencyLimit = parseApplicabilityNumber(item.limit);
      if (parsedFrequencyLimit === null || parsedFrequencyLimit < 0) {
        issues.push(`${frequency} frequency limit must be a non-negative number.`);
      }
    });

    return issues;
  }

  function buildApplicabilityPayload(rule: ApplicabilityRule): Record<string, unknown> {
    const defaultRate = Number(rule.tdsRate);
    const higherRate = Number(rule.higherTdsRate);
    const transactionThreshold = Number(rule.singleThreshold);
    const panThreshold = Number(rule.aggregateThreshold);
    const normalizedFinancialYear = normalizeFinancialYearLabel(selectedYear);
    const expenseCategories = csvToList(rule.expenseCategoriesCsv);
    const normalizedFrequencyLimits = (rule.frequencyLimits || [])
      .map((item) => {
        const frequency = normalizeApplicabilityFrequency(item.frequency);
        const limit = parseApplicabilityNumber(item.limit);
        if (!frequency || limit === null || limit < 0) return null;
        return { frequency, limit };
      })
      .filter((item): item is { frequency: ApplicabilityFrequency; limit: number } => Boolean(item));
    const frequencyLimitMap = normalizedFrequencyLimits.reduce<Record<string, number>>((acc, item) => {
      acc[item.frequency.toLowerCase()] = item.limit;
      return acc;
    }, {});
    const deducteePoem = shouldShowPoem(rule.deducteeCompanyType, rule.deducteeResidentialStatus)
      ? String(rule.deducteePoem || "Not Applicable")
      : "Not Applicable";

    return {
      financial_year: normalizedFinancialYear,
      section_code: String(rule.sectionNumber || "").trim().toUpperCase(),
      section_number: String(rule.sectionNumber || "").trim().toUpperCase(),
      section_name: String(rule.sectionName || "").trim(),
      deductor_type: String(rule.deductorType || "").trim(),
      deductor_residential_status: String(rule.deductorResidentialStatus || "Resident").trim(),
      deductor_company_type: String(rule.deductorCompanyType || "Any").trim(),
      deductor_business_profession: String(rule.deductorBusinessProfession || "Any").trim(),
      deductor_turnover: String(rule.deductorTurnover || "Any").trim(),
      deductee_type: String(rule.deducteeType || "").trim(),
      deductee_residential_status: String(rule.deducteeResidentialStatus || "Resident").trim(),
      deductee_company_type: String(rule.deducteeCompanyType || "Any").trim(),
      deductee_poem: deducteePoem,
      deductee_business_profession: String(rule.deducteeBusinessProfession || "Any").trim(),
      deductee_turnover: String(rule.deducteeTurnover || "Any").trim(),
      nature_of_transaction: String(rule.natureOfTransaction || "").trim(),
      threshold_single_transaction: transactionThreshold,
      threshold_aggregate_transaction: panThreshold,
      tds_rate: defaultRate,
      time_of_deduction: String(rule.timeOfDeduction || "").trim(),
      payment_mode: String(rule.paymentMode || "").trim(),
      default_rate: defaultRate,
      higher_rate: higherRate,
      transaction_threshold: transactionThreshold,
      pan_threshold: panThreshold,
      computation_type: rule.computationType,
      effective_from: rule.effectiveFrom,
      effective_to: rule.effectiveTo,
      expense_categories: expenseCategories,
      ledger_categories: expenseCategories,
      frequency_limits: normalizedFrequencyLimits.map((item) => ({ frequency: item.frequency.toLowerCase(), limit: item.limit })),
      frequency_limit_map: frequencyLimitMap,
      ...(frequencyLimitMap.monthly !== undefined ? { monthly_frequency_limit: frequencyLimitMap.monthly } : {}),
      ...(frequencyLimitMap.quarterly !== undefined ? { quarterly_frequency_limit: frequencyLimitMap.quarterly } : {}),
      ...(frequencyLimitMap.yearly !== undefined ? { yearly_frequency_limit: frequencyLimitMap.yearly } : {}),
    };
  }

  async function saveApplicabilityRule(rule: ApplicabilityRule) {
    const payload = buildApplicabilityPayload(rule);
    await tdsApi.saveMaster("applicability", rule.recordKey, payload, rule.status || "active");
  }

  async function saveApplicabilityUiRow(recordKey: string) {
    const target = manualApplicabilityRows.find((row) => row.recordKey === recordKey);
    if (!target) return;
    const issues = validateApplicabilityRule(target);
    if (issues.length) {
      setExpandedRowKey(recordKey);
      setError(issues.join(" "));
      return;
    }

    setError("");
    setMessage("");
    setApplicabilitySaving(true);
    try {
      await saveApplicabilityRule(target);
      setManualApplicabilityRows((prev) => prev.filter((row) => row.recordKey !== recordKey));
      await loadData();
      setMessage("Applicability rule saved.");
      setExpandedRowKey("");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to save applicability rule");
    } finally {
      setApplicabilitySaving(false);
    }
  }

  async function saveAddedApplicabilityRows() {
    setError("");
    setMessage("");
    if (!manualApplicabilityRows.length) {
      setError("No added applicability rows available to save.");
      return;
    }

    for (const rule of manualApplicabilityRows) {
      const issues = validateApplicabilityRule(rule);
      if (issues.length) {
        setExpandedRowKey(rule.recordKey);
        setError(`Row ${rule.sectionNumber || "new"}: ${issues.join(" ")}`);
        return;
      }
    }

    setApplicabilitySaving(true);
    try {
      const savedKeys: string[] = [];
      const failedMessages: string[] = [];
      for (const rule of manualApplicabilityRows) {
        try {
          await saveApplicabilityRule(rule);
          savedKeys.push(rule.recordKey);
        } catch (e: any) {
          const detail = e?.response?.data?.detail || e?.message || "Unable to save";
          failedMessages.push(`${rule.sectionNumber || rule.recordKey}: ${detail}`);
        }
      }

      if (savedKeys.length) {
        setManualApplicabilityRows((prev) => prev.filter((row) => !savedKeys.includes(row.recordKey)));
        await loadData();
        setMessage(`Saved ${savedKeys.length} applicability rule(s).`);
      }
      if (failedMessages.length) {
        setError(`Failed to save ${failedMessages.length} row(s): ${failedMessages.join(" | ")}`);
      }
    } finally {
      setApplicabilitySaving(false);
    }
  }

  useEffect(() => {
    if (active !== "person") return;
    const first = (rows || []).find((row) => String(row.status || "").toLowerCase() !== "deleted");
    if (!first) {
      setPersonDraft(getDefaultPersonConfigDraft());
      return;
    }
    const payload = first.payload || {};
    const personTypes = (payload.person_types_by_residential_status || {}) as Record<string, unknown>;
    const companyCfg = (payload.company_config || {}) as Record<string, unknown>;
    const resident = Array.isArray(personTypes.Resident) ? (personTypes.Resident as string[]) : personTypesByResidentialStatus.Resident;
    const nonResident = Array.isArray(personTypes["Non-Resident"]) ? (personTypes["Non-Resident"] as string[]) : personTypesByResidentialStatus["Non-Resident"];
    const companyType = Array.isArray(companyCfg.companyType) ? (companyCfg.companyType as string[]) : (personConfig.companyType as unknown as string[]);
    const residencyStatus = Array.isArray(companyCfg.residencyStatus) ? (companyCfg.residencyStatus as string[]) : (personConfig.residencyStatus as unknown as string[]);
    const domesticFlag = Array.isArray(companyCfg.domesticFlag) ? (companyCfg.domesticFlag as string[]) : (personConfig.domesticFlag as unknown as string[]);
    const businessProfession = Array.isArray(companyCfg.businessProfession) ? (companyCfg.businessProfession as string[]) : (personConfig.businessProfession as unknown as string[]);
    const turnover = Array.isArray(companyCfg.turnover) ? (companyCfg.turnover as string[]) : (personConfig.turnover as unknown as string[]);
    setPersonDraft({
      recordKey: String(first.record_key || "person-config"),
      residentPersons: listToCsv(resident),
      nonResidentPersons: listToCsv(nonResident),
      companyType: listToCsv(companyType),
      residencyStatus: listToCsv(residencyStatus),
      domesticFlag: listToCsv(domesticFlag),
      businessProfession: listToCsv(businessProfession),
      turnover: listToCsv(turnover),
    });
  }, [active, rows]);

  useEffect(() => {
    if (active !== "upload_config") return;
    const mapped = (rows || []).map((row, idx) => {
      const uploadMode = normalizeUploadConfigMode(
        pick(row.payload, ["upload_mode", "upload_type", "books_template_or_ledger_upload"], "books_template"),
      );
      const source = normalizeUploadConfigSource(pick(row.payload, ["source", "data_source"], "tally"));
      const hasMultipleBranches = normalizeUploadConfigMultiBranch(
        row.payload?.has_multiple_branches ?? row.payload?.multiple_branches ?? row.payload?.is_multiple_branch ?? false,
      );
      const branchMode = normalizeUploadConfigBranchMode(
        pick(row.payload, ["tally_branch_mode", "branch_mode", "tally_mode"], ""),
      );
      const nextRow: UploadConfigEditableRow = {
        local_id: `uc-${row.id || row.record_key || idx}`,
        record_key: String(row.record_key || ""),
        upload_mode: uploadMode,
        source,
        has_multiple_branches: hasMultipleBranches,
        tally_branch_mode: branchMode,
        branch_name: pick(row.payload, ["branch_name", "branch"], ""),
        tally_name: pick(row.payload, ["tally_name", "tally"], ""),
        status: normalizeUploadConfigStatus(row.status),
        is_new: false,
        is_editing: false,
      };
      return applyUploadConfigDependencies(nextRow);
    });
    setUploadConfigRows(mapped);
  }, [active, rows]);

  useEffect(() => {
    if (active !== "upload_config") return;
    if (uploadConfigRows.length > 0) return;
    setUploadConfigRows([
      {
        local_id: `uc-default-${Date.now()}`,
        record_key: "",
        upload_mode: "books_template",
        source: "tally",
        has_multiple_branches: "No",
        tally_branch_mode: "",
        branch_name: "",
        tally_name: "",
        status: "active",
        is_new: true,
        is_editing: true,
      },
    ]);
  }, [active, uploadConfigRows.length]);

  useEffect(() => {
    if (active !== "keyword") return;
    const mapped = (rows || [])
      .filter((row) => {
        const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
        return !selectedYear || isSameFinancialYear(fy, selectedYear);
      })
      .map((row, idx) => {
        const rawKeywords = row.payload?.keywords ?? row.payload?.keyword_set ?? row.payload?.nature_keywords ?? row.payload?.keyword ?? "";
        const normalizedKeywords = Array.isArray(rawKeywords)
          ? rawKeywords.map((x: unknown) => String(x).trim()).filter(Boolean).join(", ")
          : normalizeKeywordCsv(String(rawKeywords || ""));
        return {
          local_id: `kw-${row.id || row.record_key || idx}`,
          record_key: String(row.record_key || ""),
          nature: pick(row.payload, ["nature_of_transaction", "nature", "natureOfTransaction", "transaction_nature"], ""),
          keywords: normalizedKeywords,
          financial_year: normalizeFinancialYearLabel(
            row.payload?.financial_year || row.payload?.financialYear || selectedYear || "",
          ) || selectedYear,
          status: normalizeKeywordStatus(row.status),
          is_new: false,
          is_editing: false,
        } as KeywordEditableRow;
      });
    setKeywordEditableRows(mapped);
    setKeywordInputDrafts({});
  }, [active, rows, selectedYear]);

  useEffect(() => {
    if (active !== "keyword") return;
    let cancelled = false;

    async function loadKeywordNatureOptions() {
      try {
        const res = await tdsApi.listMaster("applicability");
        const optionMap = new Map<string, string>();
        const addOption = (value: unknown) => {
          const next = String(value || "").trim();
          if (!next) return;
          const key = next.toLowerCase();
          if (!optionMap.has(key)) optionMap.set(key, next);
        };
        defaultApplicabilityNatures.forEach(addOption);
        manualApplicabilityRows.forEach((rule) => addOption(rule.natureOfTransaction));
        (rows || []).forEach((row: RecordRow) => {
          if (String(row.status || "").trim().toLowerCase() === "deleted") return;
          const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
          if (selectedYear && fy && !isSameFinancialYear(fy, selectedYear)) return;
          addOption(pick(row.payload, ["nature_of_transaction", "nature", "natureOfTransaction", "transaction_nature"], ""));
        });
        (res.rows || []).forEach((row: RecordRow) => {
          if (String(row.status || "").trim().toLowerCase() === "deleted") return;
          const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
          if (selectedYear && fy && !isSameFinancialYear(fy, selectedYear)) return;
          const nature = pick(row.payload, ["nature_of_transaction", "natureOfTransaction", "transaction_nature", "nature"], "").trim();
          addOption(nature);
        });
        const options = Array.from(optionMap.values()).sort((a, b) => a.localeCompare(b));
        if (!cancelled) setKeywordNatureOptions(options);
      } catch {
        if (!cancelled) {
          const optionMap = new Map<string, string>();
          const addOption = (value: unknown) => {
            const next = String(value || "").trim();
            if (!next) return;
            const key = next.toLowerCase();
            if (!optionMap.has(key)) optionMap.set(key, next);
          };
          defaultApplicabilityNatures.forEach(addOption);
          manualApplicabilityRows.forEach((rule) => addOption(rule.natureOfTransaction));
          (rows || []).forEach((row: RecordRow) => {
            if (String(row.status || "").trim().toLowerCase() === "deleted") return;
            const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
            if (selectedYear && fy && !isSameFinancialYear(fy, selectedYear)) return;
            addOption(pick(row.payload, ["nature_of_transaction", "nature", "natureOfTransaction", "transaction_nature"], ""));
          });
          setKeywordNatureOptions(Array.from(optionMap.values()).sort((a, b) => a.localeCompare(b)));
        }
      }
    }

    loadKeywordNatureOptions();
    return () => {
      cancelled = true;
    };
  }, [active, selectedYear, entity.entityId, manualApplicabilityRows, rows]);

  const applicabilityColumnLabels = useMemo(
    () => Object.fromEntries(applicabilityColumns.map((column) => [column.key, column.label])) as Record<string, string>,
    [],
  );

  const closeFilterPopup = () => {
    setFilterPopup({ open: false, col: "", top: 0, left: 0 });
    setFilterSearch("");
  };

  const getSelectedFiltersForColumn = (col: keyof ApplicabilityRule): string[] => columnFilters[col] || [];

  const applyFilterSelection = (col: keyof ApplicabilityRule, selection: string[]) => {
    const allOptions = (applicabilityFilterOptions[col] || []).map(normalizeFilterValue).filter(Boolean);
    const normalizedSelection = Array.from(new Set(selection.map(normalizeFilterValue).filter(Boolean)));
    const shouldClear = normalizedSelection.length === 0 || (allOptions.length > 0 && allOptions.every((option) => normalizedSelection.includes(option)));
    const nextValues = shouldClear ? [] : normalizedSelection;
    setColumnFilters((prev) => {
      const next = { ...prev };
      if (nextValues.length) next[col] = nextValues;
      else delete next[col];
      return next;
    });
  };

  const isColumnFiltered = (col: keyof ApplicabilityRule): boolean => Boolean(getSelectedFiltersForColumn(col).length);
  const sortDirForColumn = (col: keyof ApplicabilityRule): "asc" | "desc" | null =>
    applicabilitySortState && applicabilitySortState.col === col ? applicabilitySortState.dir : null;

  const openFilterPopup = (col: keyof ApplicabilityRule, anchorEl?: HTMLElement | null) => {
    const current = getSelectedFiltersForColumn(col);
    const fallbackAll = applicabilityFilterOptions[col] || [];
    const popupWidth = 360;
    const viewportPadding = 12;
    const popupGap = 8;
    let top = Math.max(viewportPadding, Math.round(window.innerHeight * 0.2));
    let left = Math.max(viewportPadding, Math.round((window.innerWidth - popupWidth) / 2));
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      const canOpenBelow = rect.bottom + popupGap + 320 <= window.innerHeight - viewportPadding;
      top = canOpenBelow
        ? Math.round(rect.bottom + popupGap)
        : Math.max(viewportPadding, Math.round(rect.top - popupGap - 420));
      left = Math.round(rect.left);
    }
    left = Math.min(Math.max(viewportPadding, left), window.innerWidth - popupWidth - viewportPadding);
    setFilterTempSelection(current.length ? [...current] : [...fallbackAll]);
    setFilterSearch("");
    setFilterPopup({ open: true, col, top, left });
  };

  const popupOptions = useMemo(() => {
    if (!filterPopup.open || !filterPopup.col) return [];
    const options = applicabilityFilterOptions[filterPopup.col] || [];
    return options.filter((value) => value.toLowerCase().includes(filterSearch.toLowerCase()));
  }, [filterPopup, filterSearch, applicabilityFilterOptions]);

  const isDeductorConfigured = useMemo(() => {
    return getDeductorMissingMandatoryFields(deductorForm).length === 0;
  }, [deductorForm]);

  const primaryUploadConfigRow = useMemo(
    () => uploadConfigRows.find((row) => row.status !== "deleted") || uploadConfigRows[0] || null,
    [uploadConfigRows],
  );

  const isUploadConfigPerBranchMode = useMemo(
    () =>
      Boolean(
        primaryUploadConfigRow
        && primaryUploadConfigRow.source === "tally"
        && primaryUploadConfigRow.has_multiple_branches === "Yes"
        && primaryUploadConfigRow.tally_branch_mode === "multiple_tally_per_branch",
      ),
    [primaryUploadConfigRow],
  );

  const isUploadConfigTallyMode = useMemo(
    () => Boolean(primaryUploadConfigRow && primaryUploadConfigRow.source === "tally"),
    [primaryUploadConfigRow],
  );

  const canAddUploadConfigRow = useMemo(() => {
    return isUploadConfigPerBranchMode;
  }, [isUploadConfigPerBranchMode]);

  function updatePrimaryUploadConfig(patch: Partial<UploadConfigEditableRow>) {
    setUploadConfigRows((prev) => {
      if (!prev.length) return prev;
      const primaryIdx = prev.findIndex((row) => row.status !== "deleted");
      const targetIdx = primaryIdx >= 0 ? primaryIdx : 0;

      return prev.map((row, idx) => {
        const globalPatch: Partial<UploadConfigEditableRow> = {};
        if (patch.upload_mode !== undefined) globalPatch.upload_mode = patch.upload_mode;
        if (patch.source !== undefined) globalPatch.source = patch.source;
        if (patch.has_multiple_branches !== undefined) globalPatch.has_multiple_branches = patch.has_multiple_branches;
        if (patch.tally_branch_mode !== undefined) globalPatch.tally_branch_mode = patch.tally_branch_mode;

        if (idx !== targetIdx) {
          if (!Object.keys(globalPatch).length) return row;
          return applyUploadConfigDependencies({ ...row, ...globalPatch });
        }
        const next = applyUploadConfigDependencies({ ...row, ...patch });
        if (patch.status && patch.status !== "deleted") next.pre_delete_status = undefined;
        return next;
      });
    });
  }

  function updatePrimaryUploadConfigTallyName(value: string) {
    setUploadConfigRows((prev) => {
      if (!prev.length) return prev;
      const primaryIdx = prev.findIndex((row) => row.status !== "deleted");
      const targetIdx = primaryIdx >= 0 ? primaryIdx : 0;
      return prev.map((row, idx) => (idx === targetIdx ? { ...row, tally_name: value } : row));
    });
  }

  function updateDeductorField<K extends keyof DeductorForm>(key: K, value: DeductorForm[K]) {
    setDeductorForm((prev) => ({ ...prev, [key]: value }));
  }

  useEffect(() => {
    if (active !== "deductor") return;
    const first = (rows || []).find((row) => String(row.status || "").toLowerCase() !== "deleted");
    if (!first) {
      setDeductorForm(getEmptyDeductorForm());
      return;
    }
    const payload = first.payload || {};
    setDeductorForm({
      tan: pick(payload, ["tan", "deductor_tan"]),
      pan: pick(payload, ["pan", "deductor_pan"]),
      gstin: pick(payload, ["gstin", "deductor_gstin"]),
      name: pick(payload, ["name", "deductor_name"]),
      nameAsPerDepartment: pick(payload, ["name_as_per_department", "nameAsPerDepartment", "name_as_per_department_records"]),
      deductorType: pick(payload, ["deductor_type", "deductorType"]),
      address: pick(payload, ["address"]),
      city: pick(payload, ["city"]),
      state: pick(payload, ["state"]),
      pinCode: pick(payload, ["pin_code", "pinCode"]),
      phoneNumber: pick(payload, ["phone_number", "phoneNumber"]),
      email: pick(payload, ["email"]),
      authorizedName: pick(payload, ["authorized_name", "authorizedName"]),
      authorizedDesignation: pick(payload, ["authorized_designation", "authorizedDesignation"]),
      authorizedEmail: pick(payload, ["authorized_email", "authorizedEmail"]),
      authorizedMobile: pick(payload, ["authorized_mobile", "authorizedMobile"]),
    });
  }, [active, rows]);

  function clearDeductorForm() {
    setDeductorForm(getEmptyDeductorForm());
    setDeductorMessage("");
    setDeductorError("");
  }

  async function saveDeductor() {
    setDeductorMessage("");
    setDeductorError("");
    const missingFields = getDeductorMissingMandatoryFields(deductorForm);
    if (missingFields.length > 0) {
      setDeductorError(`Fill mandatory fields first: ${missingFields.join(", ")}`);
      return;
    }
    try {
      await tdsApi.saveMaster(
        "deductor",
        deductorForm.tan.trim().toUpperCase(),
        {
          tan: deductorForm.tan.trim().toUpperCase(),
          pan: deductorForm.pan.trim().toUpperCase(),
          gstin: deductorForm.gstin.trim(),
          name: deductorForm.name.trim(),
          name_as_per_department: deductorForm.nameAsPerDepartment.trim(),
          name_as_per_department_records: deductorForm.nameAsPerDepartment.trim(),
          deductor_type: deductorForm.deductorType.trim(),
          address: deductorForm.address.trim(),
          city: deductorForm.city.trim(),
          state: deductorForm.state.trim(),
          pin_code: deductorForm.pinCode.trim(),
          phone_number: deductorForm.phoneNumber.trim(),
          telephone: deductorForm.phoneNumber.trim(),
          email: deductorForm.email.trim(),
          authorized_name: deductorForm.authorizedName.trim(),
          authorized_designation: deductorForm.authorizedDesignation.trim(),
          authorized_email: deductorForm.authorizedEmail.trim(),
          authorized_mobile: deductorForm.authorizedMobile.trim(),
          responsible_person_name: deductorForm.authorizedName.trim(),
          responsible_person_designation: deductorForm.authorizedDesignation.trim(),
          responsible_person_email: deductorForm.authorizedEmail.trim(),
          responsible_person_mobile: deductorForm.authorizedMobile.trim(),
          responsible_person_pan: deductorForm.pan.trim().toUpperCase(),
        },
        "active",
        entity.entityId || undefined,
      );
      await loadData();
      setDeductorMessage("Deductor saved.");
    } catch (e: any) {
      setDeductorError(e?.response?.data?.detail || e?.message || "Unable to save deductor");
    }
  }

  function updatePersonDraft<K extends keyof PersonConfigDraft>(key: K, value: PersonConfigDraft[K]) {
    setPersonDraft((prev) => ({ ...prev, [key]: value }));
  }

  function resetPersonDraft() {
    const first = (rows || []).find((row) => String(row.status || "").toLowerCase() !== "deleted");
    if (!first) {
      setPersonDraft(getDefaultPersonConfigDraft());
      return;
    }
    const payload = first.payload || {};
    const personTypes = (payload.person_types_by_residential_status || {}) as Record<string, unknown>;
    const companyCfg = (payload.company_config || {}) as Record<string, unknown>;
    setPersonDraft({
      recordKey: String(first.record_key || "person-config"),
      residentPersons: listToCsv(Array.isArray(personTypes.Resident) ? (personTypes.Resident as string[]) : personTypesByResidentialStatus.Resident),
      nonResidentPersons: listToCsv(Array.isArray(personTypes["Non-Resident"]) ? (personTypes["Non-Resident"] as string[]) : personTypesByResidentialStatus["Non-Resident"]),
      companyType: listToCsv(Array.isArray(companyCfg.companyType) ? (companyCfg.companyType as string[]) : (personConfig.companyType as unknown as string[])),
      residencyStatus: listToCsv(Array.isArray(companyCfg.residencyStatus) ? (companyCfg.residencyStatus as string[]) : (personConfig.residencyStatus as unknown as string[])),
      domesticFlag: listToCsv(Array.isArray(companyCfg.domesticFlag) ? (companyCfg.domesticFlag as string[]) : (personConfig.domesticFlag as unknown as string[])),
      businessProfession: listToCsv(Array.isArray(companyCfg.businessProfession) ? (companyCfg.businessProfession as string[]) : (personConfig.businessProfession as unknown as string[])),
      turnover: listToCsv(Array.isArray(companyCfg.turnover) ? (companyCfg.turnover as string[]) : (personConfig.turnover as unknown as string[])),
    });
  }

  async function savePersonConfig() {
    setError("");
    setMessage("");
    const resident = csvToList(personDraft.residentPersons);
    const nonResident = csvToList(personDraft.nonResidentPersons);
    if (!resident.length || !nonResident.length) {
      setError("Resident and Non-Resident person lists are required.");
      return;
    }
    setPersonSaving(true);
    try {
      const recordKey = personDraft.recordKey.trim() || "person-config";
      await tdsApi.saveMaster(
        "person",
        recordKey,
        {
          person_types_by_residential_status: {
            Resident: resident,
            "Non-Resident": nonResident,
          },
          company_config: {
            companyType: csvToList(personDraft.companyType),
            residencyStatus: csvToList(personDraft.residencyStatus),
            domesticFlag: csvToList(personDraft.domesticFlag),
            businessProfession: csvToList(personDraft.businessProfession),
            turnover: csvToList(personDraft.turnover),
          },
        },
        "active",
        entity.entityId || undefined,
      );
      await loadData();
      setMessage("Person configuration saved.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to save person configuration");
    } finally {
      setPersonSaving(false);
    }
  }

  function addUploadConfigRow() {
    setError("");
    setUploadConfigRows((prev) => {
      const base = prev.find((row) => row.status !== "deleted") || prev[0];
      const uploadMode = base?.upload_mode || "books_template";
      const source = base?.source || "tally";
      const hasMultiple = base?.has_multiple_branches || "No";
      const branchMode = base?.tally_branch_mode || "";
      return [
        {
          local_id: `uc-new-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
          record_key: "",
          upload_mode: uploadMode,
          source,
          has_multiple_branches: hasMultiple,
          tally_branch_mode: branchMode,
          branch_name: "",
          tally_name: "",
          status: "active",
          is_new: true,
          is_editing: true,
        },
        ...prev,
      ];
    });
  }

  function updateUploadConfigRow(localId: string, patch: Partial<UploadConfigEditableRow>) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        const next = applyUploadConfigDependencies({ ...row, ...patch });
        if (patch.status && patch.status !== "deleted") next.pre_delete_status = undefined;
        return next;
      }),
    );
  }

  function startUploadConfigRowEdit(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId || row.status === "deleted" || row.is_editing) return row;
        return {
          ...row,
          is_editing: true,
          edit_snapshot: {
            upload_mode: row.upload_mode,
            source: row.source,
            has_multiple_branches: row.has_multiple_branches,
            tally_branch_mode: row.tally_branch_mode,
            branch_name: row.branch_name,
            tally_name: row.tally_name,
            status: row.status,
          },
        };
      }),
    );
  }

  function cancelUploadConfigRowEdit(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        if (!row.edit_snapshot) return { ...row, is_editing: false };
        return applyUploadConfigDependencies({
          ...row,
          upload_mode: row.edit_snapshot.upload_mode,
          source: row.edit_snapshot.source,
          has_multiple_branches: row.edit_snapshot.has_multiple_branches,
          tally_branch_mode: row.edit_snapshot.tally_branch_mode,
          branch_name: row.edit_snapshot.branch_name,
          tally_name: row.edit_snapshot.tally_name,
          status: row.edit_snapshot.status,
          is_editing: false,
          edit_snapshot: undefined,
        });
      }),
    );
  }

  function commitUploadConfigRowEdit(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) =>
        row.local_id === localId
          ? applyUploadConfigDependencies({
              ...row,
              branch_name: row.branch_name.trim(),
              tally_name: row.tally_name.trim(),
              is_editing: false,
              edit_snapshot: undefined,
            })
          : row,
      ),
    );
  }

  function toggleUploadConfigRowDelete(localId: string) {
    setUploadConfigRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        if (row.status === "deleted") {
          return {
            ...row,
            status: row.pre_delete_status || "active",
            pre_delete_status: undefined,
            is_editing: false,
            edit_snapshot: undefined,
          };
        }
        return {
          ...row,
          status: "deleted",
          pre_delete_status: row.status === "inactive" ? "inactive" : "active",
          is_editing: false,
          edit_snapshot: undefined,
        };
      }),
    );
  }

  async function saveUploadConfig() {
    setError("");
    setMessage("");
    if (!uploadConfigRows.length) {
      setError("No upload config rows available. Add at least one row.");
      return;
    }
    const primary = uploadConfigRows.find((row) => row.status !== "deleted") || uploadConfigRows[0];
    if (!primary) {
      setError("No upload config row available.");
      return;
    }
    const normalizedPrimary = applyUploadConfigDependencies(primary);
    const perBranchMode =
      normalizedPrimary.source === "tally"
      && normalizedPrimary.has_multiple_branches === "Yes"
      && normalizedPrimary.tally_branch_mode === "multiple_tally_per_branch";
    const queue = perBranchMode
      ? uploadConfigRows.filter((row) => !(row.status === "deleted" && !row.record_key.trim()))
      : [normalizedPrimary];

    if (!queue.length) {
      setMessage("No database rows to save.");
      return;
    }

    if (!normalizedPrimary.source) {
      setError("Source is required.");
      return;
    }
    if (normalizedPrimary.source === "tally") {
      if (!normalizedPrimary.tally_name.trim() && !perBranchMode) {
        setError("Tally name is required.");
        return;
      }
      if (normalizedPrimary.has_multiple_branches === "Yes" && !normalizedPrimary.tally_branch_mode) {
        setError("Select branch setup mode.");
        return;
      }
    }

    if (perBranchMode) {
      for (let index = 0; index < queue.length; index += 1) {
        const row = applyUploadConfigDependencies(queue[index]);
        if (row.status === "deleted") continue;
        if (!row.branch_name.trim()) {
          setError(`Branch name is required for row ${index + 1}.`);
          return;
        }
        if (!row.tally_name.trim()) {
          setError(`Tally name is required for row ${index + 1}.`);
          return;
        }
      }
    }

    setUploadConfigSaving(true);
    try {
      const usedKeys = new Set<string>();
      for (let idx = 0; idx < queue.length; idx += 1) {
        const row = applyUploadConfigDependencies(queue[idx]);
        const slugSeed = [row.upload_mode, row.source, row.branch_name, row.tally_name, row.has_multiple_branches, row.tally_branch_mode].join("-");
        const fallback = slugifyKey(slugSeed) || `row_${idx + 1}`;
        const baseKey = row.record_key.trim() || `upload-config-${fallback}`;
        let key = baseKey;
        let suffix = 1;
        while (usedKeys.has(key)) {
          suffix += 1;
          key = `${baseKey}-${suffix}`;
        }
        usedKeys.add(key);

        await tdsApi.saveMaster(
          "upload_config",
          key,
          {
            upload_mode: normalizedPrimary.upload_mode,
            upload_type: normalizedPrimary.upload_mode,
            source: normalizedPrimary.source,
            data_source: normalizedPrimary.source,
            has_multiple_branches: normalizedPrimary.has_multiple_branches === "Yes",
            tally_branch_mode:
              normalizedPrimary.source === "tally" && normalizedPrimary.has_multiple_branches === "Yes"
                ? normalizedPrimary.tally_branch_mode
                : "",
            branch_name:
              normalizedPrimary.source === "tally"
              && normalizedPrimary.has_multiple_branches === "Yes"
              && normalizedPrimary.tally_branch_mode === "multiple_tally_per_branch"
                ? row.branch_name.trim()
                : "",
            tally_name:
              normalizedPrimary.source === "tally"
                ? (
                  normalizedPrimary.tally_branch_mode === "multiple_tally_per_branch"
                    ? row.tally_name.trim()
                    : normalizedPrimary.tally_name.trim()
                )
                : "",
          },
          row.status,
          entity.entityId || undefined,
        );
      }
      await loadData();
      setMessage("Upload config saved entity-wise.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to save upload config");
    } finally {
      setUploadConfigSaving(false);
    }
  }

  function addKeywordRow() {
    setError("");
    setKeywordEditableRows((prev) => {
      if (!keywordNatureOptions.length) {
        setError(`No Nature of Transaction found in Applicability Rules for ${selectedYearDisplay}.`);
        return prev;
      }
      const selectedNatures = new Set(
        prev
          .filter((row) => isSameFinancialYear(row.financial_year, selectedYear) && row.status !== "deleted")
          .map((row) => row.nature.trim().toLowerCase())
          .filter(Boolean),
      );
      const availableOptions = keywordNatureOptions.filter(
        (option) => !selectedNatures.has(option.trim().toLowerCase()),
      );
      if (!availableOptions.length) {
        setError(`All Nature of Transaction options are already used for ${selectedYearDisplay}.`);
        return prev;
      }
      const nextNature = availableOptions[0] || "";
      return [
        {
          local_id: `kw-new-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
          record_key: "",
          nature: nextNature,
          keywords: "",
          financial_year: selectedYear,
          status: "active",
          is_new: true,
          is_editing: true,
        },
        ...prev,
      ];
    });
  }

  function updateKeywordRow(localId: string, patch: Partial<KeywordEditableRow>) {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        const next = { ...row, ...patch };
        if (patch.status && patch.status !== "deleted") next.pre_delete_status = undefined;
        return next;
      }),
    );
  }

  function setKeywordInputDraft(localId: string, value: string) {
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: value }));
  }

  function addKeywordTokens(localId: string, rawValue: string) {
    const incoming = normalizeKeywordCsv(rawValue);
    if (!incoming) return;
    setKeywordEditableRows((prev) =>
      prev.map((row) =>
        row.local_id === localId
          ? { ...row, keywords: mergeKeywordCsv(row.keywords, incoming) }
          : row,
      ),
    );
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: "" }));
  }

  function removeKeywordToken(localId: string, tokenIndex: number) {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        const tokens = keywordCsvToList(row.keywords);
        if (tokenIndex < 0 || tokenIndex >= tokens.length) return row;
        tokens.splice(tokenIndex, 1);
        return { ...row, keywords: tokens.join(", ") };
      }),
    );
  }

  function startKeywordRowEdit(localId: string) {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId || row.status === "deleted") return row;
        if (row.is_editing) return row;
        return {
          ...row,
          is_editing: true,
          edit_snapshot: {
            nature: row.nature,
            keywords: row.keywords,
            financial_year: row.financial_year,
            status: row.status,
          },
        };
      }),
    );
  }

  function cancelKeywordRowEdit(localId: string) {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        if (!row.edit_snapshot) return { ...row, is_editing: false };
        return {
          ...row,
          nature: row.edit_snapshot.nature,
          keywords: row.edit_snapshot.keywords,
          financial_year: row.edit_snapshot.financial_year,
          status: row.edit_snapshot.status,
          is_editing: false,
          edit_snapshot: undefined,
        };
      }),
    );
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: "" }));
  }

  function commitKeywordRowEdit(localId: string) {
    const inlineDraft = keywordInputDrafts[localId] || "";
    setKeywordEditableRows((prev) =>
      prev.map((row) =>
        row.local_id === localId
          ? {
              ...row,
              keywords: normalizeKeywordCsv(mergeKeywordCsv(row.keywords, inlineDraft)),
              is_editing: false,
              edit_snapshot: undefined,
            }
          : row,
      ),
    );
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: "" }));
  }

  function toggleKeywordRowDelete(localId: string) {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        if (row.status === "deleted") {
          return {
            ...row,
            status: row.pre_delete_status || "active",
            pre_delete_status: undefined,
            is_editing: false,
            edit_snapshot: undefined,
          };
        }
        return {
          ...row,
          status: "deleted",
          pre_delete_status: row.status === "inactive" ? "inactive" : "active",
          is_editing: false,
          edit_snapshot: undefined,
        };
      }),
    );
  }

  async function saveKeywordMappings() {
    setError("");
    setMessage("");
    const rowsToSave = keywordEditableRows.filter((row) => isSameFinancialYear(row.financial_year, selectedYear));
    if (!rowsToSave.length) {
      setError("No keyword rows available for selected year.");
      return;
    }
    const invalid = rowsToSave.find((row) => row.status === "active" && (!row.nature.trim() || !keywordCsvToList(row.keywords).length));
    if (invalid) {
      setError("Nature of Transaction and Keywords are required for active rows.");
      return;
    }
    const invalidNature = rowsToSave.find(
      (row) =>
        row.status !== "deleted"
        && row.nature.trim()
        && !keywordNatureOptions.some((option) => option.trim().toLowerCase() === row.nature.trim().toLowerCase()),
    );
    if (invalidNature) {
      setError("Nature of Transaction must be selected from Applicability Rules.");
      return;
    }
    const activeNatureSet = new Set<string>();
    for (const row of rowsToSave) {
      if (row.status === "deleted") continue;
      const key = row.nature.trim().toLowerCase();
      if (!key) continue;
      if (activeNatureSet.has(key)) {
        setError(`Nature of Transaction "${row.nature}" is already selected. Select each nature only once.`);
        return;
      }
      activeNatureSet.add(key);
    }
    const queue = rowsToSave.filter((row) => !(row.status === "deleted" && !row.record_key.trim()));
    if (!queue.length) {
      setMessage("No database rows to save for selected year.");
      return;
    }
    setKeywordSaving(true);
    try {
      const usedKeys = new Set<string>();
      for (let idx = 0; idx < queue.length; idx += 1) {
        const row = queue[idx];
        const fallbackNature = row.nature.trim() || row.record_key.trim() || `row-${idx + 1}`;
        const slug = slugifyKey(fallbackNature) || `row_${idx + 1}`;
        const baseKey = row.record_key.trim() || `keyword-${selectedYear}-${slug}`;
        let key = baseKey;
        let suffix = 1;
        while (usedKeys.has(key)) {
          suffix += 1;
          key = `${baseKey}-${suffix}`;
        }
        usedKeys.add(key);
        await tdsApi.saveMaster(
          "keyword",
          key,
          {
            nature_of_transaction: row.nature.trim(),
            financial_year: normalizeFinancialYearLabel(row.financial_year.trim() || selectedYear) || selectedYear,
            keywords: keywordCsvToList(row.keywords),
          },
          row.status,
          entity.entityId || undefined,
        );
      }
      await loadData();
      setMessage("Keyword mappings saved entity-wise.");
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to save keyword mappings");
    } finally {
      setKeywordSaving(false);
    }
  }

  useEffect(() => {
    if (!filterPopup.open) return;
    filterSearchInputRef.current?.focus();
  }, [filterPopup.open]);

  useEffect(() => {
    if (!filterPopup.open) return;
    const onResize = () => closeFilterPopup();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [filterPopup.open, closeFilterPopup]);

  useEffect(() => {
    if (!filterPopup.open || !filterPopup.col) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeFilterPopup();
        return;
      }
      if (event.key === "Enter") {
        applyFilterSelection(filterPopup.col as keyof ApplicabilityRule, filterTempSelection);
        closeFilterPopup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyFilterSelection, closeFilterPopup, filterPopup, filterTempSelection]);

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Master & Configuration"
        subtitle={entity.entityName || "Selected Entity"}
        actions={<StatusPill label={loading ? "Loading" : "Ready"} tone={loading ? "amber" : "emerald"} />}
        showAmountToggle={false}
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActive(tab.key)}
              className={`rounded-full border px-5 py-1.5 text-sm font-medium transition ${
                active === tab.key
                  ? "border-transparent bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-600 text-white shadow-md"
                  : "border-slate-300 bg-slate-50 text-slate-700 hover:border-cyan-300 hover:bg-cyan-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
          {active === "applicability" ? (
            <div className="ml-auto flex items-center gap-2 rounded-full border border-cyan-200 bg-gradient-to-r from-cyan-50 to-blue-50 px-3 py-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-cyan-800">Financial Year</span>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(normalizeFinancialYearLabel(e.target.value) || currentFinancialYear)}
                className="rounded-full border border-cyan-300 bg-gradient-to-r from-cyan-100 to-blue-100 px-3 py-1 text-xs font-semibold text-cyan-900 outline-none focus:ring-2 focus:ring-cyan-300"
              >
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {toDisplayFinancialYearLabel(year)}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{typeof message === "string" ? message : JSON.stringify(message)}</div> : null}

        <div className="mt-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          {active === "applicability" ? (
            <div className="mb-3 flex flex-wrap gap-2">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                <option value="">All status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <button onClick={loadData} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Apply</button>
              <button onClick={addApplicabilityUiRow} className="rounded-lg bg-blue-700 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-800">Add Row</button>
              <button
                onClick={saveAddedApplicabilityRows}
                disabled={applicabilitySaving || !manualApplicabilityRows.length}
                className="rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {applicabilitySaving ? "Saving..." : `Save Added Rows (${manualApplicabilityRows.length})`}
              </button>
            </div>
          ) : null}

          {active === "deductor" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="grid h-8 w-8 place-items-center rounded-lg bg-blue-50 text-blue-700">
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 7h18M3 12h18M3 17h18" />
                      <path d="M7 3v18" />
                    </svg>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">Deductor Details</h3>
                </div>
                <div className="ml-auto">
                  <StatusPill label={isDeductorConfigured ? "Configured" : "Not configured"} tone={isDeductorConfigured ? "emerald" : "amber"} />
                </div>
              </div>

              {deductorError ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{deductorError}</div> : null}
              {deductorMessage ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{deductorMessage}</div> : null}

              <div className="grid gap-3 lg:grid-cols-3">
                <Input value={deductorForm.tan} onChange={(v) => updateDeductorField("tan", v)} placeholder="TAN *" />
                <Input value={deductorForm.pan} onChange={(v) => updateDeductorField("pan", v)} placeholder="PAN *" />
                <Input value={deductorForm.gstin} onChange={(v) => updateDeductorField("gstin", v)} placeholder="GSTIN" />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <Input value={deductorForm.name} onChange={(v) => updateDeductorField("name", v)} placeholder="Name *" />
                <Input value={deductorForm.nameAsPerDepartment} onChange={(v) => updateDeductorField("nameAsPerDepartment", v)} placeholder="Name as per Department" />
              </div>

              <div className="mt-3">
                <Select
                  value={deductorForm.deductorType}
                  onChange={(v) => updateDeductorField("deductorType", v)}
                  placeholder="Deductor Type *"
                  options={DEDUCTOR_TYPE_OPTIONS}
                />
              </div>

              <div className="mt-3">
                <TextArea value={deductorForm.address} onChange={(v) => updateDeductorField("address", v)} placeholder="Address *" rows={3} />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-3">
                <Input value={deductorForm.city} onChange={(v) => updateDeductorField("city", v)} placeholder="City *" />
                <Input value={deductorForm.state} onChange={(v) => updateDeductorField("state", v)} placeholder="State *" />
                <Input value={deductorForm.pinCode} onChange={(v) => updateDeductorField("pinCode", v)} placeholder="Pin Code *" />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <Input value={deductorForm.phoneNumber} onChange={(v) => updateDeductorField("phoneNumber", v)} placeholder="Phone Number *" />
                <Input value={deductorForm.email} onChange={(v) => updateDeductorField("email", v)} placeholder="Email *" />
              </div>

              <div className="mt-6">
                <div className="mb-3 flex items-center gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-400">Authorized Person</p>
                  <div className="h-px flex-1 bg-slate-100" />
                </div>

                <div className="grid gap-3 lg:grid-cols-2">
                  <Input value={deductorForm.authorizedName} onChange={(v) => updateDeductorField("authorizedName", v)} placeholder="Name *" />
                  <Input value={deductorForm.authorizedDesignation} onChange={(v) => updateDeductorField("authorizedDesignation", v)} placeholder="Designation *" />
                </div>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <Input value={deductorForm.authorizedEmail} onChange={(v) => updateDeductorField("authorizedEmail", v)} placeholder="Email-ID *" />
                  <Input value={deductorForm.authorizedMobile} onChange={(v) => updateDeductorField("authorizedMobile", v)} placeholder="Mobile Number *" />
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button
                  onClick={saveDeductor}
                  disabled={!isDeductorConfigured}
                  className={`rounded-full border px-5 py-2 text-xs font-semibold shadow-sm transition ${
                    !isDeductorConfigured
                      ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-500"
                      : "border-blue-600 bg-blue-600 text-white hover:bg-blue-700"
                  }`}
                >
                  Save Deductor
                </button>
                <button
                  onClick={clearDeductorForm}
                  className="rounded-full border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Clear
                </button>
              </div>
            </div>
          ) : active === "upload_config" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-slate-700">Upload Configuration (Entity-wise)</p>
                <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                  Entity ID: {entity.entityId || "-"}
                </span>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                  <button
                    onClick={saveUploadConfig}
                    disabled={uploadConfigSaving}
                    className="rounded border border-emerald-300 bg-emerald-50 px-4 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {uploadConfigSaving ? "Saving..." : "Save"}
                  </button>
                </div>
              </div>

              <p className="mb-3 text-[11px] text-slate-600">
                Choose upload mode and source. For Tally, select branch handling: multiple branches in single tally or multiple tally for each branch.
              </p>

              <div className="mb-3">
                <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Upload Mode</p>
                <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
                  {uploadConfigModeOptions.map((mode) => {
                    const activeMode = (primaryUploadConfigRow?.upload_mode || "books_template") === mode.key;
                    return (
                      <button
                        key={mode.key}
                        type="button"
                        onClick={() => updatePrimaryUploadConfig({ upload_mode: mode.key })}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          activeMode
                            ? "bg-cyan-600 text-white shadow-sm"
                            : "bg-white text-slate-700 hover:bg-slate-100"
                        }`}
                      >
                        {mode.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 md:grid-cols-3">
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Source</p>
                  <select
                    value={primaryUploadConfigRow?.source || "tally"}
                    onChange={(e) => updatePrimaryUploadConfig({ source: e.target.value as UploadConfigSource })}
                    className="w-full rounded border border-slate-300 px-2 py-2"
                  >
                    {uploadConfigSourceOptions.map((source) => (
                      <option key={source.key} value={source.key}>
                        {source.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Multiple Branch?</p>
                  <select
                    value={primaryUploadConfigRow?.has_multiple_branches || "No"}
                    onChange={(e) => updatePrimaryUploadConfig({ has_multiple_branches: e.target.value as UploadConfigMultiBranch })}
                    disabled={!isUploadConfigTallyMode}
                    className="w-full rounded border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </select>
                </div>
                <div>
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Branch Setup</p>
                  <select
                    value={primaryUploadConfigRow?.tally_branch_mode || ""}
                    onChange={(e) => updatePrimaryUploadConfig({ tally_branch_mode: e.target.value as UploadConfigBranchMode })}
                    disabled={!isUploadConfigTallyMode || (primaryUploadConfigRow?.has_multiple_branches || "No") !== "Yes"}
                    className="w-full rounded border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-500"
                  >
                    <option value="">Select mode</option>
                    {uploadConfigBranchModeOptions.map((mode) => (
                      <option key={mode.key} value={mode.key}>
                        {mode.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {isUploadConfigTallyMode && !isUploadConfigPerBranchMode ? (
                <div className="mt-3 max-w-md">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Tally Name</p>
                  <input
                    value={primaryUploadConfigRow?.tally_name || ""}
                    onChange={(e) => updatePrimaryUploadConfigTallyName(e.target.value)}
                    placeholder="Tally Name"
                    className="w-full rounded border border-slate-300 px-2 py-2"
                  />
                </div>
              ) : null}

              {canAddUploadConfigRow ? (
                <div className="mt-3">
                  <button
                    onClick={addUploadConfigRow}
                    className="rounded border border-sky-300 bg-sky-50 px-4 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                  >
                    Add Row
                  </button>
                </div>
              ) : null}

              {isUploadConfigPerBranchMode ? (
                <div className="mt-3 overflow-auto rounded-xl border border-slate-200">
                  <table className="min-w-[760px] text-xs">
                    <thead>
                      <tr className="bg-slate-50 text-left text-slate-600">
                        <th className="px-2 py-2">Branch Name</th>
                        <th className="px-2 py-2">Tally Name</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {uploadConfigRows.map((row) => {
                        const rowDisabled = row.status === "deleted" || !row.is_editing;
                        return (
                          <tr key={row.local_id} className={`border-t border-slate-100 ${row.status === "deleted" ? "bg-slate-100/60 opacity-75" : ""}`}>
                            <td className="px-2 py-2">
                              <input
                                value={row.branch_name}
                                onChange={(e) => updateUploadConfigRow(row.local_id, { branch_name: e.target.value })}
                                placeholder="Branch Name"
                                disabled={rowDisabled}
                                className="w-full rounded border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-600"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <input
                                value={row.tally_name}
                                onChange={(e) => updateUploadConfigRow(row.local_id, { tally_name: e.target.value })}
                                placeholder="Tally Name"
                                disabled={rowDisabled}
                                className="w-full rounded border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-600"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <select
                                value={row.status === "deleted" ? "inactive" : row.status}
                                onChange={(e) => updateUploadConfigRow(row.local_id, { status: e.target.value as "active" | "inactive" })}
                                disabled={rowDisabled}
                                className="rounded border border-slate-300 px-2 py-1 disabled:bg-slate-100 disabled:text-slate-600"
                              >
                                <option value="active">active</option>
                                <option value="inactive">inactive</option>
                              </select>
                            </td>
                            <td className="px-2 py-2">
                              <div className="flex items-center gap-2">
                                {row.status === "deleted" ? (
                                  <>
                                    <span className="text-[11px] text-slate-500">Deleted</span>
                                    <button
                                      onClick={() => toggleUploadConfigRowDelete(row.local_id)}
                                      className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                                    >
                                      Undo Delete
                                    </button>
                                  </>
                                ) : row.is_editing ? (
                                  <>
                                    <button
                                      onClick={() => commitUploadConfigRowEdit(row.local_id)}
                                      className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700"
                                    >
                                      Done
                                    </button>
                                    <button
                                      onClick={() => cancelUploadConfigRowEdit(row.local_id)}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      onClick={() => startUploadConfigRowEdit(row.local_id)}
                                      className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      onClick={() => toggleUploadConfigRowDelete(row.local_id)}
                                      className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700"
                                    >
                                      Delete
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {!uploadConfigRows.length ? (
                        <tr>
                          <td colSpan={4} className="px-2 py-4 text-center text-slate-500">
                            No rows found. Click Add Row to create branch-wise tally mapping.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : active === "deductee" ? (
            <DeducteeManagementPanel />
          ) : active === "lower_no_deduction" ? (
            <LowerNoDeductionPage />
          ) : active === "person" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-slate-700">Person Configuration (Comma-separated values)</p>
                <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                  Record Key: {personDraft.recordKey || "person-config"}
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-emerald-900">Resident Person Types</p>
                  <TextArea
                    value={personDraft.residentPersons}
                    onChange={(v) => updatePersonDraft("residentPersons", v)}
                    placeholder="Individual, Company, HUF"
                    rows={4}
                  />
                </div>
                <div className="rounded-lg border border-orange-200 bg-orange-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-orange-900">Non-Resident Person Types</p>
                  <TextArea
                    value={personDraft.nonResidentPersons}
                    onChange={(v) => updatePersonDraft("nonResidentPersons", v)}
                    placeholder="Individual, Company, HUF"
                    rows={4}
                  />
                </div>
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-indigo-900">Company Type</p>
                  <Input value={personDraft.companyType} onChange={(v) => updatePersonDraft("companyType", v)} placeholder="Indian Company, Foreign Company" />
                </div>
                <div className="rounded-lg border border-cyan-200 bg-cyan-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-cyan-900">Residency Status</p>
                  <Input value={personDraft.residencyStatus} onChange={(v) => updatePersonDraft("residencyStatus", v)} placeholder="Resident, Non-Resident, Any" />
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-amber-900">Domestic Flag</p>
                  <Input value={personDraft.domesticFlag} onChange={(v) => updatePersonDraft("domesticFlag", v)} placeholder="Yes, No" />
                </div>
                <div className="rounded-lg border border-purple-200 bg-purple-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-purple-900">Business / Profession</p>
                  <Input value={personDraft.businessProfession} onChange={(v) => updatePersonDraft("businessProfession", v)} placeholder="Business, Profession, Any" />
                </div>
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 md:col-span-2">
                  <p className="mb-2 text-xs font-semibold text-rose-900">Turnover</p>
                  <Input value={personDraft.turnover} onChange={(v) => updatePersonDraft("turnover", v)} placeholder="No limit, Below Threshold, Above Threshold, Any" />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <button
                  onClick={savePersonConfig}
                  disabled={personSaving}
                  className="rounded-full bg-gradient-to-r from-emerald-600 to-teal-600 px-5 py-2 text-xs font-semibold text-white disabled:opacity-60"
                >
                  {personSaving ? "Saving..." : "Save Person Config"}
                </button>
                <button
                  onClick={resetPersonDraft}
                  className="rounded-full border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Reset
                </button>
              </div>
            </div>
          ) : active === "keyword" ? (
            <div className="rounded-xl bg-white p-3">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <p className="text-xs font-semibold text-slate-700">Nature of Transaction Keywords</p>
                <div className="ml-auto flex items-center gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Financial Year</span>
                  <select
                    value={selectedYear}
                    onChange={(e) => setSelectedYear(normalizeFinancialYearLabel(e.target.value) || currentFinancialYear)}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                  >
                    {yearOptions.map((year) => (
                      <option key={year} value={year}>{toDisplayFinancialYearLabel(year)}</option>
                    ))}
                  </select>
                  <button
                    onClick={addKeywordRow}
                    className="min-w-[84px] rounded border border-sky-300 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-95"
                    style={{ background: "linear-gradient(90deg, #7dd3fc 0%, #38bdf8 55%, #0ea5e9 100%)" }}
                  >
                    Add Row
                  </button>
                  <button
                    onClick={saveKeywordMappings}
                    disabled={keywordSaving}
                    className="min-w-[84px] rounded border border-emerald-300 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
                    style={{ background: "linear-gradient(90deg, #86efac 0%, #4ade80 55%, #22c55e 100%)" }}
                  >
                    Save
                  </button>
                </div>
              </div>
              <p className="mb-2 text-[11px] text-slate-600">
                Nature options are sourced from Applicability Rules for {selectedYearDisplay}.
              </p>
              <div className="overflow-auto rounded-xl">
                <table className="min-w-[1000px] text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-left text-slate-600">
                      <th className="px-2 py-2">Nature of Transaction</th>
                      <th className="px-2 py-2">Keywords (Tag / Flat Type)</th>
                      <th className="px-2 py-2">Financial Year</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {keywordEditableRows.map((row) => {
                      const selectedByOtherRows = new Set(
                        keywordEditableRows
                          .filter(
                            (other) =>
                              other.local_id !== row.local_id
                              && isSameFinancialYear(other.financial_year, selectedYear)
                              && other.status !== "deleted",
                          )
                          .map((other) => other.nature.trim().toLowerCase())
                          .filter(Boolean),
                      );
                      const optionValues = keywordNatureOptions;
                      const normalizedCurrentNature = row.nature.trim().toLowerCase();
                      const hasCurrentNatureOption = optionValues.some(
                        (option) => option.trim().toLowerCase() === normalizedCurrentNature,
                      );
                      const isNatureUsedByAnotherRow = (option: string) => {
                        const normalized = option.trim().toLowerCase();
                        if (!normalized) return false;
                        if (normalized === normalizedCurrentNature) return false;
                        return selectedByOtherRows.has(normalized);
                      };
                      const disabledRow = row.status === "deleted" || !row.is_editing;
                      const keywordTags = keywordCsvToList(row.keywords);
                      const keywordDraft = keywordInputDrafts[row.local_id] || "";

                      return (
                        <tr key={row.local_id} className={`border-t border-slate-100 ${row.status === "deleted" ? "bg-slate-100/60 opacity-75" : ""}`}>
                          <td className="px-2 py-2">
                            <select
                              value={row.nature}
                              onChange={(e) => updateKeywordRow(row.local_id, { nature: e.target.value })}
                              disabled={disabledRow}
                              className="w-full rounded border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-600"
                            >
                              <option value="">Select nature of transaction</option>
                              {optionValues.map((option) => (
                                <option key={option} value={option} disabled={isNatureUsedByAnotherRow(option)}>
                                  {isNatureUsedByAnotherRow(option) ? `${option} (Already used)` : option}
                                </option>
                              ))}
                              {row.nature && !hasCurrentNatureOption ? (
                                <option value={row.nature}>{row.nature} (Existing)</option>
                              ) : null}
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            <div
                              className={`flex min-h-[72px] flex-wrap items-start gap-1.5 rounded-2xl border border-slate-300 px-2 py-2 text-xs shadow-sm ${
                                disabledRow ? "bg-slate-100 text-slate-600" : "bg-white"
                              }`}
                            >
                              {keywordTags.length ? (
                                keywordTags.map((keyword, tokenIndex) => (
                                  <span
                                    key={`${row.local_id}-keyword-${tokenIndex}`}
                                    className="inline-flex items-center rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700"
                                  >
                                    {keyword}
                                    {!disabledRow ? (
                                      <button
                                        type="button"
                                        onClick={() => removeKeywordToken(row.local_id, tokenIndex)}
                                        className="ml-1 text-[11px] font-semibold text-slate-400 hover:text-slate-700"
                                        aria-label={`Remove ${keyword}`}
                                      >
                                        x
                                      </button>
                                    ) : null}
                                  </span>
                                ))
                              ) : (
                                <span className="px-1 pt-1 text-[11px] text-slate-400">
                                  {disabledRow ? "No keywords added" : "Type and press Enter or comma"}
                                </span>
                              )}
                              {!disabledRow ? (
                                <input
                                  value={keywordDraft}
                                  onChange={(e) => setKeywordInputDraft(row.local_id, e.target.value)}
                                  onBlur={() => addKeywordTokens(row.local_id, keywordDraft)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter" || e.key === ",") {
                                      e.preventDefault();
                                      addKeywordTokens(row.local_id, keywordDraft);
                                      return;
                                    }
                                    if (e.key === "Backspace" && !keywordDraft.trim() && keywordTags.length) {
                                      e.preventDefault();
                                      removeKeywordToken(row.local_id, keywordTags.length - 1);
                                    }
                                  }}
                                  placeholder={keywordTags.length ? "Add more" : "Add keyword"}
                                  className="min-w-[120px] flex-1 bg-transparent px-1 py-1 text-xs text-slate-700 outline-none placeholder:text-slate-400"
                                />
                              ) : null}
                            </div>
                          </td>
                          <td className="px-2 py-2">
                            <input
                              value={row.financial_year}
                              onChange={(e) => updateKeywordRow(row.local_id, { financial_year: e.target.value })}
                              placeholder="FY 2025-26"
                              disabled={disabledRow}
                              className={fieldBaseClasses("disabled:bg-slate-100 disabled:text-slate-600")}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <select
                              value={row.status === "deleted" ? "inactive" : row.status}
                              onChange={(e) => updateKeywordRow(row.local_id, { status: e.target.value as "active" | "inactive" })}
                              disabled={disabledRow}
                              className="rounded border border-slate-300 px-2 py-1 disabled:bg-slate-100 disabled:text-slate-600"
                            >
                              <option value="active">active</option>
                              <option value="inactive">inactive</option>
                            </select>
                          </td>
                          <td className="px-2 py-2">
                            <div className="flex items-center gap-2">
                              {row.status === "deleted" ? (
                                <>
                                  <span className="text-[11px] text-slate-500">Deleted</span>
                                  <button
                                    onClick={() => toggleKeywordRowDelete(row.local_id)}
                                    className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                                  >
                                    Undo Delete
                                  </button>
                                </>
                              ) : row.is_editing ? (
                                <>
                                  <button
                                    onClick={() => commitKeywordRowEdit(row.local_id)}
                                    className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700"
                                  >
                                    Done
                                  </button>
                                  <button
                                    onClick={() => cancelKeywordRowEdit(row.local_id)}
                                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                                  >
                                    Cancel
                                  </button>
                                </>
                              ) : (
                                <>
                                  <button
                                    onClick={() => startKeywordRowEdit(row.local_id)}
                                    className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    onClick={() => toggleKeywordRowDelete(row.local_id)}
                                    className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700"
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {!keywordEditableRows.length ? (
                      <tr>
                        <td colSpan={5} className="px-2 py-4 text-center text-slate-500">No keyword rows for {selectedYearDisplay}. Add one and save.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
            </div>
          ) : active === "change_log" ? (
            <ChangeLogPanel entityId={entity.entityId} />
          ) : active !== "applicability" ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
              Table view is enabled for Applicability Rules. Select the Applicability Rules tab.
            </div>
          ) : (
            <div className="max-h-[65vh] overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-[1600px] text-xs">
                <thead>
                  <tr className="text-left text-slate-600">
                    <th className="sticky left-0 top-0 z-30 border-b border-slate-200 bg-gradient-to-r from-slate-200 to-slate-100 px-2 py-2 font-semibold">
                      #
                    </th>
                    {applicabilityColumns.map((column) => (
                      <th key={column.key} className="sticky top-0 z-20 border-b border-slate-200 bg-gradient-to-r from-cyan-100 to-blue-100 px-2 py-2 font-semibold">
                        <button
                          type="button"
                          className={`flex items-center gap-1 ${isColumnFiltered(column.key) || sortDirForColumn(column.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                          onClick={(e) => openFilterPopup(column.key, e.currentTarget)}
                        >
                          <span>{column.label}</span>
                          <FilterHeaderIcon active={isColumnFiltered(column.key)} sortDir={sortDirForColumn(column.key)} />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {applicabilityRows.map((rule, idx) => (
                    <Fragment key={`${rule.recordKey}-${idx}`}>
                      <tr
                        className="cursor-pointer border-b border-slate-100 odd:bg-white even:bg-cyan-50/30 hover:bg-cyan-50"
                        onClick={() => setExpandedRowKey((prev) => (prev === rule.recordKey ? "" : rule.recordKey))}
                      >
                        <td className="sticky left-0 z-10 bg-inherit px-2 py-2 font-semibold text-slate-600">{idx + 1}</td>
                        {applicabilityColumns.map((column) => (
                          <td key={`${rule.recordKey}-${column.key}`} className="px-2 py-2 text-slate-700">
                            {(() => {
                              const displayValue = getApplicabilityColumnDisplayValue(rule, column.key);
                              if (column.key === "deductorType") {
                                return <div className="font-medium text-slate-800">{displayValue}</div>;
                              }
                              if (column.key === "deducteeType") {
                                return <div className="font-medium text-slate-800">{displayValue}</div>;
                              }
                              return <span>{displayValue}</span>;
                            })()}
                          </td>
                        ))}
                      </tr>
                      {expandedRowKey === rule.recordKey ? (
                        <tr className="border-b border-slate-200 bg-white">
                          <td colSpan={applicabilityColumns.length + 1} className="px-3 py-3">
                            <div className="rounded-xl border border-slate-200 bg-gradient-to-r from-slate-50 via-white to-slate-50 p-3">
                              <div className="mb-2 flex flex-wrap items-center gap-2">
                                <p className="text-xs font-semibold text-slate-700">Rule Details</p>
                                {isApplicabilityUiRow(rule.recordKey) ? (
                                  <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Unsaved row</span>
                                ) : null}
                              </div>
                              <div className="grid gap-3 md:grid-cols-2">
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                                  <p className="mb-1 text-[11px] font-semibold text-emerald-800">Deductor Tags</p>
                                  <div className="flex flex-wrap gap-1">
                                    <Tag tone="emerald" label={`Residential: ${rule.deductorResidentialStatus}`} />
                                    <Tag tone="indigo" label={`Type: ${rule.deductorCompanyType}`} />
                                    <Tag tone="violet" label={`Business/Prof: ${rule.deductorBusinessProfession}`} />
                                    <Tag tone="amber" label={`Turnover: ${rule.deductorTurnover}`} />
                                  </div>
                                </div>
                                <div className="rounded-lg border border-sky-200 bg-sky-50 p-2">
                                  <p className="mb-1 text-[11px] font-semibold text-sky-800">Deductee Tags</p>
                                  <div className="flex flex-wrap gap-1">
                                    <Tag tone="emerald" label={`Residential: ${rule.deducteeResidentialStatus}`} />
                                    <Tag tone="indigo" label={`Type: ${rule.deducteeCompanyType}`} />
                                    {shouldShowPoem(rule.deducteeCompanyType, rule.deducteeResidentialStatus) ? <Tag tone="sky" label={`POEM: ${rule.deducteePoem || "Not Set"}`} /> : null}
                                    <Tag tone="violet" label={`Business/Prof: ${rule.deducteeBusinessProfession}`} />
                                    <Tag tone="amber" label={`Turnover: ${rule.deducteeTurnover}`} />
                                  </div>
                                </div>
                              </div>
                              {isApplicabilityUiRow(rule.recordKey) ? (
                                <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                                  <p className="mb-3 text-[11px] text-slate-600">
                                    Fill all required fields before saving this applicability rule.
                                  </p>
                                  <div className="grid gap-3 md:grid-cols-3">
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Section Number *</p>
                                      <input
                                        value={rule.sectionNumber}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { sectionNumber: e.target.value.toUpperCase() })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                        placeholder="194C"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Section Name *</p>
                                      <input
                                        value={rule.sectionName}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { sectionName: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                        placeholder="Payments to Contractors"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Nature Of Transaction *</p>
                                      <input
                                        value={rule.natureOfTransaction}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { natureOfTransaction: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                        placeholder="Work Contract"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductor Type *</p>
                                      <select
                                        value={rule.deductorType}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deductorType: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {personMaster.map((item) => (
                                          <option key={`deductor-type-${item}`} value={item}>
                                            {item}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductee Type *</p>
                                      <select
                                        value={rule.deducteeType}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deducteeType: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {personMaster.map((item) => (
                                          <option key={`deductee-type-${item}`} value={item}>
                                            {item}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Status</p>
                                      <select
                                        value={rule.status}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { status: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        <option value="active">active</option>
                                        <option value="inactive">inactive</option>
                                      </select>
                                    </div>
                                  </div>

                                  <div className="mt-3 grid gap-3 md:grid-cols-4">
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Threshold (Single) *</p>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={rule.singleThreshold}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { singleThreshold: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Threshold (Aggregate) *</p>
                                      <input
                                        type="number"
                                        min="0"
                                        step="0.01"
                                        value={rule.aggregateThreshold}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { aggregateThreshold: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">TDS Rate (%) *</p>
                                      <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.01"
                                        value={rule.tdsRate}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { tdsRate: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Higher TDS Rate (%) *</p>
                                      <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.01"
                                        value={rule.higherTdsRate}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { higherTdsRate: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      />
                                    </div>
                                  </div>

                                  <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Frequency Limits</p>
                                      <button
                                        type="button"
                                        onClick={() => addApplicabilityFrequencyLimit(rule.recordKey)}
                                        disabled={rule.frequencyLimits.length >= applicabilityFrequencyOptions.length}
                                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                                      >
                                        Add Frequency
                                      </button>
                                    </div>
                                    {rule.frequencyLimits.length ? (
                                      <div className="mt-2 space-y-2">
                                        {rule.frequencyLimits.map((entry, frequencyIndex) => {
                                          const allowedOptions = applicabilityFrequencyOptions.filter(
                                            (option) =>
                                              option === entry.frequency
                                              || !rule.frequencyLimits.some(
                                                (other, otherIndex) => otherIndex !== frequencyIndex && other.frequency === option,
                                              ),
                                          );
                                          return (
                                            <div key={`${rule.recordKey}-frequency-${frequencyIndex}`} className="grid gap-2 md:grid-cols-3">
                                              <select
                                                value={entry.frequency}
                                                onChange={(e) =>
                                                  updateApplicabilityFrequencyLimit(rule.recordKey, frequencyIndex, {
                                                    frequency: e.target.value as ApplicabilityFrequency,
                                                  })
                                                }
                                                className="w-full rounded border border-slate-300 px-2 py-2"
                                              >
                                                {allowedOptions.map((option) => (
                                                  <option key={`${rule.recordKey}-frequency-option-${frequencyIndex}-${option}`} value={option}>
                                                    {option}
                                                  </option>
                                                ))}
                                              </select>
                                              <input
                                                type="number"
                                                min="0"
                                                step="0.01"
                                                value={entry.limit}
                                                onChange={(e) =>
                                                  updateApplicabilityFrequencyLimit(rule.recordKey, frequencyIndex, {
                                                    limit: e.target.value,
                                                  })
                                                }
                                                className="w-full rounded border border-slate-300 px-2 py-2"
                                                placeholder="Frequency limit"
                                              />
                                              <button
                                                type="button"
                                                onClick={() => removeApplicabilityFrequencyLimit(rule.recordKey, frequencyIndex)}
                                                className="rounded border border-rose-300 bg-rose-50 px-2 py-2 text-[11px] font-semibold text-rose-700 hover:bg-rose-100"
                                              >
                                                Remove
                                              </button>
                                            </div>
                                          );
                                        })}
                                      </div>
                                    ) : (
                                      <p className="mt-2 text-[11px] text-slate-500">
                                        No frequency limit added. Use Add Frequency to configure Monthly / Quarterly / Yearly limits.
                                      </p>
                                    )}
                                  </div>

                                  <div className="mt-3 grid gap-3 md:grid-cols-3">
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Time Of Deduction *</p>
                                      <select
                                        value={rule.timeOfDeduction}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { timeOfDeduction: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        <option value="">Select</option>
                                        {applicabilityTimeOfDeductionOptions.map((value) => (
                                          <option key={`tod-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Payment Mode *</p>
                                      <select
                                        value={rule.paymentMode}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { paymentMode: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        <option value="">Select</option>
                                        {applicabilityPaymentModeOptions.map((value) => (
                                          <option key={`payment-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Computation Type *</p>
                                      <select
                                        value={rule.computationType}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { computationType: e.target.value as "from_zero" | "after_threshold" })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityComputationTypeOptions.map((option) => (
                                          <option key={option.value} value={option.value}>
                                            {option.label}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>

                                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Effective From *</p>
                                      <input
                                        type="date"
                                        value={rule.effectiveFrom}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { effectiveFrom: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      />
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Effective To *</p>
                                      <input
                                        type="date"
                                        value={rule.effectiveTo}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { effectiveTo: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      />
                                    </div>
                                  </div>

                                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductor Residential</p>
                                      <select
                                        value={rule.deductorResidentialStatus}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deductorResidentialStatus: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityResidentialOptions.map((value) => (
                                          <option key={`deductor-res-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductor Company Type</p>
                                      <select
                                        value={rule.deductorCompanyType}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deductorCompanyType: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityCompanyTypeOptions.map((value) => (
                                          <option key={`deductor-company-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductor Business/Profession</p>
                                      <select
                                        value={rule.deductorBusinessProfession}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deductorBusinessProfession: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityBusinessProfessionOptions.map((value) => (
                                          <option key={`deductor-business-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductor Turnover</p>
                                      <select
                                        value={rule.deductorTurnover}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deductorTurnover: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityTurnoverOptions.map((value) => (
                                          <option key={`deductor-turnover-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>

                                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductee Residential</p>
                                      <select
                                        value={rule.deducteeResidentialStatus}
                                        onChange={(e) => {
                                          const nextResidential = e.target.value;
                                          const poemVisible = shouldShowPoem(rule.deducteeCompanyType, nextResidential);
                                          updateApplicabilityUiRow(rule.recordKey, {
                                            deducteeResidentialStatus: nextResidential,
                                            deducteePoem: poemVisible ? rule.deducteePoem : "Not Applicable",
                                          });
                                        }}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityResidentialOptions.map((value) => (
                                          <option key={`deductee-res-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductee Company Type</p>
                                      <select
                                        value={rule.deducteeCompanyType}
                                        onChange={(e) => {
                                          const nextCompanyType = e.target.value;
                                          const poemVisible = shouldShowPoem(nextCompanyType, rule.deducteeResidentialStatus);
                                          updateApplicabilityUiRow(rule.recordKey, {
                                            deducteeCompanyType: nextCompanyType,
                                            deducteePoem: poemVisible ? rule.deducteePoem : "Not Applicable",
                                          });
                                        }}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityCompanyTypeOptions.map((value) => (
                                          <option key={`deductee-company-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductee POEM</p>
                                      <select
                                        value={shouldShowPoem(rule.deducteeCompanyType, rule.deducteeResidentialStatus) ? rule.deducteePoem : "Not Applicable"}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deducteePoem: e.target.value })}
                                        disabled={!shouldShowPoem(rule.deducteeCompanyType, rule.deducteeResidentialStatus)}
                                        className="w-full rounded border border-slate-300 px-2 py-2 disabled:bg-slate-100 disabled:text-slate-500"
                                      >
                                        {applicabilityPoemOptions.map((value) => (
                                          <option key={`poem-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div>
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductee Business/Profession</p>
                                      <select
                                        value={rule.deducteeBusinessProfession}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deducteeBusinessProfession: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityBusinessProfessionOptions.map((value) => (
                                          <option key={`deductee-business-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                    <div className="md:col-span-2">
                                      <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Deductee Turnover</p>
                                      <select
                                        value={rule.deducteeTurnover}
                                        onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { deducteeTurnover: e.target.value })}
                                        className="w-full rounded border border-slate-300 px-2 py-2"
                                      >
                                        {applicabilityTurnoverOptions.map((value) => (
                                          <option key={`deductee-turnover-${value}`} value={value}>
                                            {value}
                                          </option>
                                        ))}
                                      </select>
                                    </div>
                                  </div>

                                  <div className="mt-3">
                                    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Expense Categories (comma separated)</p>
                                    <input
                                      value={rule.expenseCategoriesCsv}
                                      onChange={(e) => updateApplicabilityUiRow(rule.recordKey, { expenseCategoriesCsv: e.target.value })}
                                      className="w-full rounded border border-slate-300 px-2 py-2"
                                      placeholder="Contractor, Commission, Professional"
                                    />
                                  </div>

                                  <div className="mt-4 flex flex-wrap items-center gap-2">
                                    <button
                                      onClick={() => void saveApplicabilityUiRow(rule.recordKey)}
                                      disabled={applicabilitySaving}
                                      className="rounded border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      {applicabilitySaving ? "Saving..." : "Save Rule"}
                                    </button>
                                    <button
                                      onClick={() => removeApplicabilityUiRow(rule.recordKey)}
                                      disabled={applicabilitySaving}
                                      className="rounded border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-60"
                                    >
                                      Remove Row
                                    </button>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                  {!applicabilityRows.length ? (
                    <tr>
                      <td colSpan={applicabilityColumns.length + 1} className="px-2 py-5 text-center text-slate-500">
                        No applicability rules found for {selectedYearDisplay}.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {filterPopup.open && filterPopup.col && typeof document !== "undefined"
          ? createPortal(
            <div className="fixed inset-0 z-[2147483000] bg-black/10" onClick={closeFilterPopup}>
              <div
                className="absolute flex w-[360px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white p-3 shadow-2xl"
                style={{ top: filterPopup.top, left: filterPopup.left, maxHeight: "calc(100vh - 24px)" }}
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-900">{applicabilityColumnLabels[filterPopup.col] || filterPopup.col}</p>
                  <button className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100" onClick={closeFilterPopup}>Close</button>
                </div>
                <div className="mt-2 flex gap-2 text-sm">
                  <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setApplicabilitySortState({ col: filterPopup.col as keyof ApplicabilityRule, dir: "asc" })}>Sort A to Z</button>
                  <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setApplicabilitySortState({ col: filterPopup.col as keyof ApplicabilityRule, dir: "desc" })}>Sort Z to A</button>
                </div>
                <div className="mt-2">
                  <input
                    ref={filterSearchInputRef}
                    value={filterSearch}
                    onChange={(e) => setFilterSearch(e.target.value)}
                    placeholder="Search"
                    className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
                  />
                </div>
                <div className="mt-2 min-h-0 flex-1 overflow-auto rounded border border-slate-200 p-2 text-sm">
                  <label className="mb-1 flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={popupOptions.length > 0 && popupOptions.every((value) => filterTempSelection.includes(value))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setFilterTempSelection(Array.from(new Set([...filterTempSelection, ...popupOptions])));
                        } else {
                          setFilterTempSelection((prev) => prev.filter((value) => !popupOptions.includes(value)));
                        }
                      }}
                    />
                    <span>(Select All)</span>
                  </label>
                  {popupOptions.length === 0 && <p className="py-2 text-xs text-slate-500">No values found.</p>}
                  {popupOptions.map((value) => (
                    <label key={value} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={filterTempSelection.includes(value)}
                        onChange={(e) =>
                          setFilterTempSelection((prev) =>
                            e.target.checked ? Array.from(new Set([...prev, value])) : prev.filter((selected) => selected !== value),
                          )
                        }
                      />
                      <span>{value}</span>
                    </label>
                  ))}
                </div>
                <div className="mt-2 text-xs text-slate-500">
                  {isColumnFiltered(filterPopup.col as keyof ApplicabilityRule)
                    ? `Active filter values: ${getSelectedFiltersForColumn(filterPopup.col as keyof ApplicabilityRule).length}`
                    : "No active filter on this column."}
                </div>
                <div className="mt-3 flex justify-between gap-2">
                  <button
                    className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                    onClick={() => {
                      applyFilterSelection(filterPopup.col as keyof ApplicabilityRule, []);
                      closeFilterPopup();
                    }}
                  >
                    Clear Filter
                  </button>
                  <div className="flex gap-2">
                    <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={closeFilterPopup}>Cancel</button>
                    <button
                      className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                      onClick={() => {
                        applyFilterSelection(filterPopup.col as keyof ApplicabilityRule, filterTempSelection);
                        closeFilterPopup();
                      }}
                    >
                      Apply
                    </button>
                  </div>
                </div>
              </div>
            </div>,
            document.body,
          )
          : null}
      </PageCard>
    </div>
  );
}

function getSelectedEntityContext() {
  const id = Number(localStorage.getItem("selected_company_id") || "0");
  const name = localStorage.getItem("selected_company_name") || "Selected Entity";
  return { entityId: Number.isFinite(id) && id > 0 ? id : 0, entityName: name };
}

function normalizeEmployeeValue(value: unknown): "Yes" | "No" {
  const raw = String(value ?? "").trim().toLowerCase();
  if (["yes", "y", "true", "1", "employee"].includes(raw)) return "Yes";
  return "No";
}

function normalizeDeducteePanValidityStatus(value: unknown): string {
  const raw = String(value ?? "").replace(/\s+/g, " ").trim();
  if (!raw) return "pending";
  return raw;
}

function classifyDeducteePanValidityStatus(value: unknown): "validated" | "invalid" | "pending" {
  const raw = normalizeDeducteePanValidityStatus(value).toLowerCase();
  if (raw === "validated" || raw === "invalid" || raw === "pending") return raw;
  if (
    raw.includes("invalid")
    || raw.includes("inoperative")
    || raw.includes("deactivated")
    || raw.includes("inactive")
    || raw.includes("fake")
    || raw.includes("not valid")
    || raw.includes("mismatch")
    || raw.includes("rejected")
  ) {
    return "invalid";
  }
  if (
    raw.includes("valid")
    || raw.includes("operative")
    || raw.includes("active")
    || raw.includes("matched")
    || raw.includes("success")
  ) {
    return "validated";
  }
  return "pending";
}

const DEDUCTEE_PAN_VALIDITY_META: Record<ReturnType<typeof classifyDeducteePanValidityStatus>, { dot: string; text: string }> = {
  validated: {
    dot: "bg-emerald-500",
    text: "text-emerald-700",
  },
  invalid: {
    dot: "bg-rose-500",
    text: "text-rose-700",
  },
  pending: {
    dot: "bg-amber-500",
    text: "text-amber-700",
  },
};

function formatDeducteeDateOnlyDisplay(value: unknown): string {
  const normalized = normalizeDeducteeDateOnly(value);
  if (!normalized) return "-";
  const [yyyy, mm, dd] = normalized.split("-");
  if (!yyyy || !mm || !dd) return normalized;
  return `${dd}/${mm}/${yyyy}`;
}

function normalizeDeducteeDateOnly(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const fromNative = new Date(raw);
  if (!Number.isNaN(fromNative.getTime())) {
    const yyyy = fromNative.getFullYear();
    const mm = String(fromNative.getMonth() + 1).padStart(2, "0");
    const dd = String(fromNative.getDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}`;
  }
  const normalized = raw.replace(/\./g, "/").replace(/-/g, "/");
  const parts = normalized.split("/").map((part) => part.trim()).filter(Boolean);
  if (parts.length !== 3) return "";
  const [first, second, third] = parts;
  if (first.length === 4) {
    const yyyy = first;
    const mm = second.padStart(2, "0");
    const dd = third.padStart(2, "0");
    if (/^\d{4}$/.test(yyyy) && /^\d{2}$/.test(mm) && /^\d{2}$/.test(dd)) return `${yyyy}-${mm}-${dd}`;
  }
  const dd = first.padStart(2, "0");
  const mm = second.padStart(2, "0");
  let yyyy = third;
  if (yyyy.length === 2) yyyy = `20${yyyy}`;
  if (/^\d{4}$/.test(yyyy) && /^\d{2}$/.test(mm) && /^\d{2}$/.test(dd)) return `${yyyy}-${mm}-${dd}`;
  return "";
}

function mapServerDeducteeToWorking(row: any): DeducteeWorkingRow {
  return {
    local_id: `db-${row.id}`,
    id: row.id,
    name: String(row.name || ""),
    pan: String(row.pan || ""),
    residential_status: String(row.residential_status || "Resident"),
    person_status: String(row.person_status || "Individual"),
    employee: normalizeEmployeeValue(row.employee ?? row.is_employee),
    pan_validity_status: normalizeDeducteePanValidityStatus(row.pan_validity_status || "pending"),
    last_pan_validation_date: normalizeDeducteeDateOnly(row.last_pan_validation_date || ""),
    marked_deleted: false,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
    created_by: String(row.created_by || "system"),
    updated_by: String(row.updated_by || "system"),
    source: "manual",
  };
}

type DeducteeOnboardingInput = {
  name: string;
  type_of_person: string;
  PAN: string;
};

type DeducteeValidationResult = {
  valid: boolean;
  errors: string[];
};

const PERSON_TYPE_CODE_MAP: Record<string, string> = {
  Individual: "P",
  Company: "C",
  HUF: "H",
  Firm: "F",
  AOP: "A",
  Trust: "T",
  BOI: "B",
  "Local Authority": "L",
  "Artificial Juridical Person": "J",
  Government: "G",
};

const VALID_PERSON_CODES = new Set(Object.values(PERSON_TYPE_CODE_MAP));
const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
const SAVE_SUMMARY_CATEGORY_META: Record<SaveSummaryCategory, { label: string; card: string; chip: string; row: string }> = {
  new: {
    label: "Newly Added",
    card: "border-emerald-200 bg-emerald-50 text-emerald-900",
    chip: "border-emerald-300 bg-emerald-100 text-emerald-800",
    row: "bg-emerald-50/40",
  },
  modified: {
    label: "Modified",
    card: "border-amber-200 bg-amber-50 text-amber-900",
    chip: "border-amber-300 bg-amber-100 text-amber-800",
    row: "bg-amber-50/40",
  },
  deleted: {
    label: "Deleted",
    card: "border-rose-200 bg-rose-50 text-rose-900",
    chip: "border-rose-300 bg-rose-100 text-rose-800",
    row: "bg-rose-50/40",
  },
  duplicate: {
    label: "Duplicates",
    card: "border-violet-200 bg-violet-50 text-violet-900",
    chip: "border-violet-300 bg-violet-100 text-violet-800",
    row: "bg-violet-50/40",
  },
  invalid: {
    label: "Invalid",
    card: "border-orange-200 bg-orange-50 text-orange-900",
    chip: "border-orange-300 bg-orange-100 text-orange-800",
    row: "bg-orange-50/40",
  },
};
const DEDUCTEE_SOURCE_META: Record<DeducteeDisplaySource, { label: string; chip: string }> = {
  manual: {
    label: "Manual",
    chip: "border-slate-300 bg-slate-100 text-slate-700",
  },
  uploaded: {
    label: "Uploaded",
    chip: "border-cyan-300 bg-cyan-100 text-cyan-800",
  },
  edited: {
    label: "Edited",
    chip: "border-amber-300 bg-amber-100 text-amber-800",
  },
};

const DEDUCTEE_COMPARABLE_FIELDS: Array<{ key: keyof DeducteeWorkingRow; label: string }> = [
  { key: "name", label: "Name" },
  { key: "pan", label: "PAN" },
  { key: "residential_status", label: "Residential Status" },
  { key: "person_status", label: "Person Status" },
  { key: "employee", label: "Employee" },
  { key: "pan_validity_status", label: "PAN Validity Status" },
  { key: "last_pan_validation_date", label: "Last PAN Validation Date" },
];

const CHANGE_LOG_VIEW_ROLES = new Set(["super_admin", "admin", "auditor"]);
const CHANGE_LOG_DOWNLOAD_ROLES = new Set(["super_admin", "admin"]);
const CHANGE_LOG_IGNORED_FIELDS = new Set(["mapping_audit", "challan_audit", "approval_audit", "adjustment_audit"]);
const CHANGE_LOG_DEDUCTOR_FIELDS = new Set([
  "tan",
  "deductor_tan",
  "pan",
  "deductor_pan",
  "gstin",
  "deductor_gstin",
  "name",
  "deductor_name",
  "deductor_type",
  "name_as_per_department",
  "address",
  "city",
  "state",
  "pin_code",
  "phone_number",
  "email",
  "authorized_name",
  "authorized_designation",
  "authorized_email",
  "authorized_mobile",
]);
const CHANGE_LOG_PERSON_FIELDS = new Set([
  "person_status",
  "person_type",
  "person_types_by_residential_status",
  "residential_status",
  "company_config",
  "deductee_type",
  "deductor_type",
  "deductor_residential_status",
  "deductee_residential_status",
  "deductor_company_type",
  "deductee_company_type",
  "deductor_business_profession",
  "deductee_business_profession",
  "deductor_turnover",
  "deductee_turnover",
  "poem",
  "deductee_poem",
]);
const CHANGE_LOG_KEYWORD_FIELDS = new Set([
  "keywords",
  "keyword",
  "keyword_set",
  "keyword_list",
  "nature_keywords",
  "nature_of_transaction",
  "transaction_nature",
]);
const CHANGE_LOG_LND_FIELDS = new Set([
  "deductee_id",
  "deductee_name",
  "pan",
  "financial_year",
  "certificate_number",
  "validation_status",
  "validity_status",
  "remarks",
]);

const TRACES_TERMINAL_STATES = new Set([
  "failed",
  "start_failed",
  "stopped",
  "permission_denied",
  "session_expired",
  "authenticated_session_ready",
  "invalid_credentials",
]);
const TRACES_CAPTCHA_AUTO_SUBMIT_MIN_LENGTH = 6;
const TRACES_CAPTCHA_AUTO_SUBMIT_MAX_LENGTH = 8;
const TRACES_ENABLE_CAPTCHA_AUTO_SUBMIT = false;

function isTerminalTracesState(state: string | null | undefined): boolean {
  return TRACES_TERMINAL_STATES.has(String(state || "").trim().toLowerCase());
}

function formatTracesState(state: string | null | undefined): string {
  const normalized = String(state || "").trim();
  if (!normalized) return "Not Started";
  return normalized
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function tracesStateBadgeClasses(state: string | null | undefined): string {
  const normalized = String(state || "").trim().toLowerCase();
  if (normalized === "authenticated_session_ready") {
    return "border-emerald-200 bg-emerald-50 text-emerald-700";
  }
  if (normalized === "permission_denied" || normalized === "failed" || normalized === "start_failed" || normalized === "session_expired" || normalized === "invalid_credentials") {
    return "border-rose-200 bg-rose-50 text-rose-700";
  }
  if (normalized === "still_on_login" || normalized === "awaiting_captcha" || normalized === "captcha_invalid") {
    return "border-amber-200 bg-amber-50 text-amber-700";
  }
  if (normalized === "stopped") {
    return "border-slate-200 bg-slate-100 text-slate-700";
  }
  return "border-blue-200 bg-blue-50 text-blue-700";
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleString();
}

function resolveDeducteeSource(source: string | undefined, rowStatus?: DeducteeRowStatus): DeducteeDisplaySource {
  if (rowStatus === "Modified") return "edited";
  return source === "uploaded" ? "uploaded" : "manual";
}

function getDeducteeEditableValues(row: DeducteeWorkingRow): DeducteeEditableValues {
  return {
    name: row.name,
    pan: String(row.pan || "").toUpperCase(),
    residential_status: row.residential_status,
    person_status: row.person_status,
    employee: row.employee,
    pan_validity_status: row.pan_validity_status,
    last_pan_validation_date: row.last_pan_validation_date || "",
  };
}

function hasDeducteeEditableChanges(base: DeducteeEditableValues, next: DeducteeEditableValues): boolean {
  return (
    base.name !== next.name
    || String(base.pan || "").toUpperCase() !== String(next.pan || "").toUpperCase()
    || base.residential_status !== next.residential_status
    || base.person_status !== next.person_status
    || base.employee !== next.employee
    || base.pan_validity_status !== next.pan_validity_status
    || (base.last_pan_validation_date || "") !== (next.last_pan_validation_date || "")
  );
}

function omitLocalKey<T>(source: Record<string, T>, localId: string): Record<string, T> {
  if (!(localId in source)) return source;
  const next = { ...source };
  delete next[localId];
  return next;
}

function stringifyCellValue(value: unknown): string {
  if (value === null || value === undefined || value === "") return "-";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function getDeducteeModifiedFields(row: DeducteeWorkingRow, snapshotRow?: DeducteeWorkingRow): Array<{ field: string; oldValue: string; newValue: string }> {
  if (!snapshotRow) return [];
  const changes: Array<{ field: string; oldValue: string; newValue: string }> = [];
  for (const field of DEDUCTEE_COMPARABLE_FIELDS) {
    const oldRaw = snapshotRow[field.key];
    const newRaw = row[field.key];
    const oldValue = stringifyCellValue(oldRaw);
    const newValue = stringifyCellValue(newRaw);
    if (oldValue !== newValue) {
      changes.push({ field: field.label, oldValue, newValue });
    }
  }
  return changes;
}

function getCurrentRole(): string {
  try {
    const raw = localStorage.getItem("platform_auth_user");
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { role?: string };
    return String(parsed?.role || "").trim().toLowerCase();
  } catch {
    return "";
  }
}

function resolveChangeLogSectionName(area: string, entityType: string): string {
  const areaMap: Record<string, string> = {
    deductor: "Deductor",
    upload_config: "Upload Config",
    vendor: "Vendor",
    deductee: "Deductee",
    lower_deduction: "Lower / No Deduction",
    no_deduction: "Lower / No Deduction",
    lower_no_deduction: "Lower / No Deduction",
    exclusion: "Exclusion",
    applicability: "Applicability Rules",
    person: "Person",
    keyword: "Keyword",
  };
  const entityMap: Record<string, string> = {
    deductor_master: "Deductor",
    upload_config_master: "Upload Config",
    vendor_master: "Vendor",
    deductee_master: "Deductee",
    lower_deduction_master: "Lower / No Deduction",
    no_deduction_master: "Lower / No Deduction",
    lower_no_deduction_master: "Lower / No Deduction",
    exclusion_master: "Exclusion",
    exclusion_rule: "Exclusion",
    exclusion_override: "Exclusion",
    applicability_master: "Applicability Rules",
    person_master: "Person",
    keyword_master: "Keyword",
  };
  if (areaMap[area]) return areaMap[area];
  if (entityMap[entityType]) return entityMap[entityType];
  return "Master";
}

function resolveFieldLevelSectionName(fieldName: string, fallback: string, entityType: string): string {
  const normalizedField = String(fieldName || "").trim().toLowerCase();
  const normalizedEntity = String(entityType || "").trim().toLowerCase();
  const normalizedFallback = String(fallback || "").trim().toLowerCase();
  if (!normalizedField) return fallback;
  if (normalizedEntity.includes("lower_no_deduction")) return "Lower / No Deduction";
  if (normalizedEntity.includes("deductor")) return "Deductor";
  if (normalizedEntity.includes("upload_config")) return "Upload Config";
  if (normalizedEntity.includes("person")) return "Person";
  if (normalizedEntity.includes("keyword")) return "Keyword";
  if (normalizedEntity.includes("exclusion")) return "Exclusion";
  if (normalizedField.startsWith("deductor_")) return "Deductor";
  if (CHANGE_LOG_DEDUCTOR_FIELDS.has(normalizedField) && normalizedFallback === "deductor") return "Deductor";
  if (CHANGE_LOG_LND_FIELDS.has(normalizedField)) return "Lower / No Deduction";
  if (CHANGE_LOG_KEYWORD_FIELDS.has(normalizedField) || normalizedField.includes("keyword")) return "Keyword";
  if (CHANGE_LOG_PERSON_FIELDS.has(normalizedField) || normalizedField.includes("person")) return "Person";
  return fallback;
}

function resolveChangeType(eventType: string, status: string, beforeValues: Record<string, unknown>): ChangeLogChangeType | null {
  const et = String(eventType || "").toLowerCase();
  const st = String(status || "").toLowerCase();
  if (et.includes("delete") || st === "deleted") return "Delete";
  if (et.includes("create") || st === "created") return "Add";
  if (et.includes("update") || st === "updated") return "Modify";
  if (et === "master_change" || st === "saved") {
    return Object.keys(beforeValues || {}).length > 0 ? "Modify" : "Add";
  }
  return null;
}

function flattenAuditEventToChangeLogRows(event: any): ChangeLogLine[] {
  const beforeValues = (event?.before_values || {}) as Record<string, unknown>;
  const afterValues = (event?.after_values || {}) as Record<string, unknown>;
  const details = (event?.details || {}) as Record<string, unknown>;
  const changeType = resolveChangeType(String(event?.event_type || ""), String(event?.status || ""), beforeValues);
  if (!changeType) return [];
  const entityId = Number(details?.entity_id || (afterValues as any)?.entity_id || (beforeValues as any)?.entity_id || 0) || 0;
  const eventEntityType = String(event?.entity_type || "");
  const sectionName = resolveChangeLogSectionName(String((details as any)?.area || ""), eventEntityType);
  const keys = Array.from(new Set([...Object.keys(beforeValues || {}), ...Object.keys(afterValues || {})])).filter((key) => !CHANGE_LOG_IGNORED_FIELDS.has(key));
  const rows: ChangeLogLine[] = [];

  for (const key of keys) {
    const oldRaw = beforeValues[key];
    const newRaw = afterValues[key];
    const oldValue = stringifyCellValue(oldRaw);
    const newValue = stringifyCellValue(newRaw);
    if (changeType === "Modify" && oldValue === newValue) continue;
    if (changeType === "Add" && newValue === "-") continue;
    if (changeType === "Delete" && oldValue === "-") continue;
    const fieldLevelSection = resolveFieldLevelSectionName(key, sectionName, eventEntityType);
    rows.push({
      eventId: Number(event?.id || 0),
      entityId,
      entityKey: String(event?.entity_key || ""),
      sectionName: fieldLevelSection,
      changeType,
      fieldName: key,
      oldValue: changeType === "Add" ? "-" : oldValue,
      newValue: changeType === "Delete" ? "-" : newValue,
      changedBy: String(event?.actor || "system"),
      timestamp: String(event?.created_at || ""),
      beforeValues,
      details,
    });
  }

  if (!rows.length) {
    rows.push({
      eventId: Number(event?.id || 0),
      entityId,
      entityKey: String(event?.entity_key || ""),
      sectionName,
      changeType,
      fieldName: "(record)",
      oldValue: changeType === "Add" ? "-" : stringifyCellValue(beforeValues),
      newValue: changeType === "Delete" ? "-" : stringifyCellValue(afterValues),
      changedBy: String(event?.actor || "system"),
      timestamp: String(event?.created_at || ""),
      beforeValues,
      details,
    });
  }
  return rows;
}

function triggerBlobDownload(fileName: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  URL.revokeObjectURL(url);
}

function triggerJsonDownload(fileName: string, payload: unknown) {
  triggerBlobDownload(fileName, new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
}

function escapePdfText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildSimplePdfBlob(lines: string[]): Blob {
  const contentParts = ["BT /F1 9 Tf 40 800 Td"];
  let y = 780;
  for (const line of lines.slice(0, 120)) {
    contentParts.push(`0 -12 Td (${escapePdfText(String(line || ""))}) Tj`);
    y -= 12;
    if (y < 40) break;
  }
  contentParts.push("ET");
  const content = contentParts.join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>",
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [0];
  objects.forEach((obj, idx) => {
    offsets.push(pdf.length);
    pdf += `${idx + 1} 0 obj\n${obj}\nendobj\n`;
  });
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return new Blob([pdf], { type: "application/pdf" });
}

/**
 * Validates Deductee onboarding input.
 * Returns a stable { valid, errors } object and never throws to caller.
 */
function validateDeducteeOnboardingInput(input: DeducteeOnboardingInput): DeducteeValidationResult {
  const errors: string[] = [];
  try {
    const safeInput = input || ({} as DeducteeOnboardingInput);
    const name = String(safeInput.name || "").trim();
    const pan = String(safeInput.PAN || "").trim().toUpperCase();
    const rawType = String(safeInput.type_of_person || "").trim();
    const typeCode = PERSON_TYPE_CODE_MAP[rawType] || rawType.toUpperCase();

    if (!name) {
      errors.push("Name is required.");
    } else if (!/^[A-Za-z ]+$/.test(name)) {
      errors.push("Name must contain only alphabets and spaces.");
    }

    if (!VALID_PERSON_CODES.has(typeCode)) {
      errors.push("Type of person is invalid. Allowed values: P, C, H, F, A, T, B, L, J, G.");
    }

    if (pan.length !== 10) {
      errors.push("PAN must be exactly 10 characters.");
    }

    if (!PAN_REGEX.test(pan)) {
      errors.push("PAN format is invalid. Expected: 5 letters + 4 digits + 1 letter.");
    }

    if (PAN_REGEX.test(pan) && VALID_PERSON_CODES.has(typeCode)) {
      const panTypeChar = pan[3];
      if (panTypeChar !== typeCode) {
        errors.push(`PAN 4th character must be '${typeCode}' for selected type of person.`);
      }
    }
  } catch (validationError) {
    errors.push("Unexpected validation error. Please recheck the input.");
    console.error("Deductee onboarding validation failed:", validationError);
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

function DeducteeManagementPanel() {
  const [entity, setEntity] = useState(getSelectedEntityContext());
  const [snapshotVersion, setSnapshotVersion] = useState("");
  const [snapshotRows, setSnapshotRows] = useState<DeducteeWorkingRow[]>([]);
  const [gridRows, setGridRows] = useState<DeducteeWorkingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [resFilter, setResFilter] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [panStatusFilter, setPanStatusFilter] = useState("");
  const [sortBy, setSortBy] = useState<keyof DeducteeWorkingRow>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<DeducteeForm>({
    name: "",
    pan: "",
    residentialStatus: "Resident",
    personStatus: "Individual",
    employee: "No",
    panValidityStatus: "pending",
    lastPanValidationDate: "",
  });
  const [showSummary, setShowSummary] = useState(false);
  const [summarySearch, setSummarySearch] = useState("");
  const [summaryCategoryFilter, setSummaryCategoryFilter] = useState<"all" | SaveSummaryCategory>("all");
  const [summarySortBy, setSummarySortBy] = useState<SaveSummarySortBy>("category");
  const [summarySortDir, setSummarySortDir] = useState<SaveSummarySortDir>("asc");
  const [summaryPage, setSummaryPage] = useState(1);
  const [summaryPageSize, setSummaryPageSize] = useState(10);
  const [summarySelection, setSummarySelection] = useState<Record<string, boolean>>({});
  const [summarySubmitting, setSummarySubmitting] = useState(false);
  const [summaryFailures, setSummaryFailures] = useState<Record<string, string>>({});
  const [rowEditing, setRowEditing] = useState<Record<string, boolean>>({});
  const [rowEditDrafts, setRowEditDrafts] = useState<Record<string, DeducteeEditableValues>>({});
  const [rowEditBaselines, setRowEditBaselines] = useState<Record<string, DeducteeEditableValues>>({});
  const [rowUndoSnapshots, setRowUndoSnapshots] = useState<Record<string, DeducteeEditableValues>>({});
  const [uploadPreview, setUploadPreview] = useState<DeducteeUploadPreviewResponse | null>(null);
  const [uploadPreviewSearch, setUploadPreviewSearch] = useState("");
  const [uploadPreviewStatusFilter, setUploadPreviewStatusFilter] = useState<"all" | DeducteeUploadPreviewStatus>("all");
  const [uploadPreviewPage, setUploadPreviewPage] = useState(1);
  const [uploadPreviewPageSize, setUploadPreviewPageSize] = useState(10);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const [showPanCheckModal, setShowPanCheckModal] = useState(false);
  const [panCheckTargetRows, setPanCheckTargetRows] = useState<DeducteeWorkingRow[]>([]);
  const [panCheckPassword, setPanCheckPassword] = useState("");
  const [deductorTan, setDeductorTan] = useState("");
  const [panLoginEnabled, setPanLoginEnabled] = useState(false);
  const [panAuthStage, setPanAuthStage] = useState<"credentials" | "captcha" | "authenticated">("credentials");
  const [panCaptchaImage, setPanCaptchaImage] = useState("");
  const [panCaptchaInput, setPanCaptchaInput] = useState("");
  const [loadingPanStart, setLoadingPanStart] = useState(false);
  const [loadingPanContinue, setLoadingPanContinue] = useState(false);
  const [loadingPanRefreshCaptcha, setLoadingPanRefreshCaptcha] = useState(false);
  const [loadingPanStop, setLoadingPanStop] = useState(false);
  const [tracesSessionId, setTracesSessionId] = useState("");
  const [tracesSessionState, setTracesSessionState] = useState("");
  const [tracesSessionMessage, setTracesSessionMessage] = useState("");
  const [tracesSessionUrl, setTracesSessionUrl] = useState("");
  const [tracesSessionUpdatedAt, setTracesSessionUpdatedAt] = useState("");
  const [tracesSessionBuild, setTracesSessionBuild] = useState("");
  const [tracesSessionEvents, setTracesSessionEvents] = useState<Array<{ at?: string; state?: string; message?: string; url?: string }>>([]);
  const captchaAutoSubmitKeyRef = useRef("");

  const snapshotById = useMemo(() => Object.fromEntries(snapshotRows.filter((x) => x.id).map((x) => [x.id as number, x])), [snapshotRows]);
  const rowStatusMap = useMemo<Record<string, DeducteeRowStatus>>(() => {
    const result: Record<string, DeducteeRowStatus> = {};
    const panCount: Record<string, number> = {};
    gridRows.filter((x) => !x.marked_deleted).forEach((x) => {
      const pan = String(x.pan || "").toUpperCase();
      if (pan) panCount[pan] = (panCount[pan] || 0) + 1;
    });
    for (const row of gridRows) {
      const pan = String(row.pan || "").toUpperCase();
      if (row.marked_deleted) result[row.local_id] = "Deleted";
      else if (pan && (panCount[pan] || 0) > 1) result[row.local_id] = "Duplicate";
      else if (!row.id) result[row.local_id] = "New";
      else {
        const snap = snapshotById[row.id];
        const same = snap
          && snap.name === row.name
          && snap.pan === row.pan
          && snap.residential_status === row.residential_status
          && snap.person_status === row.person_status
          && snap.employee === row.employee
          && snap.pan_validity_status === row.pan_validity_status
          && (snap.last_pan_validation_date || "") === (row.last_pan_validation_date || "");
        result[row.local_id] = same ? "Saved" : "Modified";
      }
    }
    return result;
  }, [gridRows, snapshotById]);
  const unsavedCount = useMemo(() => gridRows.filter((x) => rowStatusMap[x.local_id] !== "Saved").length, [gridRows, rowStatusMap]);

  const duplicatePanMap = useMemo(() => {
    const grouped: Record<string, string[]> = {};
    gridRows
      .filter((x) => !x.marked_deleted)
      .forEach((x) => {
        const pan = String(x.pan || "").toUpperCase().trim();
        if (!pan) return;
        grouped[pan] = [...(grouped[pan] || []), x.local_id];
      });
    return grouped;
  }, [gridRows]);

  const summaryItems = useMemo<SaveSummaryLineItem[]>(() => {
    const lines: SaveSummaryLineItem[] = [];
    for (const row of gridRows) {
      const rowStatus = rowStatusMap[row.local_id];
      if (rowStatus === "Saved") continue;
      const validation = row.marked_deleted
        ? { valid: true, errors: [] as string[] }
        : validateDeducteeOnboardingInput({
            name: row.name,
            type_of_person: row.person_status,
            PAN: String(row.pan || "").toUpperCase(),
          });

      let category: SaveSummaryCategory;
      if (rowStatus === "Deleted") category = "deleted";
      else if (rowStatus === "Duplicate") category = "duplicate";
      else if (!validation.valid) category = "invalid";
      else if (rowStatus === "New") category = "new";
      else if (rowStatus === "Modified") category = "modified";
      else continue;

      const pan = String(row.pan || "").toUpperCase().trim();
      const duplicateRows = (duplicatePanMap[pan] || []).filter((id) => id !== row.local_id);
      lines.push({
        local_id: row.local_id,
        row,
        category,
        rowStatus,
        validationErrors: validation.errors,
        modifiedFields: category === "modified" ? getDeducteeModifiedFields(row, row.id ? snapshotById[row.id] : undefined) : [],
        duplicateReason: duplicateRows.length ? `Duplicate PAN with ${duplicateRows.length} other row(s)` : "",
        saveable: category === "new" || category === "modified" || category === "deleted",
      });
    }
    return lines;
  }, [gridRows, rowStatusMap, duplicatePanMap, snapshotById]);

  const summaryCounts = useMemo(() => {
    const base: Record<SaveSummaryCategory, number> = { new: 0, modified: 0, deleted: 0, duplicate: 0, invalid: 0 };
    summaryItems.forEach((item) => { base[item.category] += 1; });
    return base;
  }, [summaryItems]);
  const summarySelectedCount = useMemo(() => summaryItems.filter((item) => summarySelection[item.local_id]).length, [summaryItems, summarySelection]);
  const summarySelectedValidCount = useMemo(
    () => summaryItems.filter((item) => summarySelection[item.local_id] && item.saveable).length,
    [summaryItems, summarySelection],
  );

  const summaryFiltered = useMemo(() => {
    const q = summarySearch.trim().toLowerCase();
    let data = [...summaryItems];
    if (summaryCategoryFilter !== "all") data = data.filter((item) => item.category === summaryCategoryFilter);
    if (q) {
      data = data.filter((item) => {
        const row = item.row;
        return (
          row.name.toLowerCase().includes(q)
          || row.pan.toLowerCase().includes(q)
          || SAVE_SUMMARY_CATEGORY_META[item.category].label.toLowerCase().includes(q)
          || DEDUCTEE_SOURCE_META[resolveDeducteeSource(row.source, item.rowStatus)].label.toLowerCase().includes(q)
          || item.validationErrors.join(" ").toLowerCase().includes(q)
          || item.duplicateReason.toLowerCase().includes(q)
        );
      });
    }
    data.sort((a, b) => {
      const categoryOrder: Record<SaveSummaryCategory, number> = { new: 1, modified: 2, deleted: 3, duplicate: 4, invalid: 5 };
      const direction = summarySortDir === "asc" ? 1 : -1;
      if (summarySortBy === "category") return (categoryOrder[a.category] - categoryOrder[b.category]) * direction;
      if (summarySortBy === "name") return a.row.name.localeCompare(b.row.name) * direction;
      if (summarySortBy === "pan") return a.row.pan.localeCompare(b.row.pan) * direction;
      return a.rowStatus.localeCompare(b.rowStatus) * direction;
    });
    return data;
  }, [summaryItems, summarySearch, summaryCategoryFilter, summarySortBy, summarySortDir]);

  const summaryTotalPages = Math.max(1, Math.ceil(summaryFiltered.length / summaryPageSize));
  const summarySafePage = Math.min(summaryPage, summaryTotalPages);
  const summaryPageRows = summaryFiltered.slice((summarySafePage - 1) * summaryPageSize, summarySafePage * summaryPageSize);

  const uploadPreviewRows = useMemo<DeducteeUploadPreviewGridRow[]>(() => {
    const rows = uploadPreview?.preview_rows || [];
    return rows.map((raw, index) => {
      const payload = raw?.payload || {};
      const rowNumber = Number(raw?.row_number || index + 2);
      const status: DeducteeUploadPreviewStatus = raw?.status === "invalid" ? "invalid" : "valid";
      const errors = Array.isArray(raw?.errors) ? raw.errors.map((err) => String(err || "").trim()).filter(Boolean) : [];
      return {
        rowKey: `upload-preview-${rowNumber}-${index}`,
        rowNumber,
        status,
        name: String(payload.name || payload.deductee_name || ""),
        pan: String(payload.pan || "").toUpperCase(),
        residentialStatus: String(payload.residential_status || "-"),
        personStatus: String(payload.person_status || "-"),
        employee: normalizeEmployeeValue(payload.employee ?? payload.is_employee),
        panValidityStatus: String(payload.pan_validity_status || "-"),
        lastPanValidationDate: String(payload.last_pan_validation_date || ""),
        errorText: errors.join("; "),
      };
    });
  }, [uploadPreview]);

  const uploadPreviewFilteredRows = useMemo(() => {
    const q = uploadPreviewSearch.trim().toLowerCase();
    let rows = [...uploadPreviewRows];
    if (uploadPreviewStatusFilter !== "all") {
      rows = rows.filter((row) => row.status === uploadPreviewStatusFilter);
    }
    if (q) {
      rows = rows.filter((row) =>
        row.name.toLowerCase().includes(q)
        || row.pan.toLowerCase().includes(q)
        || row.errorText.toLowerCase().includes(q)
        || row.personStatus.toLowerCase().includes(q)
        || row.employee.toLowerCase().includes(q)
        || row.residentialStatus.toLowerCase().includes(q),
      );
    }
    rows.sort((a, b) => a.rowNumber - b.rowNumber);
    return rows;
  }, [uploadPreviewRows, uploadPreviewSearch, uploadPreviewStatusFilter]);

  const uploadPreviewTotalPages = Math.max(1, Math.ceil(uploadPreviewFilteredRows.length / uploadPreviewPageSize));
  const uploadPreviewSafePage = Math.min(uploadPreviewPage, uploadPreviewTotalPages);
  const uploadPreviewPageRows = uploadPreviewFilteredRows.slice((uploadPreviewSafePage - 1) * uploadPreviewPageSize, uploadPreviewSafePage * uploadPreviewPageSize);
  const uploadPreviewValidCount = useMemo(
    () => uploadPreviewRows.filter((row) => row.status === "valid").length,
    [uploadPreviewRows],
  );
  const addDeducteeButtonLabel = useMemo(() => {
    const hasManualInput = Boolean(draft.name.trim() || draft.pan.trim());
    if (!hasManualInput && uploadPreviewValidCount > 0) return `Add Deductee (Stage Upload ${uploadPreviewValidCount})`;
    return "Add Deductee";
  }, [draft.name, draft.pan, uploadPreviewValidCount]);

  async function loadFromDb(nextEntityId = entity.entityId) {
    if (!nextEntityId) return;
    setLoading(true);
    setError("");
    try {
      try {
        const res = await tdsApi.listDeductees(nextEntityId);
        const normalized = (res.rows || []).map(mapServerDeducteeToWorking);
        setSnapshotRows(normalized);
        setGridRows(normalized.map((x: DeducteeWorkingRow) => ({ ...x, local_id: `${x.local_id}` })));
        setSnapshotVersion(String(res.snapshot_version || ""));
      } catch (inner: any) {
        const detail = inner?.response?.data?.detail || inner?.message || "";
        if (String(detail).toLowerCase().includes("not found")) {
          const legacy = await tdsApi.listMaster("deductee", { entity_id: entity.entityId || undefined });
          const normalized = (legacy.rows || [])
            .filter((r: any) => String(r.status || "").toLowerCase() !== "deleted")
            .map((r: any) =>
              mapServerDeducteeToWorking({
                id: r.id,
                name: String(r.payload?.name || r.payload?.deductee_name || ""),
                pan: String(r.payload?.pan || ""),
                residential_status: String(r.payload?.residential_status || "Resident"),
                person_status: String(r.payload?.person_status || "Individual"),
                employee: normalizeEmployeeValue(r.payload?.employee ?? r.payload?.is_employee),
                pan_validity_status: String(r.payload?.pan_validity_status || r.payload?.pan_status || "pending"),
                last_pan_validation_date: String(r.payload?.last_pan_validation_date || r.payload?.pan_validation_date || ""),
              }),
            );
          setSnapshotRows(normalized);
          setGridRows(normalized);
          setSnapshotVersion("");
          setToast("Using legacy deductee API fallback. Backend restart/update needed for new /deductees APIs.");
        } else {
          throw inner;
        }
      }
      setSelected({});
      setPage(1);
      setSummarySelection({});
      setSummaryFailures({});
      setRowEditing({});
      setRowEditDrafts({});
      setRowEditBaselines({});
      setRowUndoSnapshots({});
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load deductees");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadFromDb(); }, [entity.entityId]);
  useEffect(() => {
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (unsavedCount > 0) {
        ev.preventDefault();
        ev.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsavedCount]);
  useEffect(() => {
    const trySyncEntity = () => {
      const next = getSelectedEntityContext();
      if (next.entityId === entity.entityId) return;
      if (unsavedCount > 0 && !window.confirm("You have unsaved deductee changes. Discard and switch entity?")) {
        localStorage.setItem("selected_company_id", String(entity.entityId));
        localStorage.setItem("selected_company_name", entity.entityName);
        window.dispatchEvent(new Event("storage"));
        return;
      }
      setEntity(next);
    };

    const onStorage = () => trySyncEntity();
    const onSelectedCompanyChange = () => trySyncEntity();
    const id = window.setInterval(trySyncEntity, 1000);

    window.addEventListener("storage", onStorage);
    window.addEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);

    return () => {
      window.clearInterval(id);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    };
  }, [entity, unsavedCount]);

  function clearRowInlineState(localId: string, keepUndo = false) {
    setRowEditing((prev) => omitLocalKey(prev, localId));
    setRowEditDrafts((prev) => omitLocalKey(prev, localId));
    setRowEditBaselines((prev) => omitLocalKey(prev, localId));
    if (!keepUndo) setRowUndoSnapshots((prev) => omitLocalKey(prev, localId));
  }

  function startRowEdit(row: DeducteeWorkingRow) {
    if (row.marked_deleted) return;
    const editable = getDeducteeEditableValues(row);
    setRowEditing((prev) => ({ ...prev, [row.local_id]: true }));
    setRowEditDrafts((prev) => ({ ...prev, [row.local_id]: editable }));
    setRowEditBaselines((prev) => ({ ...prev, [row.local_id]: editable }));
  }

  function updateRowEditDraft(row: DeducteeWorkingRow, patch: Partial<DeducteeEditableValues>) {
    setRowEditDrafts((prev) => {
      const base = prev[row.local_id] || getDeducteeEditableValues(row);
      const next = {
        ...base,
        ...patch,
        pan: String((patch.pan ?? base.pan) || "").toUpperCase(),
      };
      return { ...prev, [row.local_id]: next };
    });
  }

  function cancelRowEdit(localId: string) {
    clearRowInlineState(localId, true);
  }

  function commitRowEdit(row: DeducteeWorkingRow) {
    const baseline = rowEditBaselines[row.local_id] || getDeducteeEditableValues(row);
    const draft = rowEditDrafts[row.local_id] || baseline;
    if (!hasDeducteeEditableChanges(baseline, draft)) {
      clearRowInlineState(row.local_id, true);
      return;
    }
    setGridRows((prev) =>
      prev.map((item) =>
        item.local_id === row.local_id
          ? {
              ...item,
              ...draft,
              pan: String(draft.pan || "").toUpperCase(),
            }
          : item,
      ),
    );
    setRowUndoSnapshots((prev) => ({ ...prev, [row.local_id]: baseline }));
    clearRowInlineState(row.local_id, true);
  }

  function undoCommittedRowEdit(localId: string) {
    const snapshot = rowUndoSnapshots[localId];
    if (!snapshot) return;
    setGridRows((prev) =>
      prev.map((item) =>
        item.local_id === localId
          ? {
              ...item,
              ...snapshot,
              pan: String(snapshot.pan || "").toUpperCase(),
            }
          : item,
      ),
    );
    clearRowInlineState(localId);
  }

  function toggleRowDelete(row: DeducteeWorkingRow) {
    clearRowInlineState(row.local_id);
    setGridRows((prev) =>
      prev
        .map((item) => {
          if (item.local_id !== row.local_id) return item;
          if (item.id) return { ...item, marked_deleted: !item.marked_deleted };
          return { ...item, marked_deleted: true };
        })
        .filter((item) => !(item.marked_deleted && !item.id)),
    );
  }

  function stageUploadRowsToGrid(silent = false): number {
    if (!uploadPreview) return 0;
    const valid = (uploadPreview.preview_rows || []).filter((x) => x.status === "valid").map((x) => x.payload || {});
    const incoming: DeducteeWorkingRow[] = valid.map((x, index) => ({
      local_id: `upl-${Date.now()}-${index}-${Math.random().toString(16).slice(2, 7)}`,
      name: String(x.name || x.deductee_name || ""),
      pan: String(x.pan || "").toUpperCase(),
      residential_status: String(x.residential_status || "Resident"),
      person_status: String(x.person_status || "Individual"),
      employee: normalizeEmployeeValue(x.employee ?? x.is_employee),
      pan_validity_status: "pending",
      last_pan_validation_date: "",
      marked_deleted: false,
      created_at: null,
      updated_at: null,
      created_by: "",
      updated_by: "",
      source: "uploaded",
    }));
    if (!incoming.length) return 0;
    setGridRows((prev) => [...incoming, ...prev]);
    setUploadPreview(null);
    setUploadPreviewSearch("");
    setUploadPreviewStatusFilter("all");
    setUploadPreviewPage(1);
    if (!silent) {
      setToast(`Staged ${incoming.length} uploaded row(s). Click Save Records to commit.`);
    }
    setError("");
    return incoming.length;
  }

  function addDeductee() {
    setToast("");
    setError("");
    const hasManualInput = Boolean(draft.name.trim() || draft.pan.trim());
    const hasUploadPreview = Boolean(uploadPreview);
    if (!hasManualInput && hasUploadPreview) {
      const staged = stageUploadRowsToGrid();
      if (!staged) {
        setError("No valid uploaded rows available to stage. Please review upload preview.");
      }
      return;
    }
    const pan = draft.pan.trim().toUpperCase();
    const validation = validateDeducteeOnboardingInput({
      name: draft.name,
      type_of_person: draft.personStatus,
      PAN: pan,
    });
    if (!validation.valid) return setError(validation.errors.join(" "));
    const duplicate = gridRows.some((x) => !x.marked_deleted && String(x.pan).toUpperCase() === pan);
    if (duplicate) return setError("Duplicate PAN in grid");
    const local = `new-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
    setGridRows((prev) => [{
      local_id: local,
      name: draft.name.trim(),
      pan,
      residential_status: draft.residentialStatus,
      person_status: draft.personStatus,
      employee: draft.employee,
      pan_validity_status: "pending",
      last_pan_validation_date: "",
      marked_deleted: false,
      created_at: null,
      updated_at: null,
      created_by: "",
      updated_by: "",
      source: "manual",
    }, ...prev]);
    setDraft({
      name: "",
      pan: "",
      residentialStatus: "Resident",
      personStatus: "Individual",
      employee: "No",
      panValidityStatus: "pending",
      lastPanValidationDate: "",
    });
    setToast("Deductee staged. Click Save Records to commit.");
  }

  function deleteSelectedRows() {
    const keys = Object.keys(selected).filter((k) => selected[k]);
    if (!keys.length) return;
    setRowEditing((prev) => {
      const next = { ...prev };
      keys.forEach((key) => { delete next[key]; });
      return next;
    });
    setRowEditDrafts((prev) => {
      const next = { ...prev };
      keys.forEach((key) => { delete next[key]; });
      return next;
    });
    setRowEditBaselines((prev) => {
      const next = { ...prev };
      keys.forEach((key) => { delete next[key]; });
      return next;
    });
    setRowUndoSnapshots((prev) => {
      const next = { ...prev };
      keys.forEach((key) => { delete next[key]; });
      return next;
    });
    setGridRows((prev) =>
      prev
        .map((row) => (keys.includes(row.local_id) ? (row.id ? { ...row, marked_deleted: true } : null) : row))
        .filter(Boolean) as DeducteeWorkingRow[],
    );
    setSelected({});
  }

  function openSaveSummary() {
    const stagedFromUpload = stageUploadRowsToGrid(true);
    if (stagedFromUpload > 0) {
      setToast(`Staged ${stagedFromUpload} uploaded row(s) before opening Save Summary.`);
    }
    setSummarySelection({});
    setSummaryFailures({});
    setSummarySearch("");
    setSummaryCategoryFilter("all");
    setSummarySortBy("category");
    setSummarySortDir("asc");
    setSummaryPage(1);
    setShowSummary(true);
  }

  function toggleSummaryRow(localId: string, checked: boolean) {
    setSummarySelection((prev) => ({ ...prev, [localId]: checked }));
  }

  function applyCategorySelection(category: SaveSummaryCategory, checked: boolean) {
    setSummarySelection((prev) => {
      const next = { ...prev };
      summaryItems.filter((item) => item.category === category).forEach((item) => {
        next[item.local_id] = checked;
      });
      return next;
    });
  }

  function applyGlobalSummarySelection(checked: boolean) {
    setSummarySelection((prev) => {
      const next = { ...prev };
      summaryItems.forEach((item) => {
        next[item.local_id] = checked;
      });
      return next;
    });
  }

  function mapFailuresToRows(failed: any[]): Record<string, string> {
    const byRow: Record<string, string> = {};
    for (const issue of failed || []) {
      const op = String(issue?.operation || "").toLowerCase();
      const pan = String(issue?.pan || "").toUpperCase();
      const id = Number(issue?.id || 0);
      const reason = String(issue?.reason || "Save failed");
      let matched = summaryItems.find((item) => {
        if (!item.saveable) return false;
        if (op === "create") return item.category === "new" && String(item.row.pan || "").toUpperCase() === pan;
        if (op === "update") return item.category === "modified" && Number(item.row.id || 0) === id;
        if (op === "delete") return item.category === "deleted" && Number(item.row.id || 0) === id;
        return false;
      });
      if (!matched && id > 0) {
        matched = summaryItems.find((item) => Number(item.row.id || 0) === id);
      }
      if (matched) byRow[matched.local_id] = reason;
    }
    return byRow;
  }

  async function confirmSaveSelected() {
    const selectedValidItems = summaryItems.filter((item) => summarySelection[item.local_id] && item.saveable);
    if (!selectedValidItems.length || summarySubmitting) return;
    if (!window.confirm(`Confirm save for ${selectedValidItems.length} selected valid item(s)?`)) return;

    const creates = selectedValidItems.filter((x) => x.category === "new").map((x) => x.row);
    const updates = selectedValidItems.filter((x) => x.category === "modified").map((x) => x.row);
    const deletes = selectedValidItems.filter((x) => x.category === "deleted").map((x) => x.row);

    const payload = {
      create: creates.map((x) => ({
        name: x.name,
        pan: x.pan,
        residential_status: x.residential_status,
        person_status: x.person_status,
        employee: x.employee,
        pan_validity_status: x.pan_validity_status,
        last_pan_validation_date: normalizeDeducteeDateOnly(x.last_pan_validation_date || ""),
      })),
      update: updates.map((x) => ({
        id: x.id,
        name: x.name,
        pan: x.pan,
        residential_status: x.residential_status,
        person_status: x.person_status,
        employee: x.employee,
        pan_validity_status: x.pan_validity_status,
        last_pan_validation_date: normalizeDeducteeDateOnly(x.last_pan_validation_date || ""),
      })),
      delete: deletes.map((x) => ({ id: x.id })),
      client_version: snapshotVersion,
    };

    try {
      setSummarySubmitting(true);
      setLoading(true);
      setSummaryFailures({});
      setToast("");
      setError("");
      const res = await tdsApi.batchSaveDeductees(entity.entityId, payload);
      if (!res.ok) {
        const failedMap = mapFailuresToRows(res.failed || []);
        setSummaryFailures(failedMap);
        setError(`Save failed for ${Object.keys(failedMap).length || (res.failed || []).length} row(s). ${(res.failed || []).map((x: any) => x.reason).join("; ") || ""}`.trim());
        return;
      }
      setToast(`Saved. Created: ${res.created}, Updated: ${res.updated}, Deleted: ${res.deleted}`);
      const normalized = (res.rows || []).map(mapServerDeducteeToWorking);
      setSnapshotRows(normalized);
      setGridRows(normalized);
      setSnapshotVersion(String(res.snapshot_version || ""));
      setSummarySelection({});
      setRowEditing({});
      setRowEditDrafts({});
      setRowEditBaselines({});
      setRowUndoSnapshots({});
      setShowSummary(false);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Save failed");
    } finally {
      setLoading(false);
      setSummarySubmitting(false);
    }
  }

  async function handleExcelPreview(file: File | null) {
    if (!file) return;
    try {
      setError("");
      const preview = await tdsApi.previewDeducteeUpload(entity.entityId, file);
      setUploadPreview(preview);
      setUploadPreviewSearch("");
      setUploadPreviewStatusFilter("all");
      setUploadPreviewPage(1);
      setUploadPreviewPageSize(10);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Upload preview failed");
    } finally {
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  }

  function applyUploadRows() {
    const staged = stageUploadRowsToGrid();
    if (!staged) {
      setError("No valid uploaded rows available to stage. Please review upload preview.");
    }
  }

  async function loadDeductorTan(): Promise<string> {
    try {
      const res = await tdsApi.listMaster("deductor", { entity_id: entity.entityId || undefined });
      const deductorRow = (res.rows || []).find((r: any) => String(r.status || "").toLowerCase() !== "deleted");
      if (deductorRow) {
        const tan = String(deductorRow.payload?.tan || deductorRow.payload?.deductor_tan || "").trim().toUpperCase();
        if (tan) {
          setDeductorTan(tan);
        }
        return tan;
      }
    } catch (e: any) {
      console.error("Failed to load deductor TAN:", e);
    }
    return "";
  }

  function resetTracesSessionState() {
    captchaAutoSubmitKeyRef.current = "";
    setPanLoginEnabled(false);
    setTracesSessionId("");
    setTracesSessionState("");
    setTracesSessionMessage("");
    setTracesSessionUrl("");
    setTracesSessionUpdatedAt("");
    setTracesSessionBuild("");
    setTracesSessionEvents([]);
    setPanAuthStage("credentials");
    setPanCaptchaImage("");
    setPanCaptchaInput("");
    setLoadingPanStart(false);
    setLoadingPanContinue(false);
    setLoadingPanRefreshCaptcha(false);
    setLoadingPanStop(false);
  }

  function applyTracesSessionState(session: any) {
    const next = session || {};
    const nextSessionId = String(next.sessionId || next.session_id || "").trim();
    setTracesSessionId(nextSessionId);
    if (nextSessionId) {
      setPanLoginEnabled(true);
    }
    setTracesSessionState(String(next.state || ""));
    setTracesSessionMessage(String(next.message || ""));
    setTracesSessionUrl(String(next.currentUrl || next.current_url || ""));
    setTracesSessionUpdatedAt(String(next.updatedAt || next.updated_at || ""));
    setTracesSessionBuild(String(next.serviceBuild || next.service_build || ""));
    setTracesSessionEvents(Array.isArray(next.events) ? next.events : []);
  }

  async function openPanCheckModal() {
    const selectedKeys = Object.keys(selected).filter((k) => selected[k]);
    const selectedRows = selectedKeys.length
      ? gridRows.filter((row) => selectedKeys.includes(row.local_id))
      : [];
    const validPanRows = selectedRows.filter((row) => {
      const pan = String(row.pan || "").trim();
      return pan.length === 10;
    });

    const tanFromMaster = await loadDeductorTan();
    const resolvedTan = String(tanFromMaster || deductorTan || "").trim().toUpperCase();

    setPanCheckTargetRows(validPanRows);
    resetTracesSessionState();
    setShowPanCheckModal(true);
    setPanAuthStage("credentials");
    if (!selectedKeys.length) {
      setToast("Portal login and View Download are available. Select rows later when you want to upload PAN CSV.");
    } else if (!validPanRows.length) {
      setToast("Selected rows do not have valid PAN values. Upload stays disabled until valid PAN rows are selected.");
    } else {
      setToast("Enter password and click Enable Portal Login to start TRACES authentication.");
    }
    setError("");
    setDeductorTan(resolvedTan);

    if (!resolvedTan) {
      setPanAuthStage("credentials");
      setToast("");
      setError("User ID (TAN) is required. Configure deductor TAN first.");
    }
  }

  async function enablePanPortalLogin() {
    const resolvedTan = String(deductorTan || "").trim().toUpperCase();
    if (!resolvedTan) {
      setPanAuthStage("credentials");
      setError("User ID (TAN) is required. Configure deductor TAN first.");
      return;
    }
    setDeductorTan(resolvedTan);
    await startTracesAuthentication({
      userId: resolvedTan,
      password: String(panCheckPassword || ""),
    });
  }

  async function stopTracesSession(silent = false) {
    const targetSessionId = String(tracesSessionId || "").trim();
    if (!targetSessionId) return;
    setLoadingPanStop(true);
    setError("");
    try {
      const res = await tdsApi.stopTracesSession(targetSessionId);
      applyTracesSessionState({
        sessionId: targetSessionId,
        state: "stopped",
        message: String(res?.message || "TRACES session stopped."),
        updatedAt: new Date().toISOString(),
      });
      if (!silent) {
        setToast("TRACES session stopped.");
      }
    } catch (e: any) {
      if (!silent) {
        setError(e?.response?.data?.detail || e?.message || "Unable to stop TRACES session");
      }
    } finally {
      setLoadingPanStop(false);
    }
  }

  async function closePanCheckModal() {
    setShowPanCheckModal(false);
    setPanCheckTargetRows([]);
    resetTracesSessionState();
  }

  async function startTracesAuthentication(options?: { userId?: string; password?: string }) {
    const userId = String(options?.userId ?? deductorTan ?? "").trim();
    const passwordValue = String(options?.password ?? panCheckPassword ?? "");
    if (!userId) {
      setPanAuthStage("credentials");
      setError("User ID (TAN) is required.");
      return;
    }

    setPanLoginEnabled(true);
    setLoadingPanStart(true);
    setError("");
    setToast("");

    try {
      const res = await tdsApi.startTracesSession(userId, passwordValue.trim(), true);
      applyTracesSessionState(res || {});
      const nextState = String(res?.state || "").toLowerCase();
      const nextSessionId = String(res?.sessionId || res?.session_id || "").trim();
      const sessionMessage = String(res?.message || "").trim();
      const captchaImage = String(res?.captchaImage || "");
      const stayOnCredentials =
        nextState === "invalid_credentials"
        || nextState === "permission_denied"
        || nextState === "start_failed"
        || nextState === "stopped";
      const shouldMoveToCaptcha =
        Boolean(nextSessionId)
        && !stayOnCredentials
        && nextState !== "authenticated_session_ready";

      if (!res?.success || nextState === "start_failed") {
        setPanAuthStage("credentials");
        setError(sessionMessage || "Failed to start TRACES session");
        return;
      }

      if (res?.alreadyAuthenticated || nextState === "authenticated_session_ready") {
        setPanAuthStage("authenticated");
        setToast(sessionMessage || "TRACES session is already authenticated.");
        return;
      }

      if (captchaImage) {
        setPanCaptchaImage(captchaImage);
      }

      if (shouldMoveToCaptcha) {
        setPanCaptchaInput("");
        setPanAuthStage("captcha");
        if (sessionMessage) {
          setToast(sessionMessage);
        } else {
          setToast("TRACES login opened. Enter CAPTCHA and click Login.");
        }
        return;
      }

      if (!captchaImage) {
        setPanAuthStage("credentials");
        setError("Captcha could not be loaded from TRACES. Please retry.");
        return;
      }

      setPanCaptchaInput("");
      setPanAuthStage("captcha");
      if (sessionMessage) {
        setToast(sessionMessage);
      } else {
        setToast("TRACES login opened. Enter CAPTCHA and click Login.");
      }
    } catch (e: any) {
      const detail = String(e?.response?.data?.detail || e?.message || "Failed to start TRACES session");
      if (detail.toLowerCase().includes("timeout")) {
        setError("Opening TRACES timed out before CAPTCHA was returned. Please retry.");
        return;
      }
      setError(detail);
    } finally {
      setLoadingPanStart(false);
    }
  }

  async function continueTracesAuthentication() {
    const targetSessionId = String(tracesSessionId || "").trim();
    if (!targetSessionId) {
      setError("Start a TRACES session first.");
      return;
    }
    if (!panCaptchaInput.trim()) {
      setError("Captcha is required.");
      return;
    }
    if (!String(panCheckPassword || "").trim()) {
      setError("Password is required.");
      return;
    }
    setLoadingPanContinue(true);
    setError("");
    try {
      const res = await tdsApi.submitTracesSessionCaptcha(targetSessionId, panCaptchaInput.trim(), {
        password: String(panCheckPassword || ""),
        autoLogin: true,
      });
      applyTracesSessionState(res || {});
      const nextState = String(res?.state || "").toLowerCase();
      if (res?.success || nextState === "authenticated_session_ready") {
        setPanAuthStage("authenticated");
        setPanCaptchaInput("");
        captchaAutoSubmitKeyRef.current = "";
        setToast(
          String(
            res?.message
              || (
                panCheckTargetRows.length
                  ? `Logged in successfully. TRACES session is active for ${panCheckTargetRows.length} selected PAN(s). Continue PAN verification.`
                  : "Logged in successfully. TRACES session is active. Continue PAN verification."
              ),
          ),
        );
      } else {
        const nextCaptchaImage = String(res?.captchaImage || "");
        if (nextCaptchaImage) setPanCaptchaImage(nextCaptchaImage);
        setPanCaptchaInput("");
        captchaAutoSubmitKeyRef.current = "";
        setPanAuthStage("captcha");
        if (nextState === "captcha_invalid") {
          setError("Invalid CAPTCHA. Refresh CAPTCHA and click Login again.");
          if (!nextCaptchaImage) {
            await refreshTracesCaptcha({ silent: true });
          }
          return;
        }
        setError(String(res?.message || "Authentication did not complete. Refresh CAPTCHA and click Login again."));
      }
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to continue TRACES authentication");
    } finally {
      setLoadingPanContinue(false);
    }
  }

  async function refreshTracesCaptcha(options?: { silent?: boolean }) {
    const targetSessionId = String(tracesSessionId || "").trim();
    if (!targetSessionId) return;
    setLoadingPanRefreshCaptcha(true);
    setPanCaptchaImage("");
    if (!options?.silent) {
      setError("");
    }
    try {
      const res = await tdsApi.refreshTracesSessionCaptcha(targetSessionId);
      applyTracesSessionState(res || {});
      const nextCaptchaImage = String(res?.captchaImage || "");
      setPanCaptchaImage(nextCaptchaImage);
      if (!nextCaptchaImage && !options?.silent) {
        setError("Refresh was clicked in TRACES portal, but captcha image is still loading. Click Refresh CAPTCHA again.");
      }
      setPanCaptchaInput("");
      captchaAutoSubmitKeyRef.current = "";
      setPanAuthStage("captcha");
      if (!options?.silent) {
        setToast(String(res?.message || "CAPTCHA refreshed."));
      }
    } catch (e: any) {
      if (!options?.silent) {
        setError(e?.response?.data?.detail || e?.message || "Unable to refresh CAPTCHA");
      }
    } finally {
      setLoadingPanRefreshCaptcha(false);
    }
  }

  async function refreshTracesSessionStatus(targetSessionId = tracesSessionId) {
    const sessionId = String(targetSessionId || "").trim();
    if (!sessionId) return;
    try {
      const res = await tdsApi.getTracesSessionStatus(sessionId);
      applyTracesSessionState(res || {});
      const nextCaptchaImage = String(res?.captchaImage || "");
      if (nextCaptchaImage) {
        setPanCaptchaImage(nextCaptchaImage);
      }
      const nextState = String(res?.state || "").toLowerCase();
      if (nextState === "authenticated_session_ready") {
        setPanAuthStage("authenticated");
        return;
      }
      const nextSessionId = String(res?.sessionId || res?.session_id || sessionId).trim();
      if (
        nextSessionId
        && nextState !== "invalid_credentials"
        && nextState !== "permission_denied"
        && nextState !== "start_failed"
        && nextState !== "stopped"
      ) {
        setPanAuthStage("captcha");
      }
    } catch (e: any) {
      const detail = String(e?.response?.data?.detail || e?.message || "");
      if (detail.toLowerCase().includes("not found")) {
        resetTracesSessionState();
        return;
      }
      setError(detail || "Unable to fetch TRACES session status");
    }
  }

  async function applyPanValidationFromPortal(updates: DeducteePanValidationUpdate[]) {
    const toDateTimeRank = (value: string): number => {
      const raw = String(value || "").trim();
      if (!raw) return 0;
      const epoch = Date.parse(raw);
      if (!Number.isNaN(epoch)) return epoch;
      const dateOnly = normalizeDeducteeDateOnly(raw);
      if (!dateOnly) return 0;
      const parsed = Date.parse(`${dateOnly}T00:00:00`);
      return Number.isNaN(parsed) ? 0 : parsed;
    };

    const normalizedUpdates = (updates || [])
      .map((item) => ({
        pan: String(item?.pan || "").trim().toUpperCase(),
        panValidityStatus: normalizeDeducteePanValidityStatus(item?.portalStatus || item?.panValidityStatus || "pending"),
        validationDate: normalizeDeducteeDateOnly(item?.validationDate || item?.lastUpdatedAt || ""),
        lastUpdatedAt: String(item?.lastUpdatedAt || item?.validationDate || "").trim(),
      }))
      .filter((item) => Boolean(item.pan && PAN_REGEX.test(item.pan)));
    if (!normalizedUpdates.length) {
      return;
    }

    const byPan = new Map<string, {
      panValidityStatus: string;
      validationDate: string;
      lastUpdatedAt: string;
    }>();
    normalizedUpdates.forEach((item) => {
      const existing = byPan.get(item.pan);
      if (!existing) {
        byPan.set(item.pan, item);
        return;
      }
      const existingRank = toDateTimeRank(existing.lastUpdatedAt || existing.validationDate);
      const nextRank = toDateTimeRank(item.lastUpdatedAt || item.validationDate);
      if (nextRank > existingRank) {
        byPan.set(item.pan, item);
        return;
      }
      if (
        classifyDeducteePanValidityStatus(existing.panValidityStatus) !== "validated"
        && classifyDeducteePanValidityStatus(item.panValidityStatus) === "validated"
      ) {
        byPan.set(item.pan, item);
        return;
      }
      if (item.validationDate && item.validationDate > existing.validationDate) {
        byPan.set(item.pan, item);
      }
    });

    if (!byPan.size) return;

    const changedRows: DeducteeWorkingRow[] = [];
    const nextRows = gridRows.map((row) => {
      if (row.marked_deleted) return row;
      const pan = String(row.pan || "").trim().toUpperCase();
      const update = byPan.get(pan);
      if (!update) return row;
      const nextStatus = update.panValidityStatus;
      const nextDate = update.validationDate || row.last_pan_validation_date || "";
      if (row.pan_validity_status === nextStatus && (row.last_pan_validation_date || "") === nextDate) {
        return row;
      }
      const nextRow: DeducteeWorkingRow = {
        ...row,
        pan_validity_status: nextStatus,
        last_pan_validation_date: nextDate,
      };
      changedRows.push(nextRow);
      return nextRow;
    });

    if (!changedRows.length) {
      return;
    }

    setGridRows(nextRows);
    setToast(`PAN status synced from portal for ${changedRows.length} row(s).`);
    setError("");

    const persistable = changedRows.filter((row) => Number(row.id || 0) > 0);
    if (!persistable.length) {
      return;
    }
    if (unsavedCount > 0) {
      setToast(`PAN status synced for ${changedRows.length} row(s). Unsaved edits exist, click Save Records to persist.`);
      return;
    }

    const payload = {
      create: [] as Array<Record<string, unknown>>,
      update: persistable.map((row) => ({
        id: row.id,
        name: row.name,
        pan: row.pan,
        residential_status: row.residential_status,
        person_status: row.person_status,
        employee: row.employee,
        pan_validity_status: row.pan_validity_status,
        last_pan_validation_date: normalizeDeducteeDateOnly(row.last_pan_validation_date || ""),
      })),
      delete: [] as Array<Record<string, unknown>>,
      client_version: snapshotVersion,
    };

    try {
      setLoading(true);
      const res = await tdsApi.batchSaveDeductees(entity.entityId, payload);
      if (!res?.ok) {
        const reasons = Array.isArray(res?.failed) ? res.failed.map((entry: any) => String(entry?.reason || "")).filter(Boolean) : [];
        setError(`PAN status sync could not be persisted. ${reasons.join("; ")}`.trim());
        return;
      }
      const normalized = (res.rows || []).map(mapServerDeducteeToWorking);
      setSnapshotRows(normalized);
      setGridRows(normalized);
      setSnapshotVersion(String(res.snapshot_version || ""));
      setToast(`PAN status synced and saved for ${persistable.length} row(s).`);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "PAN status sync save failed");
    } finally {
      setLoading(false);
    }
  }

  async function downloadTemplate() {
    const blob = await tdsApi.downloadDeducteeTemplate();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "tds_deductee_template.xlsx";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let data = [...gridRows];
    if (q) data = data.filter((x) => x.name.toLowerCase().includes(q) || x.pan.toLowerCase().includes(q));
    if (resFilter) data = data.filter((x) => x.residential_status === resFilter);
    if (personFilter) data = data.filter((x) => x.person_status === personFilter);
    if (panStatusFilter) {
      const statusFilter = String(panStatusFilter || "").trim().toLowerCase();
      data = data.filter((x) => String(x.pan_validity_status || "").trim().toLowerCase() === statusFilter);
    }
    data.sort((a, b) => {
      const av = String(a[sortBy] ?? "");
      const bv = String(b[sortBy] ?? "");
      return sortDir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
    });
    return data;
  }, [gridRows, search, resFilter, personFilter, panStatusFilter, sortBy, sortDir]);
  const panStatusFilterOptions = useMemo(() => {
    const statuses = new Set<string>();
    gridRows.forEach((row) => {
      const status = normalizeDeducteePanValidityStatus(row.pan_validity_status);
      if (status) statuses.add(status);
    });
    return Array.from(statuses).sort((left, right) => left.localeCompare(right));
  }, [gridRows]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);
  useEffect(() => {
    if (summaryPage !== summarySafePage) setSummaryPage(summarySafePage);
  }, [summaryPage, summarySafePage]);
  useEffect(() => {
    if (!showSummary) return;
    const defaults: Record<string, boolean> = {};
    summaryItems.forEach((item) => {
      if (item.saveable) defaults[item.local_id] = true;
    });
    setSummarySelection(defaults);
  }, [showSummary]);
  useEffect(() => {
    if (uploadPreviewPage !== uploadPreviewSafePage) setUploadPreviewPage(uploadPreviewSafePage);
  }, [uploadPreviewPage, uploadPreviewSafePage]);
  useEffect(() => {
    if (!showPanCheckModal) return;
    if (!tracesSessionId) return;
    if (isTerminalTracesState(tracesSessionState)) return;
    let cancelled = false;
    const poll = async () => {
      if (cancelled) return;
      await refreshTracesSessionStatus(tracesSessionId);
    };
    const timer = window.setInterval(() => {
      void poll();
    }, 800);
    void poll();
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [showPanCheckModal, tracesSessionId, tracesSessionState]);
  useEffect(() => {
    if (!showPanCheckModal) return;
    if (panAuthStage !== "captcha") return;
    if (!TRACES_ENABLE_CAPTCHA_AUTO_SUBMIT) return;
    if (!tracesSessionId.trim()) return;
    if (loadingPanStart || loadingPanContinue || loadingPanRefreshCaptcha || loadingPanStop) return;

    const captchaValue = String(panCaptchaInput || "").trim();
    if (
      captchaValue.length < TRACES_CAPTCHA_AUTO_SUBMIT_MIN_LENGTH
      || captchaValue.length > TRACES_CAPTCHA_AUTO_SUBMIT_MAX_LENGTH
    ) {
      return;
    }

    const submissionKey = `${tracesSessionId.trim()}::${captchaValue}`;
    if (captchaAutoSubmitKeyRef.current === submissionKey) {
      return;
    }

    const timer = window.setTimeout(() => {
      captchaAutoSubmitKeyRef.current = submissionKey;
      void continueTracesAuthentication();
    }, 420);
    return () => {
      window.clearTimeout(timer);
    };
  }, [
    showPanCheckModal,
    panAuthStage,
    tracesSessionId,
    panCaptchaInput,
    loadingPanStart,
    loadingPanContinue,
    loadingPanRefreshCaptcha,
    loadingPanStop,
  ]);

  return (
    <div className="w-full max-w-none space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-slate-900">Deductee Management</h3>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-800">Unsaved changes: {unsavedCount}</span>
          <span className="rounded-full border border-sky-300 bg-sky-50 px-3 py-1 text-xs text-sky-800">Rows loaded: {gridRows.filter((x) => !x.marked_deleted).length}</span>
        </div>
        {error ? <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
        {toast ? <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">{toast}</div> : null}
        <div className="grid gap-2 md:grid-cols-3">
          <Input value={draft.name} onChange={(v) => setDraft((p) => ({ ...p, name: v }))} placeholder="Name *" />
          <input
            value={draft.pan}
            onChange={(e) => setDraft((p) => ({ ...p, pan: e.target.value.toUpperCase() }))}
            onKeyDown={(e) => { if (e.key === "Enter") addDeductee(); }}
            placeholder="PAN *"
            className={fieldBaseClasses()}
            aria-label="PAN"
          />
          <Select value={draft.residentialStatus} onChange={(v) => setDraft((p) => ({ ...p, residentialStatus: v }))} placeholder="Residential Status" options={["Resident", "Non-Resident"]} />
          <Select value={draft.personStatus} onChange={(v) => setDraft((p) => ({ ...p, personStatus: v }))} placeholder="Person Status" options={["Individual", "Company", "HUF", "Firm", "AOP", "Trust", "BOI", "Local Authority", "Artificial Juridical Person", "Government"]} />
          <Select value={draft.employee} onChange={(v) => setDraft((p) => ({ ...p, employee: v as "Yes" | "No" }))} placeholder="Employee" options={["No", "Yes"]} />
          <Select
            value={draft.panValidityStatus}
            onChange={(v) => setDraft((p) => ({ ...p, panValidityStatus: v as "validated" | "invalid" | "pending" }))}
            placeholder="PAN Validity Status"
            options={["validated", "invalid", "pending"]}
            disabled
          />
          <input
            aria-label="Last PAN Validation Date"
            type="date"
            value={draft.lastPanValidationDate}
            disabled
            onChange={(e) => setDraft((p) => ({ ...p, lastPanValidationDate: e.target.value }))}
            onKeyDown={(e) => { if (e.key === "Enter") addDeductee(); }}
            className={fieldBaseClasses("disabled:bg-slate-100 disabled:text-slate-500")}
          />
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            onClick={addDeductee}
            className="rounded-full bg-green-500 px-4 py-3 text-sm font-semibold text-white shadow-lg transition hover:bg-green-600 focus:outline-none focus:ring-2 focus:ring-green-400 border-2 border-green-600"
          >
            {addDeducteeButtonLabel}
          </button>
          <input ref={uploadInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => handleExcelPreview(e.target.files?.[0] || null)} />
          <button onClick={() => uploadInputRef.current?.click()} className="rounded-full border border-cyan-300 bg-cyan-50 px-4 py-3 text-sm font-semibold text-cyan-800 transition hover:bg-cyan-100">Upload Excel</button>
          <button onClick={downloadTemplate} className="rounded-full border border-indigo-300 bg-indigo-50 px-4 py-3 text-sm font-semibold text-indigo-800 transition hover:bg-indigo-100">Download Template</button>
          <button onClick={() => { if (unsavedCount > 0 && !window.confirm("Discard unsaved changes and refresh from DB?")) return; loadFromDb(); }} className="rounded-full border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Refresh</button>
          <button disabled={!unsavedCount || loading} onClick={openSaveSummary} className="rounded-full bg-emerald-600 px-4 py-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">Save Records</button>
          <button
            onClick={() => { void openPanCheckModal(); }}
            disabled={loading}
            className="rounded-full border-2 px-4 py-3 text-sm font-semibold shadow-lg transition hover:brightness-95 focus:outline-none focus:ring-2 focus:ring-blue-400 disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:brightness-100"
            style={{ backgroundColor: "#0B3B8C", borderColor: "#0B3B8C", color: "#FFFFFF" }}
          >
            Check PAN Status
          </button>
          <button onClick={deleteSelectedRows} className="rounded-full border border-rose-300 bg-rose-50 px-4 py-3 text-sm font-semibold text-rose-800 transition hover:bg-rose-100">Delete Selected</button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 grid gap-2 md:grid-cols-6">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Name/PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={resFilter} onChange={(e) => setResFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">All Residential</option><option>Resident</option><option>Non-Resident</option></select>
          <input value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} placeholder="Person Status" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={panStatusFilter} onChange={(e) => setPanStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
            <option value="">All PAN Status</option>
            {panStatusFilterOptions.map((status) => (
              <option key={status} value={status}>{status}</option>
            ))}
          </select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as keyof DeducteeWorkingRow)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="name">Sort: Name</option><option value="pan">Sort: PAN</option><option value="person_status">Sort: Person</option></select>
          <select value={sortDir} onChange={(e) => setSortDir(e.target.value as "asc" | "desc")} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="asc">Asc</option><option value="desc">Desc</option></select>
        </div>
        <div className="max-h-[66vh] overflow-auto rounded-xl border border-slate-200">
          <table className="min-w-[1840px] text-xs">
            <thead>
              <tr className="sticky top-0 z-10 bg-slate-50 text-left text-slate-600">
                <th className="px-2 py-2">
                  <input
                    aria-label="Select all rows"
                    type="checkbox"
                    checked={pageRows.length > 0 && pageRows.every((x) => selected[x.local_id])}
                    onChange={(e) => setSelected((prev) => {
                      const next = { ...prev };
                      pageRows.forEach((row) => { next[row.local_id] = e.target.checked; });
                      return next;
                    })}
                  />
                </th>
                <th className="px-2 py-2">Name</th>
                <th className="px-2 py-2">PAN</th>
                <th className="px-2 py-2">Residential</th>
                <th className="px-2 py-2">Person</th>
                <th className="px-2 py-2">Employee</th>
                <th className="px-2 py-2">PAN Validity</th>
                <th className="px-2 py-2">Validation Date</th>
                <th className="px-2 py-2">Source</th>
                <th className="px-2 py-2">Created By</th>
                <th className="px-2 py-2">Created Date</th>
                <th className="px-2 py-2">Modified By</th>
                <th className="px-2 py-2">Modified Date</th>
                <th className="px-2 py-2">Status</th>
                <th className="px-2 py-2">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row) => {
                const rowStatus = rowStatusMap[row.local_id];
                const source = resolveDeducteeSource(row.source, rowStatus);
                const isEditing = Boolean(rowEditing[row.local_id]) && !row.marked_deleted;
                const baselineValues = rowEditBaselines[row.local_id] || getDeducteeEditableValues(row);
                const draftValues = rowEditDrafts[row.local_id] || baselineValues;
                const isDraftChanged = hasDeducteeEditableChanges(baselineValues, draftValues);
                const showUndoCommittedEdit = !isEditing && Boolean(rowUndoSnapshots[row.local_id]);
                const panValidityLabel = normalizeDeducteePanValidityStatus(isEditing ? draftValues.pan_validity_status : row.pan_validity_status);
                const panValidityMeta = DEDUCTEE_PAN_VALIDITY_META[classifyDeducteePanValidityStatus(panValidityLabel)];
                const validationDateValue = isEditing ? draftValues.last_pan_validation_date || "" : row.last_pan_validation_date || "";
                return (
                  <tr key={row.local_id} className={`border-t border-slate-100 ${row.marked_deleted ? "opacity-50" : ""}`}>
                    <td className="px-2 py-2"><input aria-label={`Select ${row.pan}`} type="checkbox" checked={!!selected[row.local_id]} onChange={(e) => setSelected((p) => ({ ...p, [row.local_id]: e.target.checked }))} /></td>
                    <td className="px-2 py-2">
                      {isEditing ? (
                        <input value={draftValues.name} onChange={(e) => updateRowEditDraft(row, { name: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1" />
                      ) : (
                        <span className="block max-w-[180px] truncate font-medium text-slate-800" title={row.name || "-"}>{row.name || "-"}</span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      {isEditing ? (
                        <input value={draftValues.pan} onChange={(e) => updateRowEditDraft(row, { pan: e.target.value.toUpperCase() })} className="w-full rounded border border-slate-300 px-2 py-1" />
                      ) : (
                        <span className="whitespace-nowrap text-slate-700">{row.pan || "-"}</span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      {isEditing ? (
                        <select value={draftValues.residential_status} onChange={(e) => updateRowEditDraft(row, { residential_status: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1"><option>Resident</option><option>Non-Resident</option></select>
                      ) : (
                        <span className="whitespace-nowrap text-slate-700">{row.residential_status || "-"}</span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <span className="whitespace-nowrap text-slate-700" title="Person Status cannot be edited">{(isEditing ? draftValues.person_status : row.person_status) || "-"}</span>
                    </td>
                    <td className="px-2 py-2">
                      {isEditing ? (
                        <select value={draftValues.employee} onChange={(e) => updateRowEditDraft(row, { employee: e.target.value as "Yes" | "No" })} className="w-full rounded border border-slate-300 px-2 py-1">
                          <option>No</option>
                          <option>Yes</option>
                        </select>
                      ) : (
                        <span className="whitespace-nowrap text-slate-700">{row.employee || "-"}</span>
                      )}
                    </td>
                    <td className="px-2 py-2">
                      <span className={`inline-flex items-center gap-1.5 whitespace-nowrap font-semibold ${panValidityMeta.text}`}>
                        <span className={`h-2 w-2 rounded-full ${panValidityMeta.dot}`} aria-hidden="true" />
                        {panValidityLabel || "-"}
                      </span>
                    </td>
                    <td className="px-2 py-2 whitespace-nowrap text-slate-700">{formatDeducteeDateOnlyDisplay(validationDateValue)}</td>
                    <td className="px-2 py-2">
                      <span className={`rounded-full border px-2 py-0.5 ${DEDUCTEE_SOURCE_META[source].chip}`}>{DEDUCTEE_SOURCE_META[source].label}</span>
                    </td>
                    <td className="px-2 py-2 text-slate-700">{row.created_by || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{formatDateTime(row.created_at)}</td>
                    <td className="px-2 py-2 text-slate-700">{row.updated_by || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{formatDateTime(row.updated_at)}</td>
                    <td className="px-2 py-2"><span className="rounded-full border border-slate-300 px-2 py-0.5">{rowStatus}</span></td>
                    <td className="px-2 py-2">
                      <div className="flex items-center gap-2">
                        {!row.marked_deleted ? (
                          isEditing ? (
                            <button
                              onClick={() => (isDraftChanged ? commitRowEdit(row) : cancelRowEdit(row.local_id))}
                              className={`rounded border px-2 py-1 ${isDraftChanged ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-white text-slate-700"}`}
                            >
                              {isDraftChanged ? "Done" : "Cancel"}
                            </button>
                          ) : showUndoCommittedEdit ? (
                            <button onClick={() => undoCommittedRowEdit(row.local_id)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-700">Undo</button>
                          ) : (
                            <button onClick={() => startRowEdit(row)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-blue-700">Edit</button>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-400">Deleted</span>
                        )}
                        <button onClick={() => toggleRowDelete(row)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700">{row.marked_deleted ? "Undo Delete" : "Delete"}</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!pageRows.length ? <tr><td colSpan={15} className="px-2 py-4 text-center text-slate-500">No rows</td></tr> : null}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
          <div>Page {safePage}/{totalPages}</div>
          <div className="flex gap-2"><button onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button><button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="rounded border px-2 py-1">Next</button><select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded border px-2 py-1"><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></div>
        </div>
      </div>

      {uploadPreview ? (
        <div className="rounded-xl border border-cyan-200 bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">Upload Preview</p>
              <p className="text-xs text-slate-600">
                {uploadPreview.file_name ? `File: ${uploadPreview.file_name} | ` : ""}
                Total {uploadPreview.total_rows || 0} rows
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 font-semibold text-emerald-800">Valid: {uploadPreview.valid_rows || 0}</span>
              <span className="rounded-full border border-rose-300 bg-rose-50 px-3 py-1 font-semibold text-rose-800">Invalid: {uploadPreview.invalid_rows || 0}</span>
              <button onClick={applyUploadRows} className="rounded-full bg-blue-600 px-4 py-2 font-semibold text-white">Add Valid Rows To Grid</button>
              <button onClick={() => setUploadPreview(null)} className="rounded-full border border-slate-300 bg-white px-4 py-2 font-semibold text-slate-700">Close Preview</button>
            </div>
          </div>

          {!!uploadPreview.errors?.length ? (
            <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
              {uploadPreview.errors.slice(0, 5).map((item, idx) => `Row ${item?.row_number || "-"}: ${item?.message || "Validation error"}`).join(" | ")}
              {uploadPreview.errors.length > 5 ? ` | +${uploadPreview.errors.length - 5} more` : ""}
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              value={uploadPreviewSearch}
              onChange={(e) => { setUploadPreviewSearch(e.target.value); setUploadPreviewPage(1); }}
              placeholder="Search name, PAN, person type, errors"
              className="min-w-[240px] flex-1 rounded border border-slate-300 px-3 py-1.5 text-xs"
            />
            <select
              value={uploadPreviewStatusFilter}
              onChange={(e) => { setUploadPreviewStatusFilter(e.target.value as "all" | DeducteeUploadPreviewStatus); setUploadPreviewPage(1); }}
              className="rounded border border-slate-300 px-2 py-1.5 text-xs"
            >
              <option value="all">All Status</option>
              <option value="valid">Valid</option>
              <option value="invalid">Invalid</option>
            </select>
            <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">
              Showing {uploadPreviewPageRows.length} of {uploadPreviewFilteredRows.length}
            </span>
          </div>

          <div className="mt-3 max-h-[50vh] overflow-auto rounded-xl border border-slate-200">
            <table className="min-w-[1360px] text-xs">
              <thead className="sticky top-0 z-10 bg-slate-50 text-left text-slate-600">
                <tr>
                  <th className="px-2 py-2">Row</th>
                  <th className="px-2 py-2">Status</th>
                  <th className="px-2 py-2">Name</th>
                  <th className="px-2 py-2">PAN</th>
                  <th className="px-2 py-2">Residential</th>
                  <th className="px-2 py-2">Person</th>
                  <th className="px-2 py-2">Employee</th>
                  <th className="px-2 py-2">PAN Validity</th>
                  <th className="px-2 py-2">Validation Date</th>
                  <th className="px-2 py-2">Error</th>
                </tr>
              </thead>
              <tbody>
                {uploadPreviewPageRows.map((row) => (
                  <tr key={row.rowKey} className={`border-t border-slate-100 ${row.status === "invalid" ? "bg-rose-50/40" : "bg-emerald-50/30"}`}>
                    <td className="px-2 py-2 text-slate-700">{row.rowNumber}</td>
                    <td className="px-2 py-2">
                      <span className={`rounded-full border px-2 py-0.5 font-semibold ${row.status === "invalid" ? "border-rose-300 bg-rose-100 text-rose-800" : "border-emerald-300 bg-emerald-100 text-emerald-800"}`}>
                        {row.status === "invalid" ? "Invalid" : "Valid"}
                      </span>
                    </td>
                    <td className="px-2 py-2 text-slate-800">{row.name || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.pan || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.residentialStatus || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.personStatus || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.employee || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.panValidityStatus || "-"}</td>
                    <td className="px-2 py-2 text-slate-700">{row.lastPanValidationDate || "-"}</td>
                    <td className="px-2 py-2 text-rose-700">{row.errorText || "-"}</td>
                  </tr>
                ))}
                {!uploadPreviewPageRows.length ? (
                  <tr>
                    <td colSpan={10} className="px-2 py-4 text-center text-slate-500">No upload preview rows match current filters.</td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
            <div>Page {uploadPreviewSafePage}/{uploadPreviewTotalPages}</div>
            <div className="flex items-center gap-2">
              <button onClick={() => setUploadPreviewPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button>
              <button onClick={() => setUploadPreviewPage((p) => Math.min(uploadPreviewTotalPages, p + 1))} className="rounded border px-2 py-1">Next</button>
              <select value={uploadPreviewPageSize} onChange={(e) => { setUploadPreviewPageSize(Number(e.target.value)); setUploadPreviewPage(1); }} className="rounded border px-2 py-1">
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </div>
          </div>
        </div>
      ) : null}

      {showSummary && typeof document !== "undefined"
        ? createPortal(
        <div className="fixed inset-0 z-[90] bg-black/45 p-1 sm:p-2">
          <div className="mx-auto flex h-[calc(100vh-8px)] w-[calc(100vw-8px)] max-w-none flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:h-[calc(100vh-16px)] sm:w-[calc(100vw-16px)]">
            <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-4">
              <h4 className="text-lg font-semibold text-slate-900">Save Summary</h4>
              <p className="text-xs text-slate-600">Entity ID: {entity.entityId}</p>
              <p className="mt-1 text-xs text-slate-500">Confirm Save will process only selected valid items (New / Modified / Deleted).</p>
            </div>

            <div className="flex-1 overflow-auto p-4 md:p-5">
              <div className="grid gap-2 md:grid-cols-5 text-xs">
                {(["new", "modified", "deleted", "duplicate", "invalid"] as SaveSummaryCategory[]).map((category) => (
                  <div key={category} className={`rounded-lg border p-2 ${SAVE_SUMMARY_CATEGORY_META[category].card}`}>
                    <p className="font-semibold">{SAVE_SUMMARY_CATEGORY_META[category].label}: {summaryCounts[category]}</p>
                    <div className="mt-2 flex gap-2">
                      <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyCategorySelection(category, true)}>Select All</button>
                      <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyCategorySelection(category, false)}>Unselect</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button onClick={() => applyGlobalSummarySelection(true)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Select All</button>
                <button onClick={() => applyGlobalSummarySelection(false)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Clear Selection</button>
                <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">Selected: {summarySelectedCount}</span>
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs text-emerald-800">Valid Selected: {summarySelectedValidCount}</span>
                <input value={summarySearch} onChange={(e) => { setSummarySearch(e.target.value); setSummaryPage(1); }} placeholder="Search in summary" className="ml-auto min-w-[220px] rounded border border-slate-300 px-3 py-1 text-xs" />
                <select value={summaryCategoryFilter} onChange={(e) => { setSummaryCategoryFilter(e.target.value as "all" | SaveSummaryCategory); setSummaryPage(1); }} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="all">All Categories</option>
                  <option value="new">Newly Added</option>
                  <option value="modified">Modified</option>
                  <option value="deleted">Deleted</option>
                  <option value="duplicate">Duplicates</option>
                  <option value="invalid">Invalid</option>
                </select>
                <select value={summarySortBy} onChange={(e) => setSummarySortBy(e.target.value as SaveSummarySortBy)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="category">Sort by Category</option>
                  <option value="name">Sort by Name</option>
                  <option value="pan">Sort by PAN</option>
                  <option value="status">Sort by Status</option>
                </select>
                <select value={summarySortDir} onChange={(e) => setSummarySortDir(e.target.value as SaveSummarySortDir)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
              </div>

              {Object.keys(summaryFailures).length ? (
                <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
                  {Object.values(summaryFailures).slice(0, 5).join(" | ")}
                </div>
              ) : null}

              <div className="mt-3 max-h-[calc(100vh-290px)] overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-[1700px] text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr className="text-left text-slate-600">
                      <th className="px-2 py-2">Select</th>
                      <th className="px-2 py-2">Category</th>
                      <th className="px-2 py-2">Name</th>
                      <th className="px-2 py-2">PAN</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2">Source</th>
                      <th className="px-2 py-2">Created By</th>
                      <th className="px-2 py-2">Created Date</th>
                      <th className="px-2 py-2">Modified By</th>
                      <th className="px-2 py-2">Modified Date</th>
                      <th className="px-2 py-2">Change / Error Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryPageRows.map((item) => {
                      const source = resolveDeducteeSource(item.row.source, item.rowStatus);
                      return (
                        <tr key={item.local_id} className={`border-t border-slate-100 align-top ${SAVE_SUMMARY_CATEGORY_META[item.category].row}`}>
                          <td className="px-2 py-2">
                            <input
                              type="checkbox"
                              checked={!!summarySelection[item.local_id]}
                              onChange={(e) => toggleSummaryRow(item.local_id, e.target.checked)}
                              aria-label={`Select summary row ${item.row.pan}`}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <span className={`rounded-full border px-2 py-0.5 ${SAVE_SUMMARY_CATEGORY_META[item.category].chip}`}>{SAVE_SUMMARY_CATEGORY_META[item.category].label}</span>
                          </td>
                          <td className="px-2 py-2 font-medium text-slate-800">{item.row.name || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.row.pan || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.rowStatus}</td>
                          <td className="px-2 py-2">
                            <span className={`rounded-full border px-2 py-0.5 ${DEDUCTEE_SOURCE_META[source].chip}`}>{DEDUCTEE_SOURCE_META[source].label}</span>
                          </td>
                          <td className="px-2 py-2 text-slate-700">{item.row.created_by || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{formatDateTime(item.row.created_at)}</td>
                          <td className="px-2 py-2 text-slate-700">{item.row.updated_by || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{formatDateTime(item.row.updated_at)}</td>
                          <td className="px-2 py-2">
                            {item.category === "modified" && item.modifiedFields.length ? (
                              <div className="overflow-auto rounded border border-amber-200 bg-amber-50">
                                <table className="min-w-[420px] text-[11px]">
                                  <thead>
                                    <tr className="text-left text-amber-900">
                                      <th className="px-2 py-1">Field</th>
                                      <th className="px-2 py-1">Old Value</th>
                                      <th className="px-2 py-1">New Value</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {item.modifiedFields.map((change) => (
                                      <tr key={`${item.local_id}-${change.field}`} className="border-t border-amber-200">
                                        <td className="px-2 py-1 font-semibold text-amber-900">{change.field}</td>
                                        <td className="px-2 py-1 text-rose-700">{change.oldValue}</td>
                                        <td className="px-2 py-1 font-semibold text-emerald-800">{change.newValue}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : item.category === "duplicate" ? (
                              <p className="text-violet-700">{item.duplicateReason || "Duplicate row detected"}</p>
                            ) : item.category === "invalid" ? (
                              <p className="text-orange-700">{item.validationErrors.join(" ") || "Validation failed"}</p>
                            ) : (
                              <p className="text-slate-600">Ready to save</p>
                            )}
                            {summaryFailures[item.local_id] ? (
                              <p className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">Save failed: {summaryFailures[item.local_id]}</p>
                            ) : null}
                            {!item.saveable ? <p className="mt-1 text-[11px] text-slate-500">Not saveable</p> : null}
                          </td>
                        </tr>
                      );
                    })}
                    {!summaryPageRows.length ? (
                      <tr>
                        <td colSpan={11} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>

              <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                <div>Page {summarySafePage}/{summaryTotalPages}</div>
                <div className="flex gap-2">
                  <button onClick={() => setSummaryPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button>
                  <button onClick={() => setSummaryPage((p) => Math.min(summaryTotalPages, p + 1))} className="rounded border px-2 py-1">Next</button>
                  <select value={summaryPageSize} onChange={(e) => { setSummaryPageSize(Number(e.target.value)); setSummaryPage(1); }} className="rounded border px-2 py-1">
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="shrink-0 border-t border-slate-200 bg-white p-4">
              <div className="flex gap-2">
                <button onClick={() => setShowSummary(false)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
                <button
                  disabled={summarySubmitting || loading || summarySelectedValidCount < 1}
                  onClick={confirmSaveSelected}
                  className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {summarySubmitting ? "Saving..." : "Confirm Save"}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )
        : null}

      <DeducteePanTracesLoginModal
        open={showPanCheckModal}
        entityId={entity.entityId}
        selectedPanCount={panCheckTargetRows.length}
        panRows={panCheckTargetRows.map((row) => ({
          pan: String(row.pan || "").trim().toUpperCase(),
          name: String(row.name || "").trim(),
          person_status: String(row.person_status || "").trim(),
        }))}
        initialTan={deductorTan}
        initialPassword={panCheckPassword}
        onTanResolved={(tan) => setDeductorTan(String(tan || "").trim().toUpperCase())}
        onPasswordChange={(nextPassword) => setPanCheckPassword(nextPassword)}
        onAuthenticated={() => {
          setError("");
          setToast(
            panCheckTargetRows.length
              ? `TRACES login successful. Session is active for ${panCheckTargetRows.length} selected PAN row(s).`
              : "TRACES login successful. Session is active. Select rows when you want to upload PAN CSV.",
          );
        }}
        onPanValidationResolved={applyPanValidationFromPortal}
        onClose={() => {
          void closePanCheckModal();
        }}
      />
    </div>
  );
}

function ChangeLogPanel({ entityId }: { entityId: number }) {
  const role = useMemo(() => getCurrentRole(), []);
  const roleAvailable = Boolean(role);
  const canViewLogs = !roleAvailable || CHANGE_LOG_VIEW_ROLES.has(role);
  const canDownloadLogs = !roleAvailable || CHANGE_LOG_DOWNLOAD_ROLES.has(role);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [auditPage, setAuditPage] = useState(1);
  const [auditPageSize, setAuditPageSize] = useState(100);
  const [auditTotal, setAuditTotal] = useState(0);
  const [auditRows, setAuditRows] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [sectionFilter, setSectionFilter] = useState("");
  const [changeTypeFilter, setChangeTypeFilter] = useState<"" | ChangeLogChangeType>("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    setAuditPage(1);
    setPage(1);
  }, [entityId]);

  async function loadAuditRows() {
    setLoading(true);
    setError("");
    try {
      const res = await tdsApi.auditLogs({
        page: auditPage,
        page_size: auditPageSize,
      });
      setAuditRows(res.rows || []);
      setAuditTotal(Number(res.total || 0));
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Unable to load change logs");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!canViewLogs) return;
    loadAuditRows();
  }, [auditPage, auditPageSize, canViewLogs, entityId]);

  const lines = useMemo(() => (auditRows || []).flatMap((event) => flattenAuditEventToChangeLogRows(event)), [auditRows]);
  const sections = useMemo(() => Array.from(new Set(lines.map((line) => line.sectionName))).sort((a, b) => a.localeCompare(b)), [lines]);
  const filteredLines = useMemo(() => {
    const q = search.trim().toLowerCase();
    let data = [...lines];
    if (sectionFilter) data = data.filter((line) => line.sectionName === sectionFilter);
    if (changeTypeFilter) data = data.filter((line) => line.changeType === changeTypeFilter);
    if (q) {
      data = data.filter((line) =>
        line.entityKey.toLowerCase().includes(q)
        || line.sectionName.toLowerCase().includes(q)
        || line.fieldName.toLowerCase().includes(q)
        || line.oldValue.toLowerCase().includes(q)
        || line.newValue.toLowerCase().includes(q)
        || line.changedBy.toLowerCase().includes(q),
      );
    }
    data.sort((a, b) => {
      const av = new Date(a.timestamp).getTime();
      const bv = new Date(b.timestamp).getTime();
      if (sortDir === "asc") return av - bv;
      return bv - av;
    });
    return data;
  }, [lines, search, sectionFilter, changeTypeFilter, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredLines.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredLines.slice((safePage - 1) * pageSize, safePage * pageSize);
  const auditTotalPages = Math.max(1, Math.ceil(auditTotal / auditPageSize));

  useEffect(() => {
    if (page !== safePage) setPage(safePage);
  }, [page, safePage]);

  function mapLineForDownload(line: ChangeLogLine) {
    return {
      entity_id: line.entityId,
      entity_key: line.entityKey,
      section_name: line.sectionName,
      change_type: line.changeType,
      field_name: line.fieldName,
      previous_value: line.oldValue,
      new_value: line.newValue,
      changed_by: line.changedBy,
      timestamp: line.timestamp,
    };
  }

  function downloadLines(linesToDownload: ChangeLogLine[], sectionLabel: string, format: "json" | "xlsx" | "pdf") {
    if (!canDownloadLogs || !linesToDownload.length) return;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const safeSection = sectionLabel.replace(/\s+/g, "_").toLowerCase();
    const rowsForFile = linesToDownload.map((line) => mapLineForDownload(line));

    if (format === "json") {
      triggerJsonDownload(`previous_${safeSection}_${stamp}.json`, {
        exported_at: new Date().toISOString(),
        section_name: sectionLabel,
        entries: rowsForFile,
      });
      return;
    }

    if (format === "xlsx") {
      const wb = XLSX.utils.book_new();
      const ws = XLSX.utils.json_to_sheet(rowsForFile);
      XLSX.utils.book_append_sheet(wb, ws, "Previous Changes");
      const buffer = XLSX.write(wb, { type: "array", bookType: "xlsx" });
      triggerBlobDownload(`previous_${safeSection}_${stamp}.xlsx`, new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
      return;
    }

    const pdfLines = [
      "Change Log - Previous Data",
      `Section: ${sectionLabel}`,
      `Rows: ${rowsForFile.length}`,
      "",
    ];
    rowsForFile.forEach((row) => {
      pdfLines.push(
        `${row.entity_id || "-"} | ${row.entity_key || "-"} | ${row.field_name || "-"} | ${row.previous_value || "-"} | ${row.changed_by || "-"} | ${row.timestamp || "-"}`,
      );
    });
    triggerBlobDownload(`previous_${safeSection}_${stamp}.pdf`, buildSimplePdfBlob(pdfLines));
  }

  function downloadEntryPrevious(row: ChangeLogLine, format: "json" | "xlsx" | "pdf") {
    downloadLines([row], row.sectionName || "section", format);
  }

  function downloadSectionPrevious(format: "json" | "xlsx" | "pdf") {
    const target = filteredLines.filter((line) => (sectionFilter ? line.sectionName === sectionFilter : true));
    downloadLines(target, sectionFilter || "All Sections", format);
  }

  const changeTypeStyles: Record<ChangeLogChangeType, string> = {
    Add: "border-emerald-200 bg-emerald-100 text-emerald-800",
    Modify: "border-amber-200 bg-amber-100 text-amber-800",
    Delete: "border-rose-200 bg-rose-100 text-rose-800",
  };

  if (!canViewLogs) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        Change Log access is restricted for role `{role || "unknown"}`.
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold text-slate-900">Change Log</h3>
        <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">
          Historical DB-impacting changes only
        </span>
        <span className="rounded-full border border-cyan-300 bg-cyan-50 px-3 py-1 text-xs text-cyan-800">
          Audit Page {auditPage}/{auditTotalPages}
        </span>
      </div>

      {error ? <div className="rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}

      <div className="grid gap-2 md:grid-cols-8">
        <input
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          placeholder="Search section/field/user/entity"
          className="rounded border border-slate-300 px-3 py-2 text-xs"
        />
        <select value={sectionFilter} onChange={(e) => { setSectionFilter(e.target.value); setPage(1); }} className="rounded border border-slate-300 px-3 py-2 text-xs">
          <option value="">All Sections</option>
          {sections.map((section) => (
            <option key={section} value={section}>{section}</option>
          ))}
        </select>
        <select value={changeTypeFilter} onChange={(e) => { setChangeTypeFilter(e.target.value as "" | ChangeLogChangeType); setPage(1); }} className="rounded border border-slate-300 px-3 py-2 text-xs">
          <option value="">All Change Types</option>
          <option value="Add">Add</option>
          <option value="Modify">Modify</option>
          <option value="Delete">Delete</option>
        </select>
        <select value={sortDir} onChange={(e) => setSortDir(e.target.value as "asc" | "desc")} className="rounded border border-slate-300 px-3 py-2 text-xs">
          <option value="desc">Latest First</option>
          <option value="asc">Oldest First</option>
        </select>
        <select value={auditPageSize} onChange={(e) => { setAuditPageSize(Number(e.target.value)); setAuditPage(1); }} className="rounded border border-slate-300 px-3 py-2 text-xs">
          <option value={50}>Audit page size 50</option>
          <option value={100}>Audit page size 100</option>
          <option value={200}>Audit page size 200</option>
        </select>
        <button
          onClick={() => downloadSectionPrevious("json")}
          disabled={!canDownloadLogs || !filteredLines.length}
          className="rounded border border-slate-300 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 disabled:opacity-50"
        >
          Previous JSON
        </button>
        <button
          onClick={() => downloadSectionPrevious("xlsx")}
          disabled={!canDownloadLogs || !filteredLines.length}
          className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800 disabled:opacity-50"
        >
          Previous Excel
        </button>
        <button
          onClick={() => downloadSectionPrevious("pdf")}
          disabled={!canDownloadLogs || !filteredLines.length}
          className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 disabled:opacity-50"
        >
          Previous PDF
        </button>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-600">
        <div>Total log rows (after filter): {filteredLines.length}</div>
        <div className="flex gap-2">
          <button onClick={() => setAuditPage((p) => Math.max(1, p - 1))} disabled={auditPage <= 1 || loading} className="rounded border px-2 py-1 disabled:opacity-50">Prev Audit Page</button>
          <button onClick={() => setAuditPage((p) => Math.min(auditTotalPages, p + 1))} disabled={auditPage >= auditTotalPages || loading} className="rounded border px-2 py-1 disabled:opacity-50">Next Audit Page</button>
          <button onClick={loadAuditRows} disabled={loading} className="rounded border px-2 py-1 disabled:opacity-50">{loading ? "Loading..." : "Refresh"}</button>
        </div>
      </div>

      <div className="overflow-auto rounded-xl border border-slate-200">
        <table className="min-w-[1500px] text-xs">
          <thead>
            <tr className="bg-slate-50 text-left text-slate-600">
              <th className="px-2 py-2">Entity ID</th>
              <th className="px-2 py-2">Entity Key</th>
              <th className="px-2 py-2">Section</th>
              <th className="px-2 py-2">Change Type</th>
              <th className="px-2 py-2">Field Name</th>
              <th className="px-2 py-2">Old Value</th>
              <th className="px-2 py-2">New Value</th>
              <th className="px-2 py-2">Changed By</th>
              <th className="px-2 py-2">Timestamp</th>
              <th className="px-2 py-2">Download</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row, index) => (
              <tr key={`${row.eventId}-${row.fieldName}-${index}`} className="border-t border-slate-100">
                <td className="px-2 py-2 text-slate-700">{row.entityId || "-"}</td>
                <td className="px-2 py-2 font-medium text-slate-800">{row.entityKey || "-"}</td>
                <td className="px-2 py-2 text-slate-700">{row.sectionName}</td>
                <td className="px-2 py-2">
                  <span className={`rounded-full border px-2 py-0.5 ${changeTypeStyles[row.changeType]}`}>{row.changeType}</span>
                </td>
                <td className="px-2 py-2 text-slate-700">{row.fieldName}</td>
                <td className="max-w-[280px] truncate px-2 py-2 text-rose-700" title={row.oldValue}>{row.oldValue}</td>
                <td className="max-w-[280px] truncate px-2 py-2 text-emerald-700" title={row.newValue}>{row.newValue}</td>
                <td className="px-2 py-2 text-slate-700">{row.changedBy || "-"}</td>
                <td className="px-2 py-2 text-slate-700">{formatDateTime(row.timestamp)}</td>
                <td className="px-2 py-2">
                  <div className="flex flex-wrap gap-1">
                    <button
                      onClick={() => downloadEntryPrevious(row, "json")}
                      disabled={!canDownloadLogs}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 disabled:opacity-50"
                    >
                      JSON
                    </button>
                    <button
                      onClick={() => downloadEntryPrevious(row, "xlsx")}
                      disabled={!canDownloadLogs}
                      className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 disabled:opacity-50"
                    >
                      Excel
                    </button>
                    <button
                      onClick={() => downloadEntryPrevious(row, "pdf")}
                      disabled={!canDownloadLogs}
                      className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 disabled:opacity-50"
                    >
                      PDF
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!pageRows.length ? (
              <tr>
                <td colSpan={10} className="px-2 py-4 text-center text-slate-500">No change log rows available for current filters.</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-600">
        <div>Table page {safePage}/{totalPages}</div>
        <div className="flex gap-2">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button>
          <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="rounded border px-2 py-1">Next</button>
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded border px-2 py-1">
            <option value={10}>10</option>
            <option value={20}>20</option>
            <option value={50}>50</option>
          </select>
        </div>
      </div>
    </div>
  );
}

function fieldBaseClasses(extra = ""): string {
  return `w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 ${extra}`;
}

function Input({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={fieldBaseClasses()} />;
}

function TextArea({ value, onChange, placeholder, rows = 3 }: { value: string; onChange: (value: string) => void; placeholder: string; rows?: number }) {
  return <textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows} className={fieldBaseClasses("resize-none")} />;
}

function Select({
  value,
  onChange,
  placeholder,
  options,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  options: string[];
  disabled?: boolean;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        className={fieldBaseClasses("appearance-none pr-10 disabled:bg-slate-100 disabled:text-slate-500")}
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
      <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate-400">
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 10.94l3.71-3.71a.75.75 0 1 1 1.06 1.06l-4.24 4.24a.75.75 0 0 1-1.06 0L5.21 8.29a.75.75 0 0 1 .02-1.08z"
            clipRule="evenodd"
          />
        </svg>
      </div>
    </div>
  );
}

function Tag({ label, tone }: { label: string; tone: "emerald" | "indigo" | "violet" | "amber" | "rose" | "teal" | "cyan" | "fuchsia" | "sky" | "lime" | "pink" | "orange" }) {
  const toneMap: Record<string, string> = {
    emerald: "border-emerald-200 bg-emerald-100 text-emerald-800",
    indigo: "border-indigo-200 bg-indigo-100 text-indigo-800",
    violet: "border-violet-200 bg-violet-100 text-violet-800",
    amber: "border-amber-200 bg-amber-100 text-amber-800",
    rose: "border-rose-200 bg-rose-100 text-rose-800",
    teal: "border-teal-200 bg-teal-100 text-teal-800",
    cyan: "border-cyan-200 bg-cyan-100 text-cyan-800",
    fuchsia: "border-fuchsia-200 bg-fuchsia-100 text-fuchsia-800",
    sky: "border-sky-200 bg-sky-100 text-sky-800",
    lime: "border-lime-200 bg-lime-100 text-lime-800",
    pink: "border-pink-200 bg-pink-100 text-pink-800",
    orange: "border-orange-200 bg-orange-100 text-orange-800",
  };
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneMap[tone]}`}>{label}</span>;
}

