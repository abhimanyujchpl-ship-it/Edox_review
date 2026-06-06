import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp } from "lucide-react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";
import * as XLSX from "xlsx";

type SortDir = "asc" | "desc";
type ActionType = "edit" | "override" | "recompute" | "approve" | "reject" | "delete";
type ComputeMode = "transaction" | "ledger";
type ApiSourceMode = "transaction" | "ledger";

type ComputationRow = {
  transaction: string;
  transaction_id?: string;
  branch?: string;
  edox_id?: string;
  accounting_date?: string;
  vch_typ?: string;
  voucher_no?: string;
  ref_type?: string;
  ref_data?: string;
  ref_no?: string;
  party_name?: string;
  party_pan?: string;
  party_gstin?: string;
  ledger_name?: string;
  vendor?: string;
  deductee_name?: string;
  pan?: string;
  uploaded_nature_of_transaction?: string;
  derived_nature_from_keyword?: string;
  nature_of_transaction?: string;
  section?: string;
  person_type?: string;
  residential_status?: string;
  amount?: number;
  threshold?: number;
  single_transaction_threshold?: number;
  aggregate_threshold?: number;
  threshold_considered?: number;
  threshold_status?: string;
  single_threshold_status?: string;
  aggregate_threshold_status?: string;
  applied_rate?: number;
  tds_applicable?: boolean;
  tds_amount?: number;
  surcharge_amount?: number;
  cess_amount?: number;
  computed_amount?: number;
  books_tds?: number;
  variance?: number;
  status?: string;
  review_status?: string;
  final_status?: string;
  remarks?: string;
  keyword_matched?: string;
  applicability_rule_key?: string;
  financial_year?: string;
  transaction_date?: string;
  special_flags?: string[];
  errors?: string[];
  warnings?: string[];
  exception_reason?: string;
  computation_status?: string;
  data_ingestion_batch?: string;
  data_ingestion_book?: string;
  source_data?: Record<string, unknown>;
  source_columns?: string[];
  computation_run_count?: number;
  is_recomputed?: boolean;
  audit?: Record<string, unknown>;
  record_status?: string;
  [key: string]: unknown;
};

type ComputationSummary = {
  total_transactions: number;
  applicable_transactions: number;
  non_applicable_transactions: number;
  total_tds_computed: number;
  pending_review: number;
  exceptions: number;
  taxable_amount: number;
  books_tds: number;
  computed_tds: number;
  variance_total: number;
  skipped_records: number;
  approved_transactions: number;
  recomputed_transactions: number;
};

type FilterState = {
  vendor: string;
  pan: string;
  threshold_status: string;
  computation_status: string;
  financial_year: string;
  nature_of_transaction: string;
  residential_status: string;
  tds_applicable: string;
  date_from: string;
  date_to: string;
  status: string;
  deductee: string;
  amount_min: string;
  amount_max: string;
  global_search: string;
  ingestion_batch: string;
  ingestion_book: string;
  exceptions_only: string;
};

type ToastItem = {
  id: number;
  tone: "emerald" | "amber" | "rose" | "slate";
  message: string;
};

type ConfirmState = {
  open: boolean;
  action: ActionType | "";
  keys: string[];
  title: string;
  message: string;
};

type EditState = {
  open: boolean;
  mode: "edit" | "override";
  row: ComputationRow | null;
  uploaded_nature_of_transaction: string;
  nature_of_transaction: string;
  applied_rate: string;
  taxable_amount: string;
  surcharge_rate: string;
  cess_rate: string;
  tds_amount: string;
  tds_applicable: boolean;
  remarks: string;
};

type RemarksModalState = {
  open: boolean;
  transaction: string;
  remarks: string;
};

type ColumnConfig = {
  key: string;
  label: string;
  sortable?: boolean;
  minWidth?: string;
  source?: boolean;
  sourceKeys?: string[];
};

type ColumnFilterPopupState = {
  open: boolean;
  col: string;
  top: number;
  left: number;
};

type ApplicabilityFlag = "deductee" | "residential" | "nature" | "threshold";

type ApplicabilityFlagDetail = {
  title: string;
  statusLabel: string;
  tone: "emerald" | "amber" | "rose" | "slate";
  checks: Array<{ label: string; value: string }>;
};

type LoadStage = "idle" | "preparing" | "requesting" | "processing" | "receiving" | "rendering" | "complete" | "failed";

type LoadProgressState = {
  active: boolean;
  mode: ComputeMode | null;
  stage: LoadStage;
  stageLabel: string;
  detail: string;
  percent: number;
  startedAt: number;
  expectedMs: number;
  elapsedMs: number;
  etaMs: number | null;
  receivedBytes: number;
  totalBytes: number | null;
};

type ComputeRowsFilterOptions = {
  residential_statuses: string[];
  statuses: string[];
  deductees: string[];
  natures: string[];
  ingestion_batches: string[];
  ingestion_books: string[];
  source_columns: string[];
};

type ComputeTransactionsResponse = {
  rows?: ComputationRow[];
  summary?: Partial<ComputationSummary>;
  total?: number;
  count?: number;
  meta?: {
    summary_scope?: string;
    filter_options?: Partial<Record<keyof ComputeRowsFilterOptions, unknown>>;
    column_filter_options?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
};

type ComputeLoadQuery = {
  mode: ComputeMode;
  entityId: number | null;
  filters: FilterState;
  page: number;
  pageSize: number;
  sortBy: string;
  sortDir: SortDir;
  columnFiltersKey?: string;
};

type ComputePageCacheEntry = {
  response: ComputeTransactionsResponse;
  cachedAt: number;
};

type ComputePageInFlightEntry = {
  startedAt: number;
  expectedMs: number;
  promise: Promise<ComputeTransactionsResponse>;
};

const LOAD_PROGRESS_DEFAULT_BY_MODE: Record<ComputeMode, number> = {
  transaction: 8_000,
  ledger: 24_000,
};

const LOAD_PROGRESS_STORAGE_PREFIX = "tds_compute_engine_load_ms_";
const LOAD_STAGE_FLOW: LoadStage[] = ["preparing", "requesting", "processing", "receiving", "rendering", "complete"];
const COMPUTE_PAGE_CACHE = new Map<string, ComputePageCacheEntry>();
const COMPUTE_PAGE_IN_FLIGHT = new Map<string, ComputePageInFlightEntry>();
const COMPUTE_DATA_VERSION_STORAGE_KEY = "tds_compute_data_version";
const COMPUTE_SOURCE_CHANGED_EVENT = "tds-compute-source-changed";

function resolveComputeSourceMode(mode: ComputeMode): ApiSourceMode {
  return mode === "transaction" ? "ledger" : mode;
}
const COMPUTE_PAGE_CACHE_MAX_AGE_MS = 10 * 60 * 1000;

const idleLoadProgress: LoadProgressState = {
  active: false,
  mode: null,
  stage: "idle",
  stageLabel: "",
  detail: "",
  percent: 0,
  startedAt: 0,
  expectedMs: 0,
  elapsedMs: 0,
  etaMs: null,
  receivedBytes: 0,
  totalBytes: null,
};

const defaultSummary: ComputationSummary = {
  total_transactions: 0,
  applicable_transactions: 0,
  non_applicable_transactions: 0,
  total_tds_computed: 0,
  pending_review: 0,
  exceptions: 0,
  taxable_amount: 0,
  books_tds: 0,
  computed_tds: 0,
  variance_total: 0,
  skipped_records: 0,
  approved_transactions: 0,
  recomputed_transactions: 0,
};

const defaultFilters: FilterState = {
  vendor: "",
  pan: "",
  threshold_status: "",
  computation_status: "",
  financial_year: "",
  nature_of_transaction: "",
  residential_status: "",
  tds_applicable: "",
  date_from: "",
  date_to: "",
  status: "",
  deductee: "",
  amount_min: "",
  amount_max: "",
  global_search: "",
  ingestion_batch: "",
  ingestion_book: "",
  exceptions_only: "",
};
const computedColumns: ColumnConfig[] = [
  {
    key: "branch",
    label: "Branch",
    sortable: true,
    minWidth: "min-w-[150px]",
    source: true,
    sourceKeys: ["branch", "Branch", "branch_name", "Branch Name"],
  },
  {
    key: "edox_id",
    label: "EDOX ID",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: ["edox_id", "EDOX ID", "edox id"],
  },
  {
    key: "accounting_date",
    label: "Accounting date",
    sortable: true,
    minWidth: "min-w-[140px]",
    source: true,
    sourceKeys: ["accounting_date", "Accounting date", "acounting date", "date"],
  },
  {
    key: "vch_typ",
    label: "Vch typ",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: ["vch_typ", "vch typ", "voucher_type", "voucher type"],
  },
  {
    key: "voucher_no",
    label: "Vch no",
    sortable: true,
    minWidth: "min-w-[140px]",
    source: true,
    sourceKeys: ["voucher_no", "vch no", "voucher ref no", "invoice_no", "invoice no"],
  },
  {
    key: "ref_type",
    label: "Ref type",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: ["ref_type", "Ref type", "Ref Type", "reference_type", "reference type"],
  },
  {
    key: "ref_data",
    label: "Ref date",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: ["ref_data", "Ref date", "Ref Date", "ref_date", "reference_date", "reference date"],
  },
  {
    key: "ref_no",
    label: "Ref no",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: ["ref_no", "Ref no", "Ref No"],
  },
  {
    key: "party_name",
    label: "Party name",
    sortable: true,
    minWidth: "min-w-[190px]",
    source: true,
    sourceKeys: [
      "party_ledger_name",
      "Party Ledger Name",
      "party_name",
      "party name",
      "Party name",
      "vendor_name",
      "Vendor Name",
      "deductee_name",
      "Deductee Name",
      "against_ledger",
      "Against Ledger",
      "against ledger",
      "particulars",
      "Particulars",
      "partname/A/c name",
      "A/c name",
      "a/c name",
    ],
  },
  {
    key: "party_pan",
    label: "Party PAN",
    sortable: true,
    minWidth: "min-w-[140px]",
    source: true,
    sourceKeys: ["party_pan", "party pan", "Party PAN", "vendor_pan", "pan", "PAN"],
  },
  {
    key: "party_gstin",
    label: "Party GSTIN",
    sortable: true,
    minWidth: "min-w-[160px]",
    source: true,
    sourceKeys: ["party_gstin", "party gstin", "Party GSTIN", "vendor_gstin", "gstin", "GSTIN"],
  },
  {
    key: "taxable",
    label: "Taxable Value",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: ["taxable_amount", "Taxable amount", "taxable_value", "Taxable value", "Taxable Value"],
  },
  {
    key: "gst",
    label: "GST",
    sortable: true,
    minWidth: "min-w-[110px]",
    source: true,
    sourceKeys: ["gst_amount", "GST amount", "GST Amount", "gst", "GST"],
  },
  {
    key: "invoice_value",
    label: "Invoice Value",
    sortable: true,
    minWidth: "min-w-[130px]",
    source: true,
    sourceKeys: [
      "invoice_value",
      "Invoice Value",
      "invoice value",
      "total_invoice_amount",
      "Total invoice amount",
      "Total Invoice Amount",
      "total invoice value",
      "Total Invoice value",
      "Total Invoice Value",
    ],
  },
  {
    key: "ledger_name",
    label: "Ledger Name",
    sortable: true,
    minWidth: "min-w-[190px]",
    source: true,
    sourceKeys: ["ledger_name", "ledger name", "Ledger Name", "books_ledger_name", "books ledger name", "Books Ledger Name"],
  },
  {
    key: "other",
    label: "OTHER",
    sortable: true,
    minWidth: "min-w-[110px]",
    source: true,
    sourceKeys: ["other_amount", "Other Amount"],
  },
  {
    key: "books_tds_amount",
    label: "TDS Amount",
    sortable: true,
    minWidth: "min-w-[120px]",
    source: true,
    sourceKeys: ["tds_deduction", "TDS Deduction", "tds_payable_amount", "TDS Payable amount", "books_tds", "TDS Amount"],
  },
  { key: "applicability_check_status", label: "Applicability Check Status", sortable: false, minWidth: "min-w-[320px]" },
  { key: "amount", label: "Transaction Amount", sortable: true, minWidth: "min-w-[140px]" },
  { key: "aggregate_transaction_value", label: "Aggregate Transaction Amount", sortable: true, minWidth: "min-w-[210px]" },
  { key: "applied_rate", label: "TDS Rate %", sortable: true, minWidth: "min-w-[110px]" },
  { key: "tds_applicable", label: "TDS Applicable", sortable: true, minWidth: "min-w-[120px]" },
  { key: "computed_amount", label: "Applicable Amount", sortable: true, minWidth: "min-w-[140px]" },
  { key: "tds_amount", label: "TDS Computed", sortable: true, minWidth: "min-w-[130px]" },
  { key: "computation_status", label: "Computation Status", sortable: true, minWidth: "min-w-[160px]" },
  { key: "exception_reason", label: "Exception Reason", sortable: true, minWidth: "min-w-[200px]" },
  { key: "remarks", label: "Remarks", sortable: false, minWidth: "min-w-[260px]" },
];

const defaultVisibleColumns = new Set([
  "branch",
  "edox_id",
  "accounting_date",
  "vch_typ",
  "voucher_no",
  "ref_type",
  "ref_data",
  "ref_no",
  "party_name",
  "party_pan",
  "party_gstin",
  "taxable",
  "gst",
  "invoice_value",
  "ledger_name",
  "other",
  "books_tds_amount",
  "applicability_check_status",
  "amount",
  "aggregate_transaction_value",
  "applied_rate",
  "tds_applicable",
  "computed_amount",
  "tds_amount",
  "computation_status",
  "exception_reason",
  "remarks",
]);

const ledgerDefaultVisibleColumns = new Set([
  "branch",
  "edox_id",
  "accounting_date",
  "vch_typ",
  "voucher_no",
  "ref_type",
  "ref_data",
  "ref_no",
  "party_name",
  "party_pan",
  "party_gstin",
  "taxable",
  "gst",
  "invoice_value",
  "ledger_name",
  "applicability_check_status",
  "amount",
  "applied_rate",
  "tds_applicable",
  "computed_amount",
  "tds_amount",
  "computation_status",
  "remarks",
]);

function downloadBlob(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(new Blob([blob]));
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  link.parentNode?.removeChild(link);
  window.URL.revokeObjectURL(url);
}

function number(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function fmtMoney(value: unknown): string {
  return number(value).toFixed(2);
}

function fmtRate(value: unknown): string {
  return number(value).toFixed(4);
}

function textValue(value: unknown): string {
  const normalized = String(value ?? "").trim();
  return normalized || "-";
}

function yesNo(value: unknown): string {
  return value ? "Yes" : "No";
}

function normalizeColumnKey(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function formatDateDDMMYYYY(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "-";

  let match = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (match) {
    const year = match[1];
    const month = match[2].padStart(2, "0");
    const day = match[3].padStart(2, "0");
    return `${day}/${month}/${year}`;
  }

  match = raw.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[T\s].*)?$/);
  if (match) {
    const day = match[1].padStart(2, "0");
    const month = match[2].padStart(2, "0");
    const year = match[3];
    return `${day}/${month}/${year}`;
  }

  match = raw.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (match) {
    const year = match[1];
    const month = match[2];
    const day = match[3];
    return `${day}/${month}/${year}`;
  }

  return raw;
}

const DATE_COLUMNS = new Set([
  "accounting_date",
  "transaction_date",
  "invoice_date",
  "payment_date",
  "deduction_date",
  "date",
]);

function isDateColumn(key: string): boolean {
  return DATE_COLUMNS.has(normalizeColumnKey(key));
}

const SOURCE_COLUMN_CANONICAL_ALIASES: Record<string, string> = {
  branch: "branch",
  branch_name: "branch",
  accounting_date: "accounting_date",
  accounted_date: "accounting_date",
  acounting_date: "accounting_date",
  vch_typ: "vch_typ",
  voucher_type: "vch_typ",
  voucher_no: "voucher_no",
  vch_no: "voucher_no",
  ref_type: "ref_type",
  reference_type: "ref_type",
  ref_data: "ref_data",
  ref_date: "ref_data",
  reference_date: "ref_data",
  ref_no: "ref_no",
  party_ledger_name: "party_name",
  party_name: "party_name",
  against_ledger: "party_name",
  particulars: "party_name",
  partname_a_c_name: "party_name",
  party_pan: "party_pan",
  party_gstin: "party_gstin",
  vendor_pan: "party_pan",
  vendor_gstin: "party_gstin",
  gstin: "party_gstin",
  pan: "party_pan",
  books_ledger_name: "ledger_name",
  ledger_name: "ledger_name",
  expense_acs_classification: "expense_acs_classification",
  expense_a_cs_classification: "expense_acs_classification",
  expense_a_c_classification: "expense_acs_classification",
  expense_account_classification: "expense_acs_classification",
  expense_category: "expense_acs_classification",
  taxable_amount: "taxable",
  taxable_value: "taxable",
  gst_amount: "gst",
  other_amount: "other",
  tds_deduction: "books_tds_amount",
  invoice_value: "invoice_value",
  total_invoice_amount: "invoice_value",
  total_invoice_value: "invoice_value",
};

const SOURCE_COLUMN_LABEL_OVERRIDES: Record<string, string> = {
  branch: "Branch",
  accounting_date: "Accounting date",
  vch_typ: "Vch typ",
  voucher_no: "Vch no",
  ref_type: "Ref type",
  ref_data: "Ref date",
  ref_no: "Ref no",
  party_name: "Party name",
  party_pan: "Party PAN",
  party_gstin: "Party GSTIN",
  ledger_name: "Ledger Name",
  expense_acs_classification: "Expense",
  taxable: "Taxable Value",
  gst: "GST",
  invoice_value: "Invoice Value",
  books_tds_amount: "TDS Amount",
};

const APPLICABILITY_FLAGS: Array<{ key: ApplicabilityFlag; label: string }> = [
  { key: "deductee", label: "Deductee" },
  { key: "residential", label: "Residentials" },
  { key: "nature", label: "Nature of Transaction" },
  { key: "threshold", label: "Threshold" },
];

function canonicalSourceColumnKey(rawKey: string): string {
  const normalized = normalizeColumnKey(rawKey);
  return SOURCE_COLUMN_CANONICAL_ALIASES[normalized] || normalized;
}

function sourceColumnLabel(rawKey: string): string {
  const canonical = canonicalSourceColumnKey(rawKey);
  return SOURCE_COLUMN_LABEL_OVERRIDES[canonical] || labelCase(rawKey);
}

function arrayText(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => String(item || "").trim()).filter(Boolean);
}

function getIssueSummary(row: ComputationRow): string {
  const parts = [...arrayText(row.errors), ...arrayText(row.warnings)];
  if (row.exception_reason) parts.push(String(row.exception_reason));
  return parts.join(" | ").toLowerCase();
}

function getSourceValue(row: ComputationRow, column: ColumnConfig): unknown {
  const src = row.source_data;
  if (!src || typeof src !== "object") return undefined;
  const keys = [column.key, ...(column.sourceKeys || [])];
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(src, key)) {
      return src[key];
    }
  }
  const canonical = canonicalSourceColumnKey(column.key);
  for (const [rawKey, value] of Object.entries(src)) {
    if (canonicalSourceColumnKey(rawKey) === canonical) return value;
  }
  return undefined;
}

function hasDisplayValue(value: unknown): boolean {
  if (value === undefined || value === null) return false;
  return String(value).trim() !== "";
}

function resolveEdoxId(row: ComputationRow): string {
  if (hasDisplayValue(row.edox_id)) return String(row.edox_id).trim();
  const source = row.source_data;
  if (source && typeof source === "object") {
    const sourceMap = source as Record<string, unknown>;
    const sourceEdoxId = sourceMap.edox_id ?? sourceMap["EDOX ID"] ?? sourceMap["edox id"];
    if (hasDisplayValue(sourceEdoxId)) return String(sourceEdoxId).trim();
  }
  if (hasDisplayValue(row.transaction_id)) return String(row.transaction_id).trim();
  return String(row.transaction || "").trim();
}

function getComputedColumn(key: string): ColumnConfig | undefined {
  return computedColumns.find((column) => column.key === key);
}

function getAmountColumnValue(row: ComputationRow, key: string): { value: number; found: boolean } {
  const column = getComputedColumn(key);
  const sourceValue = column ? getSourceValue(row, column) : undefined;
  if (hasDisplayValue(sourceValue)) {
    return { value: number(sourceValue), found: true };
  }

  const directValue = row[key];
  if (hasDisplayValue(directValue)) {
    return { value: number(directValue), found: true };
  }

  if (key === "taxable") {
    const fallback = row.taxable_amount;
    return { value: number(fallback), found: hasDisplayValue(fallback) };
  }
  if (key === "gst") {
    const fallback = row.gst_amount;
    return { value: number(fallback), found: hasDisplayValue(fallback) };
  }
  if (key === "invoice_value") {
    return getInvoiceValueFromTaxableAndGst(row);
  }
  if (key === "other") {
    const fallback = row.other_amount;
    return { value: number(fallback), found: hasDisplayValue(fallback) };
  }
  if (key === "books_tds_amount") {
    const fallback = row.tds_deduction;
    return { value: number(fallback), found: hasDisplayValue(fallback) };
  }

  return { value: 0, found: false };
}

function getInvoiceValueFromTaxableAndGst(row: ComputationRow): { value: number; found: boolean } {
  const invoiceColumn = getComputedColumn("invoice_value");
  const sourceInvoiceValue = invoiceColumn ? getSourceValue(row, invoiceColumn) : undefined;
  if (hasDisplayValue(sourceInvoiceValue)) {
    return { value: number(sourceInvoiceValue), found: true };
  }

  const directInvoiceCandidates = [
    row.invoice_value,
    row.total_invoice_amount,
    row.total_invoice_value,
  ];
  for (const candidate of directInvoiceCandidates) {
    if (hasDisplayValue(candidate)) {
      return { value: number(candidate), found: true };
    }
  }

  const taxable = getAmountColumnValue(row, "taxable");
  const gst = getAmountColumnValue(row, "gst");
  if (taxable.found || gst.found) {
    return { value: taxable.value + gst.value, found: true };
  }
  return { value: 0, found: false };
}

function getApplicabilityDetail(row: ComputationRow, flag: ApplicabilityFlag): ApplicabilityFlagDetail {
  const issues = getIssueSummary(row);
  const ruleKey = String(row.applicability_rule_key || "-");
  if (flag === "deductee") {
    const hasDeductee = Boolean(String(row.deductee_name || "").trim());
    const hasPersonType = Boolean(String(row.person_type || "").trim());
    const failed = issues.includes("deductee") || issues.includes("person type");
    const statusLabel = failed ? "Failed" : hasDeductee && hasPersonType ? "Passed" : "Pending";
    const tone = failed ? "rose" : hasDeductee && hasPersonType ? "emerald" : "amber";
    return {
      title: "Deductee applicability check",
      statusLabel,
      tone,
      checks: [
        { label: "Deductee", value: String(row.deductee_name || "-") },
        { label: "Person type", value: String(row.person_type || "-") },
        { label: "PAN", value: String(row.pan || "-") },
        { label: "Applicability rule", value: ruleKey },
      ],
    };
  }
  if (flag === "residential") {
    const residential = String(row.residential_status || "").trim();
    const failed = issues.includes("residential");
    const statusLabel = failed ? "Failed" : residential ? "Passed" : "Pending";
    const tone = failed ? "rose" : residential ? "emerald" : "amber";
    return {
      title: "Residential applicability check",
      statusLabel,
      tone,
      checks: [
        { label: "Residential status", value: residential || "-" },
        { label: "Applicability rule", value: ruleKey },
      ],
    };
  }
  if (flag === "nature") {
    const resolved = String(row.nature_of_transaction || "").trim();
    const failed = issues.includes("nature");
    const statusLabel = failed ? "Failed" : resolved ? "Passed" : "Pending";
    const tone = failed ? "rose" : resolved ? "emerald" : "amber";
    return {
      title: "Nature of transaction applicability check",
      statusLabel,
      tone,
      checks: [
        { label: "Uploaded nature", value: String(row.uploaded_nature_of_transaction || "-") },
        { label: "Derived nature", value: String(row.derived_nature_from_keyword || "-") },
        { label: "Resolved nature", value: resolved || "-" },
        { label: "Matched keyword", value: String(row.keyword_matched || "-") },
        { label: "Applicability rule", value: ruleKey },
      ],
    };
  }
  const thresholdStatus = String(row.threshold_status || "").trim().toLowerCase();
  const isFailed = thresholdStatus === "not_passed";
  const isPassed = !isFailed && thresholdStatus.includes("passed");
  const statusLabel = isPassed ? "Passed" : isFailed ? "Not Passed" : "Pending";
  const tone = isPassed ? "emerald" : isFailed ? "amber" : "slate";
  return {
    title: "Threshold applicability check",
    statusLabel,
    tone,
    checks: [
      { label: "Threshold result", value: String(row.threshold_status || "-") },
      { label: "Single threshold", value: String(row.single_threshold_status || "-") },
      { label: "Aggregate threshold", value: String(row.aggregate_threshold_status || "-") },
      { label: "Threshold used", value: fmtMoney(row.threshold_considered) },
      { label: "Amount", value: fmtMoney(row.amount) },
      { label: "Applicability rule", value: ruleKey },
    ],
  };
}

function getSelectedEntityContext(): number | null {
  const candidates = [
    localStorage.getItem("selected_company_id"),
    localStorage.getItem("selected_entity_id"),
    localStorage.getItem("selectedEntityId"),
    localStorage.getItem("selectedCompanyId"),
  ];
  for (const candidate of candidates) {
    const parsed = Number(candidate || "");
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function getSelectedEntityNameContext(): string {
  const candidates = [
    localStorage.getItem("selected_company_name"),
    localStorage.getItem("selected_entity_name"),
    localStorage.getItem("selectedCompanyName"),
    localStorage.getItem("selectedEntityName"),
  ];
  for (const candidate of candidates) {
    const value = String(candidate || "").trim();
    if (value) return value;
  }
  return "";
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function formatDurationMs(value: number): string {
  const safe = Math.max(0, Math.round(value || 0));
  const seconds = Math.floor(safe / 1000);
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  if (mins <= 0) return `${rem}s`;
  return `${mins}m ${rem}s`;
}

function formatBytes(value: number): string {
  const safe = Math.max(0, Number(value || 0));
  if (safe < 1024) return `${Math.round(safe)} B`;
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB`;
  if (safe < 1024 * 1024 * 1024) return `${(safe / (1024 * 1024)).toFixed(1)} MB`;
  return `${(safe / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function estimateServerProgressPercent(elapsedMs: number, expectedMs: number): number {
  const safeExpected = Math.max(2_000, expectedMs || 0);
  if (elapsedMs <= safeExpected) {
    return Math.round(18 + (elapsedMs / safeExpected) * 56);
  }
  const overflow = Math.max(0, elapsedMs - safeExpected);
  const tail = Math.min(14, Math.log1p(overflow / safeExpected) * 10);
  return Math.round(74 + tail);
}

function loadProgressStageIndex(stage: LoadStage): number {
  return LOAD_STAGE_FLOW.indexOf(stage);
}

function readExpectedLoadDurationMs(mode: ComputeMode): number {
  try {
    const raw = localStorage.getItem(`${LOAD_PROGRESS_STORAGE_PREFIX}${mode}`);
    const parsed = Number(raw || "");
    if (Number.isFinite(parsed) && parsed >= 1_000) {
      return clamp(Math.round(parsed), 1_000, 120_000);
    }
  } catch {
    // Ignore storage read errors and fallback to defaults.
  }
  return LOAD_PROGRESS_DEFAULT_BY_MODE[mode];
}

function storeObservedLoadDurationMs(mode: ComputeMode, observedMs: number): void {
  try {
    const safeObserved = clamp(Math.round(observedMs), 500, 180_000);
    const existing = readExpectedLoadDurationMs(mode);
    const blended = Math.round(existing * 0.75 + safeObserved * 0.25);
    localStorage.setItem(`${LOAD_PROGRESS_STORAGE_PREFIX}${mode}`, String(blended));
  } catch {
    // Ignore storage write errors.
  }
}

function createEmptyFilterOptions(): ComputeRowsFilterOptions {
  return {
    residential_statuses: [],
    statuses: [],
    deductees: [],
    natures: [],
    ingestion_batches: [],
    ingestion_books: [],
    source_columns: [],
  };
}

function buildSourceColumnConfigs(sourceColumnValues: unknown): ColumnConfig[] {
  const computedKeys = new Set(computedColumns.map((col) => normalizeColumnKey(col.key)));
  const hiddenColumnKeys = new Set(["single_transaction_threshold", "aggregate_threshold"]);
  const groupedSourceColumns = new Map<string, ColumnConfig>();
  (Array.isArray(sourceColumnValues) ? sourceColumnValues : []).forEach((key: unknown, index: number) => {
    const rawKey = String(key || "").trim();
    if (!rawKey) return;
    const normalizedKey = normalizeColumnKey(rawKey);
    const canonicalKey = canonicalSourceColumnKey(rawKey);
    if (!canonicalKey) return;
    if (computedKeys.has(normalizedKey) || computedKeys.has(canonicalKey)) return;
    if (hiddenColumnKeys.has(normalizedKey) || hiddenColumnKeys.has(canonicalKey)) return;

    const existing = groupedSourceColumns.get(canonicalKey);
    if (existing) {
      const aliases = new Set([...(existing.sourceKeys || [existing.key]), rawKey]);
      existing.sourceKeys = Array.from(aliases);
      return;
    }

    groupedSourceColumns.set(canonicalKey, {
      key: rawKey,
      sourceKeys: [rawKey],
      label: sourceColumnLabel(rawKey),
      sortable: true,
      minWidth: index < 3 ? "min-w-[170px]" : "min-w-[140px]",
      source: true,
    });
  });
  return Array.from(groupedSourceColumns.values());
}

function serializeColumnFilters(filters: Record<string, string[]>): string {
  const entries = Object.entries(filters)
    .map(([key, values]) => [
      String(key || "").trim(),
      Array.from(new Set((values || []).map((value) => normalizeColumnFilterValue(value)).filter(Boolean))).sort(),
    ] as const)
    .filter(([key, values]) => key && values.length > 0)
    .sort(([left], [right]) => left.localeCompare(right));
  if (!entries.length) return "";
  return JSON.stringify(Object.fromEntries(entries));
}

function normalizeColumnFilterOptionRecord(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, string[]> = {};
  Object.entries(raw as Record<string, unknown>).forEach(([key, values]) => {
    if (!Array.isArray(values)) return;
    const normalizedValues = Array.from(
      new Set(values.map((value) => normalizeColumnFilterValue(value)).filter(Boolean)),
    ).sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    out[key] = normalizedValues;
  });
  return out;
}

function describeComputeRowsLoadError(error: any): string {
  const detail = error?.response?.data?.detail;
  if (typeof detail === "string" && detail.trim()) return detail;
  if (detail) return JSON.stringify(detail);
  if (error?.code === "ECONNABORTED") return "Compute rows request timed out. Use filters or paginated rows for very large data.";
  if (!error?.response) return "Unable to reach the TDS backend. Please check that the backend server is running.";
  return "Unable to load computation rows";
}

function rowMatchesColumnFilterMap(
  row: ComputationRow,
  filters: Record<string, string[]>,
  columnByKey: Map<string, ColumnConfig>,
  excludedColumnKey = "",
): boolean {
  for (const [columnKey, selectedValues] of Object.entries(filters)) {
    if (columnKey === excludedColumnKey || !selectedValues?.length) continue;
    const column = columnByKey.get(columnKey);
    if (!column) continue;
    const value = normalizeColumnFilterValue(columnFilterCellValue(row, column));
    if (!selectedValues.includes(value)) return false;
  }
  return true;
}

function getComputeCacheScope() {
  try {
    return [
      localStorage.getItem("selected_company_id") || "",
      localStorage.getItem("selected_license_id") || "",
      localStorage.getItem(COMPUTE_DATA_VERSION_STORAGE_KEY) || "",
    ].join("|");
  } catch {
    return "";
  }
}

function readComputeDataVersion() {
  try {
    return localStorage.getItem(COMPUTE_DATA_VERSION_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

function makeComputeLoadKey(query: ComputeLoadQuery) {
  return JSON.stringify({
    scope: getComputeCacheScope(),
    mode: query.mode,
    entityId: query.entityId || 0,
    page: query.page,
    pageSize: query.pageSize,
    sortBy: query.sortBy,
    sortDir: query.sortDir,
    columnFilters: query.columnFiltersKey || "",
    filters: {
      vendor: String(query.filters.vendor || "").trim().toLowerCase(),
      pan: String(query.filters.pan || "").trim().toUpperCase(),
      threshold_status: String(query.filters.threshold_status || "").trim().toLowerCase(),
      computation_status: String(query.filters.computation_status || "").trim().toLowerCase(),
      financial_year: String(query.filters.financial_year || "").trim(),
      nature_of_transaction: String(query.filters.nature_of_transaction || "").trim().toLowerCase(),
      residential_status: String(query.filters.residential_status || "").trim().toLowerCase(),
      tds_applicable: String(query.filters.tds_applicable || "").trim().toLowerCase(),
      date_from: String(query.filters.date_from || "").trim(),
      date_to: String(query.filters.date_to || "").trim(),
      status: String(query.filters.status || "").trim().toLowerCase(),
      deductee: String(query.filters.deductee || "").trim().toLowerCase(),
      amount_min: String(query.filters.amount_min || "").trim(),
      amount_max: String(query.filters.amount_max || "").trim(),
      global_search: String(query.filters.global_search || "").trim().toLowerCase(),
      ingestion_batch: String(query.filters.ingestion_batch || "").trim().toLowerCase(),
      ingestion_book: String(query.filters.ingestion_book || "").trim().toLowerCase(),
      exceptions_only: String(query.filters.exceptions_only || "").trim().toLowerCase(),
    },
  });
}

function pruneComputePageCache() {
  if (COMPUTE_PAGE_CACHE.size <= 24) return;
  const oldest = Array.from(COMPUTE_PAGE_CACHE.entries()).sort((a, b) => a[1].cachedAt - b[1].cachedAt)[0];
  if (oldest) COMPUTE_PAGE_CACHE.delete(oldest[0]);
}

function statusTone(row: ComputationRow): "emerald" | "amber" | "rose" | "slate" {
  const finalStatus = String(row.final_status || "").toLowerCase();
  const reviewStatus = String(row.review_status || "").toLowerCase();
  if (reviewStatus === "approved") return "emerald";
  if (reviewStatus === "rejected") return "rose";
  if (finalStatus === "error") return "rose";
  if (finalStatus === "skipped") return "amber";
  if (String(row.status || "").toLowerCase() === "deleted") return "rose";
  if (reviewStatus === "pending_review") return "amber";
  return "slate";
}

function labelCase(value: string): string {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

function buildRemarksPreview(value: string, maxLength = 110): { text: string; truncated: boolean } {
  const normalized = String(value || "").trim();
  if (!normalized) return { text: "-", truncated: false };
  if (normalized.length <= maxLength) return { text: normalized, truncated: false };
  return { text: `${normalized.slice(0, maxLength).trimEnd()}...`, truncated: true };
}

function normalizeColumnFilterValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function columnFilterCellValue(row: ComputationRow, column: ColumnConfig): string {
  const key = column.key;
  if (column.source) {
    if (key === "invoice_value") {
      const invoiceValue = getInvoiceValueFromTaxableAndGst(row);
      return invoiceValue.found ? fmtMoney(invoiceValue.value) : "";
    }
    if (["taxable", "gst", "other", "books_tds_amount"].includes(key)) {
      const amountValue = getAmountColumnValue(row, key);
      if (amountValue.found) return fmtMoney(amountValue.value);
    }
    const sourceValue = getSourceValue(row, column);
    if (sourceValue !== undefined && sourceValue !== null) {
      if (isDateColumn(key)) return formatDateDDMMYYYY(sourceValue);
      return String(sourceValue);
    }
    if (key === "books_tds_amount" && row.books_tds !== undefined) {
      return fmtMoney(row.books_tds);
    }
  }
  if (key === "transaction_date") return formatDateDDMMYYYY(row.transaction_date);
  if (key === "edox_id") return resolveEdoxId(row);
  if (key === "party_pan") return String(row.party_pan || row.pan || "");
  if (key === "applicability_check_status") {
    return APPLICABILITY_FLAGS
      .map((flag) => `${flag.label}:${getApplicabilityDetail(row, flag.key).statusLabel}`)
      .join(" | ");
  }
  if (key === "tds_applicable") return row.tds_applicable ? "Yes" : "No";
  if (key === "computation_status") return labelCase(String(row.computation_status || row.final_status || "pending"));
  if (key === "single_threshold_status" || key === "aggregate_threshold_status" || key === "threshold_status") {
    return labelCase(String((row[key] as string | undefined) || ""));
  }
  if (key === "status") return labelCase(String(row.status || row.final_status || "pending"));
  if (key === "exception_reason") return String(row.exception_reason || "");
  if (key === "remarks") return String(row.remarks || "");
  if (["amount", "threshold", "single_transaction_threshold", "aggregate_threshold", "threshold_considered", "aggregate_transaction_value", "tds_amount", "surcharge_amount", "cess_amount", "computed_amount", "books_tds", "variance"].includes(key)) {
    return fmtMoney(number(row[key]));
  }
  if (key === "applied_rate") return fmtRate(row.applied_rate);
  return String((row[key] as string | number | undefined) ?? "");
}

function FilterHeaderIcon({ active, sortDir }: { active: boolean; sortDir: "asc" | "desc" | null }) {
  const tone = active || sortDir ? "text-cyan-700" : "text-slate-500";
  return (
    <span className={`inline-flex items-center gap-0.5 ${tone}`} aria-hidden="true">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 5h18l-7 8v6l-4-2v-4L3 5z" />
      </svg>
      {sortDir ? (
        <svg viewBox="0 0 10 10" className="h-2.5 w-2.5" fill="currentColor">
          {sortDir === "asc" ? <path d="M5 2L8 6H2L5 2z" /> : <path d="M2 4h6L5 8 2 4z" />}
        </svg>
      ) : null}
    </span>
  );
}
export default function ComputationEnginePage() {
  const [computeMode, setComputeMode] = useState<ComputeMode | null>(null);
  const [hoveredComputeCard, setHoveredComputeCard] = useState<ComputeMode | null>(null);
  const loadRowsRequestSeqRef = useRef(0);
  const isMountedRef = useRef(true);
  const [entityId, setEntityId] = useState<number | null>(() => getSelectedEntityContext());
  const [entityName, setEntityName] = useState<string>(() => getSelectedEntityNameContext());
  const entityIdRef = useRef<number | null>(entityId);
  const entityNameRef = useRef<string>(entityName);
  const computeDataVersionRef = useRef(readComputeDataVersion());
  const [computeDataVersionTick, setComputeDataVersionTick] = useState(0);
  const [rows, setRows] = useState<ComputationRow[]>([]);
  const [summary, setSummary] = useState<ComputationSummary>(defaultSummary);
  const [summaryScope, setSummaryScope] = useState<"full" | "page_fast_path">("full");
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [sortBy, setSortBy] = useState("updated_at");
  const [sortDir, setSortDir] = useState<SortDir>("desc");
  const [loading, setLoading] = useState(false);
  const progressTickerRef = useRef<number | null>(null);
  const progressHideRef = useRef<number | null>(null);
  const [loadProgress, setLoadProgress] = useState<LoadProgressState>(idleLoadProgress);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"" | "csv" | "xlsx" | "pdf" | "json">("");
  const [error, setError] = useState("");
  const [tolerance, setTolerance] = useState("1");
  const [roundOff, setRoundOff] = useState("0");
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [toastSeq, setToastSeq] = useState(1);
  const [columnPickerOpen, setColumnPickerOpen] = useState(false);
  const [computePanelCollapsed, setComputePanelCollapsed] = useState(true);
  const [filtersCollapsed, setFiltersCollapsed] = useState(false);
  const [columnFilters, setColumnFilters] = useState<Record<string, string[]>>({});
  const [columnFilterPopup, setColumnFilterPopup] = useState<ColumnFilterPopupState>({ open: false, col: "", top: 0, left: 0 });
  const [columnFilterSearch, setColumnFilterSearch] = useState("");
  const [columnFilterTempSelection, setColumnFilterTempSelection] = useState<string[]>([]);
  const [columnFilterDomainOptions, setColumnFilterDomainOptions] = useState<Record<string, string[]>>({});
  const [columnFilterDomainKey, setColumnFilterDomainKey] = useState("");
  const [columnFilterDomainLoading, setColumnFilterDomainLoading] = useState(false);
  const columnFilterSearchInputRef = useRef<HTMLInputElement | null>(null);
  const columnFilterDomainRequestSeqRef = useRef(0);
  const [filterDraft, setFilterDraft] = useState<FilterState>(defaultFilters);
  const [filters, setFilters] = useState<FilterState>(defaultFilters);
  const [filterOptions, setFilterOptions] = useState<ComputeRowsFilterOptions>(createEmptyFilterOptions);
  const [sourceColumns, setSourceColumns] = useState<ColumnConfig[]>([]);
  const [confirmState, setConfirmState] = useState<ConfirmState>({ open: false, action: "", keys: [], title: "", message: "" });
  const [detailModal, setDetailModal] = useState<{ open: boolean; loading: boolean; row: ComputationRow | null; error: string }>({
    open: false,
    loading: false,
    row: null,
    error: "",
  });
  const [auditModal, setAuditModal] = useState<{ open: boolean; loading: boolean; transaction: string; events: Array<Record<string, unknown>>; payloadAudit: Record<string, unknown>; error: string }>({
    open: false,
    loading: false,
    transaction: "",
    events: [],
    payloadAudit: {},
    error: "",
  });
  const [editState, setEditState] = useState<EditState>({
    open: false,
    mode: "edit",
    row: null,
    uploaded_nature_of_transaction: "",
    nature_of_transaction: "",
    applied_rate: "0",
    taxable_amount: "0",
    surcharge_rate: "0",
    cess_rate: "0",
    tds_amount: "",
    tds_applicable: true,
    remarks: "",
  });
  const [applicabilityModal, setApplicabilityModal] = useState<{ open: boolean; row: ComputationRow | null; flag: ApplicabilityFlag | null }>({
    open: false,
    row: null,
    flag: null,
  });
  const [remarksModal, setRemarksModal] = useState<RemarksModalState>({
    open: false,
    transaction: "",
    remarks: "",
  });

  const isEngineOpen = Boolean(computeMode);
  const isLedgerMode = computeMode === "ledger";
  const transactionCardFilled = computeMode === "transaction" || hoveredComputeCard === "transaction";
  const ledgerCardFilled = computeMode === "ledger" || hoveredComputeCard === "ledger";
  const entityDisplayName = entityName || (entityId ? `Entity ${entityId}` : "Not selected");
  const computeLabel = computeMode === "ledger" ? "Ledger Compute" : "Transaction Compute";
  const tableMaxHeight = computePanelCollapsed
    ? "clamp(28rem, calc(100vh - 14rem), 54rem)"
    : filtersCollapsed
      ? "clamp(24rem, calc(100vh - 18rem), 46rem)"
      : "clamp(20rem, calc(100vh - 26rem), 40rem)";
  const ledgerIdentityCoverage = useMemo(() => {
    const withPan = rows.filter((row) => String(row.party_pan || row.pan || "").trim()).length;
    const withGstin = rows.filter((row) => String(row.party_gstin || row.vendor_gstin || "").trim()).length;
    const withLedgerName = rows.filter((row) => String(row.ledger_name || row.source_data?.ledger_name || "").trim()).length;
    return { withPan, withGstin, withLedgerName };
  }, [rows]);

  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>(() => {
    const next: Record<string, boolean> = {};
    computedColumns.forEach((col) => {
      next[col.key] = defaultVisibleColumns.has(col.key);
    });
    return next;
  });

  function addToast(message: string, tone: ToastItem["tone"] = "slate") {
    const id = toastSeq;
    setToastSeq((x) => x + 1);
    setToasts((prev) => [...prev, { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3200);
  }

  const selectedKeys = useMemo(
    () => Object.entries(selected).filter(([, checked]) => checked).map(([key]) => key),
    [selected],
  );

  const hasActiveColumnFilters = useMemo(
    () => Object.values(columnFilters).some((items) => Array.isArray(items) && items.length > 0),
    [columnFilters],
  );
  const columnFilterStateKey = useMemo(() => serializeColumnFilters(columnFilters), [columnFilters]);
  const isExplicitAllRowsMode = pageSize === 0;
  const tableUsesAllRows = isExplicitAllRowsMode;
  const totalPages = useMemo(
    () => tableUsesAllRows ? 1 : Math.max(1, Math.ceil(total / Math.max(1, pageSize))),
    [total, pageSize, tableUsesAllRows],
  );

  const allColumns = useMemo(() => [...computedColumns, ...sourceColumns], [sourceColumns]);

  const visibleColumnList = useMemo(
    () => allColumns.filter((col) => visibleColumns[col.key]),
    [allColumns, visibleColumns],
  );

  const columnByKey = useMemo(() => {
    const byKey = new Map<string, ColumnConfig>();
    allColumns.forEach((column) => byKey.set(column.key, column));
    return byKey;
  }, [allColumns]);

  function makeColumnFilterDomainCacheKey(columnKey: string): string {
    if (!computeMode || !columnKey) return "";
    return JSON.stringify({
      domain: makeComputeLoadKey({
        mode: computeMode,
        entityId,
        filters,
        page: 1,
        pageSize: 0,
        sortBy: "column_filter_domain",
        sortDir: "asc",
        columnFiltersKey: columnFilterStateKey,
      }),
      exclude: normalizeColumnKey(columnKey),
    });
  }

  const popupColumnFilterDomainKey = useMemo(
    () => makeColumnFilterDomainCacheKey(columnFilterPopup.col),
    [computeMode, entityId, filters, computeDataVersionTick, columnFilterStateKey, columnFilterPopup.col],
  );

  const columnFilterOptions = useMemo(() => {
    const byColumn: Record<string, string[]> = {};
    allColumns.forEach((column) => {
      const values = new Set<string>();
      rows.forEach((row) => {
        if (!rowMatchesColumnFilterMap(row, columnFilters, columnByKey, column.key)) return;
        const normalized = normalizeColumnFilterValue(columnFilterCellValue(row, column));
        if (normalized && normalized !== "-") values.add(normalized);
      });
      byColumn[column.key] = Array.from(values).sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" }));
    });
    return byColumn;
  }, [allColumns, rows, columnFilters, columnByKey]);

  const popupColumnFilterOptions = useMemo(() => {
    if (!columnFilterPopup.open) return columnFilterOptions;
    if (columnFilterDomainKey !== popupColumnFilterDomainKey) return columnFilterOptions;
    return { ...columnFilterOptions, ...columnFilterDomainOptions };
  }, [columnFilterPopup.open, columnFilterOptions, columnFilterDomainKey, popupColumnFilterDomainKey, columnFilterDomainOptions]);

  const rowsFilteredByColumns = useMemo(
    () => rows.filter((row) => rowMatchesColumnFilterMap(row, columnFilters, columnByKey)),
    [rows, columnFilters, columnByKey],
  );

  const popupColumn = columnByKey.get(columnFilterPopup.col);
  const popupColumnSortable = Boolean(popupColumn?.sortable);

  const popupOptions = useMemo(() => {
    if (!columnFilterPopup.open) return [];
    const options = popupColumnFilterOptions[columnFilterPopup.col] || [];
    const search = columnFilterSearch.trim().toLowerCase();
    if (!search) return options;
    return options.filter((option) => option.toLowerCase().includes(search));
  }, [columnFilterPopup, popupColumnFilterOptions, columnFilterSearch]);

  function closeColumnFilterPopup() {
    setColumnFilterPopup({ open: false, col: "", top: 0, left: 0 });
    setColumnFilterSearch("");
    setColumnFilterTempSelection([]);
  }

  function applyColumnFilterSelection(columnKey: string, selection: string[]) {
    const normalizedSelection = Array.from(new Set(selection.map((item) => normalizeColumnFilterValue(item)).filter(Boolean)));
    const allOptions = (popupColumnFilterOptions[columnKey] || columnFilterOptions[columnKey] || []).map((item) => normalizeColumnFilterValue(item)).filter(Boolean);
    const shouldClear = normalizedSelection.length === 0 || (allOptions.length > 0 && allOptions.every((item) => normalizedSelection.includes(item)));
    const nextValues = shouldClear ? [] : normalizedSelection;
    setColumnFilters((prev) => {
      const next = { ...prev };
      if (nextValues.length) next[columnKey] = nextValues;
      else delete next[columnKey];
      return next;
    });
    setPage(1);
  }

  function clearColumnFilters() {
    setColumnFilters({});
    closeColumnFilterPopup();
    setPage(1);
  }

  function openColumnFilterPopup(columnKey: string, anchorEl?: HTMLElement | null) {
    const current = columnFilters[columnKey] || [];
    const fallbackAll = columnFilterOptions[columnKey] || [];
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
    setColumnFilterTempSelection(current.length ? [...current] : [...fallbackAll]);
    setColumnFilterSearch("");
    setColumnFilterPopup({ open: true, col: columnKey, top, left });
    void loadColumnFilterDomainOptions(columnKey);
  }

  function isColumnFiltered(columnKey: string): boolean {
    return Boolean(columnFilters[columnKey]?.length);
  }

  function sortDirForColumn(columnKey: string): "asc" | "desc" | null {
    return sortBy === columnKey ? sortDir : null;
  }

  useEffect(() => {
    setVisibleColumns((prev) => {
      const next = { ...prev };
      allColumns.forEach((col, index) => {
        if (next[col.key] === undefined) {
          next[col.key] = col.source ? index < 8 : defaultVisibleColumns.has(col.key);
        }
      });
      Object.keys(next).forEach((key) => {
        if (!allColumns.some((col) => col.key === key)) {
          delete next[key];
        }
      });
      return next;
    });
  }, [allColumns]);

  const allRowsSelected = useMemo(
    () => rowsFilteredByColumns.length > 0 && rowsFilteredByColumns.every((row) => selected[row.transaction]),
    [rowsFilteredByColumns, selected],
  );
  const footerStartRow = tableUsesAllRows ? (rowsFilteredByColumns.length ? 1 : 0) : (total ? ((page - 1) * pageSize) + 1 : 0);
  const footerEndRow = tableUsesAllRows ? rowsFilteredByColumns.length : Math.min(total, page * Math.max(1, pageSize));
  const footerRowsText = `Showing ${footerStartRow}-${footerEndRow} of ${total} ${hasActiveColumnFilters ? "filtered rows" : "rows"}`;

  useEffect(() => {
    entityIdRef.current = entityId;
  }, [entityId]);

  useEffect(() => {
    entityNameRef.current = entityName;
  }, [entityName]);

  useEffect(() => {
    const syncEntity = () => {
      const nextEntityId = getSelectedEntityContext();
      const nextEntityName = getSelectedEntityNameContext();
      const entityIdChanged = entityIdRef.current !== nextEntityId;
      const entityNameChanged = entityNameRef.current !== nextEntityName;
      if (!entityIdChanged && !entityNameChanged) return;
      entityIdRef.current = nextEntityId;
      entityNameRef.current = nextEntityName;
      setEntityId(nextEntityId);
      setEntityName(nextEntityName);
      setSelected({});
      setPage(1);
    };

    const onStorage = () => syncEntity();
    const onSelectedCompanyChange = () => syncEntity();
    syncEntity();

    window.addEventListener("storage", onStorage);
    window.addEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);

    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("selected-company-id-change", onSelectedCompanyChange as EventListener);
    };
  }, []);

  useEffect(() => {
    const syncComputeDataVersion = (event?: Event) => {
      if (event?.type === "storage") {
        const storageEvent = event as StorageEvent;
        if (storageEvent.key && storageEvent.key !== COMPUTE_DATA_VERSION_STORAGE_KEY) return;
      }
      const detail = event instanceof CustomEvent ? (event.detail || {}) as Record<string, unknown> : {};
      const changedEntityId = Number(detail.company_id || detail.entity_id || detail.entityId || 0);
      if (changedEntityId && entityIdRef.current && changedEntityId !== entityIdRef.current) return;
      const nextVersion = readComputeDataVersion() || String(detail.version || "");
      if (nextVersion === computeDataVersionRef.current) return;
      computeDataVersionRef.current = nextVersion;
      COMPUTE_PAGE_CACHE.clear();
      COMPUTE_PAGE_IN_FLIGHT.clear();
      setColumnFilterDomainOptions({});
      setColumnFilterDomainKey("");
      setSelected({});
      setPage(1);
      setComputeDataVersionTick((value) => value + 1);
    };

    window.addEventListener("storage", syncComputeDataVersion);
    window.addEventListener(COMPUTE_SOURCE_CHANGED_EVENT, syncComputeDataVersion as EventListener);

    return () => {
      window.removeEventListener("storage", syncComputeDataVersion);
      window.removeEventListener(COMPUTE_SOURCE_CHANGED_EVENT, syncComputeDataVersion as EventListener);
    };
  }, []);

  useEffect(() => {
    if (!columnFilterPopup.open) return;
    columnFilterSearchInputRef.current?.focus();
  }, [columnFilterPopup.open]);

  useEffect(() => {
    if (!columnFilterPopup.open) return;
    if (columnFilters[columnFilterPopup.col]?.length) return;
    setColumnFilterTempSelection(popupColumnFilterOptions[columnFilterPopup.col] || []);
  }, [columnFilterPopup.open, columnFilterPopup.col, popupColumnFilterOptions, columnFilters]);

  useEffect(() => {
    if (!columnFilterPopup.open) return;
    const onResize = () => closeColumnFilterPopup();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [columnFilterPopup.open, closeColumnFilterPopup]);

  useEffect(() => {
    if (!columnFilterPopup.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeColumnFilterPopup();
        return;
      }
      if (event.key === "Enter") {
        applyColumnFilterSelection(columnFilterPopup.col, columnFilterTempSelection);
        closeColumnFilterPopup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyColumnFilterSelection, closeColumnFilterPopup, columnFilterPopup, columnFilterTempSelection]);

  function clearLoadProgressTimers() {
    if (progressTickerRef.current !== null) {
      window.clearInterval(progressTickerRef.current);
      progressTickerRef.current = null;
    }
    if (progressHideRef.current !== null) {
      window.clearTimeout(progressHideRef.current);
      progressHideRef.current = null;
    }
  }

  function beginLoadProgress(mode: ComputeMode, requestSeq: number, startedAt: number, expectedMs: number) {
    clearLoadProgressTimers();
    setLoadProgress({
      active: true,
      mode,
      stage: "preparing",
      stageLabel: "Preparing dataset",
      detail: mode === "ledger" ? "Building ledger compute scope and active filters..." : "Building transaction compute scope and filters...",
      percent: 6,
      startedAt,
      expectedMs,
      elapsedMs: 0,
      etaMs: expectedMs,
      receivedBytes: 0,
      totalBytes: null,
    });

    progressTickerRef.current = window.setInterval(() => {
      if (loadRowsRequestSeqRef.current !== requestSeq) {
        clearLoadProgressTimers();
        return;
      }
      const elapsedMs = Date.now() - startedAt;
      const etaMs = elapsedMs < expectedMs ? expectedMs - elapsedMs : null;
      const processingPercent = clamp(estimateServerProgressPercent(elapsedMs, expectedMs), 18, 88);
      setLoadProgress((prev) => {
        if (!prev.active) return prev;
        if (loadRowsRequestSeqRef.current !== requestSeq) return prev;
        const stage = prev.stage === "receiving" ? "receiving" : "processing";
        const stageLabel = prev.stage === "receiving" ? prev.stageLabel : "Computing rules";
        const detail =
          prev.stage === "receiving"
            ? prev.detail
            : mode === "ledger"
              ? "Applying ledger mapping, threshold checks, and computation logic..."
              : "Applying section rules, threshold checks, and computation logic...";
        return {
          ...prev,
          stage,
          stageLabel,
          detail,
          percent: Math.max(prev.percent, processingPercent),
          elapsedMs,
          etaMs,
        };
      });
    }, 250);
  }

  function updateLoadProgressStage(
    requestSeq: number,
    stage: LoadStage,
    percent: number,
    stageLabel: string,
    detail: string,
    extras?: Partial<Pick<LoadProgressState, "receivedBytes" | "totalBytes" | "etaMs" | "elapsedMs">>,
  ) {
    if (loadRowsRequestSeqRef.current !== requestSeq) return;
    setLoadProgress((prev) => {
      if (loadRowsRequestSeqRef.current !== requestSeq) return prev;
      const elapsedMs = extras?.elapsedMs ?? (prev.startedAt ? Date.now() - prev.startedAt : prev.elapsedMs);
      return {
        ...prev,
        active: true,
        stage,
        stageLabel,
        detail,
        percent: Math.max(prev.percent, clamp(percent, 0, 100)),
        elapsedMs,
        etaMs: extras?.etaMs === undefined ? prev.etaMs : extras.etaMs,
        receivedBytes: extras?.receivedBytes ?? prev.receivedBytes,
        totalBytes: extras?.totalBytes === undefined ? prev.totalBytes : extras.totalBytes,
      };
    });
  }

  function completeLoadProgress(mode: ComputeMode, requestSeq: number, startedAt: number, success: boolean, rowCount = 0) {
    if (loadRowsRequestSeqRef.current !== requestSeq) return;
    clearLoadProgressTimers();
    const elapsedMs = Math.max(0, Date.now() - startedAt);
    if (success) {
      storeObservedLoadDurationMs(mode, elapsedMs);
    }
    setLoadProgress((prev) => ({
      ...prev,
      active: true,
      stage: success ? "complete" : "failed",
      stageLabel: success ? "Completed" : "Failed",
      detail: success
        ? `Loaded ${rowCount.toLocaleString()} row(s) in ${formatDurationMs(elapsedMs)}.`
        : `Could not load rows after ${formatDurationMs(elapsedMs)}.`,
      percent: success ? 100 : Math.max(prev.percent, 90),
      elapsedMs,
      etaMs: null,
    }));

    progressHideRef.current = window.setTimeout(() => {
      if (loadRowsRequestSeqRef.current !== requestSeq) return;
      setLoadProgress(idleLoadProgress);
    }, success ? 700 : 1800);
  }

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      loadRowsRequestSeqRef.current += 1;
      if (progressTickerRef.current !== null) {
        window.clearInterval(progressTickerRef.current);
        progressTickerRef.current = null;
      }
      if (progressHideRef.current !== null) {
        window.clearTimeout(progressHideRef.current);
        progressHideRef.current = null;
      }
    };
  }, []);

  function applyLoadRowsResponse(res: ComputeTransactionsResponse, requestSeq: number): number {
    if (!isMountedRef.current || loadRowsRequestSeqRef.current !== requestSeq) return 0;
    updateLoadProgressStage(requestSeq, "rendering", 96, "Rendering", "Applying summary cards and table rows...");
    const nextRows = (res?.rows || []) as ComputationRow[];
    setRows(nextRows);
    setSummary({ ...defaultSummary, ...(res?.summary || {}) });
    setSummaryScope(res?.meta?.summary_scope === "page_fast_path" ? "page_fast_path" : "full");
    setTotal(Number(res?.total || res?.count || nextRows.length));
    const options = res?.meta?.filter_options || {};
    setFilterOptions({
      residential_statuses: Array.isArray(options.residential_statuses) ? options.residential_statuses as string[] : [],
      statuses: Array.isArray(options.statuses) ? options.statuses as string[] : [],
      deductees: Array.isArray(options.deductees) ? options.deductees as string[] : [],
      natures: Array.isArray(options.natures) ? options.natures as string[] : [],
      ingestion_batches: Array.isArray(options.ingestion_batches) ? options.ingestion_batches as string[] : [],
      ingestion_books: Array.isArray(options.ingestion_books) ? options.ingestion_books as string[] : [],
      source_columns: Array.isArray(options.source_columns) ? options.source_columns as string[] : [],
    });
    setSourceColumns(buildSourceColumnConfigs(options.source_columns));
    setSelected((prev) => {
      const next: Record<string, boolean> = {};
      nextRows.forEach((row) => {
        if (prev[row.transaction]) next[row.transaction] = true;
      });
      return next;
    });
    return nextRows.length;
  }

  function buildComputeRowsRequestParams(mode: ComputeMode, requestPage: number, requestPageSize: number, paginateRows: boolean) {
    const sourceMode = resolveComputeSourceMode(mode);
    return {
      source_mode: sourceMode,
      vendor: filters.vendor || undefined,
      pan: filters.pan || undefined,
      threshold_status: filters.threshold_status || undefined,
      computation_status: filters.computation_status || undefined,
      financial_year: filters.financial_year || undefined,
      nature_of_transaction: filters.nature_of_transaction || undefined,
      residential_status: filters.residential_status || undefined,
      tds_applicable: filters.tds_applicable || undefined,
      date_from: filters.date_from || undefined,
      date_to: filters.date_to || undefined,
      status: filters.status || undefined,
      deductee: filters.deductee || undefined,
      amount_min: filters.amount_min ? Number(filters.amount_min) : undefined,
      amount_max: filters.amount_max ? Number(filters.amount_max) : undefined,
      global_search: filters.global_search || undefined,
      ingestion_batch: filters.ingestion_batch || undefined,
      ingestion_book: filters.ingestion_book || undefined,
      exceptions_only: filters.exceptions_only === "true" ? true : undefined,
      page: requestPage,
      page_size: requestPageSize,
      sort_by: sortBy,
      sort_dir: sortDir,
      include_audit: false,
      paginate: paginateRows,
      column_filters: columnFilterStateKey || undefined,
    } satisfies Parameters<typeof tdsApi.computedTransactions>[0];
  }

  async function loadColumnFilterDomainOptions(columnKey: string, options?: { forceFresh?: boolean }) {
    const mode = computeMode;
    const cacheKey = makeColumnFilterDomainCacheKey(columnKey);
    if (!mode || !cacheKey || !isMountedRef.current) return;
    if (!options?.forceFresh && columnFilterDomainKey === cacheKey) return;
    const requestSeq = columnFilterDomainRequestSeqRef.current + 1;
    columnFilterDomainRequestSeqRef.current = requestSeq;
    setColumnFilterDomainLoading(true);
    try {
      const res = await tdsApi.computedTransactions({
        ...buildComputeRowsRequestParams(mode, 1, 0, false),
        column_filter_exclude: columnKey,
        include_column_filter_options: true,
        filter_options_only: true,
      });
      if (!isMountedRef.current || columnFilterDomainRequestSeqRef.current !== requestSeq) return;
      const options = res?.meta?.filter_options || {};
      const nextSourceColumns = buildSourceColumnConfigs(options.source_columns);
      if (nextSourceColumns.length) {
        setSourceColumns(nextSourceColumns);
      }
      setColumnFilterDomainOptions(normalizeColumnFilterOptionRecord(res?.meta?.column_filter_options));
      setColumnFilterDomainKey(cacheKey);
    } catch {
      if (!isMountedRef.current || columnFilterDomainRequestSeqRef.current !== requestSeq) return;
      addToast("Unable to load full filter value list", "amber");
    } finally {
      if (isMountedRef.current && columnFilterDomainRequestSeqRef.current === requestSeq) {
        setColumnFilterDomainLoading(false);
      }
    }
  }

  async function loadRows(options?: { forceFresh?: boolean }) {
    const mode = computeMode;
    if (!mode || !isMountedRef.current) return;
    const forceFresh = Boolean(options?.forceFresh);
    const shouldLoadAllRows = pageSize === 0;
    const requestPage = shouldLoadAllRows ? 1 : page;
    const requestPageSize = shouldLoadAllRows ? 0 : pageSize;
    const requestSeq = loadRowsRequestSeqRef.current + 1;
    loadRowsRequestSeqRef.current = requestSeq;
    const cacheKey = makeComputeLoadKey({
      mode,
      entityId,
      filters,
      page: requestPage,
      pageSize: requestPageSize,
      sortBy,
      sortDir,
      columnFiltersKey: columnFilterStateKey,
    });
    if (forceFresh) {
      COMPUTE_PAGE_CACHE.delete(cacheKey);
      COMPUTE_PAGE_IN_FLIGHT.delete(cacheKey);
    }
    const cachedEntry = COMPUTE_PAGE_CACHE.get(cacheKey);
    const cachedAgeMs = cachedEntry ? Date.now() - cachedEntry.cachedAt : Number.POSITIVE_INFINITY;
    const hasUsableCache = Boolean(!forceFresh && cachedEntry && cachedAgeMs <= COMPUTE_PAGE_CACHE_MAX_AGE_MS);
    const sharedInFlightEntry = forceFresh ? undefined : COMPUTE_PAGE_IN_FLIGHT.get(cacheKey);
    const startedAt = sharedInFlightEntry?.startedAt ?? Date.now();
    const expectedMs = sharedInFlightEntry?.expectedMs ?? readExpectedLoadDurationMs(mode);
    beginLoadProgress(mode, requestSeq, startedAt, expectedMs);
    updateLoadProgressStage(requestSeq, "requesting", 14, "Request sent", "Requesting compute data from server...");
    setLoading(true);
    setError("");

    if (hasUsableCache && cachedEntry) {
      const rowCount = applyLoadRowsResponse(cachedEntry.response, requestSeq);
      completeLoadProgress(mode, requestSeq, startedAt, true, rowCount);
      if (loadRowsRequestSeqRef.current === requestSeq) {
        setLoading(false);
      }
      return;
    }

    let requestPromise: Promise<ComputeTransactionsResponse>;
    if (sharedInFlightEntry) {
      updateLoadProgressStage(requestSeq, "processing", 18, "Resuming request", "Continuing background compute request...");
      requestPromise = sharedInFlightEntry.promise;
    } else {
      updateLoadProgressStage(
        requestSeq,
        "processing",
        18,
        "Server compute",
        mode === "ledger"
          ? "Preparing ledger rules, PAN/GSTIN enrichment, and threshold checks..."
          : "Preparing transaction rules and threshold checks...",
      );
      requestPromise = tdsApi.computedTransactions(buildComputeRowsRequestParams(mode, requestPage, requestPageSize, !shouldLoadAllRows), {
        onDownloadProgress: ({ loaded, total }) => {
          if (!isMountedRef.current || loadRowsRequestSeqRef.current !== requestSeq) return;
          const ratio = total && total > 0 ? loaded / total : 0;
          const networkPercent = total && total > 0 ? clamp(78 + Math.round(ratio * 17), 78, 95) : 84;
          updateLoadProgressStage(
            requestSeq,
            "receiving",
            networkPercent,
            "Receiving rows",
            total && total > 0
              ? `Downloaded ${formatBytes(loaded)} of ${formatBytes(total)}.`
              : `Downloaded ${formatBytes(loaded)}.`,
            {
              receivedBytes: loaded,
              totalBytes: total ?? null,
              etaMs: null,
            },
          );
        },
      }).then((res) => {
        COMPUTE_PAGE_CACHE.set(cacheKey, { response: res, cachedAt: Date.now() });
        pruneComputePageCache();
        return res;
      });
      COMPUTE_PAGE_IN_FLIGHT.set(cacheKey, {
        startedAt,
        expectedMs,
        promise: requestPromise,
      });
      void requestPromise.finally(() => {
        const existing = COMPUTE_PAGE_IN_FLIGHT.get(cacheKey);
        if (existing?.promise === requestPromise) {
          COMPUTE_PAGE_IN_FLIGHT.delete(cacheKey);
        }
      }).catch(() => undefined);
    }

    try {
      const res = await requestPromise;
      if (!isMountedRef.current || loadRowsRequestSeqRef.current !== requestSeq) return;
      const rowCount = applyLoadRowsResponse(res, requestSeq);
      completeLoadProgress(mode, requestSeq, startedAt, true, rowCount);
    } catch (e: any) {
      if (!isMountedRef.current || loadRowsRequestSeqRef.current !== requestSeq) return;
      const message = describeComputeRowsLoadError(e);
      if (shouldLoadAllRows) {
        setError(`${message} Switched back to 500 rows per page.`);
        setPageSize(500);
        setPage(1);
        addToast("All rows took too long, switched to 500 / page", "amber");
      } else {
        setError(message);
        addToast("Failed to load computation data", "rose");
      }
      completeLoadProgress(mode, requestSeq, startedAt, false);
    } finally {
      if (loadRowsRequestSeqRef.current === requestSeq) {
        setLoading(false);
      }
    }
  }

  useEffect(() => {
    if (!computeMode) return;
    loadRows();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [computeMode, entityId, computeDataVersionTick, page, pageSize, sortBy, sortDir, filters, columnFilterStateKey]);

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  function applyFilters() {
    setFilters({ ...filterDraft });
    setColumnFilterDomainOptions({});
    setColumnFilterDomainKey("");
    setPage(1);
  }

  function clearFilters() {
    setFilterDraft(defaultFilters);
    setFilters(defaultFilters);
    setColumnFilters({});
    setColumnFilterDomainOptions({});
    setColumnFilterDomainKey("");
    closeColumnFilterPopup();
    setPage(1);
  }

  function refreshRows() {
    setColumnFilterDomainOptions({});
    setColumnFilterDomainKey("");
    void loadRows({ forceFresh: true });
  }

  function toggleComputeMode(nextMode: ComputeMode) {
    loadRowsRequestSeqRef.current += 1;
    clearLoadProgressTimers();
    setLoadProgress(idleLoadProgress);
    setLoading(false);
    setComputeMode((prev) => {
      const updated = prev === nextMode ? null : nextMode;
      if (updated) {
        setVisibleColumns((current) => {
          const preferred = updated === "ledger" ? ledgerDefaultVisibleColumns : defaultVisibleColumns;
          const next: Record<string, boolean> = {};
          Object.keys(current).forEach((key) => {
            next[key] = preferred.has(key);
          });
          return next;
        });
      }
      return updated;
    });
    setRows([]);
    setSummary({ ...defaultSummary });
    setSummaryScope("full");
    setTotal(0);
    setSourceColumns([]);
    setFilterOptions(createEmptyFilterOptions());
    setFilterDraft(defaultFilters);
    setFilters(defaultFilters);
    setColumnFilters({});
    setColumnFilterDomainOptions({});
    setColumnFilterDomainKey("");
    closeColumnFilterPopup();
    setSelected({});
    setPage(1);
    setPageSize(nextMode === "ledger" ? 50 : 25);
    setError("");
  }

  function toggleAllRows(checked: boolean) {
    if (!checked) {
      setSelected((prev) => {
        const next = { ...prev };
        rowsFilteredByColumns.forEach((row) => {
          delete next[row.transaction];
        });
        return next;
      });
      return;
    }
    setSelected((prev) => {
      const next = { ...prev };
      rowsFilteredByColumns.forEach((row) => {
        next[row.transaction] = true;
      });
      return next;
    });
  }

  function askAction(action: ActionType, keys: string[], contextLabel?: string) {
    if (!keys.length) {
      addToast("Select at least one transaction first", "amber");
      return;
    }
    const defaultContext = computeMode === "ledger" ? "selected ledger row(s)" : "selected transaction(s)";
    const labels: Record<ActionType, string> = {
      edit: "Edit",
      override: "Override",
      recompute: "Recompute",
      approve: "Approve",
      reject: "Reject",
      delete: "Delete",
    };
    setConfirmState({
      open: true,
      action,
      keys,
      title: `${labels[action]} Confirmation`,
      message: `Are you sure you want to ${labels[action].toLowerCase()} ${contextLabel || defaultContext}?`,
    });
  }

  async function executeAction(action: ActionType, keys: string[], override?: Record<string, unknown>, remarks = "") {
    if (!computeMode) return;
    const sourceMode = resolveComputeSourceMode(computeMode);
    setBusy(true);
    setError("");
    try {
      const payload: {
        action: ActionType;
        transaction_keys: string[];
        source_mode?: "transaction" | "ledger";
        remarks?: string;
        override?: Record<string, unknown>;
        tolerance?: number;
        round_off?: number;
      } = {
        action,
        transaction_keys: keys,
        source_mode: sourceMode,
        remarks,
      };
      if (override) payload.override = override;
      if (action === "recompute") {
        payload.tolerance = Number(tolerance || 1);
        payload.round_off = Number(roundOff || 0);
      }
      const res = await tdsApi.computedTransactionAction(payload);
      addToast(res?.detail || `Action ${action} completed`, "emerald");
      COMPUTE_PAGE_CACHE.clear();
      setColumnFilterDomainOptions({});
      setColumnFilterDomainKey("");
      await loadRows({ forceFresh: true });
    } catch (e: any) {
      const message = e?.response?.data?.detail || `Unable to ${action} ${computeMode === "ledger" ? "ledger row(s)" : "transaction(s)"}`;
      const text = typeof message === "string" ? message : JSON.stringify(message);
      setError(text);
      addToast(text, "rose");
    } finally {
      setBusy(false);
      setConfirmState({ open: false, action: "", keys: [], title: "", message: "" });
    }
  }

  async function recomputeAll() {
    if (!computeMode) return;
    const sourceMode = resolveComputeSourceMode(computeMode);
    setBusy(true);
    setError("");
    try {
      const res = await tdsApi.recompute(Number(tolerance || 1), Number(roundOff || 0), [], sourceMode, false);
      const noun = computeMode === "ledger" ? "ledger row(s)" : "transaction(s)";
      addToast(`Recomputed ${Number(res?.count || 0)} ${noun}`, "emerald");
      COMPUTE_PAGE_CACHE.clear();
      setColumnFilterDomainOptions({});
      setColumnFilterDomainKey("");
      await loadRows({ forceFresh: true });
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Unable to recompute all transactions";
      setError(typeof message === "string" ? message : JSON.stringify(message));
      addToast("Recompute all failed", "rose");
    } finally {
      setBusy(false);
    }
  }

  async function exportRows(format: "xlsx" | "csv" | "pdf" | "json") {
    if (!computeMode) return;
    const sourceMode = resolveComputeSourceMode(computeMode);
    setExporting(format);
    setError("");
    try {
      if (format === "xlsx") {
        const basePreviewRows = rowsFilteredByColumns;
        const exportRowsList =
          selectedKeys.length > 0
            ? basePreviewRows.filter((row) => selected[row.transaction])
            : basePreviewRows;
        if (!exportRowsList.length) {
          throw new Error("No preview rows available to export.");
        }
        const exportColumns = visibleColumnList.length ? visibleColumnList : allColumns;
        const sheetRows: string[][] = [
          exportColumns.map((column) => column.label),
          ...exportRowsList.map((row) =>
            exportColumns.map((column) => {
              const value = columnFilterCellValue(row, column);
              return value === "-" ? "" : value;
            }),
          ),
        ];
        const ws = XLSX.utils.aoa_to_sheet(sheetRows);
        const wb = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(
          wb,
          ws,
          computeMode === "ledger" ? "Ledger Compute" : "Transaction Compute",
        );
        const workbookBytes = XLSX.write(wb, { bookType: "xlsx", type: "array" });
        downloadBlob(new Blob([workbookBytes]), `tds_computation_preview_${computeMode}.xlsx`);
        addToast(
          `Exported ${exportRowsList.length} preview row(s) to Excel${selectedKeys.length > 0 ? " (selected rows)" : ""}`,
          "emerald",
        );
        return;
      }
      const blob = await tdsApi.exportComputedTransactions(format, {
        source_mode: sourceMode,
        vendor: filters.vendor || undefined,
        pan: filters.pan || undefined,
        threshold_status: filters.threshold_status || undefined,
        computation_status: filters.computation_status || undefined,
        financial_year: filters.financial_year || undefined,
        nature_of_transaction: filters.nature_of_transaction || undefined,
        residential_status: filters.residential_status || undefined,
        tds_applicable: filters.tds_applicable || undefined,
        date_from: filters.date_from || undefined,
        date_to: filters.date_to || undefined,
        status: filters.status || undefined,
        deductee: filters.deductee || undefined,
        amount_min: filters.amount_min ? Number(filters.amount_min) : undefined,
        amount_max: filters.amount_max ? Number(filters.amount_max) : undefined,
        global_search: filters.global_search || undefined,
        ingestion_batch: filters.ingestion_batch || undefined,
        ingestion_book: filters.ingestion_book || undefined,
        exceptions_only: filters.exceptions_only === "true" ? true : undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      downloadBlob(blob, `tds_computation_export.${format}`);
      addToast(`Exported ${format.toUpperCase()} successfully`, "emerald");
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Export failed";
      setError(typeof message === "string" ? message : JSON.stringify(message));
      addToast("Export failed", "rose");
    } finally {
      setExporting("");
    }
  }

  async function openDetail(transactionKey: string) {
    if (!computeMode) return;
    const sourceMode = resolveComputeSourceMode(computeMode);
    setDetailModal({ open: true, loading: true, row: null, error: "" });
    try {
      const res = await tdsApi.computedTransactionDetail(transactionKey, sourceMode);
      setDetailModal({
        open: true,
        loading: false,
        row: (res?.row || null) as ComputationRow | null,
        error: "",
      });
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Unable to fetch row detail";
      setDetailModal({ open: true, loading: false, row: null, error: typeof message === "string" ? message : JSON.stringify(message) });
    }
  }

  async function openAudit(transactionKey: string) {
    if (!computeMode) return;
    const sourceMode = resolveComputeSourceMode(computeMode);
    setAuditModal({ open: true, loading: true, transaction: transactionKey, events: [], payloadAudit: {}, error: "" });
    try {
      const res = await tdsApi.computedTransactionAudit(transactionKey, sourceMode);
      setAuditModal({
        open: true,
        loading: false,
        transaction: transactionKey,
        events: Array.isArray(res?.events) ? (res.events as Array<Record<string, unknown>>) : [],
        payloadAudit: (res?.payload_audit || {}) as Record<string, unknown>,
        error: "",
      });
    } catch (e: any) {
      const message = e?.response?.data?.detail || "Unable to fetch audit trail";
      setAuditModal({
        open: true,
        loading: false,
        transaction: transactionKey,
        events: [],
        payloadAudit: {},
        error: typeof message === "string" ? message : JSON.stringify(message),
      });
    }
  }

  function openEdit(row: ComputationRow, mode: "edit" | "override") {
    setEditState({
      open: true,
      mode,
      row,
      uploaded_nature_of_transaction: String(row.uploaded_nature_of_transaction || ""),
      nature_of_transaction: String(row.nature_of_transaction || ""),
      applied_rate: String(number(row.applied_rate)),
      taxable_amount: String(number(row.computed_amount)),
      surcharge_rate: String(number(row.surcharge_rate)),
      cess_rate: String(number(row.cess_rate)),
      tds_amount: String(number(row.tds_amount || row.calculated_tds)),
      tds_applicable: Boolean(row.tds_applicable),
      remarks: String(row.remarks || ""),
    });
  }

  async function saveEdit() {
    if (!editState.row) {
      setEditState((prev) => ({ ...prev, open: false }));
      return;
    }
    const override: Record<string, unknown> = {
      uploaded_nature_of_transaction: editState.uploaded_nature_of_transaction,
      nature_of_transaction: editState.nature_of_transaction,
      applied_rate: Number(editState.applied_rate || 0),
      taxable_amount: Number(editState.taxable_amount || 0),
      surcharge_rate: Number(editState.surcharge_rate || 0),
      cess_rate: Number(editState.cess_rate || 0),
      tds_applicable: editState.tds_applicable,
    };
    if (editState.tds_amount.trim() !== "") {
      override.tds_amount = Number(editState.tds_amount || 0);
    }
    await executeAction(editState.mode, [editState.row.transaction], override, editState.remarks);
    setEditState((prev) => ({ ...prev, open: false }));
  }

  function renderCell(row: ComputationRow, column: ColumnConfig) {
    const key = column.key;
    if (column.source) {
      if (key === "invoice_value") {
        const invoiceValue = getInvoiceValueFromTaxableAndGst(row);
        return <span>{invoiceValue.found ? fmtMoney(invoiceValue.value) : "-"}</span>;
      }
      if (["taxable", "gst", "other", "books_tds_amount"].includes(key)) {
        const amountValue = getAmountColumnValue(row, key);
        if (amountValue.found) {
          return <span>{fmtMoney(amountValue.value)}</span>;
        }
      }
      const sourceValue = getSourceValue(row, column);
      if (sourceValue !== undefined) {
        if (isDateColumn(key)) {
          return <span>{formatDateDDMMYYYY(sourceValue)}</span>;
        }
        if (["taxable", "gst", "other", "books_tds_amount"].includes(key)) {
          return <span>{fmtMoney(sourceValue)}</span>;
        }
        return <span>{String(sourceValue ?? "-") || "-"}</span>;
      }
      if (key === "books_tds_amount") {
        return <span>{fmtMoney(row.books_tds)}</span>;
      }
      const directValue = row[key];
      if (hasDisplayValue(directValue)) {
        if (isDateColumn(key)) {
          return <span>{formatDateDDMMYYYY(directValue)}</span>;
        }
        if (["taxable", "gst", "other", "books_tds_amount"].includes(key)) {
          return <span>{fmtMoney(directValue)}</span>;
        }
        return <span>{String(directValue ?? "-") || "-"}</span>;
      }
    }
    if (key === "transaction_date") {
      return <span>{formatDateDDMMYYYY(row.transaction_date)}</span>;
    }
    if (key === "edox_id") {
      return <span>{textValue(resolveEdoxId(row))}</span>;
    }
    if (key === "party_pan") {
      return <span>{String(row.party_pan || row.pan || "-") || "-"}</span>;
    }
    if (key === "applicability_check_status") {
      return (
        <div className="flex flex-wrap gap-1">
          {APPLICABILITY_FLAGS.map((flag) => {
            const detail = getApplicabilityDetail(row, flag.key);
            const toneClass =
              detail.tone === "emerald"
                ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                : detail.tone === "rose"
                  ? "border-rose-300 bg-rose-50 text-rose-700"
                  : detail.tone === "amber"
                    ? "border-amber-300 bg-amber-50 text-amber-800"
                    : "border-slate-300 bg-slate-50 text-slate-700";
            return (
              <button
                key={`${row.transaction}-${flag.key}`}
                onClick={() => setApplicabilityModal({ open: true, row, flag: flag.key })}
                className={`rounded border px-2 py-1 text-[11px] font-semibold ${toneClass}`}
                title={`${flag.label}: ${detail.statusLabel}`}
              >
                {flag.label}
              </button>
            );
          })}
        </div>
      );
    }
    if (key === "tds_applicable") {
      return <StatusPill label={row.tds_applicable ? "Yes" : "No"} tone={row.tds_applicable ? "emerald" : "amber"} />;
    }
    if (key === "computation_status") {
      const status = String(row.computation_status || row.final_status || "pending");
      const tone = status === "computed" ? "emerald" : status === "error" ? "rose" : "amber";
      return <StatusPill label={labelCase(status)} tone={tone} />;
    }
    if (key === "single_threshold_status" || key === "aggregate_threshold_status" || key === "threshold_status") {
      const value = String((row[key] as string | undefined) || "");
      const normalized = value.toLowerCase();
      const tone = normalized === "not_passed" ? "amber" : normalized.includes("passed") ? "emerald" : "slate";
      return <StatusPill label={labelCase(value || "-")} tone={tone} />;
    }
    if (key === "status") {
      return <StatusPill label={labelCase(String(row.status || row.final_status || "pending"))} tone={statusTone(row)} />;
    }
    if (key === "exception_reason") {
      const text = String(row.exception_reason || "");
      if (!text) return <span className="text-slate-400">-</span>;
      return <span className="text-rose-700">{text}</span>;
    }
    if (key === "remarks") {
      const remarks = String(row.remarks || "").trim();
      const preview = buildRemarksPreview(remarks);
      return (
        <div className="max-w-[320px] text-[11px] text-slate-700">
          <p className="whitespace-normal break-all leading-4" title={remarks}>
            {preview.text}
          </p>
          {preview.truncated ? (
            <button
              type="button"
              onClick={() => setRemarksModal({ open: true, transaction: String(row.transaction || ""), remarks })}
              className="mt-1 text-[11px] font-semibold text-cyan-700 hover:underline"
            >
              View full
            </button>
          ) : null}
        </div>
      );
    }
    if (["amount", "threshold", "single_transaction_threshold", "aggregate_threshold", "threshold_considered", "aggregate_transaction_value", "tds_amount", "surcharge_amount", "cess_amount", "computed_amount", "books_tds", "variance"].includes(key)) {
      const value = number(row[key]);
      return <span className={key === "variance" ? (value > 0 ? "text-rose-700 font-semibold" : value < 0 ? "text-emerald-700 font-semibold" : "text-slate-700") : ""}>{fmtMoney(value)}</span>;
    }
    if (key === "applied_rate") {
      return <span>{fmtRate(row.applied_rate)}</span>;
    }
    return <span>{String((row[key] as string | number | undefined) ?? "-") || "-"}</span>;
  }

  const loadStageStepIndex = loadProgressStageIndex(loadProgress.stage);
  const progressRingRadius = 34;
  const progressRingCircumference = 2 * Math.PI * progressRingRadius;
  const progressRingOffset = progressRingCircumference - (clamp(loadProgress.percent, 0, 100) / 100) * progressRingCircumference;
  const progressSteps = [
    { key: "preparing", label: "Prepare" },
    { key: "requesting", label: "Request" },
    { key: "processing", label: "Compute" },
    { key: "receiving", label: "Receive" },
    { key: "rendering", label: "Render" },
  ] as const;

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Computation Engine"
        subtitle={entityDisplayName}
        actions={<StatusPill label={!isEngineOpen ? "Closed" : loading || busy || Boolean(exporting) ? "Processing" : "Ready"} tone={!isEngineOpen ? "slate" : loading || busy || Boolean(exporting) ? "amber" : "emerald"} />}
        showAmountToggle={isEngineOpen}
        unstyled
        className="rounded-2xl border border-transparent bg-transparent shadow-none"
        headerClassName="px-0 pt-0 pb-4"
        contentClassName="px-0 pb-0"
      >
        <div className="mb-6">
          <div className="mx-auto grid w-full max-w-[860px] grid-cols-1 gap-4 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => toggleComputeMode("transaction")}
              onMouseEnter={() => setHoveredComputeCard("transaction")}
              onMouseLeave={() => setHoveredComputeCard(null)}
              onFocus={() => setHoveredComputeCard("transaction")}
              onBlur={() => setHoveredComputeCard(null)}
              className={`min-h-[112px] rounded-2xl border px-6 py-5 text-left transition-all duration-700 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
                computeMode === "transaction"
                  ? "border-slate-500 text-slate-900 shadow-[0_8px_24px_rgba(100,116,139,0.24)]"
                  : "border-slate-300 text-slate-700 hover:border-slate-400 hover:text-slate-900"
              }`}
              style={{
                backgroundImage: "linear-gradient(90deg, rgba(203,213,225,0.92), rgba(226,232,240,0.95), rgba(209,213,219,0.92))",
                backgroundSize: `${transactionCardFilled ? "100%" : "0%"} 100%`,
                backgroundRepeat: "no-repeat",
                transition: "background-size 950ms ease, transform 700ms ease, border-color 300ms ease",
              }}
            >
              <span className="relative z-10 block text-base font-semibold">Transaction Compute</span>
              <span className="relative z-10 mt-1 block text-xs font-medium text-slate-600">Voucher-level transaction computation workflow</span>
            </button>
            <button
              type="button"
              onClick={() => toggleComputeMode("ledger")}
              onMouseEnter={() => setHoveredComputeCard("ledger")}
              onMouseLeave={() => setHoveredComputeCard(null)}
              onFocus={() => setHoveredComputeCard("ledger")}
              onBlur={() => setHoveredComputeCard(null)}
              className={`min-h-[112px] rounded-2xl border px-6 py-5 text-left transition-all duration-700 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 ${
                computeMode === "ledger"
                  ? "border-slate-500 text-slate-900 shadow-[0_8px_24px_rgba(100,116,139,0.24)]"
                  : "border-slate-300 text-slate-700 hover:border-slate-400 hover:text-slate-900"
              }`}
              style={{
                backgroundImage: "linear-gradient(90deg, rgba(203,213,225,0.92), rgba(226,232,240,0.95), rgba(209,213,219,0.92))",
                backgroundSize: `${ledgerCardFilled ? "100%" : "0%"} 100%`,
                backgroundRepeat: "no-repeat",
                transition: "background-size 950ms ease, transform 700ms ease, border-color 300ms ease",
              }}
            >
              <span className="relative z-10 block text-base font-semibold">Ledger Compute</span>
              <span className="relative z-10 mt-1 block text-xs font-medium text-slate-600">Ledger-led computation with mapped identity signals</span>
            </button>
          </div>
        </div>

        {isEngineOpen ? (
          <>
            {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{typeof error === "string" ? error : JSON.stringify(error)}</div> : null}
            {summaryScope === "page_fast_path" ? (
              <div className="mb-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] text-amber-800">
                Fast load mode is active. KPI cards are derived from currently loaded page rows for speed; total record count remains exact.
              </div>
            ) : null}
            {loadProgress.active ? (
              <div
                className={`relative mb-4 overflow-hidden rounded-2xl border p-4 ${
                  isLedgerMode
                    ? "border-amber-200 bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50"
                    : "border-sky-200 bg-gradient-to-br from-sky-50 via-cyan-50 to-teal-50"
                }`}
              >
                <div className="pointer-events-none absolute -right-24 -top-24 h-52 w-52 rounded-full bg-white/45 blur-3xl" />
                <div className="pointer-events-none absolute -bottom-20 left-8 h-40 w-40 rounded-full bg-white/40 blur-3xl" />
                <div className="relative z-10 flex flex-col gap-4 lg:flex-row lg:items-center">
                  <div className="mx-auto sm:mx-0">
                    <div className="relative h-20 w-20">
                      <svg viewBox="0 0 84 84" className="h-20 w-20 -rotate-90">
                        <circle cx="42" cy="42" r={progressRingRadius} fill="none" stroke="rgba(15,23,42,0.14)" strokeWidth="8" />
                        <circle
                          cx="42"
                          cy="42"
                          r={progressRingRadius}
                          fill="none"
                          stroke={isLedgerMode ? "#d97706" : "#0284c7"}
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={progressRingCircumference}
                          strokeDashoffset={progressRingOffset}
                          className="transition-[stroke-dashoffset] duration-300 ease-out"
                        />
                      </svg>
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-lg font-bold text-slate-900">{loadProgress.percent}%</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h4 className="text-sm font-semibold text-slate-900">
                        {isLedgerMode ? "Ledger Compute Loading" : "Computation Loading"}
                      </h4>
                      <span className="rounded-full border border-white/70 bg-white/70 px-3 py-1 text-[11px] font-semibold text-slate-700">
                        {loadProgress.stageLabel}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-700">{loadProgress.detail}</p>
                    <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/65">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ease-out ${
                          isLedgerMode
                            ? "bg-gradient-to-r from-amber-500 via-orange-500 to-rose-500"
                            : "bg-gradient-to-r from-cyan-500 via-sky-500 to-teal-500"
                        }`}
                        style={{ width: `${clamp(loadProgress.percent, 0, 100)}%` }}
                      />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-600">
                      <span>Elapsed: {formatDurationMs(loadProgress.elapsedMs)}</span>
                      <span>Expected: {formatDurationMs(loadProgress.expectedMs)}</span>
                      {loadProgress.etaMs !== null ? <span>ETA: ~{formatDurationMs(loadProgress.etaMs)}</span> : null}
                      {loadProgress.receivedBytes > 0 ? (
                        <span>
                          Transfer: {formatBytes(loadProgress.receivedBytes)}
                          {loadProgress.totalBytes ? ` / ${formatBytes(loadProgress.totalBytes)}` : ""}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {progressSteps.map((step, index) => {
                        const active = loadStageStepIndex >= index || loadProgress.stage === "failed";
                        return (
                          <span
                            key={step.key}
                            className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                              active
                                ? "border-slate-700 bg-slate-800 text-white"
                                : "border-white/70 bg-white/55 text-slate-600"
                            }`}
                          >
                            {index + 1}. {step.label}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

        <div className={`mb-4 rounded-2xl border ${computePanelCollapsed ? "p-3" : "p-4"} ${isLedgerMode ? "border-amber-200 bg-gradient-to-r from-amber-50 via-white to-orange-50" : "border-slate-200 bg-gradient-to-r from-slate-50 via-white to-cyan-50"}`}>
          <div className={`${computePanelCollapsed ? "" : "mb-3"} flex flex-wrap items-center justify-between gap-2`}>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{computeLabel}</h3>
              <span className="text-xs text-slate-500">Entity: {entityDisplayName}</span>
            </div>
            <button
              type="button"
              onClick={() => setComputePanelCollapsed((prev) => !prev)}
              aria-controls="tds-compute-panel-details"
              aria-expanded={!computePanelCollapsed}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              {computePanelCollapsed ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
              {computePanelCollapsed ? "Expand" : "Collapse"}
            </button>
          </div>
          {!computePanelCollapsed ? (
          <div
            id="tds-compute-panel-details"
            className="overflow-hidden transition-all duration-300 ease-out"
          >
          <div className={`mb-3 rounded-xl border px-3 py-2 text-xs ${isLedgerMode ? "border-amber-200 bg-amber-50 text-amber-900" : "border-cyan-200 bg-cyan-50 text-cyan-900"}`}>
            {isLedgerMode
              ? "Ledger compute uses the saved ledger transaction section from Data Ingestion. Excluded voucher types and ignored rows are skipped automatically."
              : "Transaction compute uses the transaction section from Data Ingestion > Books Data > Ledger Upload."}
          </div>
          <div className="grid gap-2 md:grid-cols-6">
            <input value={tolerance} onChange={(e) => setTolerance(e.target.value)} placeholder="Tolerance" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs" />
            <input value={roundOff} onChange={(e) => setRoundOff(e.target.value)} placeholder="Round Off" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs" />
            <a href="/module/compliance/tds/ingestion" className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50">
              Open Data Ingestion
            </a>
            <button disabled={busy} onClick={recomputeAll} className="rounded-xl bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60">Recompute All</button>
            <button disabled={loading || busy} onClick={refreshRows} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
              {loading ? `Refreshing ${loadProgress.percent}%` : "Refresh"}
            </button>
            <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs text-slate-600">
              {isLedgerMode ? "Optimized for fast paging + simple review." : "Full review workflow with advanced filters."}
            </div>
          </div>
          </div>
          ) : null}
        </div>

        {!computePanelCollapsed ? (
          <>
        <div className={`mb-4 grid gap-3 ${isLedgerMode ? "sm:grid-cols-2 xl:grid-cols-6" : "sm:grid-cols-2 xl:grid-cols-9"}`}>
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="text-xs text-slate-500">Total Records</p>
            <p className="text-lg font-semibold text-slate-900">{summary.total_transactions}</p>
          </div>
          <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
            <p className="text-xs text-emerald-700">Applicable</p>
            <p className="text-lg font-semibold text-emerald-900">{summary.applicable_transactions}</p>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <p className="text-xs text-amber-700">Non-Applicable</p>
            <p className="text-lg font-semibold text-amber-900">{summary.non_applicable_transactions}</p>
          </div>
          <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3">
            <p className="text-xs text-cyan-700">Total Taxable Amount</p>
            <p className="text-lg font-semibold text-cyan-900">{fmtMoney(summary.taxable_amount)}</p>
          </div>
          <div className="rounded-xl border border-sky-200 bg-sky-50 p-3">
            <p className="text-xs text-cyan-700">Total TDS Computed</p>
            <p className="text-lg font-semibold text-cyan-900">{fmtMoney(summary.total_tds_computed)}</p>
          </div>
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3">
            <p className="text-xs text-rose-700">Exceptions</p>
            <p className="text-lg font-semibold text-rose-900">{summary.exceptions}</p>
          </div>
          {isLedgerMode ? (
            <>
              <div className="rounded-xl border border-indigo-200 bg-indigo-50 p-3">
                <p className="text-xs text-indigo-700">Rows With Ledger Name</p>
                <p className="text-lg font-semibold text-indigo-900">{ledgerIdentityCoverage.withLedgerName}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-xs text-emerald-700">Rows With PAN</p>
                <p className="text-lg font-semibold text-emerald-900">{ledgerIdentityCoverage.withPan}</p>
              </div>
              <div className="rounded-xl border border-cyan-200 bg-cyan-50 p-3">
                <p className="text-xs text-cyan-700">Rows With GSTIN</p>
                <p className="text-lg font-semibold text-cyan-900">{ledgerIdentityCoverage.withGstin}</p>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-xl border border-violet-200 bg-violet-50 p-3">
                <p className="text-xs text-violet-700">Pending Review</p>
                <p className="text-lg font-semibold text-violet-900">{summary.pending_review}</p>
              </div>
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3">
                <p className="text-xs text-emerald-700">Approved</p>
                <p className="text-lg font-semibold text-emerald-900">{summary.approved_transactions}</p>
              </div>
              <div className="rounded-xl border border-blue-200 bg-blue-50 p-3">
                <p className="text-xs text-blue-700">Recomputed</p>
                <p className="text-lg font-semibold text-blue-900">{summary.recomputed_transactions}</p>
              </div>
            </>
          )}
        </div>

        <div className="mb-3 rounded-2xl border border-slate-200 bg-white p-3">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <input
              value={filterDraft.global_search}
              onChange={(e) => setFilterDraft((prev) => ({ ...prev, global_search: e.target.value }))}
              placeholder="Global search (txn/pan/nature/remarks)"
              className="min-w-[280px] flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <button onClick={applyFilters} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Apply</button>
            <button onClick={clearFilters} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Reset</button>
            <button disabled={loading || busy} onClick={refreshRows} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">{loading ? `Refreshing ${loadProgress.percent}%` : "Refresh"}</button>
            <button onClick={() => setColumnPickerOpen((prev) => !prev)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Columns</button>
            <button onClick={() => setFiltersCollapsed((prev) => !prev)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">
              {filtersCollapsed ? "Show Advanced Filters" : "Hide Advanced Filters"}
            </button>
            <button disabled={busy} onClick={recomputeAll} className="rounded-xl bg-slate-900 px-3 py-2 text-xs text-white hover:bg-slate-800 disabled:opacity-60">Recompute All</button>
            {hasActiveColumnFilters ? (
              <span className="ml-auto rounded-full border border-cyan-200 bg-cyan-50 px-3 py-1 text-[11px] font-semibold text-cyan-700">
                Column filters active: {Object.values(columnFilters).reduce((sum, items) => sum + items.length, 0)}
              </span>
            ) : null}
          </div>

          <div className={`overflow-hidden transition-all duration-300 ease-out ${filtersCollapsed ? "max-h-0 opacity-0" : "max-h-[640px] opacity-100"}`}>
            {isLedgerMode ? (
              <div className="grid gap-2 md:grid-cols-4 xl:grid-cols-6">
              <input value={filterDraft.vendor} onChange={(e) => setFilterDraft((prev) => ({ ...prev, vendor: e.target.value }))} placeholder="Party / Ledger Name" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={filterDraft.pan} onChange={(e) => setFilterDraft((prev) => ({ ...prev, pan: e.target.value }))} placeholder="PAN" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <select value={filterDraft.computation_status} onChange={(e) => setFilterDraft((prev) => ({ ...prev, computation_status: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Computation Status</option>
                <option value="computed">Computed</option>
                <option value="skipped">Skipped</option>
                <option value="error">Error</option>
              </select>
              <select value={filterDraft.status} onChange={(e) => setFilterDraft((prev) => ({ ...prev, status: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Status</option>
                {filterOptions.statuses.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <select value={filterDraft.tds_applicable} onChange={(e) => setFilterDraft((prev) => ({ ...prev, tds_applicable: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">TDS Applicable</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
              <select value={filterDraft.ingestion_batch} onChange={(e) => setFilterDraft((prev) => ({ ...prev, ingestion_batch: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Data Ingestion Batch</option>
                {filterOptions.ingestion_batches.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <input list="ingestion-book-options" value={filterDraft.ingestion_book} onChange={(e) => setFilterDraft((prev) => ({ ...prev, ingestion_book: e.target.value }))} placeholder="Book / File" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <datalist id="ingestion-book-options">
                {filterOptions.ingestion_books.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
              <input type="date" value={filterDraft.date_from} onChange={(e) => setFilterDraft((prev) => ({ ...prev, date_from: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input type="date" value={filterDraft.date_to} onChange={(e) => setFilterDraft((prev) => ({ ...prev, date_to: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <select value={filterDraft.exceptions_only} onChange={(e) => setFilterDraft((prev) => ({ ...prev, exceptions_only: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">All Rows</option>
                <option value="true">Exceptions Only</option>
              </select>
              <input value={filterDraft.financial_year} onChange={(e) => setFilterDraft((prev) => ({ ...prev, financial_year: e.target.value }))} placeholder="FY e.g. 2025-26" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            </div>
          ) : (
            <div className="grid gap-2 md:grid-cols-4 xl:grid-cols-8">
              <input value={filterDraft.vendor} onChange={(e) => setFilterDraft((prev) => ({ ...prev, vendor: e.target.value }))} placeholder="Vendor" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={filterDraft.pan} onChange={(e) => setFilterDraft((prev) => ({ ...prev, pan: e.target.value }))} placeholder="PAN" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <select value={filterDraft.ingestion_batch} onChange={(e) => setFilterDraft((prev) => ({ ...prev, ingestion_batch: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Data Ingestion Batch</option>
                {filterOptions.ingestion_batches.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <input list="ingestion-book-options" value={filterDraft.ingestion_book} onChange={(e) => setFilterDraft((prev) => ({ ...prev, ingestion_book: e.target.value }))} placeholder="Data Ingestion Book/File" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <datalist id="ingestion-book-options">
                {filterOptions.ingestion_books.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
              <select value={filterDraft.residential_status} onChange={(e) => setFilterDraft((prev) => ({ ...prev, residential_status: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Residential</option>
                {filterOptions.residential_statuses.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <select value={filterDraft.tds_applicable} onChange={(e) => setFilterDraft((prev) => ({ ...prev, tds_applicable: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">TDS Applicable</option>
                <option value="true">Yes</option>
                <option value="false">No</option>
              </select>
              <input type="date" value={filterDraft.date_from} onChange={(e) => setFilterDraft((prev) => ({ ...prev, date_from: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input type="date" value={filterDraft.date_to} onChange={(e) => setFilterDraft((prev) => ({ ...prev, date_to: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />

              <select value={filterDraft.status} onChange={(e) => setFilterDraft((prev) => ({ ...prev, status: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Status</option>
                {filterOptions.statuses.map((opt) => (
                  <option key={opt} value={opt}>{opt}</option>
                ))}
              </select>
              <input list="deductee-options" value={filterDraft.deductee} onChange={(e) => setFilterDraft((prev) => ({ ...prev, deductee: e.target.value }))} placeholder="Deductee" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <datalist id="deductee-options">
                {filterOptions.deductees.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
              <input list="nature-options" value={filterDraft.nature_of_transaction} onChange={(e) => setFilterDraft((prev) => ({ ...prev, nature_of_transaction: e.target.value }))} placeholder="Nature of Transaction" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <datalist id="nature-options">
                {filterOptions.natures.map((opt) => (
                  <option key={opt} value={opt} />
                ))}
              </datalist>
              <select value={filterDraft.threshold_status} onChange={(e) => setFilterDraft((prev) => ({ ...prev, threshold_status: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Threshold</option>
                <option value="single_passed">Single Passed</option>
                <option value="aggregate_passed">Aggregate Passed</option>
                <option value="passed">Passed</option>
                <option value="not_passed">Not Passed</option>
              </select>
              <select value={filterDraft.computation_status} onChange={(e) => setFilterDraft((prev) => ({ ...prev, computation_status: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">Computation Status</option>
                <option value="computed">Computed</option>
                <option value="skipped">Skipped</option>
                <option value="error">Error</option>
              </select>
              <select value={filterDraft.exceptions_only} onChange={(e) => setFilterDraft((prev) => ({ ...prev, exceptions_only: e.target.value }))} className="rounded-xl border border-slate-300 px-3 py-2 text-xs">
                <option value="">All Rows</option>
                <option value="true">Exceptions Only</option>
              </select>
              <input value={filterDraft.amount_min} onChange={(e) => setFilterDraft((prev) => ({ ...prev, amount_min: e.target.value }))} placeholder="Amount Min" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={filterDraft.amount_max} onChange={(e) => setFilterDraft((prev) => ({ ...prev, amount_max: e.target.value }))} placeholder="Amount Max" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={filterDraft.financial_year} onChange={(e) => setFilterDraft((prev) => ({ ...prev, financial_year: e.target.value }))} placeholder="FY e.g. 2025-26" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              </div>
            )}
          </div>
        </div>
          </>
        ) : null}

        <div className="mb-3 flex flex-wrap items-center gap-2">
          <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">Selected: {selectedKeys.length}</span>
          {hasActiveColumnFilters ? (
            <button onClick={clearColumnFilters} className="rounded-xl border border-cyan-300 bg-cyan-50 px-3 py-2 text-xs font-semibold text-cyan-700 hover:bg-cyan-100">
              Clear Column Filters
            </button>
          ) : null}
          <button disabled={busy} onClick={() => askAction("recompute", selectedKeys)} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">Recompute Selected</button>
          <button disabled={busy} onClick={() => askAction("approve", selectedKeys)} className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 hover:bg-emerald-100 disabled:opacity-50">Approve</button>
          <button disabled={busy} onClick={() => askAction("reject", selectedKeys)} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800 hover:bg-amber-100 disabled:opacity-50">Reject</button>
          <button disabled={busy} onClick={() => askAction("delete", selectedKeys)} className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-700 hover:bg-rose-100 disabled:opacity-50">Delete</button>
          <div className="ml-auto flex gap-2">
            <button disabled={Boolean(exporting)} onClick={() => exportRows("xlsx")} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">{exporting === "xlsx" ? "Exporting..." : "Excel"}</button>
            <button disabled={Boolean(exporting)} onClick={() => exportRows("csv")} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">{exporting === "csv" ? "Exporting..." : "CSV"}</button>
            <button disabled={Boolean(exporting)} onClick={() => exportRows("pdf")} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">{exporting === "pdf" ? "Exporting..." : "PDF"}</button>
            <button disabled={Boolean(exporting)} onClick={() => exportRows("json")} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50 disabled:opacity-50">{exporting === "json" ? "Exporting..." : "JSON"}</button>
          </div>
        </div>

        {!computePanelCollapsed && columnPickerOpen ? (
          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <p className="mb-2 text-xs font-semibold text-slate-700">Column Customization</p>
            <div className="grid gap-2 md:grid-cols-4 xl:grid-cols-6">
              {allColumns.map((column) => (
                <label key={column.key} className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={visibleColumns[column.key]}
                    onChange={(e) => setVisibleColumns((prev) => ({ ...prev, [column.key]: e.target.checked }))}
                  />
                  <span>{column.label}</span>
                </label>
              ))}
            </div>
          </div>
        ) : null}

        <div
          className="overflow-x-auto overflow-y-auto overscroll-contain scroll-smooth rounded-xl border border-slate-200"
          style={{ maxHeight: tableMaxHeight }}
        >
          <table className="min-w-[2400px] text-xs">
            <thead className="sticky top-0 z-20 bg-slate-50 text-left text-slate-600">
              <tr>
                <th className="sticky top-0 z-20 bg-slate-50 px-2 py-2">
                  <input type="checkbox" checked={allRowsSelected} onChange={(e) => toggleAllRows(e.target.checked)} />
                </th>
                {visibleColumnList.map((column) => (
                  <th key={column.key} className={`sticky top-0 z-20 bg-slate-50 px-2 py-2 ${column.minWidth || ""}`}>
                    <button
                      type="button"
                      className={`inline-flex items-center gap-1 text-left ${isColumnFiltered(column.key) || sortDirForColumn(column.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                      onClick={(e) => openColumnFilterPopup(column.key, e.currentTarget)}
                    >
                      <span>{column.label}</span>
                      <FilterHeaderIcon active={isColumnFiltered(column.key)} sortDir={sortDirForColumn(column.key)} />
                    </button>
                  </th>
                ))}
                <th className="sticky top-0 z-20 min-w-[360px] border-l border-slate-200 bg-slate-50 px-2 py-2">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading
                ? Array.from({ length: 8 }).map((_, index) => (
                    <tr key={`skeleton-${index}`} className="border-t border-slate-100">
                      <td className="px-2 py-3"><div className="h-3 w-3 animate-pulse rounded bg-slate-200" /></td>
                      {visibleColumnList.map((col) => (
                        <td key={`${col.key}-${index}`} className="px-2 py-3"><div className="h-3 w-full animate-pulse rounded bg-slate-200" /></td>
                      ))}
                      <td className="px-2 py-3"><div className="h-3 w-full animate-pulse rounded bg-slate-200" /></td>
                    </tr>
                  ))
                : rowsFilteredByColumns.map((row) => {
                    const tone = statusTone(row);
                    const rowClass = tone === "rose" ? "bg-rose-50/30" : tone === "amber" ? "bg-amber-50/30" : tone === "emerald" ? "bg-emerald-50/20" : "";
                    return (
                      <tr key={row.transaction} className={`border-t border-slate-100 align-top transition hover:bg-slate-50 ${rowClass}`}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={!!selected[row.transaction]}
                            onChange={(e) => setSelected((prev) => ({ ...prev, [row.transaction]: e.target.checked }))}
                          />
                        </td>
                        {visibleColumnList.map((column) => (
                          <td key={`${row.transaction}-${column.key}`} className="px-2 py-2 text-slate-700">
                            {renderCell(row, column)}
                          </td>
                        ))}
                        <td className="border-l border-slate-200 bg-white px-2 py-2">
                          <div className="flex flex-wrap gap-1">
                            <button onClick={() => openDetail(row.transaction)} className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">View</button>
                            <button onClick={() => openEdit(row, "edit")} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">Edit</button>
                            <button onClick={() => askAction("recompute", [row.transaction], `${computeMode === "ledger" ? "ledger row" : "transaction"} ${row.transaction}`)} className="rounded border border-cyan-300 bg-cyan-50 px-2 py-1 text-[11px] font-semibold text-cyan-700">Recompute</button>
                            <button onClick={() => openEdit(row, "override")} className="rounded border border-violet-300 bg-violet-50 px-2 py-1 text-[11px] font-semibold text-violet-700">Override</button>
                            <button onClick={() => askAction("approve", [row.transaction], `${computeMode === "ledger" ? "ledger row" : "transaction"} ${row.transaction}`)} className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700">Approve</button>
                            <button onClick={() => askAction("reject", [row.transaction], `${computeMode === "ledger" ? "ledger row" : "transaction"} ${row.transaction}`)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">Reject</button>
                            <button onClick={() => askAction("delete", [row.transaction], `${computeMode === "ledger" ? "ledger row" : "transaction"} ${row.transaction}`)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">Delete</button>
                            <button onClick={() => openAudit(row.transaction)} className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700">Audit Trail</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
              {!loading && !rowsFilteredByColumns.length ? (
                <tr>
                  <td colSpan={visibleColumnList.length + 2} className="px-3 py-8 text-center text-slate-500">
                    {rows.length && hasActiveColumnFilters
                      ? "No rows match the selected column filters. Clear or adjust header filters."
                      : computeMode === "ledger"
                        ? "No ledger computation rows found. Upload ledger data in Data Ingestion, configure masters/rules, and run recompute."
                        : "No transaction computation rows found. Upload ledger data in Data Ingestion > Books Data > Ledger Upload, review the transaction section, configure masters/rules, and run recompute."}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex items-center justify-between text-xs text-slate-600">
          <div>
            {footerRowsText}
          </div>
          <div className="flex items-center gap-2">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={tableUsesAllRows || page <= 1} className="rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-50">Prev</button>
            <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={tableUsesAllRows || page >= totalPages} className="rounded border border-slate-300 bg-white px-2 py-1 disabled:opacity-50">Next</button>
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded border border-slate-300 bg-white px-2 py-1">
              <option value={25}>25 / page</option>
              <option value={50}>50 / page</option>
              <option value={100}>100 / page</option>
              <option value={250}>250 / page</option>
              <option value={500}>500 / page</option>
              <option value={0}>All rows</option>
            </select>
          </div>
        </div>
          </>
        ) : null}
      </PageCard>

      {columnFilterPopup.open && typeof document !== "undefined"
        ? createPortal(
          <div className="fixed inset-0 z-[2147483000] bg-black/10" onClick={closeColumnFilterPopup}>
            <div
              className="absolute flex w-[360px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white p-3 shadow-2xl"
              style={{ top: columnFilterPopup.top, left: columnFilterPopup.left, maxHeight: "calc(100vh - 24px)" }}
              onClick={(event) => event.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">{columnByKey.get(columnFilterPopup.col)?.label || columnFilterPopup.col}</p>
                <button className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100" onClick={closeColumnFilterPopup}>Close</button>
              </div>
              <div className="mt-2 flex gap-2 text-sm">
                <button
                  className="rounded border border-slate-300 px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!popupColumnSortable}
                  onClick={() => {
                    if (!popupColumnSortable) return;
                    setSortBy(columnFilterPopup.col);
                    setSortDir("asc");
                    setPage(1);
                    closeColumnFilterPopup();
                  }}
                >
                  Sort A to Z
                </button>
                <button
                  className="rounded border border-slate-300 px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!popupColumnSortable}
                  onClick={() => {
                    if (!popupColumnSortable) return;
                    setSortBy(columnFilterPopup.col);
                    setSortDir("desc");
                    setPage(1);
                    closeColumnFilterPopup();
                  }}
                >
                  Sort Z to A
                </button>
              </div>
              <div className="mt-2">
                <input
                  ref={columnFilterSearchInputRef}
                  value={columnFilterSearch}
                  onChange={(event) => setColumnFilterSearch(event.target.value)}
                  placeholder="Search"
                  className="w-full rounded border border-slate-300 px-2 py-1 text-sm"
                />
              </div>
              <div className="mt-2 min-h-0 flex-1 overflow-x-auto overflow-y-auto overscroll-contain scroll-smooth rounded border border-slate-200 p-2 text-sm">
                <label className="mb-1 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={popupOptions.length > 0 && popupOptions.every((value) => columnFilterTempSelection.includes(value))}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setColumnFilterTempSelection((prev) => Array.from(new Set([...prev, ...popupOptions])));
                      } else {
                        setColumnFilterTempSelection((prev) => prev.filter((value) => !popupOptions.includes(value)));
                      }
                    }}
                  />
                  <span>(Select All)</span>
                </label>
                {columnFilterDomainLoading ? <p className="py-2 text-xs text-cyan-700">Loading all values...</p> : null}
                {!columnFilterDomainLoading && popupOptions.length === 0 ? <p className="py-2 text-xs text-slate-500">No values found.</p> : null}
                {popupOptions.map((value) => (
                  <label key={`${columnFilterPopup.col}-${value}`} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={columnFilterTempSelection.includes(value)}
                      onChange={(event) =>
                        setColumnFilterTempSelection((prev) =>
                          event.target.checked ? Array.from(new Set([...prev, value])) : prev.filter((item) => item !== value),
                        )
                      }
                    />
                    <span>{value}</span>
                  </label>
                ))}
              </div>
              <div className="mt-2 text-xs text-slate-500">
                {isColumnFiltered(columnFilterPopup.col)
                  ? `Active filter values: ${(columnFilters[columnFilterPopup.col] || []).length}`
                  : "No active filter on this column."}
              </div>
              <div className="mt-3 flex justify-between gap-2">
                <button
                  className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                  onClick={() => {
                    applyColumnFilterSelection(columnFilterPopup.col, []);
                    closeColumnFilterPopup();
                  }}
                >
                  Clear Filter
                </button>
                <div className="flex gap-2">
                  <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={closeColumnFilterPopup}>Cancel</button>
                  <button
                    className="rounded border border-slate-900 bg-slate-900 px-3 py-1 text-sm text-white"
                    onClick={() => {
                      applyColumnFilterSelection(columnFilterPopup.col, columnFilterTempSelection);
                      closeColumnFilterPopup();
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

      {confirmState.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <h3 className="text-base font-semibold text-slate-900">{confirmState.title}</h3>
            <p className="mt-2 text-sm text-slate-600">{confirmState.message}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setConfirmState({ open: false, action: "", keys: [], title: "", message: "" })} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">Cancel</button>
              <button
                disabled={busy || !confirmState.action}
                onClick={() => confirmState.action && executeAction(confirmState.action, confirmState.keys)}
                className="rounded-xl bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60"
              >
                {busy ? "Processing..." : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {detailModal.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[2px]">
          <div className="relative max-h-[90vh] w-full max-w-6xl overflow-auto rounded-[28px] border border-white/70 bg-gradient-to-br from-white/95 via-cyan-50/85 to-emerald-50/80 p-5 shadow-2xl backdrop-blur-xl md:p-6">
            <div className="pointer-events-none absolute -right-20 -top-16 h-56 w-56 rounded-full bg-cyan-300/25 blur-3xl" />
            <div className="pointer-events-none absolute -bottom-24 -left-20 h-56 w-56 rounded-full bg-emerald-300/20 blur-3xl" />
            <div className="relative">
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-white/70 pb-4">
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Computation View</p>
                  <h3 className="text-lg font-semibold text-slate-900">Transaction Detail</h3>
                  {detailModal.row ? (
                    <p className="text-xs text-slate-600">
                      Transaction key: <span className="font-semibold text-slate-800">{detailModal.row.transaction}</span>
                    </p>
                  ) : null}
                </div>
                <button
                  onClick={() => setDetailModal({ open: false, loading: false, row: null, error: "" })}
                  className="rounded-xl border border-slate-300/80 bg-white/80 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-white"
                >
                  Close
                </button>
              </div>
              {detailModal.loading ? <p className="text-sm text-slate-600">Loading computation detail...</p> : null}
              {detailModal.error ? <p className="text-sm font-medium text-rose-600">{detailModal.error}</p> : null}
              {detailModal.row ? (
                (() => {
                  const row = detailModal.row as ComputationRow;
                  const computationStatus = String(row.computation_status || "pending").toLowerCase();
                  const reviewStatus = String(row.review_status || "pending_review").toLowerCase();
                  const finalStatus = String(row.final_status || "pending").toLowerCase();
                  const computationTone: "emerald" | "amber" | "rose" | "slate" = computationStatus.includes("computed")
                    ? "emerald"
                    : computationStatus.includes("skip")
                      ? "amber"
                      : computationStatus.includes("error")
                        ? "rose"
                        : "slate";
                  const reviewTone: "emerald" | "amber" | "rose" | "slate" = reviewStatus === "approved"
                    ? "emerald"
                    : reviewStatus === "rejected"
                      ? "rose"
                      : reviewStatus.includes("pending")
                        ? "amber"
                        : "slate";
                  const finalTone: "emerald" | "amber" | "rose" | "slate" = finalStatus === "approved" || finalStatus === "completed"
                    ? "emerald"
                    : finalStatus === "rejected" || finalStatus === "error"
                      ? "rose"
                      : finalStatus.includes("skip")
                        ? "amber"
                        : "slate";
                  const issues = [...arrayText(row.errors), ...arrayText(row.warnings)];
                  return (
                    <div className="space-y-4">
                      <div className="flex flex-wrap gap-2">
                        <StatusPill label={`Computation: ${labelCase(computationStatus)}`} tone={computationTone} />
                        <StatusPill label={`Review: ${labelCase(reviewStatus)}`} tone={reviewTone} />
                        <StatusPill label={`Final: ${labelCase(finalStatus)}`} tone={finalTone} />
                      </div>

                      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                        <div className="rounded-2xl border border-cyan-200/70 bg-gradient-to-br from-cyan-100/70 to-white/75 p-3 backdrop-blur">
                          <p className="text-[11px] text-cyan-700">TDS Computed</p>
                          <p className="text-lg font-semibold text-slate-900">{fmtMoney(row.tds_amount)}</p>
                        </div>
                        <div className="rounded-2xl border border-emerald-200/70 bg-gradient-to-br from-emerald-100/70 to-white/75 p-3 backdrop-blur">
                          <p className="text-[11px] text-emerald-700">Applicable Amount</p>
                          <p className="text-lg font-semibold text-slate-900">{fmtMoney(row.computed_amount)}</p>
                        </div>
                        <div className="rounded-2xl border border-sky-200/70 bg-gradient-to-br from-sky-100/70 to-white/75 p-3 backdrop-blur">
                          <p className="text-[11px] text-sky-700">Applied Rate %</p>
                          <p className="text-lg font-semibold text-slate-900">{fmtRate(row.applied_rate)}</p>
                        </div>
                        <div className="rounded-2xl border border-amber-200/70 bg-gradient-to-br from-amber-100/70 to-white/75 p-3 backdrop-blur">
                          <p className="text-[11px] text-amber-700">Threshold Considered</p>
                          <p className="text-lg font-semibold text-slate-900">{fmtMoney(row.threshold_considered)}</p>
                        </div>
                      </div>

                      <div className="grid gap-3 xl:grid-cols-2">
                        <div className="rounded-2xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Transaction & Party</p>
                          <dl className="mt-3 grid gap-2 text-xs md:grid-cols-2">
                            <div><dt className="text-slate-500">Branch</dt><dd className="font-semibold text-slate-900">{textValue(row.branch)}</dd></div>
                            <div><dt className="text-slate-500">EDOX ID</dt><dd className="font-semibold text-slate-900">{textValue(resolveEdoxId(row))}</dd></div>
                            <div><dt className="text-slate-500">Accounting Date</dt><dd className="font-semibold text-slate-900">{formatDateDDMMYYYY(row.accounting_date)}</dd></div>
                            <div><dt className="text-slate-500">Voucher No</dt><dd className="font-semibold text-slate-900">{textValue(row.voucher_no)}</dd></div>
                            <div><dt className="text-slate-500">Voucher Type</dt><dd className="font-semibold text-slate-900">{textValue(row.vch_typ)}</dd></div>
                            <div><dt className="text-slate-500">Ref Type</dt><dd className="font-semibold text-slate-900">{textValue(row.ref_type)}</dd></div>
                            <div><dt className="text-slate-500">Ref Date</dt><dd className="font-semibold text-slate-900">{textValue(row.ref_data)}</dd></div>
                            <div><dt className="text-slate-500">Ref No</dt><dd className="font-semibold text-slate-900">{textValue(row.ref_no)}</dd></div>
                            <div><dt className="text-slate-500">Party Name</dt><dd className="font-semibold text-slate-900">{textValue(row.party_name || row.deductee_name)}</dd></div>
                            <div><dt className="text-slate-500">Deductee</dt><dd className="font-semibold text-slate-900">{textValue(row.deductee_name)}</dd></div>
                            <div><dt className="text-slate-500">PAN</dt><dd className="font-semibold text-slate-900">{textValue(row.pan || row.party_pan)}</dd></div>
                            <div><dt className="text-slate-500">GSTIN</dt><dd className="font-semibold text-slate-900">{textValue(row.party_gstin)}</dd></div>
                            <div><dt className="text-slate-500">Ledger Name</dt><dd className="font-semibold text-slate-900">{textValue(row.ledger_name)}</dd></div>
                            <div><dt className="text-slate-500">Residential Status</dt><dd className="font-semibold text-slate-900">{textValue(row.residential_status)}</dd></div>
                            <div><dt className="text-slate-500">Person Type</dt><dd className="font-semibold text-slate-900">{textValue(row.person_type)}</dd></div>
                            <div><dt className="text-slate-500">Financial Year</dt><dd className="font-semibold text-slate-900">{textValue(row.financial_year)}</dd></div>
                          </dl>
                        </div>

                        <div className="rounded-2xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Computation Breakdown</p>
                          <dl className="mt-3 grid gap-2 text-xs md:grid-cols-2">
                            <div><dt className="text-slate-500">Section</dt><dd className="font-semibold text-slate-900">{textValue(row.section)}</dd></div>
                            <div><dt className="text-slate-500">TDS Applicable</dt><dd className="font-semibold text-slate-900">{yesNo(row.tds_applicable)}</dd></div>
                            <div><dt className="text-slate-500">Transaction Amount</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.amount)}</dd></div>
                            <div><dt className="text-slate-500">Applicable Amount</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.computed_amount)}</dd></div>
                            <div><dt className="text-slate-500">Base TDS Amount</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.base_tds_amount)}</dd></div>
                            <div><dt className="text-slate-500">Books TDS</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.books_tds)}</dd></div>
                            <div><dt className="text-slate-500">Surcharge (Rate/Amount)</dt><dd className="font-semibold text-slate-900">{fmtRate(row.surcharge_rate)}% / {fmtMoney(row.surcharge_amount)}</dd></div>
                            <div><dt className="text-slate-500">Cess (Rate/Amount)</dt><dd className="font-semibold text-slate-900">{fmtRate(row.cess_rate)}% / {fmtMoney(row.cess_amount)}</dd></div>
                            <div><dt className="text-slate-500">TDS Computed</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.tds_amount)}</dd></div>
                            <div><dt className="text-slate-500">Variance</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.variance)}</dd></div>
                          </dl>
                        </div>

                        <div className="rounded-2xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Threshold & Rules</p>
                          <dl className="mt-3 grid gap-2 text-xs md:grid-cols-2">
                            <div><dt className="text-slate-500">Threshold Status</dt><dd className="font-semibold text-slate-900">{labelCase(textValue(row.threshold_status))}</dd></div>
                            <div><dt className="text-slate-500">Threshold Considered</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.threshold_considered)}</dd></div>
                            <div><dt className="text-slate-500">Single Threshold</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.single_transaction_threshold)}</dd></div>
                            <div><dt className="text-slate-500">Aggregate Threshold</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.aggregate_threshold)}</dd></div>
                            <div><dt className="text-slate-500">Single Threshold Result</dt><dd className="font-semibold text-slate-900">{labelCase(textValue(row.single_threshold_status))}</dd></div>
                            <div><dt className="text-slate-500">Aggregate Threshold Result</dt><dd className="font-semibold text-slate-900">{labelCase(textValue(row.aggregate_threshold_status))}</dd></div>
                            <div><dt className="text-slate-500">Aggregate Transaction Amount</dt><dd className="font-semibold text-slate-900">{fmtMoney(row.aggregate_transaction_value)}</dd></div>
                            <div><dt className="text-slate-500">Aggregate Breach Applied</dt><dd className="font-semibold text-slate-900">{yesNo(row.aggregate_breach_applied_on_cumulative)}</dd></div>
                            <div><dt className="text-slate-500">Rule Section No</dt><dd className="font-semibold text-slate-900">{textValue(row.applicability_rule_section_no)}</dd></div>
                            <div><dt className="text-slate-500">Rule Financial Year</dt><dd className="font-semibold text-slate-900">{textValue(row.applicability_rule_financial_year)}</dd></div>
                          </dl>
                        </div>

                        <div className="rounded-2xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur">
                          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Nature, Ingestion & Review</p>
                          <dl className="mt-3 grid gap-2 text-xs md:grid-cols-2">
                            <div><dt className="text-slate-500">Uploaded Nature</dt><dd className="font-semibold text-slate-900">{textValue(row.uploaded_nature_of_transaction)}</dd></div>
                            <div><dt className="text-slate-500">Resolved Nature</dt><dd className="font-semibold text-slate-900">{textValue(row.nature_of_transaction)}</dd></div>
                            <div><dt className="text-slate-500">Keyword Matched</dt><dd className="font-semibold text-slate-900">{textValue(row.keyword_matched)}</dd></div>
                            <div><dt className="text-slate-500">Ingestion Batch</dt><dd className="font-semibold text-slate-900">{textValue(row.data_ingestion_batch)}</dd></div>
                            <div><dt className="text-slate-500">Ingestion Book/File</dt><dd className="font-semibold text-slate-900">{textValue(row.data_ingestion_book)}</dd></div>
                            <div><dt className="text-slate-500">Transaction Date</dt><dd className="font-semibold text-slate-900">{formatDateDDMMYYYY(row.transaction_date)}</dd></div>
                            <div><dt className="text-slate-500">TDS Deducted Date</dt><dd className="font-semibold text-slate-900">{formatDateDDMMYYYY(row.tds_deducted_date)}</dd></div>
                            <div><dt className="text-slate-500">Computation Runs</dt><dd className="font-semibold text-slate-900">{number(row.computation_run_count)}</dd></div>
                            <div><dt className="text-slate-500">Recomputed</dt><dd className="font-semibold text-slate-900">{yesNo(row.is_recomputed)}</dd></div>
                            <div><dt className="text-slate-500">Record Status</dt><dd className="font-semibold text-slate-900">{labelCase(textValue(row.record_status))}</dd></div>
                          </dl>
                        </div>
                      </div>

                      <div className="rounded-2xl border border-white/80 bg-white/70 p-4 shadow-sm backdrop-blur">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-slate-500">Remarks & Exception</p>
                        <dl className="mt-3 grid gap-3 text-xs md:grid-cols-2">
                          <div>
                            <dt className="text-slate-500">Exception Reason</dt>
                            <dd className="mt-1 rounded-xl border border-rose-100 bg-rose-50/75 p-2 font-semibold text-rose-700">{textValue(row.exception_reason)}</dd>
                          </div>
                          <div>
                            <dt className="text-slate-500">Remarks</dt>
                            <dd className="mt-1 rounded-xl border border-slate-200 bg-white/80 p-2 font-medium text-slate-700">{textValue(row.remarks)}</dd>
                          </div>
                        </dl>
                        {issues.length ? (
                          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3">
                            <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-amber-800">Warnings / Validation Notes</p>
                            <p className="mt-1 text-xs text-amber-900">{issues.join(" | ")}</p>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })()
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {auditModal.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-6xl overflow-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">Audit Trail: {auditModal.transaction}</h3>
              <button onClick={() => setAuditModal({ open: false, loading: false, transaction: "", events: [], payloadAudit: {}, error: "" })} className="rounded border border-slate-300 px-2 py-1 text-xs">Close</button>
            </div>
            {auditModal.loading ? <p className="text-sm text-slate-600">Loading...</p> : null}
            {auditModal.error ? <p className="text-sm text-rose-600">{auditModal.error}</p> : null}
            {!auditModal.loading ? (
              <div className="space-y-3">
                <div className="overflow-auto rounded-xl border border-slate-200">
                  <table className="min-w-[1000px] text-xs">
                    <thead className="bg-slate-50 text-left text-slate-600">
                      <tr>
                        <th className="px-2 py-2">When</th>
                        <th className="px-2 py-2">Event</th>
                        <th className="px-2 py-2">Actor</th>
                        <th className="px-2 py-2">Module</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2">Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {auditModal.events.map((event, index) => (
                        <tr key={`audit-${index}`} className="border-t border-slate-100">
                          <td className="px-2 py-2">{String(event.created_at || "-")}</td>
                          <td className="px-2 py-2">{String(event.event_type || "-")}</td>
                          <td className="px-2 py-2">{String(event.actor || "-")}</td>
                          <td className="px-2 py-2">{String(event.module || "-")}</td>
                          <td className="px-2 py-2">{String(event.status || "-")}</td>
                          <td className="px-2 py-2"><pre className="max-w-[420px] overflow-auto whitespace-pre-wrap rounded bg-slate-100 p-2 text-[10px]">{JSON.stringify(event.details || {}, null, 2)}</pre></td>
                        </tr>
                      ))}
                      {!auditModal.events.length ? (
                        <tr>
                          <td colSpan={6} className="px-2 py-4 text-center text-slate-500">No audit events found.</td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-3">
                  <p className="mb-2 text-xs font-semibold text-slate-700">Payload Audit Snapshot</p>
                  <pre className="max-h-[32vh] overflow-auto rounded bg-slate-900 p-3 text-[11px] text-slate-100">{JSON.stringify(auditModal.payloadAudit, null, 2)}</pre>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {applicabilityModal.open && applicabilityModal.row && applicabilityModal.flag ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            {(() => {
              const detail = getApplicabilityDetail(applicabilityModal.row as ComputationRow, applicabilityModal.flag as ApplicabilityFlag);
              const toneClass =
                detail.tone === "emerald"
                  ? "border-emerald-300 bg-emerald-50 text-emerald-700"
                  : detail.tone === "rose"
                    ? "border-rose-300 bg-rose-50 text-rose-700"
                    : detail.tone === "amber"
                      ? "border-amber-300 bg-amber-50 text-amber-800"
                      : "border-slate-300 bg-slate-50 text-slate-700";
              return (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="text-base font-semibold text-slate-900">{detail.title}</h3>
                      <p className="text-xs text-slate-500">Transaction: {applicabilityModal.row?.transaction || "-"}</p>
                    </div>
                    <button
                      onClick={() => setApplicabilityModal({ open: false, row: null, flag: null })}
                      className="rounded border border-slate-300 px-2 py-1 text-xs"
                    >
                      Close
                    </button>
                  </div>
                  <div className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold ${toneClass}`}>Status: {detail.statusLabel}</div>
                  <div className="grid gap-2 md:grid-cols-2">
                    {detail.checks.map((item) => (
                      <div key={item.label} className="rounded border border-slate-200 bg-slate-50 p-2 text-xs">
                        <p className="text-slate-500">{item.label}</p>
                        <p className="font-semibold text-slate-900">{item.value || "-"}</p>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      ) : null}

      {editState.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900">{editState.mode === "override" ? "Override Computation" : "Edit Computation"}</h3>
              <button onClick={() => setEditState((prev) => ({ ...prev, open: false }))} className="rounded border border-slate-300 px-2 py-1 text-xs">Close</button>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              <input value={editState.applied_rate} onChange={(e) => setEditState((prev) => ({ ...prev, applied_rate: e.target.value }))} placeholder="Applicable Rate" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={editState.taxable_amount} onChange={(e) => setEditState((prev) => ({ ...prev, taxable_amount: e.target.value }))} placeholder="Taxable Amount" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={editState.tds_amount} onChange={(e) => setEditState((prev) => ({ ...prev, tds_amount: e.target.value }))} placeholder="TDS Amount (optional override)" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={editState.surcharge_rate} onChange={(e) => setEditState((prev) => ({ ...prev, surcharge_rate: e.target.value }))} placeholder="Surcharge Rate" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={editState.cess_rate} onChange={(e) => setEditState((prev) => ({ ...prev, cess_rate: e.target.value }))} placeholder="Cess Rate" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={editState.uploaded_nature_of_transaction} onChange={(e) => setEditState((prev) => ({ ...prev, uploaded_nature_of_transaction: e.target.value }))} placeholder="Uploaded Nature" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <input value={editState.nature_of_transaction} onChange={(e) => setEditState((prev) => ({ ...prev, nature_of_transaction: e.target.value }))} placeholder="Resolved Nature" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
              <label className="col-span-2 flex items-center gap-2 rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-700">
                <input type="checkbox" checked={editState.tds_applicable} onChange={(e) => setEditState((prev) => ({ ...prev, tds_applicable: e.target.checked }))} />
                TDS Applicable
              </label>
              <textarea value={editState.remarks} onChange={(e) => setEditState((prev) => ({ ...prev, remarks: e.target.value }))} placeholder="Remarks" rows={3} className="col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={() => setEditState((prev) => ({ ...prev, open: false }))} className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700">Cancel</button>
              <button disabled={busy} onClick={saveEdit} className="rounded-xl bg-slate-900 px-3 py-2 text-xs text-white disabled:opacity-60">{busy ? "Saving..." : "Save"}</button>
            </div>
          </div>
        </div>
      ) : null}

      {remarksModal.open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Complete Remark</h3>
                <p className="text-xs text-slate-500">Transaction: {remarksModal.transaction || "-"}</p>
              </div>
              <button
                onClick={() => setRemarksModal({ open: false, transaction: "", remarks: "" })}
                className="rounded border border-slate-300 px-2 py-1 text-xs"
              >
                Close
              </button>
            </div>
            <div className="mt-3 max-h-[60vh] overflow-auto rounded-xl border border-slate-200 bg-slate-50 p-3">
              <p className="whitespace-pre-wrap break-all text-sm leading-6 text-slate-800">{remarksModal.remarks || "-"}</p>
            </div>
          </div>
        </div>
      ) : null}

      <div className="fixed right-4 top-4 z-[80] flex w-[320px] flex-col gap-2">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`rounded-xl border p-3 text-xs shadow-lg ${toast.tone === "emerald" ? "border-emerald-200 bg-emerald-50 text-emerald-800" : toast.tone === "rose" ? "border-rose-200 bg-rose-50 text-rose-800" : toast.tone === "amber" ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-white text-slate-700"}`}
          >
            {toast.message}
          </div>
        ))}
      </div>
    </div>
  );
}
