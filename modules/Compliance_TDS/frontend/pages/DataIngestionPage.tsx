import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import * as XLSX from "xlsx";
import { PageCard, StatusPill } from "../components/Ui";
import TracesConsoFetchSection from "../components/TracesConsoFetchSection";
import { tdsApi, type IngestionValidationProgress, type IngestionValidationRowsResponse } from "../lib/api";
import { formatInr, getShowAmountDecimals, isAmountLikeKey, onAmountDecimalPreferenceChange, parseNumeric, setShowAmountDecimals } from "../lib/currency";
import "./DataIngestionPage.css";

type IngestionType = "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts";
type IngestionGroup = "books_data" | "traces_conso_fetch" | "traces" | "tds_working";
type BooksDataSource = "edox_connector" | "edox_books" | "tally" | "zoho";
type IngestionUploadMetaKey = "data_source" | "uploaded_by" | "last_updated_at";
type UploadConfigSource = "edox_connector" | "edox_books" | "tally" | "zoho";
type UploadConfigBranchMode = "single_tally_multiple_branches" | "multiple_tally_per_branch" | "";
type UploadConfigMasterRow = {
  source: UploadConfigSource;
  has_multiple_branches: boolean;
  tally_branch_mode: UploadConfigBranchMode;
  branch_name: string;
  tally_name: string;
  status: "active" | "inactive" | "deleted";
};
const ALL_UPLOAD_BRANCHES_VALUE = "__all_upload_branches__";
const ALL_UPLOAD_BRANCHES_LABEL = "All Branches";
type MasterRecordRow = {
  id?: number;
  record_key: string;
  status: string;
  payload: Record<string, any>;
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
type ValidateResponse = {
  upload_id: string;
  total_rows: number;
  valid_rows: number;
  invalid_rows: number;
  error_count: number;
  validation_job_id?: string;
  preview_truncated?: boolean;
  errors_truncated?: boolean;
  ignored_truncated?: boolean;
  preview_total_rows?: number;
  errors_total_rows?: number;
  ignored_total_rows?: number;
  preview_returned_rows?: number;
  errors_returned_rows?: number;
  ignored_returned_rows?: number;
  preview_rows: Record<string, unknown>[];
  errors: Array<{
    row_number: number;
    error_code: string;
    message: string;
    row_data?: Record<string, unknown>;
  }>;
  warnings?: Array<{ row_number: number; message: string }>;
  structured_data?: any;
  summary?: any;
  duplicates?: number[];
  ignored_rows?: Record<string, unknown>[];
  timings_ms?: {
    total?: number;
    parse?: number;
    validate?: number;
    finalize?: number;
    from_cache?: boolean;
  };
};
type TxSaveSummaryCategory = "new" | "modified" | "split" | "deleted" | "duplicate" | "invalid";
type TxSaveSummarySortBy = "category" | "voucher_no" | "party_name" | "status";
type TxSaveSummarySortDir = "asc" | "desc";
type TxSaveSummaryItem = {
  local_id: string;
  record_key: string;
  voucher_no: string;
  accounting_date: string;
  invoice_date: string;
  tds_deducted_date: string;
  party_name: string;
  party_pan: string;
  section: string;
  amount: number;
  status: string;
  category: TxSaveSummaryCategory;
  row_status: string;
  saveable: boolean;
  changed_fields: string[];
  validation_errors: string[];
  existing_data: Record<string, unknown>;
  new_data: Record<string, unknown>;
};

type TxPreviewRow = Record<string, unknown> & {
  __row_id: string;
  __row_deleted?: boolean;
  __source_row_number?: number;
};
type LedgerPreviewRow = Record<string, unknown> & {
  __row_id: string;
  __row_deleted?: boolean;
  __source_row_number?: number;
  __split_parent_row_id?: string;
  __split_child_index?: number;
};
type SplitEntryPreviewColumnKey = LedgerPreviewColumnKey | "edox_id";
type SplitEntryActiveSession = {
  parent_row_id: string;
  first_level_edox_id: string;
};
type MergeSummarySelectionTarget = "source_locked" | "merged" | "both" | "clear";
type MergeEntrySaveSummaryStats = {
  source_total: number;
  source_selected: number;
  source_saveable: number;
  source_selected_saveable: number;
  merged_total: number;
  merged_selected: number;
  merged_saveable: number;
  merged_selected_saveable: number;
};
type MergeEntryHistorySnapshot = {
  rows: LedgerPreviewRow[];
  selectedFirstLevelEdoxIds: string[];
  dirty: boolean;
};
type LedgerPreviewColumnKey =
  | "branch"
  | "accounting_date"
  | "voucher_type"
  | "voucher_no"
  | "ref_type"
  | "ref_data"
  | "ref_no"
  | "narration"
  | "books_ledger_name"
  | "debit_amount"
  | "credit_amount"
  | IngestionUploadMetaKey;
type LedgerDerivedColumnKey =
  | "edox_id"
  | "primary_group"
  | "category"
  | "ledger_mapping_category"
  | "taxable_amount"
  | "gst_ledger_name"
  | "gst_ledger_mapping"
  | "gst_amount"
  | "gst_rcm"
  | "tds_payable_ledger_name"
  | "tds_payable_ledger_mapping"
  | "tds_deduction"
  | "party_ledger_name"
  | "party_ledger_mapping"
  | "party_amount"
  | "cash_bank_ledger_name"
  | "cash_bank_amount"
  | "tds_receivable_ledger_name"
  | "tds_receivable_ledger_mapping"
  | "tds_receivable"
  | "other_amount"
  | "other_ledger_name"
  | "other_ledger_mapping"
  | "transaction_map"
  | "transaction_effect"
  | "transaction_map_remarks";
type LedgerTransactionColumnKey = LedgerPreviewColumnKey | LedgerDerivedColumnKey;
type LedgerBalanceRow = {
  branch: string;
  ledger_name: string;
  opening_date: string;
  opening_balance: number;
  total_debit: number;
  total_credit: number;
  closing_date: string;
  closing_balance: number;
  calculated_closing_balance: number;
  difference: number;
  data_source: string;
  uploaded_by: string;
  last_updated_at: string;
};
type LedgerBalanceColumnKey = keyof LedgerBalanceRow;
type LedgerReportType = "changed" | "invalid" | "changed_invalid" | "deleted";
type LedgerReportRow = {
  row_id: string;
  source_row_number: number;
  report_type: LedgerReportType;
  status: string;
  changed_fields: string[];
  validation_errors: string[];
  baseline_data: Record<string, unknown>;
  current_data: Record<string, unknown>;
};
type LedgerBlankVoucherReportRow = {
  row_id: string;
  source_row_number: number;
  status: string;
  deleted: boolean;
  current_data: Record<string, unknown>;
};
type LedgerReportSummaryColumnKey = "unique_id" | "voucher_type" | "voucher_no" | "total_debit" | "total_credit" | "difference" | "row_count" | IngestionUploadMetaKey;
type LedgerReportSummaryRow = {
  row_key: string;
  unique_id: string;
  branch: string;
  voucher_type: string;
  voucher_no: string;
  total_debit: number;
  total_credit: number;
  difference: number;
  row_count: number;
  data_source: string;
  uploaded_by: string;
  last_updated_at: string;
};
type LedgerReportViewType = "debit_credit_diff" | "ledger_balance_difference" | "row_level_changed_invalid" | "exclusion" | "blank_vch_no";
type LedgerTransactionSourceOverride = {
  transaction_map: string;
  transaction_effect: string;
  transaction_map_remarks: string;
};
type ChartOfAccountsPreviewRow = Record<string, unknown> & {
  __row_id: string;
};
type CoaCategory = "Capital" | "Liabilities" | "Asset" | "Income" | "Expense";
type CoaMappingUpdate = "auto" | "manual";
type LedgerVoucherMappingStatus = "include" | "exclude";
type LedgerViewTab = "preview" | "split_entry" | "merge_entry" | "final_flow" | "balance" | "voucher_mapping" | "report" | "transactions" | "keyword";
type CoaMappingRow = {
  primary_group: string;
  secondary_group: string;
  category: CoaCategory;
  mapping_update: CoaMappingUpdate;
  row_count: number;
};
type LedgerVoucherMappingRow = {
  row_key: string;
  financial_year: string;
  branch: string;
  voucher_type: string;
  tds_computation_status: LedgerVoucherMappingStatus;
  mapping_update: CoaMappingUpdate;
  row_count: number;
};
type LedgerVoucherMappingSavePayload = {
  financial_year: string;
  branch: string;
  voucher_type: string;
  tds_computation_status: LedgerVoucherMappingStatus;
  mapping_update: CoaMappingUpdate;
};
type CoaViewTab = "preview" | "mapping" | "tds_ledger" | "keyword_mapping";
type LedgerMappingCategory =
  | "unmapped"
  | "other"
  | "tds_payable"
  | "tds_receivable"
  | "advance_tax"
  | "gst_input"
  | "gst_output"
  | "gst_input_rcm"
  | "gst_output_rcm"
  | "cash_bank"
  | "debtors_goods"
  | "debtors_services"
  | "debtors_fixed_asset"
  | "creditors_goods"
  | "creditors_expense"
  | "creditors_fixed_asset"
  | "salary_payable"
  | "branch_control"
  | "purchase_goods"
  | "plant_machinery"
  | "equipment"
  | "building"
  | "furniture"
  | "land"
  | "motor_vehicle"
  | "purchase_other_fixed_asset"
  | "sale_goods"
  | "scrap_sale"
  | "sale_other_fixed_asset"
  | "salary"
  | "expenses"
  | "dividend"
  | "investment"
  | "shareholders"
  | "salary_advance"
  | "secured_loan"
  | "unsecured_loan";
type TdsPayableLedgerMappingRow = {
  row_key: string;
  ledger_name: string;
  hierarchy: string;
  primary_group: string;
  secondary_group: string;
  immediate_group: string;
  category: CoaCategory;
  branch: string;
  ledger_mapping_category: LedgerMappingCategory;
  main_keyword: string;
  treat_as_tds_payable: boolean;
  mapping_update: CoaMappingUpdate;
  last_updated_at?: string;
  row_count: number;
};
type TdsLedgerAiSuggestion = {
  row_key?: string;
  ledger_name?: string;
  ledger_mapping_category?: LedgerMappingCategory;
  suggested_category?: LedgerMappingCategory;
  category_label?: string;
  confidence?: number;
  source?: string;
  reason?: string;
  matched_ledger_name?: string;
  treat_as_tds_payable?: boolean;
};
type TdsKeywordAiSuggestion = {
  row_key?: string;
  ledger_name?: string;
  main_keyword?: string;
  suggested_keyword?: string;
  keyword_label?: string;
  confidence?: number;
  source?: string;
  reason?: string;
  matched_keyword?: string;
  matched_ledger_name?: string;
};
type CoaSaveSummaryCategory = "new" | "modified" | "duplicate" | "invalid";
type CoaSaveSummaryItem = {
  local_id: string;
  row_no: number;
  record_key: string;
  ledger_name: string;
  hierarchy: string;
  primary_group: string;
  secondary_group: string;
  immediate_group: string;
  category: CoaCategory;
  mapping_update: CoaMappingUpdate;
  status: string;
  summary_status: string;
  summary_category: CoaSaveSummaryCategory;
  saveable: boolean;
  changed_fields: string[];
  validation_errors: string[];
  existing_data: Record<string, unknown>;
  new_data: Record<string, unknown>;
};
type LedgerSavedLoadResult = {
  loadedRows: LedgerPreviewRow[];
  loadedKeys: string[];
  found: boolean;
  count: number;
  timings_ms?: {
    total?: number;
    from_cache?: boolean;
    request_total?: number;
  };
};
type LedgerCoaReferenceLoadResult = {
  coaMappings: CoaMappingRow[];
  ledgerMappings: TdsPayableLedgerMappingRow[];
  coaPreviewRows: ChartOfAccountsPreviewRow[];
};
type FilterTable =
  | "challan"
  | "deductee"
  | "tx"
  | "ledger_transactions"
  | "coa"
  | "tds_ledger"
  | "tds_keyword"
  | "ledger_report"
  | "ledger_balance"
  | "merge_left_rows"
  | "merge_right_rows"
  | "merge_left_totals"
  | "merge_right_totals";
type FilterPopupState = {
  open: boolean;
  table: FilterTable;
  col: string;
  top: number;
  left: number;
  width: number;
  maxHeight: number;
};
type SaveProgressPopupStage = "saving" | "saved";
type SaveProgressPopupState = {
  open: boolean;
  stage: SaveProgressPopupStage;
  percent: number;
  label: string;
};
type DeleteProgressPopupStage = "deleting" | "deleted";
type DeleteProgressPopupState = {
  open: boolean;
  stage: DeleteProgressPopupStage;
  percent: number;
  label: string;
};
type CoaDeleteConfirmState = {
  open: boolean;
  record_keys: string[];
  total_rows: number;
};
type TdsUiIcon =
  | "books"
  | "traces"
  | "working"
  | "transactions"
  | "keyword"
  | "ledger"
  | "chart"
  | "upload"
  | "validate"
  | "template"
  | "save"
  | "refresh"
  | "delete"
  | "export"
  | "preview"
  | "balance"
  | "report"
  | "mapping"
  | "voucher_mapping";
type ActionTone = "primary" | "secondary" | "success" | "danger" | "warning";

const ACTION_BUTTON_BASE =
  "inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-semibold transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-45";
const ACTION_BUTTON_TONE_CLASSES: Record<ActionTone, string> = {
  primary: "border-blue-600 bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm hover:from-blue-700 hover:to-indigo-700 hover:shadow",
  secondary: "border-slate-300 bg-white text-slate-700 hover:border-cyan-300 hover:bg-cyan-50 hover:text-cyan-800",
  success: "border-emerald-600 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm hover:from-emerald-700 hover:to-teal-700 hover:shadow",
  danger: "border-rose-300 bg-rose-50 text-rose-700 hover:border-rose-400 hover:bg-rose-100 hover:text-rose-800",
  warning: "border-amber-300 bg-amber-50 text-amber-800 hover:border-amber-400 hover:bg-amber-100",
};
const getActionButtonClass = (tone: ActionTone, extra = "") => `${ACTION_BUTTON_BASE} ${ACTION_BUTTON_TONE_CLASSES[tone]} ${extra}`.trim();
const getViewToggleClass = (active: boolean) =>
  `inline-flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold transition ${active
    ? "border-cyan-300 bg-gradient-to-r from-cyan-100 via-sky-100 to-indigo-100 text-cyan-900 shadow-sm ring-1 ring-cyan-200"
    : "border-slate-300 bg-white text-slate-700 hover:border-cyan-300 hover:bg-cyan-50 hover:text-cyan-800"}`;
const getLedgerViewToggleClass = (active: boolean) =>
  `tds-ledger-view-tab ${active ? "tds-ledger-view-tab-active" : ""}`;
const SAVED_LEDGER_AUTOLOAD_CACHE_TTL_MS = 300_000;
const SAVED_LEDGER_SUPPORTING_DATA_CACHE_TTL_MS = 180_000;
const LEDGER_POST_SAVE_AUTO_RELOAD_MAX_ROWS = 20_000;
const SAVE_PROGRESS_START_PERCENT = 8;
const SAVE_PROGRESS_CAP_PERCENT = 99;
const SAVE_PROGRESS_TICK_MS = 180;
const SAVE_PROGRESS_HIDE_DELAY_MS = 1300;
const ASYNC_COMMIT_MIN_ROWS = 5_000;
const ASYNC_COMMIT_POLL_MS = 900;
const ASYNC_COMMIT_MAX_POLL_MS = 6 * 60 * 60 * 1000;
const DELETE_PROGRESS_START_PERCENT = 6;
const DELETE_PROGRESS_CAP_PERCENT = 95;
const DELETE_PROGRESS_TICK_MS = 170;
const DELETE_PROGRESS_HIDE_DELAY_MS = 1400;
const COA_DELETE_CHUNK_SIZE = 500;
const LEDGER_SAVED_KEYS_PAGE_SIZE = 5000;
const DEFAULT_FILTER_POPUP_STATE: FilterPopupState = {
  open: false,
  table: "challan",
  col: "",
  top: 0,
  left: 0,
  width: 360,
  maxHeight: 420,
};
type SplitEntryToneClasses = {
  row_highlight_class: string;
  row_dim_class: string;
  badge_class: string;
  panel_class: string;
  pill_class: string;
};
const LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY = "__split_merge_status";
type LedgerSplitMergeStatusLabel = "Original" | "Splitted" | "Selected for Merge" | "Merged" | "Split & Merged";
type MergeEntryGroupTotalsRow = {
  edox_id: string;
  total_debit: number;
  total_credit: number;
  difference: number;
};
const SPLIT_ENTRY_TONE_CLASSES: SplitEntryToneClasses[] = [
  {
    row_highlight_class: "bg-cyan-50",
    row_dim_class: "bg-cyan-50/20",
    badge_class: "border-cyan-300 bg-cyan-100 text-cyan-800",
    panel_class: "border-cyan-200 bg-cyan-50",
    pill_class: "border-cyan-300 bg-cyan-100 text-cyan-800",
  },
  {
    row_highlight_class: "bg-emerald-50",
    row_dim_class: "bg-emerald-50/20",
    badge_class: "border-emerald-300 bg-emerald-100 text-emerald-800",
    panel_class: "border-emerald-200 bg-emerald-50",
    pill_class: "border-emerald-300 bg-emerald-100 text-emerald-800",
  },
  {
    row_highlight_class: "bg-amber-50",
    row_dim_class: "bg-amber-50/20",
    badge_class: "border-amber-300 bg-amber-100 text-amber-800",
    panel_class: "border-amber-200 bg-amber-50",
    pill_class: "border-amber-300 bg-amber-100 text-amber-800",
  },
  {
    row_highlight_class: "bg-rose-50",
    row_dim_class: "bg-rose-50/20",
    badge_class: "border-rose-300 bg-rose-100 text-rose-800",
    panel_class: "border-rose-200 bg-rose-50",
    pill_class: "border-rose-300 bg-rose-100 text-rose-800",
  },
  {
    row_highlight_class: "bg-indigo-50",
    row_dim_class: "bg-indigo-50/20",
    badge_class: "border-indigo-300 bg-indigo-100 text-indigo-800",
    panel_class: "border-indigo-200 bg-indigo-50",
    pill_class: "border-indigo-300 bg-indigo-100 text-indigo-800",
  },
];
const KEYWORD_ROW_HIGHLIGHT_CLASSES = [
  "bg-cyan-50",
  "bg-emerald-50",
  "bg-amber-50",
  "bg-rose-50",
  "bg-indigo-50",
  "bg-lime-50",
  "bg-orange-50",
  "bg-sky-50",
  "bg-fuchsia-50",
  "bg-teal-50",
] as const;

function TdsIcon({ name, className = "h-4 w-4" }: { name: TdsUiIcon; className?: string }) {
  if (name === "books") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21z" />
        <path d="M4 5.5V19" />
        <path d="M8 7h8M8 11h8" />
      </svg>
    );
  }
  if (name === "traces") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3 4 7v5c0 5.2 3.3 8.9 8 10 4.7-1.1 8-4.8 8-10V7z" />
        <path d="m8.5 12.5 2.3 2.3 4.8-4.8" />
      </svg>
    );
  }
  if (name === "working") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
        <path d="M8 7.5h8M8 11.5h3M8 15.5h8" />
      </svg>
    );
  }
  if (name === "transactions") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="4" y="3.5" width="16" height="17" rx="2.5" />
        <path d="M8 8h8M8 12h8M8 16h5" />
      </svg>
    );
  }
  if (name === "keyword") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 7a2.5 2.5 0 0 1 2.5-2.5h6.8L20 11.2l-6.7 6.8H6.5A2.5 2.5 0 0 1 4 15.5z" />
        <circle cx="8.4" cy="9.6" r="1.3" />
      </svg>
    );
  }
  if (name === "ledger") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="4" width="17" height="16" rx="2.5" />
        <path d="M8 4v16M13 9h4M13 14h4" />
      </svg>
    );
  }
  if (name === "chart") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="6" cy="6.5" r="2.2" />
        <circle cx="18" cy="6.5" r="2.2" />
        <circle cx="12" cy="17.5" r="2.2" />
        <path d="M8 7.6 10.2 15M16 7.6 13.8 15M8.2 7H15.8" />
      </svg>
    );
  }
  if (name === "upload") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 16V4" />
        <path d="m7 9 5-5 5 5" />
        <path d="M4 19h16" />
      </svg>
    );
  }
  if (name === "validate") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 3 4 7v5c0 5.2 3.3 8.9 8 10 4.7-1.1 8-4.8 8-10V7z" />
        <path d="m8.5 12.5 2.3 2.3 4.8-4.8" />
      </svg>
    );
  }
  if (name === "template") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z" />
        <path d="M14 3v5h5M8 13h8M8 17h5" />
      </svg>
    );
  }
  if (name === "save") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M5 4h11l3 3v13H5z" />
        <path d="M8 4v5h8V4M8 20v-6h8v6" />
      </svg>
    );
  }
  if (name === "refresh") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M21 12a9 9 0 1 1-2.64-6.36" />
        <polyline points="21 3 21 9 15 9" />
      </svg>
    );
  }
  if (name === "delete") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 6h18" />
        <path d="M8 6V4h8v2M6.5 6l1 14h9l1-14M10 10v7M14 10v7" />
      </svg>
    );
  }
  if (name === "export") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M14 3h7v7" />
        <path d="M10 14 21 3" />
        <path d="M20 14v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h5" />
      </svg>
    );
  }
  if (name === "preview") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
        <circle cx="12" cy="12" r="2.6" />
      </svg>
    );
  }
  if (name === "balance") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 4v16M5 8h14" />
        <path d="m7 8-3 5h6l-3-5zM17 8l-3 5h6l-3-5z" />
        <path d="M7 17h10" />
      </svg>
    );
  }
  if (name === "report") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M4 19h16" />
        <rect x="6" y="11" width="2.8" height="6" rx="1" />
        <rect x="10.6" y="8.5" width="2.8" height="8.5" rx="1" />
        <rect x="15.2" y="6" width="2.8" height="11" rx="1" />
      </svg>
    );
  }
  if (name === "mapping") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="6" cy="12" r="2.2" />
        <circle cx="18" cy="6" r="2.2" />
        <circle cx="18" cy="18" r="2.2" />
        <path d="m8.1 11.2 7.8-4M8.1 12.8l7.8 4" />
      </svg>
    );
  }
  if (name === "voucher_mapping") {
    return (
      <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="3.5" y="5" width="17" height="14" rx="2.2" />
        <path d="M3.5 10.5h17" />
        <path d="M7.2 14h3.2M13.6 14h3.2" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

const LEDGER_SUMMARY_EDITABLE_COLUMNS: LedgerPreviewColumnKey[] = [
  "branch",
  "accounting_date",
  "voucher_type",
  "voucher_no",
  "ref_type",
  "ref_data",
  "ref_no",
  "narration",
  "books_ledger_name",
  "debit_amount",
  "credit_amount",
];

const TX_SAVE_SUMMARY_CATEGORY_META: Record<TxSaveSummaryCategory, { label: string; card: string; chip: string; row: string }> = {
  new: {
    label: "New",
    card: "border-emerald-200 bg-emerald-50 text-emerald-900",
    chip: "border-emerald-300 bg-emerald-50 text-emerald-800",
    row: "bg-emerald-50/40",
  },
  modified: {
    label: "Modified",
    card: "border-amber-200 bg-amber-50 text-amber-900",
    chip: "border-amber-300 bg-amber-50 text-amber-800",
    row: "bg-amber-50/40",
  },
  split: {
    label: "Split",
    card: "border-sky-200 bg-sky-50 text-sky-900",
    chip: "border-sky-300 bg-sky-50 text-sky-800",
    row: "bg-sky-50/40",
  },
  deleted: {
    label: "Deleted",
    card: "border-rose-200 bg-rose-50 text-rose-900",
    chip: "border-rose-300 bg-rose-50 text-rose-800",
    row: "bg-rose-50/40",
  },
  duplicate: {
    label: "Duplicate",
    card: "border-violet-200 bg-violet-50 text-violet-900",
    chip: "border-violet-300 bg-violet-50 text-violet-800",
    row: "bg-violet-50/40",
  },
  invalid: {
    label: "Invalid",
    card: "border-orange-200 bg-orange-50 text-orange-900",
    chip: "border-orange-300 bg-orange-50 text-orange-800",
    row: "bg-orange-50/40",
  },
};

const booksTabs: Array<{ key: "transactions" | "ledger" | "chart_of_accounts"; label: string; hint: string; icon: TdsUiIcon }> = [
  { key: "transactions", label: "Transaction Upload", hint: "CSV/Excel with section and category checks", icon: "transactions" },
  { key: "ledger", label: "Ledger Upload", hint: "Classifies Opening, Deduction, Payment, Transfer, Others", icon: "ledger" },
  { key: "chart_of_accounts", label: "Chart of Accounts Upload", hint: "Tally ledger hierarchy upload (Tally only)", icon: "chart" },
];
const edoxUploadSwitchTabs: Array<{ key: "transactions" | "ledger"; label: string; icon: TdsUiIcon }> = [
  { key: "transactions", label: "Transaction Upload", icon: "transactions" },
  { key: "ledger", label: "Ledger Upload", icon: "ledger" },
];
const directTabs: Array<{ key: "traces" | "tds_working"; label: string; hint: string; icon: TdsUiIcon }> = [
  { key: "traces", label: "TRACES Upload", hint: "Upload -> Parse -> Preview -> Save with structured view", icon: "traces" },
  { key: "tds_working", label: "TDS Working", hint: "Same upload flow as Transaction Upload", icon: "working" },
];
const ingestionGroupTabs: Array<{ key: IngestionGroup; label: string; hint: string; icon: TdsUiIcon }> = [
  { key: "books_data", label: "Books Data", hint: "Transaction, Ledger, and Chart of Accounts upload", icon: "books" },
  { key: "traces_conso_fetch", label: "TRACES Conso Fetch", hint: "Login, request conso, and download workflow with live execution console", icon: "traces" },
  { key: "traces", label: "TRACES Upload", hint: "Upload, parse, preview, and save TRACES files", icon: "traces" },
  { key: "tds_working", label: "TDS Working", hint: "Upload and validate TDS working files", icon: "working" },
];
const booksDataSourceOptions: Array<{ key: BooksDataSource; label: string }> = [
  { key: "edox_connector", label: "Edox Connector" },
  { key: "edox_books", label: "Edox Books" },
  { key: "tally", label: "Tally" },
  { key: "zoho", label: "Zoho" },
];
const ingestionUploadMetaColumnKeys: IngestionUploadMetaKey[] = ["data_source", "uploaded_by", "last_updated_at"];
const defaultApplicabilityNatures = ["Work Contract", "Commission", "Profession fees"];

const getIngestionGroup = (tab: IngestionType): IngestionGroup => (tab === "transactions" || tab === "ledger" || tab === "chart_of_accounts" ? "books_data" : tab);
const supportsBooksUpload = (source: BooksDataSource): boolean =>
  source === "edox_connector" || source === "edox_books" || source === "tally" || source === "zoho";
const supportsChartOfAccountsUpload = (source: BooksDataSource): boolean => source === "tally";
const supportsBooksTabForSource = (tab: IngestionType, source: BooksDataSource): boolean => {
  if (tab === "chart_of_accounts") return supportsChartOfAccountsUpload(source);
  if (tab === "transactions" || tab === "ledger") return supportsBooksUpload(source);
  return true;
};
const getBooksDataSourceLabel = (source: BooksDataSource): string => {
  if (source === "edox_connector") return "Edox Connector";
  if (source === "edox_books") return "Edox Books";
  if (source === "tally") return "Tally";
  return "Zoho";
};

const getBooksUploadSourceLabel = (source: BooksDataSource, ingestionType: IngestionType): string => {
  if (source === "tally") {
    if (ingestionType === "ledger") return "Tally-Ledger";
    if (ingestionType === "transactions") return "Tally-Transaction";
  }
  return getBooksDataSourceLabel(source);
};

const deductorColumns: Array<{ key: string; label: string }> = [
  { key: "tan", label: "TAN" },
  { key: "deductor_name", label: "Deductor Name" },
  { key: "return_type", label: "Return Type" },
  { key: "financial_year", label: "FY / Tax Year" },
  { key: "quarter", label: "Quarter" },
  { key: "email", label: "Email" },
  { key: "mobile", label: "Mobile" },
  { key: "responsible_person", label: "Responsible Person" },
  { key: "responsible_person_designation", label: "Designation" },
];
const challanColumns: Array<{ key: string; label: string }> = [
  { key: "financial_year", label: "FY / Tax Year" },
  { key: "quarter", label: "Quarter" },
  { key: "batch_no", label: "Batch No" },
  { key: "challan_serial_index", label: "Challan Serial Index" },
  { key: "challan_no", label: "Challan No" },
  { key: "bsr_code", label: "BSR Code" },
  { key: "challan_date", label: "Challan Date" },
  { key: "deductee_count", label: "Deductee Count" },
  { key: "tds_amount", label: "TDS Amount" },
  { key: "surcharge", label: "Surcharge" },
  { key: "cess", label: "Cess" },
  { key: "interest", label: "Interest" },
  { key: "fee", label: "Fee" },
  { key: "total_tax_deposit", label: "Total Tax Deposit" },
];
const deducteeColumns: Array<{ key: string; label: string }> = [
  { key: "financial_year", label: "FY / Tax Year" },
  { key: "quarter", label: "Quarter" },
  { key: "batch_no", label: "Batch No" },
  { key: "challan_serial_index", label: "Challan Serial Index" },
  { key: "deductee_serial_no", label: "Deductee Serial No" },
  { key: "deductee_code", label: "Deductee Code" },
  { key: "pan", label: "PAN" },
  { key: "deductee_name", label: "Deductee Name" },
  { key: "section_code", label: "Section Code" },
  { key: "payment_amount", label: "Payment Amount" },
  { key: "tds_amount", label: "TDS Amount" },
  { key: "total_tax_deducted", label: "Total Tax Deducted" },
  { key: "total_tax_deposited", label: "Total Tax Deposited" },
  { key: "payment_date", label: "Payment Date" },
  { key: "deduction_date", label: "Deduction Date" },
  { key: "deposit_date", label: "Deposit Date" },
  { key: "rate", label: "Rate" },
];
const transactionDefaultColumns = [
  "accounting_date",
  "vch_typ",
  "voucher_no",
  "invoice_date",
  "invoice_no",
  "party_name",
  "party_pan",
  "party_tan",
  "party_acs_classification",
  "party_head_classification",
  "books_ledger_name",
  "expense_acs_classification",
  "expense_head_classification",
  "taxable_value",
  "gst_amount",
  "other",
  "total_invoice_amount",
  "tds_deducted_date",
  "tds_payable_amount",
  "tds_receivable_amount",
  "narration",
  "status",
];
const txTemplateHeaders = [
  "Accounting date",
  "Vch typ",
  "vch no",
  "Invoice date",
  "Invoice no",
  "Party name",
  "Party PAN",
  "Party TAN",
  "Party A/cs Classification",
  "Party - Head Classification",
  "Books Ledger Name",
  "Expense A/cs Classification",
  "Expense - Head Classification",
  "taxable value",
  "gst amount",
  "other",
  "Total invoice amount",
  "TDS Deducted Date",
  "TDS Payable amount",
  "TDS Receivable amount",
  "narration",
];
const ledgerPreviewColumns: Array<{ key: LedgerPreviewColumnKey; label: string }> = [
  { key: "branch", label: "Branch" },
  { key: "accounting_date", label: "Accounting date" },
  { key: "voucher_type", label: "vch type" },
  { key: "voucher_no", label: "vch no" },
  { key: "ref_type", label: "Ref type" },
  { key: "ref_data", label: "Ref date" },
  { key: "ref_no", label: "Ref no" },
  { key: "narration", label: "Narration" },
  { key: "books_ledger_name", label: "Ledger name" },
  { key: "debit_amount", label: "Debit amount" },
  { key: "credit_amount", label: "Credit amount" },
  { key: "data_source", label: "Source" },
  { key: "uploaded_by", label: "User" },
  { key: "last_updated_at", label: "Last Update" },
];
const ledgerRefTypeOptions = ["Advance", "Agst Ref", "New Ref", "On Account"] as const;
const ledgerBalanceColumns: Array<{ key: LedgerBalanceColumnKey; label: string; numeric?: boolean }> = [
  { key: "branch", label: "Branch" },
  { key: "ledger_name", label: "Ledger name" },
  { key: "opening_date", label: "Opening date" },
  { key: "opening_balance", label: "Opening balance", numeric: true },
  { key: "closing_date", label: "Closing date" },
  { key: "closing_balance", label: "Closing balance", numeric: true },
  { key: "calculated_closing_balance", label: "Calculated closing balance", numeric: true },
  { key: "difference", label: "Difference (Closing - Calculated)", numeric: true },
  { key: "data_source", label: "Source" },
  { key: "uploaded_by", label: "User" },
  { key: "last_updated_at", label: "Last Update" },
];
const ledgerTransactionColumns: Array<{ key: LedgerTransactionColumnKey; label: string }> = [
  { key: "branch", label: "Branch" },
  { key: "edox_id", label: "EDOX ID" },
  { key: "accounting_date", label: "Accounting date" },
  { key: "voucher_type", label: "vch type" },
  { key: "voucher_no", label: "vch no" },
  { key: "ref_type", label: "Ref type" },
  { key: "ref_data", label: "Date" },
  { key: "ref_no", label: "Ref no" },
  { key: "narration", label: "Narration" },
  { key: "books_ledger_name", label: "Ledger name" },
  { key: "ledger_mapping_category", label: "Ledger Mapping" },
  { key: "taxable_amount", label: "Taxable amount" },
  { key: "gst_amount", label: "GST Amount" },
  { key: "gst_rcm", label: "RCM" },
  { key: "tds_payable_ledger_name", label: "TDS Payable Ledger Name" },
  { key: "tds_payable_ledger_mapping", label: "TDS Payable Ledger Mapping" },
  { key: "tds_deduction", label: "TDS Deduction" },
  { key: "party_ledger_name", label: "Party Ledger Name" },
  { key: "party_ledger_mapping", label: "Party Ledger Mapping" },
  { key: "party_amount", label: "Party Amount" },
  { key: "cash_bank_ledger_name", label: "Cash & Bank Ledger Name" },
  { key: "cash_bank_amount", label: "Cash & Bank Amount" },
  { key: "tds_receivable_ledger_name", label: "TDS Receivable Ledger Name" },
  { key: "tds_receivable_ledger_mapping", label: "TDS Receivable Ledger Mapping" },
  { key: "tds_receivable", label: "TDS Receivable" },
  { key: "other_amount", label: "Other Amount" },
  { key: "data_source", label: "Source" },
  { key: "uploaded_by", label: "User" },
  { key: "last_updated_at", label: "Last Update" },
];
type SplitLikePostActionColumnKey = Extract<LedgerDerivedColumnKey, "primary_group" | "category" | "ledger_mapping_category" | "transaction_map" | "transaction_effect"> | "voucher_analysis";
type SplitMergePostActionColumnKey = SplitLikePostActionColumnKey | "comment";
const splitEntryPostActionColumns: Array<{ key: SplitMergePostActionColumnKey; label: string }> = [
  { key: "comment", label: "Comment" },
  { key: "primary_group", label: "Primary group" },
  { key: "category", label: "Category" },
  { key: "ledger_mapping_category", label: "Ledger Mapping" },
  { key: "transaction_map", label: "Transaction Map" },
  { key: "transaction_effect", label: "Transaction Effect" },
  { key: "voucher_analysis", label: "Voucher analysis" },
];
const mergeEntryPostActionColumns = splitEntryPostActionColumns;
const finalFlowPostActionColumns: Array<{ key: SplitLikePostActionColumnKey; label: string }> = [
  { key: "primary_group", label: "Primary group" },
  { key: "category", label: "Category" },
  { key: "ledger_mapping_category", label: "Ledger Mapping" },
  { key: "transaction_map", label: "Transaction Map" },
  { key: "transaction_effect", label: "Transaction Effect" },
  { key: "voucher_analysis", label: "Voucher analysis" },
];
const splitMergeFilterablePostActionColumnKeys: SplitMergePostActionColumnKey[] = [
  "comment",
  "primary_group",
  "category",
  "ledger_mapping_category",
  "transaction_map",
  "transaction_effect",
];
const splitMergeFilterablePostActionColumnKeySet = new Set<string>(splitMergeFilterablePostActionColumnKeys);
const voucherAnalysisCommentExcludedLedgerMappingCategories = new Set<LedgerMappingCategory>([
  "gst_input",
  "gst_output",
  "gst_input_rcm",
  "gst_output_rcm",
]);
const splitEntryEditableColumnKeys = new Set<LedgerPreviewColumnKey>([
  "ref_type",
  "ref_data",
  "ref_no",
  "narration",
  "books_ledger_name",
  "debit_amount",
  "credit_amount",
]);
const ledgerPreviewColumnKeySet = new Set<LedgerPreviewColumnKey>(ledgerPreviewColumns.map((column) => column.key));
const ledgerTransactionColumnKeySet = new Set<LedgerTransactionColumnKey>(ledgerTransactionColumns.map((column) => column.key));
const ledgerTransactionLedgerTaxableBlockColumns = new Set<LedgerTransactionColumnKey>([
  "books_ledger_name",
  "ledger_mapping_category",
  "taxable_amount",
]);
const ledgerTransactionGstBlockColumns = new Set<LedgerTransactionColumnKey>([
  "gst_ledger_name",
  "gst_ledger_mapping",
  "gst_amount",
  "gst_rcm",
]);
const ledgerTransactionTdsPayableBlockColumns = new Set<LedgerTransactionColumnKey>([
  "tds_payable_ledger_name",
  "tds_payable_ledger_mapping",
  "tds_deduction",
]);
const ledgerTransactionPartyBlockColumns = new Set<LedgerTransactionColumnKey>([
  "party_ledger_name",
  "party_ledger_mapping",
  "party_amount",
]);
const ledgerTransactionCashBankBlockColumns = new Set<LedgerTransactionColumnKey>([
  "cash_bank_ledger_name",
  "cash_bank_amount",
]);
const ledgerTransactionTdsReceivableBlockColumns = new Set<LedgerTransactionColumnKey>([
  "tds_receivable_ledger_name",
  "tds_receivable_ledger_mapping",
  "tds_receivable",
]);
const ledgerTransactionOtherAmountBlockColumns = new Set<LedgerTransactionColumnKey>([
  "other_amount",
]);

function ledgerTransactionHeaderCellClass(column: LedgerTransactionColumnKey): string {
  if (ledgerTransactionLedgerTaxableBlockColumns.has(column)) return "bg-amber-100";
  if (ledgerTransactionGstBlockColumns.has(column)) return "bg-cyan-100";
  if (ledgerTransactionTdsPayableBlockColumns.has(column)) return "bg-violet-100";
  if (ledgerTransactionPartyBlockColumns.has(column)) return "bg-emerald-100";
  if (ledgerTransactionCashBankBlockColumns.has(column)) return "bg-sky-100";
  if (ledgerTransactionTdsReceivableBlockColumns.has(column)) return "bg-lime-100";
  if (ledgerTransactionOtherAmountBlockColumns.has(column)) return "bg-rose-100";
  return "";
}

function ledgerTransactionHeaderButtonClass(column: LedgerTransactionColumnKey, active: boolean): string {
  if (active) return "text-cyan-700";
  if (ledgerTransactionLedgerTaxableBlockColumns.has(column)) return "bg-amber-200 font-semibold text-amber-900 hover:bg-amber-300 hover:text-amber-950";
  if (ledgerTransactionGstBlockColumns.has(column)) return "bg-cyan-200 font-semibold text-cyan-900 hover:bg-cyan-300 hover:text-cyan-950";
  if (ledgerTransactionTdsPayableBlockColumns.has(column)) return "bg-violet-200 font-semibold text-violet-900 hover:bg-violet-300 hover:text-violet-950";
  if (ledgerTransactionPartyBlockColumns.has(column)) return "bg-emerald-200 font-semibold text-emerald-900 hover:bg-emerald-300 hover:text-emerald-950";
  if (ledgerTransactionCashBankBlockColumns.has(column)) return "bg-sky-200 font-semibold text-sky-900 hover:bg-sky-300 hover:text-sky-950";
  if (ledgerTransactionTdsReceivableBlockColumns.has(column)) return "bg-lime-200 font-semibold text-lime-900 hover:bg-lime-300 hover:text-lime-950";
  if (ledgerTransactionOtherAmountBlockColumns.has(column)) return "bg-rose-200 font-semibold text-rose-900 hover:bg-rose-300 hover:text-rose-950";
  return "text-slate-700 hover:text-slate-900";
}

function ledgerTransactionCellClass(column: LedgerTransactionColumnKey): string {
  if (ledgerTransactionLedgerTaxableBlockColumns.has(column)) return "bg-amber-50";
  if (ledgerTransactionGstBlockColumns.has(column)) return "bg-cyan-50";
  if (ledgerTransactionTdsPayableBlockColumns.has(column)) return "bg-violet-50";
  if (ledgerTransactionPartyBlockColumns.has(column)) return "bg-emerald-50";
  if (ledgerTransactionCashBankBlockColumns.has(column)) return "bg-sky-50";
  if (ledgerTransactionTdsReceivableBlockColumns.has(column)) return "bg-lime-50";
  if (ledgerTransactionOtherAmountBlockColumns.has(column)) return "bg-rose-50";
  return "";
}
const LEDGER_TRANSACTION_EFFECT_OPTIONS = [
  "Actual Entry",
  "Transfer Entry",
  "Contra Entry",
  "Reclassification Entry",
] as const;
type LedgerTransactionEffect = (typeof LEDGER_TRANSACTION_EFFECT_OPTIONS)[number];
const DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL = "Default Effect";
const ledgerReportSummaryColumns: Array<{ key: LedgerReportSummaryColumnKey; label: string; numeric?: boolean }> = [
  { key: "unique_id", label: "Unique ID (Branch + vch type + vch no)" },
  { key: "voucher_type", label: "vch type" },
  { key: "voucher_no", label: "vch no" },
  { key: "total_debit", label: "Total debit", numeric: true },
  { key: "total_credit", label: "Total credit", numeric: true },
  { key: "difference", label: "Difference (Debit - Credit)", numeric: true },
  { key: "row_count", label: "Rows", numeric: true },
  { key: "data_source", label: "Source" },
  { key: "uploaded_by", label: "User" },
  { key: "last_updated_at", label: "Last Update" },
];
const ledgerReportSummaryColumnWidths: Record<LedgerReportSummaryColumnKey, number> = {
  unique_id: 320,
  voucher_type: 150,
  voucher_no: 140,
  total_debit: 160,
  total_credit: 160,
  difference: 220,
  row_count: 90,
  data_source: 150,
  uploaded_by: 150,
  last_updated_at: 170,
};
const LEDGER_REPORT_VIEW_OPTIONS: Array<{ value: LedgerReportViewType; label: string }> = [
  { value: "debit_credit_diff", label: "Debit/Credit Diff" },
  { value: "ledger_balance_difference", label: "Ledger Balance Difference Report" },
  { value: "row_level_changed_invalid", label: "Row-level Changed/Invalid Details" },
  { value: "exclusion", label: "Exclusion Report" },
  { value: "blank_vch_no", label: "Blank Vch No" },
];
const chartOfAccountsDefaultColumns = ["branch", "ledger_name", "hierarchy", "pan", "gstin", "tan", "primary_group", "secondary_group", "immediate_group", "category", "status", ...ingestionUploadMetaColumnKeys];
const txInternalKeys = new Set(["__row_id", "__row_deleted"]);
const txUiOnlyKeys = new Set<string>(ingestionUploadMetaColumnKeys);
const coaInlineEditableKeys = new Set(["pan", "gstin", "tan"]);
const txCanonicalToTemplate: Record<string, string> = {
  accounting_date: "Accounting date",
  vch_typ: "Vch typ",
  voucher_no: "vch no",
  invoice_date: "Invoice date",
  invoice_no: "Invoice no",
  party_name: "Party name",
  party_pan: "Party PAN",
  party_tan: "Party TAN",
  party_acs_classification: "Party A/cs Classification",
  party_head_classification: "Party - Head Classification",
  books_ledger_name: "Books Ledger Name",
  expense_acs_classification: "Expense A/cs Classification",
  expense_head_classification: "Expense - Head Classification",
  taxable_value: "taxable value",
  gst_amount: "gst amount",
  other: "other",
  total_invoice_amount: "Total invoice amount",
  tds_deducted_date: "TDS Deducted Date",
  tds_payable_amount: "TDS Payable amount",
  tds_receivable_amount: "TDS Receivable amount",
  narration: "narration",
};
const txTemplateToCanonical: Record<string, string> = Object.fromEntries(
  Object.entries(txCanonicalToTemplate).map(([canonical, template]) => [template, canonical]),
);
const txColumnLabels: Record<string, string> = {
  accounting_date: "Accounting date",
  vch_typ: "Vch typ",
  voucher_no: "vch no",
  invoice_date: "Invoice date",
  invoice_no: "Invoice no",
  party_name: "Party name",
  party_pan: "Party PAN",
  party_tan: "Party TAN",
  party_acs_classification: "Party A/cs Classification",
  party_head_classification: "Party - Head Classification",
  books_ledger_name: "Books Ledger Name",
  expense_acs_classification: "Expense A/cs Classification",
  expense_head_classification: "Expense - Head Classification",
  taxable_value: "taxable value",
  gst_amount: "gst amount",
  other: "other",
  total_invoice_amount: "Total invoice amount",
  tds_deducted_date: "TDS Deducted Date",
  tds_payable_amount: "TDS Payable amount",
  tds_receivable_amount: "TDS Receivable amount",
  narration: "narration",
  status: "status",
  data_source: "Source",
  uploaded_by: "User",
  last_updated_at: "Last Update",
  transaction_map: "Transaction Map",
  transaction_effect: "Transaction Effect",
  transaction_map_remarks: "Remarks",
};

const ledgerColumnLabels: Record<string, string> = {
  branch: "Branch",
  edox_id: "EDOX ID",
  ledger_name: "Ledger name",
  accounting_date: "Accounting date",
  opening_date: "Opening date",
  opening_balance: "Opening balance",
  total_debit: "Total debit",
  total_credit: "Total credit",
  closing_date: "Closing date",
  closing_balance: "Closing balance",
  calculated_closing_balance: "Calculated closing balance",
  difference: "Difference (Closing - Calculated)",
  books_ledger_name: "Ledger name",
  against_ledger: "Against Ledger",
  voucher_type: "vch type",
  voucher_no: "vch no",
  ref_type: "Ref type",
  ref_data: "Ref date",
  ref_no: "Ref no",
  narration: "Narration",
  debit_amount: "Debit amount",
  credit_amount: "Credit amount",
  primary_group: "Primary group",
  category: "Category",
  ledger_mapping_category: "Ledger Mapping",
  taxable_amount: "Taxable amount",
  gst_ledger_name: "GST Ledger Name",
  gst_ledger_mapping: "GST Ledger Mapping",
  gst_amount: "GST Amount",
  gst_rcm: "RCM",
  tds_payable_ledger_name: "TDS Payable Ledger Name",
  tds_payable_ledger_mapping: "TDS Payable Ledger Mapping",
  tds_deduction: "TDS Deduction",
  party_ledger_name: "Party Ledger Name",
  party_ledger_mapping: "Party Ledger Mapping",
  party_amount: "Party Amount",
  cash_bank_ledger_name: "Cash & Bank Ledger Name",
  cash_bank_amount: "Cash & Bank Amount",
  tds_receivable_ledger_name: "TDS Receivable Ledger Name",
  tds_receivable_ledger_mapping: "TDS Receivable Ledger Mapping",
  tds_receivable: "TDS Receivable",
  other_amount: "Other Amount",
  other_ledger_name: "Other Ledger Name",
  other_ledger_mapping: "Other Ledger Mapping",
  transaction_map: "Transaction Map",
  transaction_effect: "Transaction Effect",
  transaction_map_remarks: "Remarks",
  comment: "Comment",
  voucher_analysis: "Voucher analysis",
  status: "status",
  data_source: "Source",
  uploaded_by: "User",
  last_updated_at: "Last Update",
};
const ledgerReportColumnLabels: Record<LedgerReportSummaryColumnKey, string> = {
  unique_id: "Unique ID (Branch + vch type + vch no)",
  voucher_type: "vch type",
  voucher_no: "vch no",
  total_debit: "Total debit",
  total_credit: "Total credit",
  difference: "Difference (Debit - Credit)",
  row_count: "Rows",
  data_source: "Source",
  uploaded_by: "User",
  last_updated_at: "Last Update",
};
const chartOfAccountsColumnLabels: Record<string, string> = {
  branch: "Branch Name",
  ledger_name: "Ledger name",
  hierarchy: "Hierarchy",
  pan: "PAN",
  gstin: "GSTIN",
  tan: "TAN",
  primary_group: "Primary Group",
  secondary_group: "Secondary Group",
  immediate_group: "Immediate Group",
  category: "Category",
  mapping_update: "Update",
  status: "status",
  data_source: "Source",
  uploaded_by: "User",
  last_updated_at: "Last Update",
};
const tdsLedgerMappingColumnLabels: Record<string, string> = {
  ledger_name: "Ledger name",
  hierarchy: "Hierarchy",
  primary_group: "Primary Group",
  secondary_group: "Secondary Group",
  immediate_group: "Immediate Group",
  category: "Category",
  branch: "Branch",
  ledger_mapping_category: "Ledger Mapping",
  treat_as_tds_payable: "TDS Payable",
  mapping_update: "Status",
  row_count: "Rows",
};
const tdsKeywordMappingColumnLabels: Record<string, string> = {
  ledger_name: "Ledger name",
  hierarchy: "Hierarchy",
  primary_group: "Primary Group",
  secondary_group: "Secondary Group",
  immediate_group: "Immediate Group",
  category: "Category",
  branch: "Branch",
  main_keyword: "Main Keyword",
  mapping_update: "Status",
  row_count: "Rows",
};
const ledgerVoucherMappingColumnLabels: Record<string, string> = {
  branch: "Branch",
  voucher_type: "Unique vch typ",
  tds_computation_status: "Status for TDS Computation",
  mapping_update: "Update",
  row_count: "Rows",
};

const COA_CATEGORY_OPTIONS: CoaCategory[] = ["Capital", "Liabilities", "Asset", "Income", "Expense"];
const LEDGER_MAPPING_CATEGORY_OPTIONS: Array<{ value: LedgerMappingCategory; label: string }> = [
  { value: "unmapped", label: "Unmapped" },
  { value: "other", label: "Other" },
  { value: "tds_payable", label: "TDS Payable" },
  { value: "tds_receivable", label: "TDS Recievable" },
  { value: "advance_tax", label: "Advance Tax" },
  { value: "gst_input", label: "GST Input" },
  { value: "gst_output", label: "GST Output" },
  { value: "gst_input_rcm", label: "GST Input-RCM" },
  { value: "gst_output_rcm", label: "GST Output-RCM" },
  { value: "cash_bank", label: "Cash & Bank" },
  { value: "debtors_goods", label: "Debtors-Goods" },
  { value: "debtors_services", label: "Debtors-Services" },
  { value: "debtors_fixed_asset", label: "Debtors-Fixed Asset" },
  { value: "creditors_goods", label: "Creditors-Goods" },
  { value: "creditors_expense", label: "Creditors-Expense" },
  { value: "creditors_fixed_asset", label: "Creditors-Fixed Asset" },
  { value: "salary_payable", label: "Salary Payable" },
  { value: "branch_control", label: "Branch Control" },
  { value: "purchase_goods", label: "Purchase-Goods" },
  { value: "plant_machinery", label: "Plant & Machinery" },
  { value: "equipment", label: "Equipment" },
  { value: "building", label: "Building" },
  { value: "furniture", label: "Furninture" },
  { value: "land", label: "Land" },
  { value: "motor_vehicle", label: "Motor Vehicle" },
  { value: "purchase_other_fixed_asset", label: "Other Fixed Asset" },
  { value: "sale_goods", label: "Sale-Goods" },
  { value: "scrap_sale", label: "Scrap Sale" },
  { value: "sale_other_fixed_asset", label: "Sale-Other Fixed Asset" },
  { value: "salary", label: "Salary" },
  { value: "expenses", label: "Expenses" },
  { value: "dividend", label: "Dividend" },
  { value: "investment", label: "Investment" },
  { value: "shareholders", label: "Shareholders" },
  { value: "salary_advance", label: "Salary Advance" },
  { value: "secured_loan", label: "Secured Loan" },
  { value: "unsecured_loan", label: "Unsecured Loan" },
];
const LEDGER_MAPPING_CATEGORY_LABELS: Record<LedgerMappingCategory, string> = LEDGER_MAPPING_CATEGORY_OPTIONS.reduce(
  (acc, option) => ({ ...acc, [option.value]: option.label }),
  {} as Record<LedgerMappingCategory, string>,
);
const COA_SAVE_SUMMARY_META: Record<CoaSaveSummaryCategory, { label: string; card: string; chip: string; row: string }> = {
  new: {
    label: "New",
    card: "border-emerald-200 bg-emerald-50 text-emerald-900",
    chip: "border-emerald-300 bg-emerald-50 text-emerald-800",
    row: "bg-emerald-50/40",
  },
  modified: {
    label: "Modified",
    card: "border-amber-200 bg-amber-50 text-amber-900",
    chip: "border-amber-300 bg-amber-50 text-amber-800",
    row: "bg-amber-50/40",
  },
  duplicate: {
    label: "Duplicate",
    card: "border-violet-200 bg-violet-50 text-violet-900",
    chip: "border-violet-300 bg-violet-50 text-violet-800",
    row: "bg-violet-50/40",
  },
  invalid: {
    label: "Invalid",
    card: "border-orange-200 bg-orange-50 text-orange-900",
    chip: "border-orange-300 bg-orange-50 text-orange-800",
    row: "bg-orange-50/40",
  },
};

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

function hasValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "number") return Number.isFinite(value);
  return String(value).trim().length > 0;
}

function normalizeTxRowShape(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...(row || {}) };
  Object.entries(txCanonicalToTemplate).forEach(([canonicalKey, templateKey]) => {
    const hasCanonicalKey = Object.prototype.hasOwnProperty.call(normalized, canonicalKey);
    const hasTemplateKey = Object.prototype.hasOwnProperty.call(normalized, templateKey);
    const canonicalValue = normalized[canonicalKey];
    const templateValue = normalized[templateKey];
    const resolved = hasValue(canonicalValue)
      ? canonicalValue
      : hasValue(templateValue)
        ? templateValue
        : hasCanonicalKey
          ? canonicalValue
          : templateValue;
    if (hasCanonicalKey || hasTemplateKey || resolved !== undefined) {
      normalized[canonicalKey] = resolved ?? "";
      normalized[templateKey] = resolved ?? "";
    }
  });
  if (!hasValue(normalized.amount)) normalized.amount = normalized.taxable_value ?? normalized["taxable value"] ?? 0;
  if (!hasValue(normalized.books_tds)) normalized.books_tds = normalized.tds_payable_amount ?? normalized["TDS Payable amount"] ?? 0;
  return normalized;
}

function syncTxAliasField(row: Record<string, unknown>, key: string, value: unknown): Record<string, unknown> {
  const next: Record<string, unknown> = { ...(row || {}), [key]: value };
  const canonicalKey = txTemplateToCanonical[key] || key;
  next[canonicalKey] = value;
  const templateKey = txCanonicalToTemplate[canonicalKey];
  if (templateKey) next[templateKey] = value;
  return next;
}

function toNumber(value: unknown): number {
  return parseNumeric(value);
}

function padDatePart(value: number): string {
  return String(value).padStart(2, "0");
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
}

function isValidYmdDate(year: number, month: number, day: number): boolean {
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return false;
  if (year < 1900 || year > 2200) return false;
  if (month < 1 || month > 12) return false;
  const maxDayByMonth = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDay = maxDayByMonth[month - 1] || 31;
  return day >= 1 && day <= maxDay;
}

function toIsoDateString(value: unknown): string {
  if (!hasValue(value)) return "";
  const text = String(value).trim();
  const ymd = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (ymd) {
    const year = Number(ymd[1]);
    const month = Number(ymd[2]);
    const day = Number(ymd[3]);
    return isValidYmdDate(year, month, day) ? `${ymd[1]}-${ymd[2]}-${ymd[3]}` : "";
  }
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(text);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    const year = Number(dmy[3]);
    if (!isValidYmdDate(year, month, day)) return "";
    return `${String(year).padStart(4, "0")}-${padDatePart(month)}-${padDatePart(day)}`;
  }
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return "";
  return `${parsed.getFullYear()}-${padDatePart(parsed.getMonth() + 1)}-${padDatePart(parsed.getDate())}`;
}

function toDdMmYyyyDateString(value: unknown): string {
  if (!hasValue(value)) return "";
  const iso = toIsoDateString(value);
  if (iso) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  }
  const text = String(value).trim();
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(text);
  if (dmy) return `${dmy[1]}/${dmy[2]}/${dmy[3]}`;
  return text;
}

function formatInrFixed2(value: unknown): string {
  const num = toNumber(value);
  return `Rs. ${num.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatDurationSeconds(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

function formatDurationClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function getApiErrorDetail(error: any): string {
  return String(error?.response?.data?.detail || error?.message || "").trim();
}

function resolveTimingTotalMs(source: any): number {
  const value = Number(source?.timings_ms?.total ?? source?.timings_ms?.request_total ?? 0);
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function formatTimingSuffix(source: any, label = "api"): string {
  const totalMs = resolveTimingTotalMs(source);
  if (!totalMs) return "";
  const cacheLabel = source?.timings_ms?.from_cache ? ", cache" : "";
  return ` (${label} ${totalMs} ms${cacheLabel})`;
}

function resolveRowsProcessedForSave(source: any): number {
  const value = Number(
    source?.timings_ms?.rows_received
    ?? source?.timings_ms?.rows_processed
    ?? (Number(source?.inserted || 0) + Number(source?.skipped || 0)),
  );
  return Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

function shouldSkipLedgerAutoReloadAfterSave(source: any): boolean {
  const rows = resolveRowsProcessedForSave(source);
  return rows > LEDGER_POST_SAVE_AUTO_RELOAD_MAX_ROWS;
}

function isMissingComplianceConfigurePermission(error: any): boolean {
  return getApiErrorDetail(error).toLowerCase().includes("missing permission 'compliance.configure'");
}

function getLedgerValue(
  row: Record<string, unknown>,
  key: LedgerTransactionColumnKey,
): unknown {
  if (key === "branch") return row?.branch ?? row?.Branch ?? row?.["Branch Name"] ?? row?.branch_name ?? row?.location ?? "";
  if (key === "edox_id") return row?.edox_id ?? row?.["EDOX ID"] ?? row?.["edox_id"] ?? "";
  if (key === "accounting_date") return row?.accounting_date ?? row?.["Accounting date"] ?? row?.date ?? "";
  if (key === "voucher_type") return row?.voucher_type ?? row?.["Voucher type"] ?? row?.["Voucher Type"] ?? row?.["vch type"] ?? row?.["Vch type"] ?? row?.["Vch Type"] ?? row?.vch_typ ?? row?.vchtype ?? "";
  if (key === "voucher_no") return row?.voucher_no ?? row?.["vch no"] ?? row?.["vch no."] ?? row?.["Vch no"] ?? row?.["Vch No"] ?? row?.["Vch No."] ?? row?.["Voucher No"] ?? row?.["Voucher no"] ?? row?.["Voucher Number"] ?? row?.vch_no ?? row?.vchno ?? "";
  if (key === "ref_type") return row?.ref_type ?? row?.["Ref Type"] ?? row?.["Ref type"] ?? row?.reference_type ?? "";
  if (key === "ref_data") return row?.ref_data ?? row?.["Ref Data"] ?? row?.["Ref data"] ?? row?.ref_date ?? row?.["Ref Date"] ?? row?.["Ref date"] ?? row?.reference_date ?? row?.["Reference Date"] ?? row?.["reference date"] ?? "";
  if (key === "ref_no") return row?.ref_no ?? row?.["Ref No"] ?? row?.["Ref no"] ?? row?.["ref no"] ?? "";
  if (key === "narration") return row?.narration ?? row?.["Narration"] ?? row?.description ?? row?.remarks ?? "";
  if (key === "books_ledger_name") return row?.books_ledger_name ?? row?.["Ledger name"] ?? row?.["Books Ledger Name"] ?? row?.ledger_name ?? "";
  if (key === "debit_amount") return row?.debit_amount ?? row?.["Debit Amount"] ?? row?.debit ?? 0;
  if (key === "credit_amount") return row?.credit_amount ?? row?.["Credit Amount"] ?? row?.credit ?? 0;
  if (key === "primary_group") return row?.primary_group ?? row?.["Primary Group"] ?? row?.["primary group"] ?? "";
  if (key === "category") return row?.category ?? row?.["Category"] ?? "";
  if (key === "ledger_mapping_category") return row?.ledger_mapping_category ?? row?.["Ledger Mapping"] ?? row?.["ledger mapping"] ?? "";
  if (key === "taxable_amount") return row?.taxable_amount ?? row?.["Taxable amount"] ?? row?.taxable_value ?? row?.["taxable value"] ?? row?.amount ?? "";
  if (key === "gst_ledger_name") return row?.gst_ledger_name ?? row?.["GST Ledger Name"] ?? "";
  if (key === "gst_ledger_mapping") return row?.gst_ledger_mapping ?? row?.["GST Ledger Mapping"] ?? "";
  if (key === "gst_amount") return row?.gst_amount ?? row?.["GST Amount"] ?? "";
  if (key === "gst_rcm") return row?.gst_rcm ?? row?.["RCM"] ?? "";
  if (key === "tds_payable_ledger_name") return row?.tds_payable_ledger_name ?? row?.["TDS Payable Ledger Name"] ?? "";
  if (key === "tds_payable_ledger_mapping") return row?.tds_payable_ledger_mapping ?? row?.["TDS Payable Ledger Mapping"] ?? "";
  if (key === "tds_deduction") return row?.tds_deduction ?? row?.["TDS Deduction"] ?? "";
  if (key === "party_ledger_name") return row?.party_ledger_name ?? row?.["Party Ledger Name"] ?? "";
  if (key === "party_ledger_mapping") return row?.party_ledger_mapping ?? row?.["Party Ledger Mapping"] ?? "";
  if (key === "party_amount") return row?.party_amount ?? row?.["Party Amount"] ?? "";
  if (key === "cash_bank_ledger_name") return row?.cash_bank_ledger_name ?? row?.["Cash & Bank Ledger Name"] ?? "";
  if (key === "cash_bank_amount") return row?.cash_bank_amount ?? row?.["Cash & Bank Amount"] ?? "";
  if (key === "tds_receivable_ledger_name") return row?.tds_receivable_ledger_name ?? row?.["TDS Receivable Ledger Name"] ?? "";
  if (key === "tds_receivable_ledger_mapping") return row?.tds_receivable_ledger_mapping ?? row?.["TDS Receivable Ledger Mapping"] ?? "";
  if (key === "tds_receivable") return row?.tds_receivable ?? row?.["TDS Receivable"] ?? row?.tds_receivable_amount ?? row?.["TDS Receivable amount"] ?? "";
  if (key === "other_amount") return row?.other_amount ?? row?.["Other Amount"] ?? "";
  if (key === "other_ledger_name") return row?.other_ledger_name ?? row?.["Other Ledger Name"] ?? "";
  if (key === "other_ledger_mapping") return row?.other_ledger_mapping ?? row?.["Other Ledger Mapping"] ?? "";
  if (key === "transaction_map") return row?.transaction_map ?? row?.["Transaction Map"] ?? row?.["transaction map"] ?? "";
  if (key === "transaction_effect") return row?.transaction_effect ?? row?.["Transaction Effect"] ?? row?.["transaction effect"] ?? "";
  if (key === "transaction_map_remarks") return row?.transaction_map_remarks ?? row?.["Transaction Map Remarks"] ?? row?.["remarks"] ?? "";
  return row?.[key] ?? "";
}

function isBlankVoucherNoValue(value: unknown): boolean {
  const text = String(value || "").trim();
  if (!text) return true;
  return /^blank(?:\s*#\s*\d+)?$/i.test(text);
}

function normalizeLedgerTransactionEffect(value: unknown): LedgerTransactionEffect | "" {
  const canonical = String(value || "").trim().toLowerCase().replace(/[_-]+/g, " ");
  if (!canonical) return "";
  if (canonical === "actual entry" || canonical === "actual") return "Actual Entry";
  if (canonical === "transfer entry" || canonical === "transfer" || canonical === "pass on entry" || canonical === "passon entry" || canonical === "passon") {
    return "Transfer Entry";
  }
  if (canonical === "contra entry" || canonical === "contra") return "Contra Entry";
  if (canonical === "reclassification entry" || canonical === "reclassification") return "Reclassification Entry";
  return "";
}

function normalizeLedgerEffectCategory(value: unknown): "asset" | "liability" | "income" | "expense" | "capital" | "" {
  const canonical = String(value || "").trim().toLowerCase();
  if (!canonical) return "";
  if (canonical.startsWith("asset")) return "asset";
  if (canonical.startsWith("liabilit") || canonical.startsWith("liability")) return "liability";
  if (canonical.startsWith("income")) return "income";
  if (canonical.startsWith("expense")) return "expense";
  if (canonical.startsWith("capital")) return "capital";
  return "";
}

function extractGstRateFromText(value: unknown): string {
  const text = String(value || "").trim();
  if (!text) return "";
  const percentMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (percentMatch?.[1]) return percentMatch[1];
  const atMatch = text.match(/(?:@|rate[:\s]*)(\d+(?:\.\d+)?)/i);
  if (atMatch?.[1]) return atMatch[1];
  return "";
}

function deriveLedgerMappingCategoryFromLedger(row: Record<string, unknown>): LedgerMappingCategory | "" {
  const explicit = normalizeLedgerMappingCategory(getLedgerValue(row, "ledger_mapping_category"));
  if (explicit === "unmapped") return "";
  if (explicit) return explicit;
  const text = [
    getLedgerValue(row, "books_ledger_name"),
    (row as any)?.ledger_name,
    getLedgerValue(row, "primary_group"),
    (row as any)?.secondary_group,
    (row as any)?.immediate_group,
    (row as any)?.hierarchy,
    getLedgerValue(row, "category"),
  ].map((value) => String(value || "").toLowerCase()).join(" ");
  if (!text.trim()) return "";
  if (/\b(advance\s*tax)\b/.test(text)) return "advance_tax";
  if (/\b(tds\s*receivable|tds\s*recievable|tds\s*recoverable)\b/.test(text)) return "tds_receivable";
  if (/\b(tds\s*payable|tds\s*liability|tds\s*deducted|tds\s*deduction)\b/.test(text) || /\btds\b/.test(text)) return "tds_payable";
  if (/\b(gst\s*input\s*rcm|input\s*gst\s*rcm|rcm\s*input|input\s*rcm)\b/.test(text)) return "gst_input_rcm";
  if (/\b(gst\s*output\s*rcm|output\s*gst\s*rcm|rcm\s*output|output\s*rcm)\b/.test(text)) return "gst_output_rcm";
  if (/\b(gst\s*input|input\s*gst|input\s*tax|itc)\b/.test(text)) return "gst_input";
  if (/\b(gst\s*output|output\s*gst|output\s*tax)\b/.test(text)) return "gst_output";
  if (/\b(cash[\s-]*in[\s-]*hand|petty\s*cash|bank\s*accounts?|current\s*accounts?|savings?\s*accounts?)\b/.test(text)) return "cash_bank";
  if (/\b(goods?.*debtors?|debtors?.*goods?|goods?.*receivable)\b/.test(text)) return "debtors_goods";
  if (/\b(debtors?.*fixed\s*assets?|fixed\s*assets?.*debtors?)\b/.test(text)) return "debtors_fixed_asset";
  if (/\b(debtors?|sundry\s*debtors?|trade\s*receivable|customer\s*receivable)\b/.test(text)) return "debtors_services";
  if (/\b(goods?.*creditors?|creditors?.*goods?|goods?.*payable|goods?.*supplier)\b/.test(text)) return "creditors_goods";
  if (/\b(creditors?.*fixed\s*assets?|fixed\s*assets?.*creditors?)\b/.test(text)) return "creditors_fixed_asset";
  if (/\b(creditors?|sundry\s*creditors?|trade\s*payable|vendor\s*payable|supplier)\b/.test(text)) return "creditors_expense";
  if (/\b(salary\s*payable|wages\s*payable|payroll\s*payable)\b/.test(text)) return "salary_payable";
  if (/\b(salary\s*advance|employee\s*advance)\b/.test(text)) return "salary_advance";
  if (/\b(salary|wages|payroll)\b/.test(text)) return "salary";
  if (/\b(branch\s*control|branch\s*ctrl|inter\s*branch|interbranch|division|divisions)\b/.test(text)) return "branch_control";
  if (/\b(purchase\s*other\s*fixed\s*assets?|other\s*fixed\s*assets?|purchase\s*fixed\s*assets?|fixed\s*assets?\s*purchase|fixed\s*assets?)\b/.test(text)) return "purchase_other_fixed_asset";
  if (/\b(plant\s*&?\s*machinery|plant\s*and\s*machinery)\b/.test(text)) return "plant_machinery";
  if (/\b(equipment|computer|laptop|printer)\b/.test(text)) return "equipment";
  if (/\b(building)\b/.test(text)) return "building";
  if (/\b(furniture|furninture|fixture)\b/.test(text)) return "furniture";
  if (/\b(land)\b/.test(text)) return "land";
  if (/\b(motor\s*vehicle|vehicle|car)\b/.test(text)) return "motor_vehicle";
  if (/\b(goods\s*purchase|purchase\s*goods|purchases?|purchase)\b/.test(text)) return "purchase_goods";
  if (/\b(sale\s*other\s*fixed\s*assets?|fixed\s*assets?\s*sale)\b/.test(text)) return "sale_other_fixed_asset";
  if (/\b(scrap\s*sale|sale\s*of\s*scrap)\b/.test(text)) return "scrap_sale";
  if (/\b(goods\s*sales|sales\s*goods|sale\s*goods|sales)\b/.test(text)) return "sale_goods";
  if (/\b(expense|expenses|charges|professional\s*fees|rent|commission)\b/.test(text)) return "expenses";
  if (/\b(dividend)\b/.test(text)) return "dividend";
  if (/\b(investment|investments|mutual\s*fund)\b/.test(text)) return "investment";
  if (/\b(shareholder|shareholders|share\s*capital)\b/.test(text)) return "shareholders";
  if (/\b(secured\s*loan|bank\s*loan|term\s*loan)\b/.test(text)) return "secured_loan";
  if (/\b(unsecured\s*loan|loan\s*from\s*director|loan\s*payable)\b/.test(text)) return "unsecured_loan";
  if (/\b(loan|loans)\b/.test(text)) return "unsecured_loan";
  return "other";
}

function normalizeLedgerPlaceholderText(value: unknown): string {
  const text = String(value ?? "").trim();
  if (!text) return "";
  if (/^-+$/.test(text)) return "";
  const canonical = canonicalText(text);
  if (!canonical) return "";
  if (canonical === "na" || canonical === "nill" || canonical === "nil" || canonical === "none" || canonical === "null") return "";
  return text;
}

function resolveLedgerDerivedClassification(
  row: Record<string, unknown>,
  ledgerMappingByLedgerName: Map<string, { primary_group: string; category: CoaCategory | ""; ledger_mapping_category: LedgerMappingCategory | ""; score: number }>,
  coaByLedgerName: Map<string, { primary_group: string; category: CoaCategory | ""; secondary_group: string; score: number }>,
  coaCategoryByPrimaryGroup: Map<string, CoaCategory>,
): { primary_group: string; category: CoaCategory | ""; ledger_mapping_category: LedgerMappingCategory | "" } {
  const normalized = normalizeLedgerRowShape(row || {});
  const ledgerName = normalizeLedgerPlaceholderText(getLedgerValue(normalized, "books_ledger_name"));
  const coaReference = ledgerName ? coaByLedgerName.get(canonicalText(ledgerName)) : undefined;
  const ledgerMapping = ledgerName ? ledgerMappingByLedgerName.get(canonicalText(ledgerName)) : undefined;
  const existingPrimaryGroup = normalizeLedgerPlaceholderText(getLedgerValue(normalized, "primary_group"));
  const existingCategory = normalizeCoaCategory(normalizeLedgerPlaceholderText(getLedgerValue(normalized, "category")));
  const existingLedgerCategory = normalizeLedgerMappingCategory(normalizeLedgerPlaceholderText(getLedgerValue(normalized, "ledger_mapping_category")));
  const resolvedLedgerCategory = normalizeLedgerMappingCategory(ledgerMapping?.ledger_mapping_category) || existingLedgerCategory || "";
  const resolvedPrimaryGroup = normalizeLedgerPlaceholderText(coaReference?.primary_group || ledgerMapping?.primary_group || existingPrimaryGroup || "");
  const primaryGroupCategory = resolvedPrimaryGroup ? (coaCategoryByPrimaryGroup.get(canonicalText(resolvedPrimaryGroup)) || "") : "";
  const resolvedCategory = primaryGroupCategory
    || normalizeCoaCategory(coaReference?.category)
    || normalizeCoaCategory(ledgerMapping?.category)
    || existingCategory
    || "";
  return {
    primary_group: resolvedPrimaryGroup,
    category: resolvedCategory,
    ledger_mapping_category: resolvedLedgerCategory,
  };
}

function ledgerTransactionMapPrefix(row: Record<string, unknown>): string {
  const resolvedCategory = deriveLedgerMappingCategoryFromLedger(row);
  if (resolvedCategory === "salary_payable") return "Salary_Payable";
  if (resolvedCategory === "tds_payable") return "Tds_Payable";
  if (resolvedCategory === "tds_receivable") return "Tds_Receivable";
  if (resolvedCategory === "gst_input") return "GstInput";
  if (resolvedCategory === "gst_output") return "GstOutput";
  if (resolvedCategory === "gst_input_rcm") return "GstInputRcm";
  if (resolvedCategory === "gst_output_rcm") return "GstOutputRcm";
  if (resolvedCategory === "cash_bank") return "Cash_Equivalent";
  const fallbackCategory = normalizeCoaCategory(getLedgerValue(row, "category"));
  if (fallbackCategory) {
    return fallbackCategory.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "Category";
  }
  if (resolvedCategory) {
    const mappedLabel = getLedgerMappingCategoryLabel(resolvedCategory);
    const mappedPrefix = mappedLabel.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "");
    if (mappedPrefix) return mappedPrefix;
  }
  return "Category";
}

function buildLedgerTransactionMapGroupKey(row: Record<string, unknown>, prefix: string): string {
  const ledgerName = String(getLedgerValue(row, "books_ledger_name") || "").toLowerCase();
  const rate = extractGstRateFromText(getLedgerValue(row, "books_ledger_name"));
  const isGstFamily = prefix === "GstInput" || prefix === "GstOutput" || prefix === "Gst";
  if (isGstFamily) {
    if (/\b(cgst|sgst|utgst)\b/.test(ledgerName)) return `GST-DUAL-RATE-${rate || "na"}`;
    if (/\bigst\b/.test(ledgerName)) return `GST-IGST-RATE-${rate || "na"}`;
    return `GST-OTHER-RATE-${rate || "na"}-${canonicalText(ledgerName)}`;
  }
  return `${prefix}-${canonicalText(ledgerName)}`;
}

function buildLedgerTransactionScopeLabel(row: Record<string, unknown>): string {
  const branch = String(getLedgerValue(row, "branch") ?? "").trim() || "-";
  const voucherType = String(getLedgerValue(row, "voucher_type") ?? "").trim() || "-";
  const voucherNo = String(getLedgerValue(row, "voucher_no") ?? "").trim() || "-";
  return `${branch} | ${voucherType} | ${voucherNo}`;
}

const LEDGER_TRANSACTION_LEDGER_BLOCK_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "advance_tax",
  "purchase_goods",
  "plant_machinery",
  "equipment",
  "building",
  "furniture",
  "land",
  "motor_vehicle",
  "purchase_other_fixed_asset",
  "sale_goods",
  "scrap_sale",
  "sale_other_fixed_asset",
  "salary",
  "expenses",
  "dividend",
  "investment",
]);
const LEDGER_TRANSACTION_GST_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "gst_input",
  "gst_output",
  "gst_input_rcm",
  "gst_output_rcm",
]);
const LEDGER_TRANSACTION_TDS_PAYABLE_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "tds_payable",
]);
const LEDGER_TRANSACTION_PARTY_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "debtors_goods",
  "debtors_services",
  "debtors_fixed_asset",
  "creditors_goods",
  "creditors_expense",
  "creditors_fixed_asset",
  "salary_payable",
  "branch_control",
  "shareholders",
  "salary_advance",
  "secured_loan",
  "unsecured_loan",
]);
const LEDGER_TRANSACTION_TDS_RECEIVABLE_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "tds_receivable",
]);
const LEDGER_TRANSACTION_CASH_BANK_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "cash_bank",
]);
const MERGE_ENTRY_EXPENSE_BOOKING_CATEGORY_SET = new Set<LedgerMappingCategory>([
  "purchase_goods",
  "plant_machinery",
  "equipment",
  "building",
  "furniture",
  "land",
  "motor_vehicle",
  "purchase_other_fixed_asset",
  "sale_goods",
  "scrap_sale",
  "sale_other_fixed_asset",
  "salary",
  "expenses",
  "dividend",
  "investment",
]);
const MERGE_ENTRY_TDS_WITHOUT_PARTY_COMMENT = "TDS deducted without party Account";
const MERGE_ENTRY_TDS_WITHOUT_EXPENSE_BOOKING_COMMENT = "TDS Deducted Without Expense Booking";

function isMergeEntryTdsDeductedWithoutPartyBucket(bucket: Map<LedgerMappingCategory, number>): boolean {
  let expenseBookingCount = 0;
  let partyLedgerCount = 0;
  bucket.forEach((rawCount, category) => {
    const count = Math.max(0, Number(rawCount || 0));
    if (!count) return;
    if (MERGE_ENTRY_EXPENSE_BOOKING_CATEGORY_SET.has(category)) expenseBookingCount += count;
    if (isLedgerTransactionPartyCategory(category)) partyLedgerCount += count;
  });
  const tdsPayableCount = Math.max(0, Number(bucket.get("tds_payable") || 0));
  const tdsReceivableCount = Math.max(0, Number(bucket.get("tds_receivable") || 0));
  return expenseBookingCount > 0 && (tdsPayableCount > 0 || tdsReceivableCount > 0) && partyLedgerCount === 0;
}

function isMergeEntryTdsDeductedWithoutExpenseBookingBucket(bucket: Map<LedgerMappingCategory, number>): boolean {
  let expenseBookingCount = 0;
  let partyLedgerCount = 0;
  bucket.forEach((rawCount, category) => {
    const count = Math.max(0, Number(rawCount || 0));
    if (!count) return;
    if (MERGE_ENTRY_EXPENSE_BOOKING_CATEGORY_SET.has(category)) expenseBookingCount += count;
    if (isLedgerTransactionPartyCategory(category)) partyLedgerCount += count;
  });
  const tdsPayableCount = Math.max(0, Number(bucket.get("tds_payable") || 0));
  return partyLedgerCount > 0 && tdsPayableCount > 0 && expenseBookingCount === 0;
}

function buildLedgerTransactionScopeKey(row: Record<string, unknown>): string {
  return [
    getLedgerValue(row, "branch"),
    getLedgerValue(row, "accounting_date"),
    getLedgerValue(row, "voucher_type"),
    getLedgerValue(row, "voucher_no"),
    getLedgerValue(row, "ref_type"),
    getLedgerValue(row, "ref_no"),
  ]
    .map((value) => canonicalText(value))
    .join("||");
}

function resolveLedgerTransactionRowAmount(row: Record<string, unknown>): number {
  const debit = Math.abs(toNumber(getLedgerValue(row, "debit_amount")));
  const credit = Math.abs(toNumber(getLedgerValue(row, "credit_amount")));
  if (debit > 0 && credit > 0) return Math.max(debit, credit);
  return Math.max(debit, credit, Math.abs(debit - credit));
}

function resolveLedgerTransactionSignedRowAmount(row: Record<string, unknown>): number {
  const debit = toNumber(getLedgerValue(row, "debit_amount"));
  const credit = toNumber(getLedgerValue(row, "credit_amount"));
  const net = debit - credit;
  return Math.abs(net) < 0.00001 ? 0 : Number(net.toFixed(2));
}

function resolveLedgerTransactionMappingLabel(row: Record<string, unknown>): string {
  const resolvedCategory = deriveLedgerMappingCategoryFromLedger(row);
  if (resolvedCategory) return getLedgerMappingCategoryLabel(resolvedCategory);
  const rawCategory = normalizeLedgerPlaceholderText(getLedgerValue(row, "ledger_mapping_category"));
  if (!rawCategory) return "";
  return getLedgerMappingCategoryLabel(rawCategory);
}

function joinLedgerTransactionLedgerNames(rows: Record<string, unknown>[]): string {
  const labels: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row) => {
    const ledgerName = normalizeLedgerPlaceholderText(getLedgerValue(row, "books_ledger_name"));
    if (!ledgerName) return;
    const key = canonicalText(ledgerName);
    if (!key || seen.has(key)) return;
    seen.add(key);
    labels.push(ledgerName);
  });
  return labels.join(", ");
}

function joinLedgerTransactionMappingLabels(rows: Record<string, unknown>[]): string {
  const labels: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row) => {
    const label = normalizeLedgerPlaceholderText(resolveLedgerTransactionMappingLabel(row));
    if (!label) return;
    const key = canonicalText(label);
    if (!key || seen.has(key)) return;
    seen.add(key);
    labels.push(label);
  });
  return labels.join(", ");
}

function sumLedgerTransactionAmounts(rows: Record<string, unknown>[]): number | "" {
  if (!rows.length) return "";
  const amount = rows.reduce((sum, row) => sum + resolveLedgerTransactionRowAmount(row), 0);
  return Math.abs(amount) < 0.00001 ? "" : Number(amount.toFixed(2));
}

function sumLedgerTransactionSignedAmounts(rows: Record<string, unknown>[]): number | "" {
  if (!rows.length) return "";
  const amount = rows.reduce((sum, row) => sum + resolveLedgerTransactionSignedRowAmount(row), 0);
  return Math.abs(amount) < 0.00001 ? "" : Number(amount.toFixed(2));
}

function isLedgerTransactionGstCategory(category: LedgerMappingCategory | ""): boolean {
  return Boolean(category && LEDGER_TRANSACTION_GST_CATEGORY_SET.has(category));
}

function isLedgerTransactionLedgerBlockCategory(category: LedgerMappingCategory | ""): boolean {
  return Boolean(category && LEDGER_TRANSACTION_LEDGER_BLOCK_CATEGORY_SET.has(category));
}

function isLedgerTransactionTdsPayableCategory(category: LedgerMappingCategory | ""): boolean {
  return Boolean(category && LEDGER_TRANSACTION_TDS_PAYABLE_CATEGORY_SET.has(category));
}

function isLedgerTransactionPartyCategory(category: LedgerMappingCategory | ""): boolean {
  return Boolean(category && LEDGER_TRANSACTION_PARTY_CATEGORY_SET.has(category));
}

function isLedgerTransactionCashBankCategory(category: LedgerMappingCategory | ""): boolean {
  return Boolean(category && LEDGER_TRANSACTION_CASH_BANK_CATEGORY_SET.has(category));
}

function isLedgerTransactionTdsReceivableCategory(category: LedgerMappingCategory | ""): boolean {
  return Boolean(category && LEDGER_TRANSACTION_TDS_RECEIVABLE_CATEGORY_SET.has(category));
}

function isLedgerTransactionReservedCategory(category: LedgerMappingCategory | ""): boolean {
  return isLedgerTransactionLedgerBlockCategory(category)
    || isLedgerTransactionGstCategory(category)
    || isLedgerTransactionTdsPayableCategory(category)
    || isLedgerTransactionPartyCategory(category)
    || isLedgerTransactionCashBankCategory(category)
    || isLedgerTransactionTdsReceivableCategory(category);
}

function withLedgerTransactionRelationColumns(rows: LedgerPreviewRow[]): LedgerPreviewRow[] {
  if (!rows.length) return [];
  const edoxIdByRowId = buildSplitEntryEdoxIdByRowId(rows as Record<string, unknown>[]);
  const firstLevelEdoxIdByRowId = new Map<string, string>();
  const firstLevelEdoxIdsByScope = new Map<string, Set<string>>();
  rows.forEach((row, index) => {
    const rowId = String((row as any)?.__row_id || `ledger-row-${index + 1}`).trim();
    if (!rowId) return;
    const scopeKey = buildLedgerTransactionScopeKey(row as Record<string, unknown>);
    const rowEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || (row as any)?.edox_id
      || "",
    );
    const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId)
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId);
    if (firstLevelEdoxId) {
      firstLevelEdoxIdByRowId.set(rowId, firstLevelEdoxId);
      if (scopeKey) {
        const bucket = firstLevelEdoxIdsByScope.get(scopeKey) || new Set<string>();
        bucket.add(firstLevelEdoxId);
        firstLevelEdoxIdsByScope.set(scopeKey, bucket);
      }
    }
  });

  // Fallback: if a scope has exactly one known first-level EDOX, assign it to sibling rows
  // that missed EDOX tagging so voucher-level aggregation remains intact.
  rows.forEach((row, index) => {
    const rowId = String((row as any)?.__row_id || `ledger-row-${index + 1}`).trim();
    if (!rowId || firstLevelEdoxIdByRowId.has(rowId)) return;
    const scopeKey = buildLedgerTransactionScopeKey(row as Record<string, unknown>);
    if (!scopeKey) return;
    const scopedIds = firstLevelEdoxIdsByScope.get(scopeKey);
    if (!scopedIds || scopedIds.size !== 1) return;
    const [resolvedId] = Array.from(scopedIds);
    if (resolvedId) firstLevelEdoxIdByRowId.set(rowId, resolvedId);
  });

  const groupedRows = new Map<
    string,
    Array<{ row: LedgerPreviewRow; rowId: string; category: LedgerMappingCategory | "" }>
  >();
  rows.forEach((row, index) => {
    const rowId = String((row as any)?.__row_id || `ledger-row-${index + 1}`).trim();
    const firstLevelEdoxId = firstLevelEdoxIdByRowId.get(rowId) || "";
    const scopeBase = buildLedgerTransactionScopeKey(row as Record<string, unknown>);
    const scopeKey = firstLevelEdoxId
      || `__ungrouped__${scopeBase}`;
    const category = deriveLedgerMappingCategoryFromLedger(row as Record<string, unknown>);
    const bucket = groupedRows.get(scopeKey) || [];
    bucket.push({ row, rowId, category });
    groupedRows.set(scopeKey, bucket);
  });

  const normalizeAmountDisplay = (value: number): number | "" =>
    Math.abs(value) < 0.00001 ? "" : Number(value.toFixed(2));

  const aggregatedRows: LedgerPreviewRow[] = [];
  let aggregateIndex = 0;
  groupedRows.forEach((bucket, groupKey) => {
    if (!bucket.length) return;
    const sortedBucket = [...bucket].sort((a, b) => compareLedgerTransactionRows(a.row as Record<string, unknown>, b.row as Record<string, unknown>));
    const primaryItem = sortedBucket[0];
    if (!primaryItem) return;
    const primaryRow = primaryItem.row as Record<string, unknown>;
    const primaryRowId = String(primaryItem.rowId || "").trim();
    const firstLevelEdoxId = groupKey.startsWith("__ungrouped__")
      ? (firstLevelEdoxIdByRowId.get(primaryRowId) || "")
      : groupKey;
    const sourceRowIds = sortedBucket
      .map((item) => String(item.rowId || "").trim())
      .filter(Boolean);
    const rowRecords = sortedBucket.map((item) => item.row as Record<string, unknown>);

    const ledgerRows = sortedBucket
      .filter((item) => isLedgerTransactionLedgerBlockCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);
    const gstRows = sortedBucket
      .filter((item) => isLedgerTransactionGstCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);
    const gstInputRows = sortedBucket
      .filter((item) => item.category === "gst_input")
      .map((item) => item.row as Record<string, unknown>);
    const gstOutputRows = sortedBucket
      .filter((item) => item.category === "gst_output")
      .map((item) => item.row as Record<string, unknown>);
    const gstInputRcmRows = sortedBucket
      .filter((item) => item.category === "gst_input_rcm")
      .map((item) => item.row as Record<string, unknown>);
    const gstOutputRcmRows = sortedBucket
      .filter((item) => item.category === "gst_output_rcm")
      .map((item) => item.row as Record<string, unknown>);
    const tdsPayableRows = sortedBucket
      .filter((item) => isLedgerTransactionTdsPayableCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);
    const partyRows = sortedBucket
      .filter((item) => isLedgerTransactionPartyCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);
    const cashBankRows = sortedBucket
      .filter((item) => isLedgerTransactionCashBankCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);
    const tdsReceivableRows = sortedBucket
      .filter((item) => isLedgerTransactionTdsReceivableCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);
    const otherRows = sortedBucket
      .filter((item) => !isLedgerTransactionReservedCategory(item.category))
      .map((item) => item.row as Record<string, unknown>);

    const taxableAmount = sumLedgerTransactionSignedAmounts(ledgerRows);
    const gstInputSigned = sumLedgerTransactionSignedAmounts(gstInputRows);
    const gstOutputSigned = sumLedgerTransactionSignedAmounts(gstOutputRows);
    const gstInputRcmSigned = sumLedgerTransactionSignedAmounts(gstInputRcmRows);
    const gstOutputRcmSigned = sumLedgerTransactionSignedAmounts(gstOutputRcmRows);
    const hasRcm = gstInputRcmRows.length > 0 || gstOutputRcmRows.length > 0;
    const resolvedGstAmount = hasRcm
      ? normalizeAmountDisplay(toNumber(gstInputRcmSigned) - toNumber(gstOutputRcmSigned))
      : normalizeAmountDisplay(toNumber(gstInputSigned) + toNumber(gstOutputSigned));
    const totalDebit = rowRecords.reduce((sum, row) => sum + Math.max(0, toNumber(getLedgerValue(row, "debit_amount"))), 0);
    const totalCredit = rowRecords.reduce((sum, row) => sum + Math.max(0, toNumber(getLedgerValue(row, "credit_amount"))), 0);

    const explicitTransactionMap = rowRecords
      .map((row) => String(getLedgerValue(row, "transaction_map") || "").trim())
      .find(Boolean) || "";
    const explicitTransactionEffect = rowRecords
      .map((row) => normalizeLedgerTransactionEffect(getLedgerValue(row, "transaction_effect")))
      .find(Boolean) || "";
    const explicitRemarks = rowRecords
      .map((row) => String(getLedgerValue(row, "transaction_map_remarks") || "").trim())
      .find(Boolean) || "";

    aggregateIndex += 1;
    const aggregateRowId = firstLevelEdoxId
      ? `ledger-transaction-${firstLevelEdoxId}`
      : `ledger-transaction-ungrouped-${aggregateIndex}`;
    aggregatedRows.push({
      ...(primaryItem.row || {}),
      __row_id: aggregateRowId,
      __transaction_source_row_ids: sourceRowIds,
      edox_id: firstLevelEdoxId,
      books_ledger_name: joinLedgerTransactionLedgerNames(ledgerRows),
      ledger_mapping_category: joinLedgerTransactionMappingLabels(ledgerRows),
      taxable_amount: taxableAmount,
      gst_ledger_name: joinLedgerTransactionLedgerNames(gstRows),
      gst_ledger_mapping: joinLedgerTransactionMappingLabels(gstRows),
      gst_amount: resolvedGstAmount,
      gst_rcm: hasRcm ? `Yes (${formatInrFixed2(gstInputRcmSigned)})` : (gstRows.length ? "No" : ""),
      tds_payable_ledger_name: joinLedgerTransactionLedgerNames(tdsPayableRows),
      tds_payable_ledger_mapping: joinLedgerTransactionMappingLabels(tdsPayableRows),
      tds_deduction: sumLedgerTransactionSignedAmounts(tdsPayableRows),
      party_ledger_name: joinLedgerTransactionLedgerNames(partyRows),
      party_ledger_mapping: joinLedgerTransactionMappingLabels(partyRows),
      party_amount: sumLedgerTransactionSignedAmounts(partyRows),
      cash_bank_ledger_name: joinLedgerTransactionLedgerNames(cashBankRows),
      cash_bank_amount: sumLedgerTransactionSignedAmounts(cashBankRows),
      tds_receivable_ledger_name: joinLedgerTransactionLedgerNames(tdsReceivableRows),
      tds_receivable_ledger_mapping: joinLedgerTransactionMappingLabels(tdsReceivableRows),
      tds_receivable: sumLedgerTransactionSignedAmounts(tdsReceivableRows),
      other_amount: sumLedgerTransactionSignedAmounts(otherRows),
      debit_amount: normalizeAmountDisplay(totalDebit),
      credit_amount: normalizeAmountDisplay(totalCredit),
      transaction_map: explicitTransactionMap,
      transaction_effect: explicitTransactionEffect,
      transaction_map_remarks: explicitRemarks,
    } as LedgerPreviewRow);
  });

  return aggregatedRows.sort((a, b) => compareLedgerTransactionRows(a as Record<string, unknown>, b as Record<string, unknown>));
}

function buildLedgerTransactionSaveSourceRows(
  sourceRows: LedgerPreviewRow[],
  transactionRows: LedgerPreviewRow[],
  ledgerMappingByLedgerName: Map<string, { primary_group: string; category: CoaCategory | ""; ledger_mapping_category: LedgerMappingCategory | ""; score: number }>,
  coaByLedgerName: Map<string, { primary_group: string; category: CoaCategory | ""; secondary_group: string; score: number }>,
  coaCategoryByPrimaryGroup: Map<string, CoaCategory>,
): LedgerPreviewRow[] {
  const baseRows = (sourceRows || []).filter((row) => !Boolean((row as any)?.__row_deleted));
  if (!baseRows.length) return [];

  const aggregateBySourceRowId = new Map<string, LedgerPreviewRow>();
  const includedSourceRowIds = new Set<string>();
  (transactionRows || []).forEach((row) => {
    const sourceRowIds = Array.isArray((row as any)?.__transaction_source_row_ids)
      ? ((row as any).__transaction_source_row_ids as unknown[])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
      : [String((row as any)?.__row_id || "").trim()].filter(Boolean);
    sourceRowIds.forEach((rowId) => {
      if (!rowId) return;
      includedSourceRowIds.add(rowId);
      if (!aggregateBySourceRowId.has(rowId)) {
        aggregateBySourceRowId.set(rowId, row as LedgerPreviewRow);
      }
    });
  });
  const restrictToIncludedRows = includedSourceRowIds.size > 0;

  return baseRows
    .filter((row) => {
      if (!restrictToIncludedRows) return true;
      const rowId = String((row as any)?.__row_id || "").trim();
      return Boolean(rowId && includedSourceRowIds.has(rowId));
    })
    .map((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      const aggregateRow = rowId ? aggregateBySourceRowId.get(rowId) : undefined;
      const resolved = resolveLedgerDerivedClassification(
        row as Record<string, unknown>,
        ledgerMappingByLedgerName,
        coaByLedgerName,
        coaCategoryByPrimaryGroup,
      );
      const nextRow = { ...row } as LedgerPreviewRow;
      if (resolved.primary_group) (nextRow as any).primary_group = resolved.primary_group;
      if (resolved.category) (nextRow as any).category = resolved.category;
      if (resolved.ledger_mapping_category) (nextRow as any).ledger_mapping_category = resolved.ledger_mapping_category;

      if (aggregateRow) {
        const partyLedgerName = normalizeLedgerPlaceholderText(
          getLedgerValue(aggregateRow as Record<string, unknown>, "party_ledger_name"),
        );
        const taxableAmount = getLedgerValue(aggregateRow as Record<string, unknown>, "taxable_amount");
        const gstAmount = getLedgerValue(aggregateRow as Record<string, unknown>, "gst_amount");
        if (partyLedgerName) {
          (nextRow as any).party_ledger_name = partyLedgerName;
          if (!normalizeLedgerPlaceholderText((nextRow as any)?.party_name)) {
            (nextRow as any).party_name = partyLedgerName;
          }
        }
        if (String(taxableAmount ?? "").trim() !== "") (nextRow as any).taxable_amount = taxableAmount;
        if (String(gstAmount ?? "").trim() !== "") (nextRow as any).gst_amount = gstAmount;
      }
      return nextRow;
    });
}

function buildLedgerTransactionSuggestedMapByRowId(rows: Record<string, unknown>[]): Map<string, string> {
  const sortedRows = [...(rows || [])].sort((a, b) => compareLedgerTransactionRows(a, b));
  const scopePrefixGroupOrder = new Map<string, string[]>();
  const rowGroupKeyByRowId = new Map<string, string>();
  const rowScopePrefixKeyByRowId = new Map<string, string>();
  const rowPrefixByRowId = new Map<string, string>();

  sortedRows.forEach((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    const prefix = ledgerTransactionMapPrefix(row);
    const scopeLabel = buildLedgerTransactionScopeLabel(row);
    const scopePrefixKey = `${scopeLabel}||${prefix}`;
    const groupKey = buildLedgerTransactionMapGroupKey(row, prefix);
    const existingOrder = scopePrefixGroupOrder.get(scopePrefixKey) || [];
    if (!existingOrder.includes(groupKey)) {
      existingOrder.push(groupKey);
      scopePrefixGroupOrder.set(scopePrefixKey, existingOrder);
    }
    rowGroupKeyByRowId.set(rowId, groupKey);
    rowScopePrefixKeyByRowId.set(rowId, scopePrefixKey);
    rowPrefixByRowId.set(rowId, prefix);
  });

  const suggestedByRowId = new Map<string, string>();
  sortedRows.forEach((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    const prefix = rowPrefixByRowId.get(rowId) || ledgerTransactionMapPrefix(row);
    const scopePrefixKey = rowScopePrefixKeyByRowId.get(rowId) || `${buildLedgerTransactionScopeLabel(row)}||${prefix}`;
    const groupOrder = scopePrefixGroupOrder.get(scopePrefixKey) || [];
    const groupKey = rowGroupKeyByRowId.get(rowId) || "";
    const groupIndex = Math.max(0, groupOrder.indexOf(groupKey));
    suggestedByRowId.set(rowId, `${prefix}_${groupIndex + 1}`);
  });
  return suggestedByRowId;
}

function resolveLedgerTransactionFilterValue(
  row: Record<string, unknown>,
  col: string,
  normalizeFilterValue: (value: unknown) => string,
  suggestedMapByRowId?: Map<string, string>,
): string {
  const rowId = String((row as any)?.__row_id || "").trim();
  const explicitMap = normalizeFilterValue(getLedgerValue(row, "transaction_map"));
  const resolvedMap = explicitMap || normalizeFilterValue(suggestedMapByRowId?.get(rowId) || "");
  if (col === "transaction_map") return resolvedMap;
  if (col === "transaction_effect") {
    return normalizeFilterValue(normalizeLedgerTransactionEffect(getLedgerValue(row, "transaction_effect")));
  }
  if (col === "transaction_map_remarks") {
    const explicitRemarks = normalizeFilterValue(getLedgerValue(row, "transaction_map_remarks"));
    if (explicitRemarks) return explicitRemarks;
    if (!resolvedMap) return "";
    return normalizeFilterValue(`Mapped ${resolvedMap} for ${buildLedgerTransactionScopeLabel(row)}`);
  }
  if (ledgerTransactionColumnKeySet.has(col as LedgerTransactionColumnKey)) {
    return normalizeFilterValue(getLedgerValue(row, col as LedgerTransactionColumnKey));
  }
  return normalizeFilterValue((row as any)?.[col]);
}

function extractSplitEntryFirstLevelEdoxId(edoxId: string): string {
  const text = String(edoxId || "").trim().toUpperCase();
  const match = /^EDOX#(\d+)(?:\..*)?$/.exec(text);
  return match ? `EDOX#${match[1]}` : "";
}

function extractMergeEntryFirstLevelEdoxId(edoxId: string): string {
  const text = String(edoxId || "").trim().toUpperCase();
  const match = /^M[_-]?EDOX#(\d+)(?:\..*)?$/.exec(text);
  return match ? `M_EDOX#${match[1]}` : "";
}

function extractMergeEntryFirstLevelSerialFromEdoxId(edoxId: string): number {
  const text = String(edoxId || "").trim().toUpperCase();
  const match = /^M[_-]?EDOX#(\d+)(?:\..*)?$/.exec(text);
  if (!match) return 0;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

function resolveSplitEntryTransactionEffectFromVoucherCounts(
  categoryCounts: Map<LedgerMappingCategory, number>,
): LedgerTransactionEffect {
  const nonZeroCategoryCounts = Array.from(categoryCounts.entries())
    .map(([category, count]) => [category, Math.max(0, Number(count || 0))] as const)
    .filter(([, count]) => count > 0);

  if (nonZeroCategoryCounts.length === 1) {
    const [singleCategory, singleCount] = nonZeroCategoryCounts[0];
    if (singleCategory === "cash_bank" && singleCount === 1) {
      return "Contra Entry";
    }
    return "Transfer Entry";
  }

  return "Actual Entry";
}

function buildSplitEntryTransactionEffectByRowId(rows: LedgerPreviewRow[]): Map<string, LedgerTransactionEffect> {
  const byRowId = new Map<string, LedgerTransactionEffect>();
  const sourceRows = (rows || []) as LedgerPreviewRow[];
  if (!sourceRows.length) return byRowId;

  const rowEdoxIdByRowId = buildSplitEntryEdoxIdByRowId(sourceRows as Record<string, unknown>[]);
  const splitParentRowIds = new Set<string>();
  sourceRows.forEach((row) => {
    if (Boolean((row as any)?.__row_deleted)) return;
    const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    if (parentRowId) splitParentRowIds.add(parentRowId);
  });

  const firstLevelByRowId = new Map<string, string>();
  const categoryCountsByFirstLevel = new Map<string, Map<LedgerMappingCategory, number>>();

  sourceRows.forEach((row, index) => {
    const rowId = String((row as any)?.__row_id || `split-effect-${index + 1}`).trim();
    if (!rowId) return;
    const rowEdoxId = String(rowEdoxIdByRowId.get(rowId) || "").trim();
    const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId) || extractMergeEntryFirstLevelEdoxId(rowEdoxId);
    if (!firstLevelEdoxId) return;
    firstLevelByRowId.set(rowId, firstLevelEdoxId);

    if (Boolean((row as any)?.__row_deleted)) return;
    const splitRowRole = String((row as any)?.split_row_role || "").trim().toLowerCase();
    if (splitParentRowIds.has(rowId) || splitRowRole === "parent_with_splits") return;

    const rawLedgerMapping = getLedgerValue(row as Record<string, unknown>, "ledger_mapping_category");
    const normalizedLedgerMapping = (normalizeLedgerMappingCategory(rawLedgerMapping) || "unmapped") as LedgerMappingCategory;
    const categoryCountBucket = categoryCountsByFirstLevel.get(firstLevelEdoxId) || new Map<LedgerMappingCategory, number>();
    categoryCountBucket.set(normalizedLedgerMapping, (categoryCountBucket.get(normalizedLedgerMapping) || 0) + 1);
    categoryCountsByFirstLevel.set(firstLevelEdoxId, categoryCountBucket);
  });

  firstLevelByRowId.forEach((firstLevelEdoxId, rowId) => {
    const categoryCounts = categoryCountsByFirstLevel.get(firstLevelEdoxId) || new Map<LedgerMappingCategory, number>();
    byRowId.set(rowId, resolveSplitEntryTransactionEffectFromVoucherCounts(categoryCounts));
  });

  return byRowId;
}

function normalizeSplitEntryEdoxId(value: unknown): string {
  const text = String(value ?? "").trim().toUpperCase();
  if (!text) return "";
  const splitMatch = /^EDOX#(\d+(?:\.\d+)*)$/.exec(text);
  if (splitMatch) return `EDOX#${splitMatch[1]}`;
  const mergeMatch = /^M[_-]?EDOX#(\d+(?:\.\d+)*)$/.exec(text);
  if (mergeMatch) return `M_EDOX#${mergeMatch[1]}`;
  return "";
}

function splitEntryEdoxIdSegments(edoxId: string): number[] {
  const normalized = normalizeSplitEntryEdoxId(edoxId);
  if (!normalized) return [];
  const segmentsText = normalized.replace(/^EDOX#/, "").split(".");
  const segments = segmentsText.map((part) => Number(part));
  if (segments.some((part) => !Number.isFinite(part) || part <= 0)) return [];
  return segments;
}

function splitEntryParentEdoxId(edoxId: string): string {
  const segments = splitEntryEdoxIdSegments(edoxId);
  if (segments.length <= 2) return "";
  return `EDOX#${segments.slice(0, -1).join(".")}`;
}

function splitEntryChildIndexFromEdoxId(edoxId: string): number {
  const segments = splitEntryEdoxIdSegments(edoxId);
  if (segments.length <= 2) return 0;
  const last = segments[segments.length - 1] || 0;
  return Number.isFinite(last) && last > 0 ? Math.floor(last) : 0;
}

function splitEntryPersistedEdoxIdFromRow(row: Record<string, unknown>): string {
  return normalizeSplitEntryEdoxId(
    (row as any)?.edox_id
    ?? (row as any)?.["edox_id"]
    ?? (row as any)?.["EDOX ID"]
    ?? (row as any)?.["edox ID"]
    ?? "",
  );
}

function getSplitEntryToneForLevel(firstLevelEdoxId: string): SplitEntryToneClasses {
  const normalized = String(firstLevelEdoxId || "").trim().toUpperCase();
  const match = /^EDOX#(\d+)$/.exec(normalized);
  if (match) {
    const serial = Number(match[1]);
    if (Number.isFinite(serial) && serial > 0) {
      return SPLIT_ENTRY_TONE_CLASSES[(serial - 1) % SPLIT_ENTRY_TONE_CLASSES.length];
    }
  }
  let hash = 0;
  for (let i = 0; i < normalized.length; i += 1) hash = ((hash << 5) - hash) + normalized.charCodeAt(i);
  return SPLIT_ENTRY_TONE_CLASSES[Math.abs(hash) % SPLIT_ENTRY_TONE_CLASSES.length];
}

function buildSplitEntryEdoxIdByRowId(rows: Record<string, unknown>[]): Map<string, string> {
  const generatedMap = new Map<string, string>();
  const groupNumberByUniqueKey = new Map<string, number>();
  const baseRowCountByGroup = new Map<number, number>();
  const baseEdoxIdByRowId = new Map<string, string>();
  const childRowsByParent = new Map<string, Array<{ rowId: string; childIndex: number; order: number }>>();
  const parentRowIdByChildRowId = new Map<string, string>();
  const persistedEdoxByRowId = new Map<string, string>();
  let nextGroupNumber = 1;
  (rows || []).forEach((row, index) => {
    const rowId = String((row as any)?.__row_id || `split-entry-${index + 1}`);
    const persistedEdoxId = splitEntryPersistedEdoxIdFromRow(row);
    if (persistedEdoxId) persistedEdoxByRowId.set(rowId, persistedEdoxId);
    const splitParentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    if (splitParentRowId) {
      const rawChildIndex = Number((row as any)?.__split_child_index);
      const childIndex = Number.isFinite(rawChildIndex) && rawChildIndex > 0 ? rawChildIndex : 0;
      const bucket = childRowsByParent.get(splitParentRowId) || [];
      bucket.push({ rowId, childIndex, order: index });
      childRowsByParent.set(splitParentRowId, bucket);
      parentRowIdByChildRowId.set(rowId, splitParentRowId);
      return;
    }
    const uniqueKey = [
      String(getLedgerValue(row, "branch") || "").trim().toLowerCase(),
      String(getLedgerValue(row, "accounting_date") || "").trim().toLowerCase(),
      String(getLedgerValue(row, "voucher_type") || "").trim().toLowerCase(),
      String(getLedgerValue(row, "voucher_no") || "").trim().toLowerCase(),
    ].join("|");
    let groupNumber = groupNumberByUniqueKey.get(uniqueKey);
    if (!groupNumber) {
      groupNumber = nextGroupNumber;
      nextGroupNumber += 1;
      groupNumberByUniqueKey.set(uniqueKey, groupNumber);
    }
    const nextBaseRowCount = (baseRowCountByGroup.get(groupNumber) || 0) + 1;
    baseRowCountByGroup.set(groupNumber, nextBaseRowCount);
    const persistedSegments = splitEntryEdoxIdSegments(persistedEdoxId);
    const canUsePersistedAsBaseEdox = Boolean(
      persistedEdoxId
      && !extractMergeEntryFirstLevelEdoxId(persistedEdoxId)
      && persistedSegments.length >= 2,
    );
    const baseEdoxId = canUsePersistedAsBaseEdox ? persistedEdoxId : `EDOX#${groupNumber}.${nextBaseRowCount}`;
    baseEdoxIdByRowId.set(rowId, baseEdoxId);
    generatedMap.set(rowId, baseEdoxId);
  });
  childRowsByParent.forEach((children, parentRowId) => {
    const baseEdoxId = baseEdoxIdByRowId.get(parentRowId) || "";
    if (!baseEdoxId) return;
    const sortedChildren = [...children].sort((a, b) => {
      if (a.childIndex > 0 && b.childIndex > 0 && a.childIndex !== b.childIndex) {
        return a.childIndex - b.childIndex;
      }
      return a.order - b.order;
    });
    sortedChildren.forEach((child, index) => {
      generatedMap.set(child.rowId, `${baseEdoxId}.${index + 1}`);
    });
  });
  if (!persistedEdoxByRowId.size) return generatedMap;
  const map = new Map(generatedMap);
  persistedEdoxByRowId.forEach((edoxId, rowId) => {
    const parentRowId = String(parentRowIdByChildRowId.get(rowId) || "").trim();
    if (parentRowId) {
      const resolvedParentEdoxId = normalizeSplitEntryEdoxId(
        persistedEdoxByRowId.get(parentRowId)
        || generatedMap.get(parentRowId)
        || baseEdoxIdByRowId.get(parentRowId)
        || "",
      );
      const persistedParentEdoxId = splitEntryParentEdoxId(edoxId);
      const persistedChildIndex = splitEntryChildIndexFromEdoxId(edoxId);
      const isValidPersistedChildEdox = Boolean(
        resolvedParentEdoxId
        && persistedChildIndex > 0
        && persistedParentEdoxId === resolvedParentEdoxId,
      );
      if (!isValidPersistedChildEdox) return;
    }
    map.set(rowId, edoxId);
  });
  return map;
}

function splitEntryRecordKeyToken(value: unknown): string {
  return String(value ?? "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[^a-z0-9|/_:#.-]+/gi, "")
    .slice(0, 84);
}

function splitEntryRecordKeyHash(value: string): string {
  const text = String(value || "");
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = ((hash << 5) + hash) + text.charCodeAt(i);
  }
  return Math.abs(hash >>> 0).toString(36);
}

function buildSplitEntryChildRecordKey(parentRow: LedgerPreviewRow, childIndex: number): string {
  const parentRowId = String(parentRow.__row_id || "").trim() || "parent";
  const parentRecordKey = splitEntryRecordKeyToken((parentRow as any)?.record_key || "");
  const voucherNo = splitEntryRecordKeyToken(getLedgerValue(parentRow, "voucher_no") || "");
  const seed = parentRecordKey || voucherNo || splitEntryRecordKeyToken(parentRowId) || "parent";
  const safeChildIndex = Number.isFinite(childIndex) && childIndex > 0 ? Math.floor(childIndex) : 1;
  const hash = splitEntryRecordKeyHash(`${parentRowId}|${seed}`);
  return `SPLIT-${hash}-${safeChildIndex}-${seed}`.slice(0, 128);
}

function ensureSplitEntryChildRecordKeys(rows: LedgerPreviewRow[]): LedgerPreviewRow[] {
  const sourceRows = (rows || []) as LedgerPreviewRow[];
  if (!sourceRows.length) return [];
  const parentByRowId = new Map<string, LedgerPreviewRow>();
  sourceRows.forEach((row) => {
    const rowId = String(row.__row_id || "").trim();
    if (!rowId) return;
    const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    if (!parentRowId) parentByRowId.set(rowId, row);
  });
  const usedKeys = new Set<string>();
  return sourceRows.map((row, index) => {
    const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    const rowRecordKey = String((row as any)?.record_key || "").trim();
    const rowRecordKeyLower = rowRecordKey.toLowerCase();
    if (!parentRowId) {
      if (rowRecordKeyLower) usedKeys.add(rowRecordKeyLower);
      return row;
    }
    const parentRow = parentByRowId.get(parentRowId);
    const parentRecordKeyLower = String((parentRow as any)?.record_key || "").trim().toLowerCase();
    const safeChildIndex = Number((row as any)?.__split_child_index || index + 1);
    const shouldRekey = !rowRecordKeyLower || rowRecordKeyLower === parentRecordKeyLower || usedKeys.has(rowRecordKeyLower);
    if (!shouldRekey) {
      usedKeys.add(rowRecordKeyLower);
      return row;
    }
    const keySeedRow = parentRow || row;
    let nextKey = buildSplitEntryChildRecordKey(keySeedRow, safeChildIndex);
    let suffix = 1;
    while (usedKeys.has(nextKey.toLowerCase())) {
      nextKey = `${buildSplitEntryChildRecordKey(keySeedRow, safeChildIndex).slice(0, 120)}-${suffix}`.slice(0, 128);
      suffix += 1;
    }
    usedKeys.add(nextKey.toLowerCase());
    return {
      ...row,
      record_key: nextKey,
    } as LedgerPreviewRow;
  });
}

function createSplitEntryChildRows(parentRow: LedgerPreviewRow, existingChildCount: number, rowsToCreate: number): LedgerPreviewRow[] {
  const parentRowId = String(parentRow.__row_id || "").trim();
  if (!parentRowId || rowsToCreate <= 0) return [];
  const parentBranch = String(getLedgerValue(parentRow, "branch") || "").trim();
  const parentPayload = stripLedgerUiRow(parentRow as Record<string, unknown>);
  // Child rows must receive fresh split EDOX IDs from split mapping logic.
  delete (parentPayload as any).edox_id;
  delete (parentPayload as any).split_parent_edox_id;
  delete (parentPayload as any).split_child_index;
  delete (parentPayload as any).split_parent_record_key;
  delete (parentPayload as any).split_first_level_edox_id;
  delete (parentPayload as any).split_row_role;
  const lastUpdatedAt = new Date().toISOString();
  return Array.from({ length: rowsToCreate }, (_, i) => {
    const childIndex = existingChildCount + i + 1;
    const payload = normalizeLedgerRowShape({
      ...parentPayload,
      books_ledger_name: "",
      debit_amount: "",
      credit_amount: "",
      narration: "",
    });
    if (parentBranch) {
      (payload as any).branch = parentBranch;
      (payload as any).Branch = parentBranch;
      (payload as any)["Branch Name"] = parentBranch;
      (payload as any).branch_name = parentBranch;
    }
    (payload as any).record_key = buildSplitEntryChildRecordKey(parentRow, childIndex);
    return {
      ...payload,
      __row_id: createSplitEntryChildRowId(parentRowId, childIndex),
      __row_deleted: false,
      __split_parent_row_id: parentRowId,
      __split_child_index: childIndex,
      data_source: String((parentRow as any)?.data_source || ""),
      uploaded_by: String((parentRow as any)?.uploaded_by || ""),
      last_updated_at: lastUpdatedAt,
    } as LedgerPreviewRow;
  });
}

function buildEffectiveSplitEntryRowsForSave(
  rows: LedgerPreviewRow[],
  options?: { includeReplacedParentDeletes?: boolean },
): LedgerPreviewRow[] {
  const includeReplacedParentDeletes = options?.includeReplacedParentDeletes ?? true;
  const sourceRows = ensureSplitEntryChildRecordKeys((rows || []) as LedgerPreviewRow[]);
  const activeSplitParents = new Set(
    sourceRows
      .filter((row) => !Boolean((row as any)?.__row_deleted))
      .map((row) => String((row as any)?.__split_parent_row_id || "").trim())
      .filter(Boolean),
  );
  if (!activeSplitParents.size) return [...sourceRows];
  return sourceRows.flatMap((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    if (parentRowId) return [row];
    if (!activeSplitParents.has(rowId)) return [row];
    if (!includeReplacedParentDeletes) {
      // Split-entry save mode preserves both the original parent row and
      // newly split child rows so reload continues to show both sets.
      return [row];
    }
    const recordKey = String((row as any)?.record_key || "").trim();
    if (!recordKey) return [];
    return [{ ...row, __row_deleted: true } as LedgerPreviewRow];
  });
}

function buildMergeEntryRowsFromSplit(rows: LedgerPreviewRow[]): LedgerPreviewRow[] {
  const sourceRows = ((rows || []) as LedgerPreviewRow[]).filter((row) => !Boolean((row as any)?.__row_deleted));
  if (!sourceRows.length) return [];
  const isMergedRowInMergeView = (row: LedgerPreviewRow): boolean => {
    const rowEdoxId = normalizeSplitEntryEdoxId(
      splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || (row as any)?.edox_id
      || "",
    );
    return Boolean(
      (row as any)?.__merged_entry
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId),
    );
  };
  const activeSplitParentRowIds = new Set(
    sourceRows
      .filter((row) => !Boolean((row as any)?.__row_deleted) && !isMergedRowInMergeView(row))
      .map((row) => String((row as any)?.__split_parent_row_id || "").trim())
      .filter(Boolean),
  );
  const preparedRows = sourceRows
    .filter((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      return !activeSplitParentRowIds.has(rowId);
    })
    .map((row) => {
      const next = { ...row } as LedgerPreviewRow;
      if (String((next as any)?.__split_parent_row_id || "").trim()) {
        (next as any).__split_merge_marker = true;
        delete (next as any).__split_parent_row_id;
        delete (next as any).__split_child_index;
      }
      return next;
    });
  if (!preparedRows.length) return [];

  const edoxIdByRowId = buildSplitEntryEdoxIdByRowId(preparedRows as Record<string, unknown>[]);
  const rowIdBySplitEdoxId = new Map<string, string>();
  preparedRows.forEach((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    const rowEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || "",
    );
    if (!rowEdoxId || rowIdBySplitEdoxId.has(rowEdoxId)) return;
    rowIdBySplitEdoxId.set(rowEdoxId, rowId);
  });

  const mergedSourceEdoxIds = new Set<string>();
  preparedRows.forEach((row) => {
    const rowEdoxId = normalizeSplitEntryEdoxId(
      splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || (row as any)?.edox_id
      || "",
    );
    const isMergedRow = Boolean(
      (row as any)?.__merged_entry
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId),
    );
    if (!isMergedRow) return;
    const sourceEdoxId = normalizeSplitEntryEdoxId((row as any)?.split_source_edox_id || "");
    if (!sourceEdoxId || extractMergeEntryFirstLevelEdoxId(sourceEdoxId)) return;
    mergedSourceEdoxIds.add(sourceEdoxId);
  });

  const normalizedRows = preparedRows.map((row) => {
    const next = { ...(row as any) } as LedgerPreviewRow;
    const rowId = String((next as any)?.__row_id || "").trim();
    const rowEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(next as Record<string, unknown>)
      || "",
    );
    const isMergedRow = Boolean(
      (next as any)?.__merged_entry
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId),
    );
    if (isMergedRow) {
      (next as any).__merged_entry = true;
      const sourceEdoxId = normalizeSplitEntryEdoxId((next as any)?.split_source_edox_id || "");
      if (sourceEdoxId) {
        (next as any).split_source_edox_id = sourceEdoxId;
        const resolvedSourceRowId = rowIdBySplitEdoxId.get(sourceEdoxId) || "";
        if (resolvedSourceRowId) (next as any).__merge_source_row_id = resolvedSourceRowId;
      }
      return next;
    }
    const persistedLocked = Boolean((next as any)?.__merged_source_locked);
    const shouldLockFromMerged = Boolean(rowEdoxId && mergedSourceEdoxIds.has(rowEdoxId));
    if (persistedLocked || shouldLockFromMerged) {
      (next as any).__merged_source_locked = true;
    }
    return next;
  });

  const realSourceEdoxIds = new Set<string>();
  normalizedRows.forEach((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const rowEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || "",
    );
    if (!rowEdoxId) return;
    const isMergedRow = Boolean(
      (row as any)?.__merged_entry
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId),
    );
    if (!isMergedRow) realSourceEdoxIds.add(rowEdoxId);
  });

  const rebuiltSourceRows: LedgerPreviewRow[] = [];
  const rebuiltSourceRowIdByEdoxId = new Map<string, string>();
  normalizedRows.forEach((row, index) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const rowEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || "",
    );
    const isMergedRow = Boolean(
      (row as any)?.__merged_entry
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId),
    );
    if (!isMergedRow) return;
    const sourceEdoxId = normalizeSplitEntryEdoxId((row as any)?.split_source_edox_id || "");
    if (!sourceEdoxId || extractMergeEntryFirstLevelEdoxId(sourceEdoxId)) return;
    if (realSourceEdoxIds.has(sourceEdoxId) || rebuiltSourceRowIdByEdoxId.has(sourceEdoxId)) return;
    const rebuiltRowId = `merge-source-rebuilt-${sourceEdoxId}-${index + 1}`;
    const rebuiltRecordKey = `MERGE-SOURCE-${splitEntryRecordKeyHash(`REBUILT|${sourceEdoxId}|${String((row as any)?.record_key || "")}`)}-${splitEntryRecordKeyToken(sourceEdoxId) || (index + 1)}`.slice(0, 128);
    const rebuilt = { ...(row as any) } as LedgerPreviewRow;
    rebuilt.__row_id = rebuiltRowId;
    (rebuilt as any).edox_id = sourceEdoxId;
    (rebuilt as any).record_key = rebuiltRecordKey;
    (rebuilt as any).__merged_source_locked = true;
    (rebuilt as any).__merge_reconstructed_source = true;
    delete (rebuilt as any).__merged_entry;
    delete (rebuilt as any).__merge_source_row_id;
    delete (rebuilt as any).__merge_source_is_split;
    delete (rebuilt as any).split_source_edox_id;
    delete (rebuilt as any).split_parent_edox_id;
    delete (rebuilt as any).split_child_index;
    delete (rebuilt as any).split_parent_record_key;
    delete (rebuilt as any).split_first_level_edox_id;
    delete (rebuilt as any).split_row_role;
    rebuiltSourceRows.push(rebuilt);
    rebuiltSourceRowIdByEdoxId.set(sourceEdoxId, rebuiltRowId);
  });

  const resolvedRows = normalizedRows.map((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const rowEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || "",
    );
    const isMergedRow = Boolean(
      (row as any)?.__merged_entry
      || extractMergeEntryFirstLevelEdoxId(rowEdoxId),
    );
    if (!isMergedRow) return row;
    const sourceEdoxId = normalizeSplitEntryEdoxId((row as any)?.split_source_edox_id || "");
    if (!sourceEdoxId) return row;
    const resolvedSourceRowId = String((row as any)?.__merge_source_row_id || "").trim()
      || rowIdBySplitEdoxId.get(sourceEdoxId)
      || rebuiltSourceRowIdByEdoxId.get(sourceEdoxId)
      || "";
    if (!resolvedSourceRowId) return row;
    return {
      ...(row as any),
      __merge_source_row_id: resolvedSourceRowId,
    } as LedgerPreviewRow;
  });

  return rebuiltSourceRows.length ? [...rebuiltSourceRows, ...resolvedRows] : resolvedRows;
}

function buildFinalFlowRowsFromMerge(rows: LedgerPreviewRow[], selectedFirstLevelEdoxIds: string[]): LedgerPreviewRow[] {
  const sourceRows = (rows || []) as LedgerPreviewRow[];
  if (!sourceRows.length) return [];
  const selectedSet = new Set(
    (selectedFirstLevelEdoxIds || [])
      .map((value) => String(value || "").trim())
      .filter(Boolean),
  );
  const edoxIdByRowId = buildSplitEntryEdoxIdByRowId(sourceRows as Record<string, unknown>[]);
  return sourceRows
    .filter((row) => {
      if (Boolean((row as any)?.__merged_source_locked)) return false;
      const rowId = String((row as any)?.__row_id || "").trim();
      const rowEdoxId = normalizeSplitEntryEdoxId(
        edoxIdByRowId.get(rowId)
        || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
        || "",
      );
      const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId);
      if (firstLevelEdoxId && selectedSet.has(firstLevelEdoxId)) return false;
      return true;
    })
    .map((row) => {
      const next = { ...row } as LedgerPreviewRow;
      delete (next as any).__merged_source_locked;
      delete (next as any).__merge_reconstructed_source;
      return next;
    });
}

function addSplitEntryPersistenceMetadata(rows: LedgerPreviewRow[]): LedgerPreviewRow[] {
  const sourceRows = (rows || []) as LedgerPreviewRow[];
  if (!sourceRows.length) return [];
  const rowById = new Map<string, LedgerPreviewRow>();
  const activeSplitParents = new Set<string>();
  sourceRows.forEach((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    rowById.set(rowId, row);
    const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    if (parentRowId && !Boolean((row as any)?.__row_deleted)) activeSplitParents.add(parentRowId);
  });
  const edoxIdByRowId = buildSplitEntryEdoxIdByRowId(sourceRows as Record<string, unknown>[]);
  return sourceRows.map((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
    const parentRow = parentRowId ? rowById.get(parentRowId) : undefined;
    const edoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(rowId)
      || splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>)
      || "",
    );
    const parentEdoxId = normalizeSplitEntryEdoxId(
      edoxIdByRowId.get(parentRowId)
      || splitEntryPersistedEdoxIdFromRow((parentRow || {}) as Record<string, unknown>)
      || (row as any)?.split_parent_edox_id
      || "",
    );
    const inferredChildIndex = splitEntryChildIndexFromEdoxId(edoxId);
    const explicitChildIndex = Number((row as any)?.__split_child_index || (row as any)?.split_child_index || 0);
    const splitChildIndex = Number.isFinite(explicitChildIndex) && explicitChildIndex > 0
      ? Math.floor(explicitChildIndex)
      : inferredChildIndex;
    const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(edoxId);
    const splitRowRole = parentRowId
      ? "child"
      : activeSplitParents.has(rowId)
        ? "parent_with_splits"
        : "base";
    const next = { ...row } as LedgerPreviewRow;
    if (edoxId) (next as any).edox_id = edoxId;
    if (firstLevelEdoxId) (next as any).split_first_level_edox_id = firstLevelEdoxId;
    (next as any).split_row_role = splitRowRole;
    if (parentEdoxId) (next as any).split_parent_edox_id = parentEdoxId;
    if (splitChildIndex > 0) (next as any).split_child_index = splitChildIndex;
    const parentRecordKey = String((parentRow as any)?.record_key || "").trim();
    if (parentRecordKey) (next as any).split_parent_record_key = parentRecordKey;
    return next;
  });
}

function resolveLedgerPreviewFilterValue(
  row: Record<string, unknown>,
  col: string,
  normalizeFilterValue: (value: unknown) => string,
  splitEntryEdoxIdByRowId?: Map<string, string>,
  splitMergeStatusByRowId?: Map<string, LedgerSplitMergeStatusLabel>,
): string {
  if (col === LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY) {
    const rowId = String((row as any)?.__row_id || "").trim();
    return normalizeFilterValue(splitMergeStatusByRowId?.get(rowId) || "Original");
  }
  if (col === "edox_id") {
    const rowId = String((row as any)?.__row_id || "").trim();
    return normalizeFilterValue(splitEntryEdoxIdByRowId?.get(rowId) || "");
  }
  if (ledgerPreviewColumnKeySet.has(col as LedgerPreviewColumnKey)) {
    return normalizeFilterValue(getLedgerValue(row, col as LedgerPreviewColumnKey));
  }
  return normalizeFilterValue((row as any)?.[col]);
}

function compareLedgerTransactionRows(a: Record<string, unknown>, b: Record<string, unknown>): number {
  const text = (row: Record<string, unknown>, key: LedgerPreviewColumnKey) => String(getLedgerValue(row, key) ?? "").trim();
  // Transactions view ordering:
  // 1) Accounting date (chronological)
  // 2) Voucher type
  // 3) Voucher no
  // 4) Ref type priority (New/Advance first inside same date + voucher grouping)
  const accountingDateDiff = ledgerDateSortValue(text(a, "accounting_date")) - ledgerDateSortValue(text(b, "accounting_date"));
  if (accountingDateDiff !== 0) return accountingDateDiff;
  const voucherTypeDiff = text(a, "voucher_type").localeCompare(text(b, "voucher_type"), undefined, { sensitivity: "base", numeric: true });
  if (voucherTypeDiff !== 0) return voucherTypeDiff;
  const voucherNoDiff = text(a, "voucher_no").localeCompare(text(b, "voucher_no"), undefined, { sensitivity: "base", numeric: true });
  if (voucherNoDiff !== 0) return voucherNoDiff;
  const refTypeRank = (value: string): number => {
    const key = canonicalText(value);
    if (key.includes("new")) return 0;
    if (key.includes("advance") || key.includes("adv")) return 1;
    return 2;
  };
  const refTypeDiff = refTypeRank(text(a, "ref_type")) - refTypeRank(text(b, "ref_type"));
  if (refTypeDiff !== 0) return refTypeDiff;
  const branchDiff = text(a, "branch").localeCompare(text(b, "branch"), undefined, { sensitivity: "base", numeric: true });
  if (branchDiff !== 0) return branchDiff;
  const ledgerDiff = text(a, "books_ledger_name").localeCompare(text(b, "books_ledger_name"), undefined, { sensitivity: "base", numeric: true });
  if (ledgerDiff !== 0) return ledgerDiff;
  const refTypeTextDiff = text(a, "ref_type").localeCompare(text(b, "ref_type"), undefined, { sensitivity: "base", numeric: true });
  if (refTypeTextDiff !== 0) return refTypeTextDiff;
  return text(a, "ref_no").localeCompare(text(b, "ref_no"), undefined, { sensitivity: "base", numeric: true });
}

function buildLedgerDuplicateDataLabel(row: Record<string, unknown>): string {
  const signatureParts: Array<[string, string]> = [
    ["Accounting date", String(getLedgerValue(row, "accounting_date") ?? "").trim()],
    ["Voucher type", String(getLedgerValue(row, "voucher_type") ?? "").trim()],
    ["Voucher no", String(getLedgerValue(row, "voucher_no") ?? "").trim()],
    ["Ref type", String(getLedgerValue(row, "ref_type") ?? "").trim()],
    ["Ref data", String(getLedgerValue(row, "ref_data") ?? "").trim()],
    ["Ref no", String(getLedgerValue(row, "ref_no") ?? "").trim()],
    ["Branch", String(getLedgerValue(row, "branch") ?? "").trim()],
    ["Ledger name", String(getLedgerValue(row, "books_ledger_name") ?? "").trim()],
    ["Debit amount", String(getLedgerValue(row, "debit_amount") ?? "").trim()],
    ["Credit amount", String(getLedgerValue(row, "credit_amount") ?? "").trim()],
  ];
  return signatureParts
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join(", ");
}

function normalizeValidationIssueMessage(issue: { error_code?: string; message?: string; row_data?: Record<string, unknown> }): string {
  const code = String(issue?.error_code || "").trim().toUpperCase();
  const baseMessage = String(issue?.message || "").trim();
  if (code !== "DUPLICATE") return baseMessage || "Validation error";
  if (baseMessage.toLowerCase().includes("duplicate ledger entry detected:")) return baseMessage;
  const rowData = (issue?.row_data || {}) as Record<string, unknown>;
  const detail = buildLedgerDuplicateDataLabel(rowData);
  if (detail) return `${baseMessage || "Duplicate ledger entry detected"}: ${detail}`;
  return baseMessage || "Duplicate ledger entry detected";
}

function getLedgerRequiredFieldErrors(row: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const accountingDate = String(getLedgerValue(row, "accounting_date") ?? "").trim();
  const voucherType = String(getLedgerValue(row, "voucher_type") ?? "").trim();
  const voucherNo = String(getLedgerValue(row, "voucher_no") ?? "").trim();
  const ledgerName = String(getLedgerValue(row, "books_ledger_name") ?? "").trim();
  const debitAmount = toNumber(getLedgerValue(row, "debit_amount"));
  const creditAmount = toNumber(getLedgerValue(row, "credit_amount"));
  if (!accountingDate) errors.push("Accounting date is required.");
  if (!voucherType) errors.push("Voucher type is required.");
  if (!voucherNo) errors.push("Voucher no is required.");
  if (!ledgerName) errors.push("Ledger name is required.");
  if (Math.abs(debitAmount) < 1e-9 && Math.abs(creditAmount) < 1e-9) {
    errors.push("Either Debit amount or Credit amount is required.");
  }
  return errors;
}

function ledgerDateSortValue(value: unknown): number {
  const text = String(value ?? "").trim();
  if (!text) return Number.MAX_SAFE_INTEGER;
  const normalized = text.replace(/\s+/g, "");
  // dd/mm/yyyy or dd-mm-yyyy (preferred for Books uploads)
  const dayFirst = normalized.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (dayFirst) {
    const day = Number(dayFirst[1]);
    const month = Number(dayFirst[2]);
    const rawYear = Number(dayFirst[3]);
    const year = rawYear < 100 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear;
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12 && year >= 1900 && year <= 2200) {
      return Date.UTC(year, month - 1, day);
    }
  }
  // yyyy-mm-dd or yyyy/mm/dd
  const yearFirst = normalized.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (yearFirst) {
    const year = Number(yearFirst[1]);
    const month = Number(yearFirst[2]);
    const day = Number(yearFirst[3]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return Date.UTC(year, month - 1, day);
    }
  }
  const parsed = Date.parse(text);
  if (Number.isFinite(parsed)) return parsed;
  return Number.MAX_SAFE_INTEGER;
}

function extractDateRangeFromText(value: unknown): { start: string; end: string } | null {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const match = text.match(/(\d{1,2}[-/\s](?:[A-Za-z]{3}|\d{1,2})[-/\s]\d{2,4})\s*(?:to|TO|To)\s*(\d{1,2}[-/\s](?:[A-Za-z]{3}|\d{1,2})[-/\s]\d{2,4})/);
  if (!match) return null;
  const start = normalizeDateTimeValue(match[1]).slice(0, 10) || match[1];
  const end = normalizeDateTimeValue(match[2]).slice(0, 10) || match[2];
  return { start, end };
}

function computeLedgerBalanceRows(rows: LedgerPreviewRow[]): LedgerBalanceRow[] {
  const isOpeningBalanceRow = (row: LedgerPreviewRow): boolean => {
    const voucherType = String(getLedgerValue(row, "voucher_type") ?? "").trim();
    const ledgerName = String(getLedgerValue(row, "books_ledger_name") ?? "").trim();
    const narration = String(getLedgerValue(row, "narration") ?? "").trim();
    const refType = String(getLedgerValue(row, "ref_type") ?? "").trim();
    const marker = canonicalText(`${voucherType} ${ledgerName} ${narration} ${refType}`);
    return marker.includes("openingbalance");
  };

  const resolveExplicitBalance = (value: unknown): { hasValue: boolean; amount: number } => {
    if (value === null || value === undefined) return { hasValue: false, amount: 0 };
    if (typeof value === "number") {
      return Number.isFinite(value) ? { hasValue: true, amount: value } : { hasValue: false, amount: 0 };
    }
    const text = String(value).trim();
    if (!text) return { hasValue: false, amount: 0 };
    const compact = text.replace(/,/g, "");
    let parsed = Number(compact);
    if (!Number.isFinite(parsed)) {
      const hasParens = compact.startsWith("(") && compact.endsWith(")");
      const inner = hasParens ? compact.slice(1, -1).trim() : compact;
      let cleaned = inner.replace(/[^0-9.\-]/g, "");
      let negative = false;
      if (cleaned.endsWith("-")) {
        negative = true;
        cleaned = cleaned.slice(0, -1);
      }
      if (cleaned.startsWith("-")) {
        negative = true;
        cleaned = cleaned.slice(1);
      }
      const asNumber = Number(cleaned);
      if (Number.isFinite(asNumber)) {
        parsed = (negative || hasParens) ? -Math.abs(asNumber) : asNumber;
      }
    }
    if (!Number.isFinite(parsed)) return { hasValue: false, amount: 0 };
    if (parsed >= 0) {
      const tokens = (text.toLowerCase().match(/[a-z]+/g) || []).map((token) => token.trim());
      const hasCreditHint = tokens.includes("cr") || tokens.includes("credit") || tokens.includes("by");
      const hasDebitHint = tokens.includes("dr") || tokens.includes("debit") || tokens.includes("to");
      if (hasCreditHint && !hasDebitHint) parsed = -Math.abs(parsed);
      if (hasDebitHint && !hasCreditHint) parsed = Math.abs(parsed);
    }
    return { hasValue: true, amount: parsed };
  };

  const latestDateTimeValue = (current: string, next: string): string => {
    const currentText = String(current || "").trim();
    const nextText = String(next || "").trim();
    if (!currentText) return nextText;
    if (!nextText) return currentText;
    const currentTime = Date.parse(currentText);
    const nextTime = Date.parse(nextText);
    if (Number.isFinite(currentTime) && Number.isFinite(nextTime)) {
      return nextTime > currentTime ? nextText : currentText;
    }
    return nextText > currentText ? nextText : currentText;
  };

  const groupedTextValue = (values: Set<string>): string => {
    if (values.size === 0) return "";
    if (values.size === 1) return Array.from(values)[0] || "";
    return "Multiple";
  };

  const grouped = new Map<
    string,
    {
      branch: string;
      ledger_name: string;
      entries: Array<{ date: string; sortValue: number; index: number; debit: number; credit: number; delta: number }>;
      period_start: string;
      period_end: string;
      explicit_opening_balance: number | null;
      explicit_closing_balance: number | null;
      opening_row_delta_total: number;
      opening_row_date: string;
      opening_row_count: number;
      data_sources: Set<string>;
      uploaded_by_values: Set<string>;
      last_updated_at: string;
    }
  >();

  rows.forEach((row, index) => {
    if ((row as any)?.__row_deleted) return;
    const branch = String(getLedgerValue(row, "branch") ?? "").trim();
    const ledgerName = String(getLedgerValue(row, "books_ledger_name") ?? "").trim();
    if (!ledgerName) return;
    const groupKey = `${canonicalText(branch)}::${canonicalText(ledgerName)}`;
    const date = String(getLedgerValue(row, "accounting_date") ?? "").trim();
    const debitAmount = toNumber(getLedgerValue(row, "debit_amount"));
    const creditAmount = toNumber(getLedgerValue(row, "credit_amount"));
    const bucket = grouped.get(groupKey) || {
      branch,
      ledger_name: ledgerName,
      entries: [],
      period_start: "",
      period_end: "",
      explicit_opening_balance: null,
      explicit_closing_balance: null,
      opening_row_delta_total: 0,
      opening_row_date: "",
      opening_row_count: 0,
      data_sources: new Set<string>(),
      uploaded_by_values: new Set<string>(),
      last_updated_at: "",
    };
    const uploadMeta = withUploadMeta(row as Record<string, unknown>, {});
    const dataSource = String(uploadMeta.data_source || "").trim();
    const uploadedBy = String(uploadMeta.uploaded_by || "").trim();
    const lastUpdatedAt = String(uploadMeta.last_updated_at || "").trim();
    if (dataSource) bucket.data_sources.add(dataSource);
    if (uploadedBy) bucket.uploaded_by_values.add(uploadedBy);
    bucket.last_updated_at = latestDateTimeValue(bucket.last_updated_at, lastUpdatedAt);
    if (!bucket.branch && branch) bucket.branch = branch;
    const inferredRange = extractDateRangeFromText(date);
    const periodStart = String((row as any)?.ledger_period_start ?? (row as any)?.opening_date ?? "").trim();
    const periodEnd = String((row as any)?.ledger_period_end ?? (row as any)?.closing_date ?? "").trim();
    if (!bucket.period_start) bucket.period_start = periodStart || inferredRange?.start || "";
    if (!bucket.period_end) bucket.period_end = periodEnd || inferredRange?.end || "";
    const openingBalanceRaw = (row as any)?.opening_balance ?? (row as any)?.["Opening balance"] ?? (row as any)?.["Opening Balance"] ?? "";
    const closingBalanceRaw = (row as any)?.closing_balance ?? (row as any)?.["Closing balance"] ?? (row as any)?.["Closing Balance"] ?? "";
    const openingResolved = resolveExplicitBalance(openingBalanceRaw);
    const closingResolved = resolveExplicitBalance(closingBalanceRaw);
    if (openingResolved.hasValue) {
      if (bucket.explicit_opening_balance === null) {
        bucket.explicit_opening_balance = openingResolved.amount;
      } else if (Math.abs(bucket.explicit_opening_balance) <= 1e-9 && Math.abs(openingResolved.amount) > 1e-9) {
        bucket.explicit_opening_balance = openingResolved.amount;
      }
    }
    if (closingResolved.hasValue) {
      if (bucket.explicit_closing_balance === null) {
        bucket.explicit_closing_balance = closingResolved.amount;
      } else if (Math.abs(bucket.explicit_closing_balance) <= 1e-9 && Math.abs(closingResolved.amount) > 1e-9) {
        bucket.explicit_closing_balance = closingResolved.amount;
      }
    }
    bucket.entries.push({
      date,
      sortValue: ledgerDateSortValue(date),
      index,
      debit: debitAmount,
      credit: creditAmount,
      delta: debitAmount - creditAmount,
    });
    if (isOpeningBalanceRow(row) && (Math.abs(debitAmount) > 1e-9 || Math.abs(creditAmount) > 1e-9)) {
      bucket.opening_row_delta_total += debitAmount - creditAmount;
      bucket.opening_row_count += 1;
      if (!bucket.opening_row_date && date) bucket.opening_row_date = date;
    }
    grouped.set(groupKey, bucket);
  });

  return Array.from(grouped.values())
    .map((bucket) => {
      const sorted = [...bucket.entries].sort((a, b) => {
        if (a.sortValue === b.sortValue) return a.index - b.index;
        return a.sortValue - b.sortValue;
      });
      if (!sorted.length) {
        return {
          branch: bucket.branch,
          ledger_name: bucket.ledger_name,
          opening_date: "",
          opening_balance: 0,
          total_debit: 0,
          total_credit: 0,
          closing_date: "",
          closing_balance: 0,
          calculated_closing_balance: 0,
          difference: 0,
          data_source: groupedTextValue(bucket.data_sources),
          uploaded_by: groupedTextValue(bucket.uploaded_by_values),
          last_updated_at: bucket.last_updated_at,
        };
      }
    const openingDate = bucket.period_start || bucket.opening_row_date || sorted[0].date;
    const closingDate = bucket.period_end || sorted[sorted.length - 1].date;
    const openingBalance = bucket.opening_row_count > 0
      ? bucket.opening_row_delta_total
      : bucket.explicit_opening_balance !== null
      ? bucket.explicit_opening_balance
      : 0;
    const closingBalance = bucket.explicit_closing_balance !== null
      ? bucket.explicit_closing_balance
      : 0;
      const totalDebit = sorted.reduce((sum, entry) => sum + entry.debit, 0);
      const totalCredit = sorted.reduce((sum, entry) => sum + entry.credit, 0);
      const calculatedClosingBalance = Number((openingBalance + totalDebit - totalCredit).toFixed(2));
      const difference = Number((closingBalance - calculatedClosingBalance).toFixed(2));
      return {
        branch: bucket.branch,
        ledger_name: bucket.ledger_name,
        opening_date: openingDate,
        opening_balance: openingBalance,
        total_debit: totalDebit,
        total_credit: totalCredit,
        closing_date: closingDate,
        closing_balance: closingBalance,
        calculated_closing_balance: calculatedClosingBalance,
        difference,
        data_source: groupedTextValue(bucket.data_sources),
        uploaded_by: groupedTextValue(bucket.uploaded_by_values),
        last_updated_at: bucket.last_updated_at,
      };
    })
    .sort((a, b) => {
      const branchCompare = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
      if (branchCompare !== 0) return branchCompare;
      return a.ledger_name.localeCompare(b.ledger_name, undefined, { sensitivity: "base", numeric: true });
    });
}

function normalizeDateTimeValue(value: unknown): string {
  if (!hasValue(value)) return "";
  const text = String(value).trim();
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toISOString();
}

function formatDateTimeDisplay(value: unknown): string {
  if (!hasValue(value)) return "-";
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return String(value);
  const dd = String(parsed.getDate()).padStart(2, "0");
  const mm = String(parsed.getMonth() + 1).padStart(2, "0");
  const yyyy = String(parsed.getFullYear());
  const hh = String(parsed.getHours()).padStart(2, "0");
  const min = String(parsed.getMinutes()).padStart(2, "0");
  return `${dd}/${mm}/${yyyy}, ${hh}:${min}`;
}

function formatDateDisplay(value: unknown): string {
  if (!hasValue(value)) return "-";
  const formatted = toDdMmYyyyDateString(value);
  return formatted || String(value).trim();
}

function formatSourceDisplay(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "-";
  const normalized = raw.toLowerCase().replace(/[\s-]+/g, "_");
  const option = booksDataSourceOptions.find((item) => item.key === normalized);
  if (option) return option.label;
  if (normalized === "tally_ledger") return "Tally-Ledger";
  if (normalized === "tally_transaction") return "Tally-Transaction";
  if (normalized === "tally_upload") return "Tally";
  if (normalized === "zoho_upload") return "Zoho";
  return raw;
}

function isLedgerTextCellKey(key: string): boolean {
  if (key === "books_ledger_name") return true;
  return /_ledger_(name|mapping)$/i.test(String(key || "").trim());
}

function formatCellValue(key: string, value: unknown): string {
  if (value === null || value === undefined) return "-";
  if (key === "data_source") return formatSourceDisplay(value);
  if (key === "uploaded_by") return String(value ?? "").trim() || "-";
  if (key === "last_updated_at") return formatDateTimeDisplay(value);
  if (key === "accounting_date") return formatDateDisplay(value);
  if (key === "ref_data") return formatDateDisplay(value);
  if (key === "ledger_mapping_category") {
    const raw = String(value ?? "").trim();
    if (!raw) return "-";
    const normalized = normalizeLedgerMappingCategory(raw);
    return normalized ? getLedgerMappingCategoryLabel(normalized) : raw;
  }
  if (isLedgerTextCellKey(key)) {
    const text = String(value ?? "").trim();
    return text || "-";
  }
  if (!isAmountLikeKey(key)) return String(value);
  if (String(value).trim() === "") return "-";
  return formatInr(value);
}

function withTransactionPreviewMetaColumns(columns: string[]): string[] {
  const base = Array.from(new Set((columns || []).filter(Boolean))).filter((key) => !txUiOnlyKeys.has(key));
  return [...base, ...ingestionUploadMetaColumnKeys];
}

function getCurrentUploadActor(): string {
  if (typeof window === "undefined") return "";
  const storageKeys = ["platform_auth_user", "auth_user", "user"];
  for (const key of storageKeys) {
    try {
      const raw = window.localStorage.getItem(key) || window.sessionStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const actor = String(
        parsed.full_name
        || parsed.name
        || parsed.username
        || parsed.email
        || parsed.id
        || "",
      ).trim();
      if (actor) return actor;
    } catch {
      // Ignore malformed storage from older sessions.
    }
  }
  return "";
}

function resolveUploadActor(value?: unknown): string {
  return String(value ?? "").trim() || getCurrentUploadActor() || "Current User";
}

function withUploadMeta(row: Record<string, unknown>, meta: { data_source?: string; uploaded_by?: string; last_updated_at?: string }): Record<string, unknown> {
  const firstText = (...values: unknown[]): string => {
    for (const value of values) {
      const text = String(value ?? "").trim();
      if (text) return text;
    }
    return "";
  };
  return {
    ...row,
    data_source: firstText(row.data_source, row.source, meta.data_source),
    uploaded_by: firstText(row.uploaded_by, row.user, row.updated_by, meta.uploaded_by),
    last_updated_at: normalizeDateTimeValue(firstText(row.last_updated_at, row.updated_at, row.last_updated, meta.last_updated_at)),
  };
}

function createTxRowId(row: Record<string, unknown>, index: number): string {
  const key = String(row.record_key || row.voucher_no || row["vch no"] || row.id || `row-${index + 1}`);
  return `tx-${index + 1}-${key}`;
}

function createLedgerRowId(row: Record<string, unknown>, index: number): string {
  const key = String(row.record_key || row.voucher_no || row.ref_no || row.reference || row.id || `row-${index + 1}`);
  return `ledger-${index + 1}-${key}`;
}

function createSplitEntryChildRowId(parentRowId: string, childIndex: number): string {
  const cleanParent = String(parentRowId || "parent").replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "");
  return `split-${cleanParent || "parent"}-${childIndex}-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
}

function createChartOfAccountsRowId(row: Record<string, unknown>, index: number): string {
  const key = String(row.ledger_name || row["Ledger name"] || row.hierarchy || row["Hierarchy"] || row.id || `row-${index + 1}`);
  return `coa-${index + 1}-${key}`;
}

function withTxUiRows(
  rows: Record<string, unknown>[],
  options?: { defaultDataSource?: string; defaultUploadedBy?: string; defaultLastUpdatedAt?: string },
): TxPreviewRow[] {
  return (rows || []).map((row, index) => {
    const normalized = normalizeTxRowShape(row || {});
    const existing = String((row as any)?.__row_id || "").trim();
    const meta = withUploadMeta(normalized, {
      data_source: options?.defaultDataSource,
      uploaded_by: options?.defaultUploadedBy,
      last_updated_at: options?.defaultLastUpdatedAt,
    });
    return {
      ...normalized,
      data_source: meta.data_source,
      uploaded_by: meta.uploaded_by,
      last_updated_at: meta.last_updated_at,
      __row_id: existing || createTxRowId(row || {}, index),
      __row_deleted: Boolean((row as any)?.__row_deleted),
      __source_row_number: Number((row as any)?.__source_row_number || index + 2),
    } as TxPreviewRow;
  });
}

function inferBranchHint(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? "").trim();
    if (!text) continue;
    if (/\bbranch\b/i.test(text)) return text;
  }
  return "";
}

function normalizeLedgerRowShape(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...(row || {}) };
  const branch = normalized.branch ?? normalized.Branch ?? normalized["Branch Name"] ?? normalized.branch_name ?? normalized.location ?? "";
  const accountingDate = normalized.accounting_date ?? normalized["Accounting date"] ?? normalized.acounting_date ?? normalized.date ?? "";
  const ledgerName = normalized.books_ledger_name ?? normalized["Ledger name"] ?? normalized["TDS Ledger name"] ?? normalized["Books Ledger Name"] ?? normalized.ledger_name ?? "";
  const againstLedger = normalized.against_ledger ?? normalized["Against Ledger"] ?? normalized["against ledger"] ?? normalized.particulars ?? normalized.Particulars ?? normalized.party_name ?? normalized["partname/A/c name"] ?? normalized["Party name"] ?? normalized["A/c name"] ?? "";
  const voucherType = normalized.voucher_type ?? normalized["Voucher type"] ?? normalized["Voucher Type"] ?? normalized["vch type"] ?? normalized["Vch type"] ?? normalized["Vch Type"] ?? normalized.vch_typ ?? normalized.vchtype ?? "";
  const referenceType = normalized.ref_type ?? normalized["Ref Type"] ?? normalized["Ref type"] ?? normalized.reference_type ?? normalized["reference type"] ?? "";
  const referenceData = normalized.ref_data ?? normalized["Ref Data"] ?? normalized["Ref data"] ?? normalized.ref_date ?? normalized["Ref Date"] ?? normalized["Ref date"] ?? normalized.reference_date ?? normalized["Reference Date"] ?? normalized["reference date"] ?? "";
  const referenceValue = normalized.reference ?? normalized.Reference ?? "";
  const refNo = normalized.ref_no ?? normalized["Ref No"] ?? normalized["Ref no"] ?? normalized["ref no"] ?? "";
  const voucherNo = normalized.voucher_no ?? normalized["vch no"] ?? normalized["vch no."] ?? normalized["Vch no"] ?? normalized["Vch No"] ?? normalized["Vch No."] ?? normalized["Voucher No"] ?? normalized["Voucher no"] ?? normalized["Voucher Number"] ?? normalized.vch_no ?? normalized.vchno ?? "";
  const narration = normalized.narration ?? normalized["Narration"] ?? normalized.description ?? normalized.remarks ?? "";
  const partyName = normalized.party_name ?? againstLedger ?? normalized["partname/A/c name"] ?? normalized["Party name"] ?? normalized["A/c name"] ?? "";
  const partyPan = normalized.party_pan ?? normalized.pan ?? normalized["Party PAN"] ?? normalized.PAN ?? "";
  const debitAmount = normalized.debit_amount ?? normalized["Debit Amount"] ?? normalized.debit ?? 0;
  const creditAmount = normalized.credit_amount ?? normalized["Credit Amount"] ?? normalized.credit ?? 0;
  const againstInvoiceNo = normalized.against_invoice_no ?? normalized["against INvoice no"] ?? normalized["against Invoice no"] ?? normalized.invoice_no ?? "";
  const againstInvoiceDate = normalized.against_invoice_date ?? normalized["against Invoice date"] ?? normalized.invoice_date ?? "";
  const tagging = normalized.tagging ?? normalized.Tagging ?? normalized.entry_type ?? normalized.manual_classification ?? "";
  const transactionEffect = normalized.transaction_effect ?? normalized["Transaction Effect"] ?? normalized["transaction effect"] ?? "";
  const amountValue = normalized.amount ?? toNumber(debitAmount) - toNumber(creditAmount);
  const resolvedBranch = String(branch ?? "").trim() || inferBranchHint(ledgerName, againstLedger, partyName);
  normalized.branch = resolvedBranch;
  normalized.Branch = resolvedBranch;
  normalized.accounting_date = accountingDate;
  normalized.books_ledger_name = ledgerName;
  normalized.against_ledger = againstLedger;
  normalized.voucher_type = voucherType;
  normalized.voucher_no = voucherNo;
  normalized.ref_type = referenceType;
  normalized.ref_data = referenceData;
  normalized.ref_no = refNo;
  normalized.reference = referenceValue || normalized.ref_no;
  normalized.party_name = partyName || againstLedger;
  normalized.party_pan = partyPan;
  normalized.pan = partyPan;
  normalized.debit_amount = debitAmount;
  normalized.credit_amount = creditAmount;
  normalized.against_invoice_no = againstInvoiceNo;
  normalized.against_invoice_date = againstInvoiceDate;
  normalized.tagging = tagging;
  normalized.transaction_effect = transactionEffect;
  normalized.amount = amountValue;
  normalized.narration = narration;
  return normalized;
}

function withLedgerUiRows(
  rows: Record<string, unknown>[],
  options: string | { fallbackBranchName?: string; defaultDataSource?: string; defaultUploadedBy?: string; defaultLastUpdatedAt?: string } = "",
): LedgerPreviewRow[] {
  const resolvedOptions = typeof options === "string" ? { fallbackBranchName: options } : (options || {});
  const fallbackBranch = String(resolvedOptions.fallbackBranchName || "").trim();
  const preparedRows = (rows || []).map((row, index) => {
    const normalized = normalizeLedgerRowShape(row || {});
    const existingBranch = String(
      (normalized as any)?.branch
      ?? (normalized as any)?.Branch
      ?? (normalized as any)?.["Branch Name"]
      ?? (normalized as any)?.branch_name
      ?? "",
    ).trim();
    if (!existingBranch && fallbackBranch) {
      normalized.branch = fallbackBranch;
      normalized.Branch = fallbackBranch;
      normalized["Branch Name"] = fallbackBranch;
      normalized.branch_name = fallbackBranch;
    }
    const existing = String((row as any)?.__row_id || "").trim();
    const persistedEdoxId = splitEntryPersistedEdoxIdFromRow({
      ...(row || {}),
      ...(normalized || {}),
    } as Record<string, unknown>);
    if (persistedEdoxId) {
      (normalized as any).edox_id = persistedEdoxId;
    }
    // Merge-only runtime flags should never flow back into preview/split rendering.
    delete (normalized as any).__merged_source_locked;
    delete (normalized as any).__merge_source_row_id;
    delete (normalized as any).__merge_reconstructed_source;
    const meta = withUploadMeta(normalized, {
      data_source: resolvedOptions.defaultDataSource,
      uploaded_by: resolvedOptions.defaultUploadedBy,
      last_updated_at: resolvedOptions.defaultLastUpdatedAt,
    });
    return {
      ...normalized,
      data_source: meta.data_source,
      uploaded_by: meta.uploaded_by,
      last_updated_at: meta.last_updated_at,
      __row_id: existing || createLedgerRowId(row || {}, index),
      __row_deleted: Boolean((row as any)?.__row_deleted),
      __source_row_number: Number((row as any)?.__source_row_number || index + 2),
    } as LedgerPreviewRow;
  });
  const rowIdByEdoxId = new Map<string, string>();
  preparedRows.forEach((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    const edoxId = splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>);
    if (!edoxId || rowIdByEdoxId.has(edoxId)) return;
    rowIdByEdoxId.set(edoxId, rowId);
  });
  return preparedRows.map((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const edoxId = splitEntryPersistedEdoxIdFromRow(row as Record<string, unknown>);
    const explicitParentEdoxId = normalizeSplitEntryEdoxId(
      (row as any)?.split_parent_edox_id
      ?? (row as any)?.["split_parent_edox_id"]
      ?? "",
    );
    const inferredParentEdoxId = splitEntryParentEdoxId(edoxId);
    const parentEdoxId = explicitParentEdoxId || inferredParentEdoxId;
    const parentRowId = parentEdoxId ? String(rowIdByEdoxId.get(parentEdoxId) || "").trim() : "";
    const explicitChildIndex = Number((row as any)?.split_child_index || 0);
    const inferredChildIndex = splitEntryChildIndexFromEdoxId(edoxId);
    const splitChildIndex = Number.isFinite(explicitChildIndex) && explicitChildIndex > 0
      ? Math.floor(explicitChildIndex)
      : inferredChildIndex;
    if (!parentRowId || parentRowId === rowId) return row;
    return {
      ...row,
      __split_parent_row_id: parentRowId,
      __split_child_index: splitChildIndex > 0 ? splitChildIndex : undefined,
    } as LedgerPreviewRow;
  });
}

function canonicalText(value: unknown): string {
  return String(value ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function buildNormalizedFilterSet(filters: Record<string, string[]>, normalize: (value: unknown) => string): Record<string, Set<string>> {
  const out: Record<string, Set<string>> = {};
  Object.entries(filters || {}).forEach(([key, selected]) => {
    if (!selected?.length) return;
    out[key] = new Set(selected.map((value) => normalize(value)));
  });
  return out;
}

function resolveCoaBranch(row: Record<string, unknown>): string {
  return String(
    row.branch
    ?? row["Branch"]
    ?? row.branch_name
    ?? row["Branch Name"]
    ?? row["branch name"]
    ?? "",
  ).trim();
}

function buildTdsLedgerMappingKey(ledgerName: unknown, hierarchy: unknown, branch: unknown): string {
  return [ledgerName, hierarchy, branch].map((value) => String(value ?? "").trim().toLowerCase()).join("||");
}

function buildTdsLedgerMappingIdentityKey(ledgerName: unknown, branch: unknown): string {
  return [ledgerName, branch].map((value) => canonicalText(value)).join("||");
}

function buildLedgerVoucherMappingKey(financialYear: unknown, branch: unknown, voucherType: unknown): string {
  const fy = normalizeFinancialYearLabel(financialYear);
  return [fy, branch, voucherType].map((value) => String(value ?? "").trim().toLowerCase()).join("||");
}

function normalizeLedgerVoucherMappingStatus(value: unknown): LedgerVoucherMappingStatus {
  const raw = canonicalText(value);
  if (raw === "exclude" || raw === "excluded" || raw === "false" || raw === "no" || raw === "0") return "exclude";
  return "include";
}

function splitHierarchy(hierarchy: unknown): string[] {
  return String(hierarchy ?? "")
    .split("->")
    .map((part) => String(part || "").trim())
    .filter(Boolean);
}

function deriveCoaGroups(hierarchy: unknown): { primary_group: string; secondary_group: string; immediate_group: string } {
  const raw = splitHierarchy(hierarchy);
  if (!raw.length) return { primary_group: "", secondary_group: "", immediate_group: "" };
  const parts = [...raw];
  while (parts.length) {
    const last = parts[parts.length - 1];
    const key = canonicalText(last);
    if (key === "primary" || key.endsWith("primary")) {
      parts.pop();
      continue;
    }
    break;
  }
  if (!parts.length) return { primary_group: "", secondary_group: "", immediate_group: raw[0] || "" };
  const primary_group = parts[parts.length - 1] || "";
  const secondary_group = parts.length >= 2 ? parts[parts.length - 2] || "" : "";
  return { primary_group, secondary_group, immediate_group: raw[0] || "" };
}

function normalizeCoaCategory(value: unknown): CoaCategory | "" {
  const raw = String(value ?? "").trim();
  if (COA_CATEGORY_OPTIONS.includes(raw as CoaCategory)) return raw as CoaCategory;
  const key = canonicalText(raw);
  if (["capital", "equity", "sharecapital", "reserve", "reserves", "surplus"].includes(key)) return "Capital";
  if (["liability", "liabilities", "payable", "creditors", "loan", "borrowings", "provisions"].includes(key)) return "Liabilities";
  if (["asset", "assets", "cash", "bank", "receivable", "debtors", "deposit", "inventory", "stock"].includes(key)) return "Asset";
  if (["income", "revenue", "sales", "turnover", "gain", "otherincome"].includes(key)) return "Income";
  if (["expense", "expenses", "cost", "purchase", "purchases", "depreciation", "salary", "wages", "rent"].includes(key)) return "Expense";
  return "";
}

function inferCoaCategory(row: Record<string, unknown>): CoaCategory {
  const joined = [
    canonicalText(row.ledger_name),
    canonicalText(row.hierarchy),
    canonicalText(row.primary_group),
    canonicalText(row.secondary_group),
  ].join(" ");
  const hasAny = (hints: string[]) => hints.some((hint) => joined.includes(hint));
  if (hasAny(["capital", "equity", "sharecapital", "reserves", "surplus", "proprietor", "partnercapital"])) return "Capital";
  if (hasAny(["liabilities", "liability", "payable", "creditors", "loan", "borrowings", "overdraft", "provisions"])) return "Liabilities";
  if (hasAny(["assets", "asset", "cash", "bank", "inventory", "stock", "receivable", "debtors", "deposit", "prepaid", "advance"])) return "Asset";
  if (hasAny(["income", "revenue", "sales", "turnover", "gain", "interestincome", "commissionincome"])) return "Income";
  if (hasAny(["expense", "expenses", "cost", "purchase", "purchases", "depreciation", "salary", "wages", "rent", "admin"])) return "Expense";
  return "Expense";
}

function deriveCoaCategoryFromLedgerMappingCategory(value: LedgerMappingCategory | ""): CoaCategory | "" {
  if (!value) return "";
  if (
    value === "tds_payable"
    || value === "salary_payable"
    || value === "creditors_goods"
    || value === "creditors_expense"
    || value === "creditors_fixed_asset"
    || value === "branch_control"
    || value === "gst_output"
    || value === "gst_output_rcm"
    || value === "secured_loan"
    || value === "unsecured_loan"
  ) return "Liabilities";
  if (value === "shareholders") return "Capital";
  if (value === "purchase_goods" || value === "salary" || value === "expenses") return "Expense";
  if (value === "sale_goods" || value === "scrap_sale" || value === "sale_other_fixed_asset" || value === "dividend") return "Income";
  if (
    value === "advance_tax"
    || value === "gst_input"
    || value === "gst_input_rcm"
    || value === "tds_receivable"
    || value === "cash_bank"
    || value === "debtors_goods"
    || value === "debtors_services"
    || value === "debtors_fixed_asset"
    || value === "plant_machinery"
    || value === "equipment"
    || value === "building"
    || value === "furniture"
    || value === "land"
    || value === "motor_vehicle"
    || value === "purchase_other_fixed_asset"
    || value === "investment"
    || value === "salary_advance"
  ) return "Asset";
  return "";
}

function mergeCoaMappings(
  rows: ChartOfAccountsPreviewRow[],
  existingMappings: CoaMappingRow[] = [],
  savedMappings: CoaMappingRow[] = [],
): CoaMappingRow[] {
  const existingByPrimary = new Map<string, CoaMappingRow>();
  [...savedMappings, ...existingMappings].forEach((row) => {
    const key = canonicalText(row.primary_group);
    if (!key) return;
    existingByPrimary.set(key, row);
  });
  const byPrimary = new Map<string, CoaMappingRow>();
  rows.forEach((row) => {
    const primary = String(row.primary_group || "").trim();
    if (!primary) return;
    const secondary = String(row.secondary_group || "").trim();
    const key = canonicalText(primary);
    const existing = byPrimary.get(key);
    if (existing) {
      existing.row_count += 1;
      if (!existing.secondary_group && secondary) existing.secondary_group = secondary;
      return;
    }
    const base = existingByPrimary.get(key);
    const mappedCategory = normalizeCoaCategory(base?.category) || inferCoaCategory(row);
    const mappingUpdate: CoaMappingUpdate = base?.mapping_update === "manual" ? "manual" : "auto";
    byPrimary.set(key, {
      primary_group: primary,
      secondary_group: String(base?.secondary_group || secondary || "").trim(),
      category: mappedCategory || "Expense",
      mapping_update: mappingUpdate,
      row_count: 1,
    });
  });
  return Array.from(byPrimary.values()).sort((a, b) => a.primary_group.localeCompare(b.primary_group, undefined, { sensitivity: "base" }));
}

function applyMappingsToCoaRows(rows: ChartOfAccountsPreviewRow[], mappings: CoaMappingRow[]): ChartOfAccountsPreviewRow[] {
  const mappingByPrimary = new Map<string, CoaMappingRow>();
  mappings.forEach((row) => {
    const key = canonicalText(row.primary_group);
    if (!key) return;
    mappingByPrimary.set(key, row);
  });
  return rows.map((row) => {
    const primary = String(row.primary_group || "").trim();
    const key = canonicalText(primary);
    const mapping = key ? mappingByPrimary.get(key) : undefined;
    const mappingCategory = normalizeCoaCategory(mapping?.category);
    const isManualMapping = mapping?.mapping_update === "manual";
    const rowCategoryRaw = String(row.category || "").trim();
    const rowCategory = normalizeCoaCategory(rowCategoryRaw);
    const isLedgerFallbackCategory = Boolean((row as any)?.__category_from_ledger_fallback);
    const category = isLedgerFallbackCategory && !isManualMapping
      ? (rowCategoryRaw || mappingCategory || rowCategory || inferCoaCategory(row))
      : (mappingCategory || rowCategory || (isLedgerFallbackCategory ? rowCategoryRaw : "") || inferCoaCategory(row));
    const mapping_update: CoaMappingUpdate = mapping?.mapping_update === "manual" ? "manual" : (String(row.mapping_update || "auto").toLowerCase() === "manual" ? "manual" : "auto");
    return {
      ...row,
      category,
      mapping_update,
      secondary_group: String(mapping?.secondary_group || row.secondary_group || "").trim(),
    };
  });
}

function normalizeTdsPayableFlag(value: unknown): boolean {
  if (typeof value === "string") {
    return ["yes", "y", "true", "1"].includes(value.trim().toLowerCase());
  }
  return Boolean(value);
}

function normalizeLedgerMappingCategory(value: unknown): LedgerMappingCategory | "" {
  const normalized = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  const aliases: Record<string, LedgerMappingCategory> = {
    tds_payable_ledger: "tds_payable",
    tds_payable_ledgers: "tds_payable",
    tds_receivable_ledger: "tds_receivable",
    tds_receivable_ledgers: "tds_receivable",
    salary_expense: "salary",
    salary_expense_ledger: "salary",
    salary_payable_ledger: "salary_payable",
    fixed_assets_ledger: "purchase_other_fixed_asset",
    fixed_asset_ledger: "purchase_other_fixed_asset",
    other_fixed_asset: "purchase_other_fixed_asset",
    other_fixed_assets: "purchase_other_fixed_asset",
    depreciation_ledger: "creditors_expense",
    goods_purchase_ledger: "purchase_goods",
    goods_purchase_ledgers: "purchase_goods",
    goods_sales_ledger: "sale_goods",
    goods_sales_ledgers: "sale_goods",
    branch_control_ledgers: "branch_control",
    branch_control_ledger: "branch_control",
    investment_ledger: "investment",
    investments_ledger: "investment",
    investment_ledgers: "investment",
    investments_ledgers: "investment",
    shareholder_ledger: "shareholders",
    shareholders_ledgers: "shareholders",
    shareholders_ledger: "shareholders",
    loan_ledger: "unsecured_loan",
    loan_ledgers: "unsecured_loan",
    tds_recievable: "tds_receivable",
    cash_and_bank: "cash_bank",
    debtor_goods: "debtors_goods",
    debtors_good: "debtors_goods",
    debtor_services: "debtors_services",
    debtor_fixed_asset: "debtors_fixed_asset",
    creditor_goods: "creditors_goods",
    creditor_expense: "creditors_expense",
    creditor_fixed_asset: "creditors_fixed_asset",
    plant_and_machinery: "plant_machinery",
    furninture: "furniture",
    other_gst: "gst_output",
    others: "other",
    other_ledger: "other",
    other_ledgers: "other",
    expense: "expenses",
    expenses_ledger: "expenses",
  };
  const canonical = aliases[normalized] || normalized;
  if (
    canonical === "unmapped"
    || canonical === "other"
    || canonical === "tds_payable"
    || canonical === "tds_receivable"
    || canonical === "advance_tax"
    || canonical === "gst_input"
    || canonical === "gst_output"
    || canonical === "gst_input_rcm"
    || canonical === "gst_output_rcm"
    || canonical === "cash_bank"
    || canonical === "debtors_goods"
    || canonical === "debtors_services"
    || canonical === "debtors_fixed_asset"
    || canonical === "creditors_goods"
    || canonical === "creditors_expense"
    || canonical === "creditors_fixed_asset"
    || canonical === "salary_payable"
    || canonical === "branch_control"
    || canonical === "purchase_goods"
    || canonical === "plant_machinery"
    || canonical === "equipment"
    || canonical === "building"
    || canonical === "furniture"
    || canonical === "land"
    || canonical === "motor_vehicle"
    || canonical === "purchase_other_fixed_asset"
    || canonical === "sale_goods"
    || canonical === "scrap_sale"
    || canonical === "sale_other_fixed_asset"
    || canonical === "salary"
    || canonical === "expenses"
    || canonical === "dividend"
    || canonical === "investment"
    || canonical === "shareholders"
    || canonical === "salary_advance"
    || canonical === "secured_loan"
    || canonical === "unsecured_loan"
  ) {
    return canonical as LedgerMappingCategory;
  }
  return "";
}

function isTdsPayableLedgerCategory(category: LedgerMappingCategory): boolean {
  return category === "tds_payable" || category === "salary_payable";
}

function getLedgerMappingCategoryLabel(category: LedgerMappingCategory | string): string {
  const normalized = normalizeLedgerMappingCategory(category);
  if (!normalized) return "Unmapped";
  return LEDGER_MAPPING_CATEGORY_LABELS[normalized] || "Unmapped";
}

function normalizeMainKeywordValue(value: unknown): string {
  return String(value ?? "").trim();
}

function applyLedgerTransactionSourceOverrides(
  rows: LedgerPreviewRow[],
  overridesByRowId: Record<string, LedgerTransactionSourceOverride>,
): LedgerPreviewRow[] {
  const sourceRows = (rows || []) as LedgerPreviewRow[];
  if (!sourceRows.length) return [];
  if (!Object.keys(overridesByRowId || {}).length) return sourceRows;
  let changed = false;
  const nextRows = sourceRows.map((row) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return row;
    const override = overridesByRowId[rowId];
    if (!override) return row;
    changed = true;
    return {
      ...row,
      transaction_map: String(override.transaction_map || "").trim(),
      transaction_effect: normalizeLedgerTransactionEffect(override.transaction_effect),
      transaction_map_remarks: String(override.transaction_map_remarks || "").trim(),
    } as LedgerPreviewRow;
  });
  return changed ? nextRows : sourceRows;
}

function hashKeywordForColor(value: string): number {
  const normalized = value.toLowerCase();
  let hash = 0;
  for (let index = 0; index < normalized.length; index += 1) {
    hash = (hash * 31 + normalized.charCodeAt(index)) >>> 0;
  }
  return hash;
}

function getKeywordRowHighlightClass(mainKeyword: unknown): string {
  const normalized = normalizeMainKeywordValue(mainKeyword);
  if (!normalized) return "";
  const hash = hashKeywordForColor(normalized);
  return KEYWORD_ROW_HIGHLIGHT_CLASSES[hash % KEYWORD_ROW_HIGHLIGHT_CLASSES.length] || "";
}

function pickFirstNonEmptyKeyword(...values: unknown[]): string {
  for (const value of values) {
    const normalized = normalizeMainKeywordValue(value);
    if (normalized) return normalized;
  }
  return "";
}

function normalizeTdsLedgerMappingsFromServer(rows: Array<Record<string, unknown>> = []): TdsPayableLedgerMappingRow[] {
  return rows
    .map((row) => {
      const normalized = normalizeChartOfAccountsRowShape(row || {});
      const ledger_name = String(normalized.ledger_name || "").trim();
      if (!ledger_name) return null;
      const hierarchy = String(normalized.hierarchy || "").trim();
      const primary_group = String(normalized.primary_group || "").trim();
      const secondary_group = String(normalized.secondary_group || "").trim();
      const immediate_group = String(normalized.immediate_group || "").trim();
      const category = normalizeCoaCategory((normalized as any)?.category)
        || inferCoaCategory({ ledger_name, hierarchy, primary_group, secondary_group })
        || "Expense";
      const branch = resolveCoaBranch(normalized);
      const row_key = buildTdsLedgerMappingKey(ledger_name, hierarchy, branch);
      if (!row_key) return null;
      const treat_as_tds_payable = normalizeTdsPayableFlag((row as any)?.treat_as_tds_payable);
      const ledger_mapping_category = normalizeLedgerMappingCategory((row as any)?.ledger_mapping_category)
        || (treat_as_tds_payable ? "tds_payable" : "unmapped");
      const main_keyword = pickFirstNonEmptyKeyword(
        (row as any)?.main_keyword,
        (row as any)?.mainKeyword,
        (row as any)?.nature_of_transaction,
        (row as any)?.nature,
      );
      const resolvedTreatAsTdsPayable = isTdsPayableLedgerCategory(ledger_mapping_category) || treat_as_tds_payable;
      const rawMappingUpdate = String((row as any)?.mapping_update || "").trim().toLowerCase();
      const mapping_update: CoaMappingUpdate = rawMappingUpdate === "manual"
        ? "manual"
        : rawMappingUpdate === "auto"
          ? "auto"
          : (ledger_mapping_category !== "unmapped" || resolvedTreatAsTdsPayable)
            ? "manual"
            : "auto";
      const last_updated_at = normalizeDateTimeValue(
        (row as any)?.last_updated_at
        ?? (row as any)?.updated_at
        ?? (row as any)?.last_updated
        ?? "",
      );
      return {
        row_key,
        ledger_name,
        hierarchy,
        primary_group,
        secondary_group,
        immediate_group,
        category: category as CoaCategory,
        branch,
        ledger_mapping_category,
        main_keyword,
        treat_as_tds_payable: resolvedTreatAsTdsPayable,
        mapping_update,
        last_updated_at,
        row_count: Number((row as any)?.row_count || 0),
      } as TdsPayableLedgerMappingRow;
    })
    .filter(Boolean) as TdsPayableLedgerMappingRow[];
}

function preferTdsLedgerMappingOverride(
  existing: TdsPayableLedgerMappingRow | undefined,
  candidate: TdsPayableLedgerMappingRow,
): TdsPayableLedgerMappingRow {
  if (!existing) return candidate;
  const existingTs = Date.parse(String(existing.last_updated_at || ""));
  const candidateTs = Date.parse(String(candidate.last_updated_at || ""));
  if (!Number.isNaN(candidateTs) && (Number.isNaN(existingTs) || candidateTs > existingTs)) return candidate;
  if (!Number.isNaN(existingTs) && (Number.isNaN(candidateTs) || existingTs > candidateTs)) return existing;
  const existingHierarchy = String(existing.hierarchy || "").trim();
  const candidateHierarchy = String(candidate.hierarchy || "").trim();
  if (candidateHierarchy && !existingHierarchy) return candidate;
  if (existingHierarchy && !candidateHierarchy) return existing;
  const existingCount = Number(existing.row_count || 0);
  const candidateCount = Number(candidate.row_count || 0);
  if (candidateCount > existingCount) return candidate;
  return existing;
}

function mergeTdsLedgerMappings(
  rows: ChartOfAccountsPreviewRow[],
  existingMappings: TdsPayableLedgerMappingRow[] = [],
  savedMappings: TdsPayableLedgerMappingRow[] = [],
): TdsPayableLedgerMappingRow[] {
  const overridesByExactKey = new Map<string, TdsPayableLedgerMappingRow>();
  const overridesByIdentity = new Map<string, TdsPayableLedgerMappingRow>();
  [...savedMappings, ...existingMappings].forEach((row) => {
    const key = row.row_key || buildTdsLedgerMappingKey(row.ledger_name, row.hierarchy, row.branch);
    if (!key) return;
    const category = normalizeCoaCategory((row as any)?.category)
      || inferCoaCategory({
        ledger_name: String(row.ledger_name || "").trim(),
        hierarchy: String(row.hierarchy || "").trim(),
        primary_group: String(row.primary_group || "").trim(),
        secondary_group: String(row.secondary_group || "").trim(),
      })
      || "Expense";
    const rowCategory = normalizeLedgerMappingCategory(row.ledger_mapping_category)
      || (row.treat_as_tds_payable ? "tds_payable" : "unmapped");
    const normalizedOverride: TdsPayableLedgerMappingRow = {
      ...row,
      row_key: key,
      category: category as CoaCategory,
      ledger_mapping_category: rowCategory,
      main_keyword: normalizeMainKeywordValue((row as any)?.main_keyword),
      treat_as_tds_payable: isTdsPayableLedgerCategory(rowCategory) || Boolean(row.treat_as_tds_payable),
      mapping_update: row.mapping_update === "manual" ? "manual" : "auto",
      last_updated_at: normalizeDateTimeValue(
        (row as any)?.last_updated_at
        ?? (row as any)?.updated_at
        ?? (row as any)?.last_updated
        ?? "",
      ),
      row_count: Number(row.row_count || 0),
    };
    overridesByExactKey.set(key, normalizedOverride);
    const identityKey = buildTdsLedgerMappingIdentityKey(normalizedOverride.ledger_name, normalizedOverride.branch);
    if (!identityKey) return;
    const preferred = preferTdsLedgerMappingOverride(overridesByIdentity.get(identityKey), normalizedOverride);
    overridesByIdentity.set(identityKey, preferred);
  });
  const byKey = new Map<string, TdsPayableLedgerMappingRow>();
  rows.forEach((rawRow) => {
    const normalized = normalizeChartOfAccountsRowShape(rawRow || {});
    const ledger_name = String(normalized.ledger_name || "").trim();
    if (!ledger_name) return;
    const hierarchy = String(normalized.hierarchy || "").trim();
    const primary_group = String(normalized.primary_group || "").trim();
    const secondary_group = String(normalized.secondary_group || "").trim();
    const immediate_group = String(normalized.immediate_group || "").trim();
    const branch = resolveCoaBranch(normalized);
    const row_key = buildTdsLedgerMappingKey(ledger_name, hierarchy, branch);
    if (!row_key) return;
    const existing = byKey.get(row_key);
    if (existing) {
      existing.row_count += 1;
      return;
    }
    const identityKey = buildTdsLedgerMappingIdentityKey(ledger_name, branch);
    const override = overridesByExactKey.get(row_key) || overridesByIdentity.get(identityKey);
    const category = normalizeCoaCategory((normalized as any)?.category)
      || normalizeCoaCategory((override as any)?.category)
      || inferCoaCategory({ ledger_name, hierarchy, primary_group, secondary_group })
      || "Expense";
    const overrideCategory = normalizeLedgerMappingCategory(override?.ledger_mapping_category)
      || (override?.treat_as_tds_payable ? "tds_payable" : "unmapped");
    const isManualOverride = override?.mapping_update === "manual";
    const derivedAutoCategory = !isManualOverride
      ? deriveLedgerMappingCategoryFromLedger({
          ...normalized,
          ledger_name,
          hierarchy,
          primary_group,
          secondary_group,
          immediate_group,
          category,
        })
      : "";
    const ledgerMappingCategory = isManualOverride
      ? overrideCategory
      : (derivedAutoCategory || overrideCategory || "unmapped");
    const mainKeyword = pickFirstNonEmptyKeyword(
      (normalized as any)?.main_keyword,
      override?.main_keyword,
      (normalized as any)?.nature_of_transaction,
      (normalized as any)?.nature,
    );
    const treatAsTdsPayable = isTdsPayableLedgerCategory(ledgerMappingCategory) || Boolean(override?.treat_as_tds_payable);
    byKey.set(row_key, {
      row_key,
      ledger_name,
      hierarchy,
      primary_group: String(primary_group || override?.primary_group || "").trim(),
      secondary_group: String(secondary_group || override?.secondary_group || "").trim(),
      immediate_group: String(immediate_group || override?.immediate_group || "").trim(),
      category: category as CoaCategory,
      branch: String(branch || override?.branch || "").trim(),
      ledger_mapping_category: ledgerMappingCategory,
      main_keyword: mainKeyword,
      treat_as_tds_payable: treatAsTdsPayable,
      mapping_update: isManualOverride ? "manual" : "auto",
      last_updated_at: normalizeDateTimeValue(override?.last_updated_at),
      row_count: 1,
    });
  });
  return Array.from(byKey.values()).sort((a, b) => {
    const ledgerDiff = a.ledger_name.localeCompare(b.ledger_name, undefined, { sensitivity: "base", numeric: true });
    if (ledgerDiff !== 0) return ledgerDiff;
    const branchDiff = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
    if (branchDiff !== 0) return branchDiff;
    return a.hierarchy.localeCompare(b.hierarchy, undefined, { sensitivity: "base", numeric: true });
  });
}

function normalizeLedgerVoucherMappingsFromServer(rows: Array<Record<string, unknown>> = []): LedgerVoucherMappingRow[] {
  return rows
    .map((row) => {
      const normalized = normalizeLedgerRowShape(row || {});
      const financial_year = normalizeFinancialYearLabel(
        (row as any)?.financial_year
        ?? (row as any)?.fy
        ?? "",
      );
      const branch = String(getLedgerValue(normalized, "branch") ?? "").trim();
      const voucher_type = String(getLedgerValue(normalized, "voucher_type") ?? "").trim();
      if (!voucher_type) return null;
      const row_key = buildLedgerVoucherMappingKey(financial_year, branch, voucher_type);
      if (!row_key) return null;
      const tds_computation_status = normalizeLedgerVoucherMappingStatus((row as any)?.tds_computation_status);
      const mapping_update: CoaMappingUpdate = String((row as any)?.mapping_update || "").trim().toLowerCase() === "manual"
        ? "manual"
        : "auto";
      return {
        row_key,
        financial_year,
        branch,
        voucher_type,
        tds_computation_status,
        mapping_update,
        row_count: Number((row as any)?.row_count || 0),
      } as LedgerVoucherMappingRow;
    })
    .filter(Boolean) as LedgerVoucherMappingRow[];
}

function buildLedgerVoucherMappingSavePayload(
  rows: LedgerVoucherMappingRow[] = [],
  defaultFinancialYear: string = "",
): LedgerVoucherMappingSavePayload[] {
  const scopedFinancialYear = normalizeFinancialYearLabel(defaultFinancialYear);
  const byKey = new Map<string, LedgerVoucherMappingSavePayload>();
  rows.forEach((row) => {
    const voucher_type = String(row.voucher_type || "").trim();
    if (!voucher_type) return;
    const financial_year = normalizeFinancialYearLabel(row.financial_year || scopedFinancialYear) || scopedFinancialYear;
    if (!financial_year) return;
    const branch = String(row.branch || "").trim();
    const key = buildLedgerVoucherMappingKey(financial_year, branch, voucher_type);
    if (!key) return;
    byKey.set(key, {
      financial_year,
      branch,
      voucher_type,
      tds_computation_status: normalizeLedgerVoucherMappingStatus(row.tds_computation_status),
      mapping_update: row.mapping_update === "manual" ? "manual" : "auto",
    });
  });
  return Array.from(byKey.values());
}

function mergeSavedLedgerVoucherMappingRows(
  currentSaved: LedgerVoucherMappingRow[] = [],
  incomingSaved: LedgerVoucherMappingRow[] = [],
  defaultFinancialYear: string = "",
): LedgerVoucherMappingRow[] {
  const scopedFinancialYear = normalizeFinancialYearLabel(defaultFinancialYear);
  const byKey = new Map<string, LedgerVoucherMappingRow>();
  const addRow = (row: LedgerVoucherMappingRow, preferIncoming: boolean) => {
    const voucher_type = String(row.voucher_type || "").trim();
    if (!voucher_type) return;
    const financial_year = normalizeFinancialYearLabel(row.financial_year || scopedFinancialYear) || scopedFinancialYear;
    if (!financial_year) return;
    const branch = String(row.branch || "").trim();
    const key = buildLedgerVoucherMappingKey(financial_year, branch, voucher_type);
    if (!key) return;
    const existing = byKey.get(key);
    if (existing && !preferIncoming) return;
    byKey.set(key, {
      ...(existing || {}),
      ...row,
      row_key: key,
      financial_year,
      branch,
      voucher_type,
      tds_computation_status: normalizeLedgerVoucherMappingStatus(row.tds_computation_status),
      mapping_update: row.mapping_update === "manual" ? "manual" : "auto",
      row_count: Number(existing?.row_count || row.row_count || 0),
    });
  };
  currentSaved.forEach((row) => addRow(row, false));
  incomingSaved.forEach((row) => addRow(row, true));
  return Array.from(byKey.values()).sort((a, b) => {
    const fyDiff = a.financial_year.localeCompare(b.financial_year, undefined, { sensitivity: "base", numeric: true });
    if (fyDiff !== 0) return fyDiff;
    const branchDiff = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
    if (branchDiff !== 0) return branchDiff;
    return a.voucher_type.localeCompare(b.voucher_type, undefined, { sensitivity: "base", numeric: true });
  });
}

function mergeLedgerVoucherMappings(
  rows: LedgerPreviewRow[],
  existingMappings: LedgerVoucherMappingRow[] = [],
  savedMappings: LedgerVoucherMappingRow[] = [],
  defaultFinancialYear: string = "",
): LedgerVoucherMappingRow[] {
  const scopedFinancialYear = normalizeFinancialYearLabel(defaultFinancialYear);
  const overrides = new Map<string, LedgerVoucherMappingRow>();
  const addOverride = (row: LedgerVoucherMappingRow, source: "existing" | "saved") => {
    const financial_year = normalizeFinancialYearLabel((row as any)?.financial_year || scopedFinancialYear);
    const key = row.row_key || buildLedgerVoucherMappingKey(financial_year, row.branch, row.voucher_type);
    if (!key) return;
    const normalizedRow: LedgerVoucherMappingRow = {
      ...row,
      row_key: key,
      financial_year,
      tds_computation_status: normalizeLedgerVoucherMappingStatus(row.tds_computation_status),
      mapping_update: row.mapping_update === "manual" ? "manual" : "auto",
    };
    const current = overrides.get(key);
    if (!current) {
      overrides.set(key, normalizedRow);
      return;
    }
    const currentManual = current.mapping_update === "manual";
    const incomingManual = normalizedRow.mapping_update === "manual";
    if (source === "saved") {
      if (!currentManual || current.tds_computation_status === normalizedRow.tds_computation_status) {
        overrides.set(key, normalizedRow);
      }
      return;
    }
    if (incomingManual || !currentManual) {
      overrides.set(key, normalizedRow);
    }
  };
  existingMappings.forEach((row) => addOverride(row, "existing"));
  savedMappings.forEach((row) => addOverride(row, "saved"));
  const byKey = new Map<string, LedgerVoucherMappingRow>();
  rows.forEach((rawRow) => {
    if ((rawRow as any)?.__row_deleted) return;
    const normalized = normalizeLedgerRowShape(rawRow || {});
    const branch = String(getLedgerValue(normalized, "branch") ?? "").trim();
    const voucher_type = String(getLedgerValue(normalized, "voucher_type") ?? "").trim();
    const financial_year = normalizeFinancialYearLabel(resolveLedgerRowFinancialYear(normalized) || scopedFinancialYear);
    if (!voucher_type) return;
    const row_key = buildLedgerVoucherMappingKey(financial_year, branch, voucher_type);
    if (!row_key) return;
    const existing = byKey.get(row_key);
    if (existing) {
      existing.row_count += 1;
      return;
    }
    const override = overrides.get(row_key);
    byKey.set(row_key, {
      row_key,
      financial_year,
      branch: String(override?.branch || branch || "").trim(),
      voucher_type: String(override?.voucher_type || voucher_type || "").trim(),
      tds_computation_status: normalizeLedgerVoucherMappingStatus(override?.tds_computation_status),
      mapping_update: override?.mapping_update === "manual" ? "manual" : "auto",
      row_count: 1,
    });
  });
  overrides.forEach((row, key) => {
    if (byKey.has(key) || !String(row.voucher_type || "").trim()) return;
    const financial_year = normalizeFinancialYearLabel((row as any)?.financial_year || scopedFinancialYear);
    byKey.set(key, {
      ...row,
      row_key: key,
      financial_year,
      tds_computation_status: normalizeLedgerVoucherMappingStatus(row.tds_computation_status),
      mapping_update: row.mapping_update === "manual" ? "manual" : "auto",
      row_count: Number(row.row_count || 0),
    });
  });
  return Array.from(byKey.values()).sort((a, b) => {
    const branchDiff = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
    if (branchDiff !== 0) return branchDiff;
    return a.voucher_type.localeCompare(b.voucher_type, undefined, { sensitivity: "base", numeric: true });
  });
}

function normalizeChartOfAccountsRowShape(row: Record<string, unknown>): Record<string, unknown> {
  const normalized: Record<string, unknown> = { ...(row || {}) };
  const ledgerName = String(
    normalized.ledger_name
    ?? normalized["Ledger name"]
    ?? normalized["Ledger Name"]
    ?? normalized.books_ledger_name
    ?? normalized["Books Ledger Name"]
    ?? "",
  ).trim();
  const hierarchy = String(
    normalized.hierarchy
    ?? normalized["Hierarchy"]
    ?? normalized.group_name
    ?? normalized["Group Name"]
    ?? normalized.parent_group
    ?? "",
  ).trim();
  const pan = String(
    normalized.pan
    ?? normalized.PAN
    ?? normalized["Pan"]
    ?? normalized["party_pan"]
    ?? "",
  ).trim().toUpperCase();
  const gstin = String(
    normalized.gstin
    ?? normalized.GSTIN
    ?? normalized["Gstin"]
    ?? normalized["party_gstin"]
    ?? "",
  ).trim().toUpperCase();
  const tan = String(
    normalized.tan
    ?? normalized.TAN
    ?? normalized["Tan"]
    ?? normalized["party_tan"]
    ?? "",
  ).trim().toUpperCase();
  const incomingPrimary = String(
    normalized.primary_group
    ?? normalized["primary_group"]
    ?? normalized["Primary Group"]
    ?? normalized["primary group"]
    ?? "",
  ).trim();
  const incomingSecondary = String(
    normalized.secondary_group
    ?? normalized["secondary_group"]
    ?? normalized["Secondary Group"]
    ?? normalized["secondary group"]
    ?? "",
  ).trim();
  const incomingImmediate = String(
    normalized.immediate_group
    ?? normalized["immediate_group"]
    ?? normalized["Immediate Group"]
    ?? normalized["immediate group"]
    ?? normalized.immediateGroup
    ?? "",
  ).trim();
  const derivedGroups = deriveCoaGroups(hierarchy);
  const hasDerivedPrimary = Boolean(String(derivedGroups.primary_group || "").trim());
  const useLedgerAsPrimaryGroup = !incomingPrimary && !hasDerivedPrimary && Boolean(ledgerName);
  const primary_group = incomingPrimary || derivedGroups.primary_group || (useLedgerAsPrimaryGroup ? ledgerName : "");
  const secondary_group = incomingSecondary || derivedGroups.secondary_group;
  const immediate_group = incomingImmediate || derivedGroups.immediate_group;
  const mappedCategory = normalizeCoaCategory(
    normalized.category
    ?? normalized["Category"]
    ?? normalized.coa_category
    ?? normalized.mapped_category
    ?? "",
  );
  const category = (useLedgerAsPrimaryGroup ? ledgerName : "")
    || mappedCategory
    || inferCoaCategory({ ledger_name: ledgerName, hierarchy, primary_group, secondary_group });
  const mappingUpdateRaw = String(
    normalized.mapping_update
    ?? normalized.update_mode
    ?? normalized.update
    ?? normalized["Update"]
    ?? "auto",
  ).trim().toLowerCase();
  const mapping_update: CoaMappingUpdate = mappingUpdateRaw === "manual" ? "manual" : "auto";
  const branch = resolveCoaBranch(normalized);
  normalized.ledger_name = ledgerName;
  normalized.hierarchy = hierarchy;
  normalized.pan = pan;
  normalized.gstin = gstin;
  normalized.tan = tan;
  normalized.primary_group = primary_group;
  normalized.secondary_group = secondary_group;
  normalized.immediate_group = immediate_group;
  normalized.category = category;
  normalized.__category_from_ledger_fallback = useLedgerAsPrimaryGroup;
  normalized.mapping_update = mapping_update;
  normalized.branch = branch;
  return normalized;
}

function withChartOfAccountsUiRows(
  rows: Record<string, unknown>[],
  options: string | { fallbackBranchName?: string; defaultDataSource?: string; defaultUploadedBy?: string; defaultLastUpdatedAt?: string } = "",
): ChartOfAccountsPreviewRow[] {
  const resolvedOptions = typeof options === "string" ? { fallbackBranchName: options } : (options || {});
  const fallbackBranch = String(resolvedOptions.fallbackBranchName || "").trim();
  return (rows || []).map((row, index) => {
    const normalized = normalizeChartOfAccountsRowShape(row || {});
    const existingBranch = String(
      (normalized as any)?.branch
      ?? (normalized as any)?.Branch
      ?? (normalized as any)?.["Branch Name"]
      ?? (normalized as any)?.branch_name
      ?? "",
    ).trim();
    if (!existingBranch && fallbackBranch) {
      normalized.branch = fallbackBranch;
      normalized.Branch = fallbackBranch;
      normalized["Branch Name"] = fallbackBranch;
      normalized.branch_name = fallbackBranch;
    }
    const existing = String((row as any)?.__row_id || "").trim();
    const meta = withUploadMeta(normalized, {
      data_source: resolvedOptions.defaultDataSource,
      uploaded_by: resolvedOptions.defaultUploadedBy,
      last_updated_at: resolvedOptions.defaultLastUpdatedAt,
    });
    return {
      ...normalized,
      data_source: meta.data_source,
      uploaded_by: meta.uploaded_by,
      last_updated_at: meta.last_updated_at,
      __row_id: existing || createChartOfAccountsRowId(row || {}, index),
    } as ChartOfAccountsPreviewRow;
  });
}

function stripTxUiRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(row || {}).forEach(([k, v]) => {
    if (txInternalKeys.has(k) || txUiOnlyKeys.has(k)) return;
    out[k] = v;
  });
  return normalizeTxRowShape(out);
}

function stripLedgerUiRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(row || {}).forEach(([k, v]) => {
    if (txInternalKeys.has(k) || k.startsWith("__")) return;
    out[k] = v;
  });
  return normalizeLedgerRowShape(out);
}

function stripCoaUiRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  Object.entries(row || {}).forEach(([k, v]) => {
    if (txInternalKeys.has(k) || k.startsWith("__")) return;
    out[k] = v;
  });
  return normalizeChartOfAccountsRowShape(out);
}

function withPersistedUploadMeta(payload: Record<string, unknown>, sourceRow: Record<string, unknown>, fallback: { data_source?: string; uploaded_by?: string; last_updated_at?: string }): Record<string, unknown> {
  const meta = withUploadMeta(sourceRow, fallback);
  return {
    ...payload,
    data_source: meta.data_source,
    uploaded_by: meta.uploaded_by,
    last_updated_at: meta.last_updated_at || normalizeDateTimeValue(fallback.last_updated_at || ""),
  };
}

function buildTxSummaryRow(row: TxPreviewRow): Record<string, unknown> {
  const payload = stripTxUiRow(row);
  const withMeta = withPersistedUploadMeta(payload, row, {});
  if (row.__row_deleted) withMeta.__row_deleted = true;
  return withMeta;
}

function buildLedgerSummaryRow(row: LedgerPreviewRow): Record<string, unknown> {
  const payload = stripLedgerUiRow(row);
  const withMeta = withPersistedUploadMeta(payload, row, {});
  if (row.__row_deleted) withMeta.__row_deleted = true;
  return withMeta;
}

function hasTxEditableChanges(base: Record<string, unknown>, next: Record<string, unknown>): boolean {
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(next || {})]);
  for (const key of keys) {
    if (txInternalKeys.has(key) || txUiOnlyKeys.has(key)) continue;
    if (String(base?.[key] ?? "") !== String(next?.[key] ?? "")) return true;
  }
  return false;
}

function getTxEditableChangedFields(base: Record<string, unknown>, next: Record<string, unknown>): string[] {
  const keys = new Set([...Object.keys(base || {}), ...Object.keys(next || {})]);
  const changed = new Set<string>();
  for (const key of keys) {
    if (txInternalKeys.has(key) || txUiOnlyKeys.has(key)) continue;
    if (String(base?.[key] ?? "") === String(next?.[key] ?? "")) continue;
    const canonical = txTemplateToCanonical[key] || key;
    changed.add(canonical);
  }
  return Array.from(changed).sort((a, b) => a.localeCompare(b));
}

function hasCoaEditableChanges(base: Record<string, unknown>, next: Record<string, unknown>): boolean {
  for (const key of coaInlineEditableKeys) {
    if (String(base?.[key] ?? "") !== String(next?.[key] ?? "")) return true;
  }
  return false;
}

function normalizePayloadLookupKey(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function pickFromPayload(payload: Record<string, unknown>, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const value = payload?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value);
    }
  }
  const payloadEntries = Object.entries(payload || {});
  if (!payloadEntries.length) return fallback;
  const normalizedPayloadMap = new Map<string, unknown>();
  payloadEntries.forEach(([rawKey, value]) => {
    const normalizedKey = normalizePayloadLookupKey(rawKey);
    if (!normalizedKey || normalizedPayloadMap.has(normalizedKey)) return;
    normalizedPayloadMap.set(normalizedKey, value);
  });
  for (const key of keys) {
    const normalizedLookup = normalizePayloadLookupKey(key);
    if (!normalizedLookup) continue;
    const value = normalizedPayloadMap.get(normalizedLookup);
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value);
    }
  }
  return fallback;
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
  const month = now.getMonth();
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

function buildFixedFinancialYearOptions(startYear: number, yearCount: number): string[] {
  const safeCount = Math.max(0, Math.floor(yearCount));
  const out: string[] = [];
  for (let offset = 0; offset < safeCount; offset += 1) {
    const normalized = normalizeFinancialYearLabel(formatFinancialYearLabel(startYear + offset));
    if (normalized) out.push(normalized);
  }
  return out;
}

const FIXED_DROPDOWN_FY_OPTIONS = buildFixedFinancialYearOptions(2024, 4);

function financialYearFromDateValue(value: unknown): string {
  const timestamp = ledgerDateSortValue(value);
  if (!Number.isFinite(timestamp) || timestamp === Number.MAX_SAFE_INTEGER) return "";
  const parsed = new Date(timestamp);
  if (Number.isNaN(parsed.getTime())) return "";
  const month = parsed.getUTCMonth();
  const year = parsed.getUTCFullYear();
  const startYear = month >= 3 ? year : year - 1;
  return `${startYear}-${String((startYear + 1) % 100).padStart(2, "0")}`;
}

function resolveLedgerRowFinancialYear(row: Record<string, unknown>): string {
  const explicit = normalizeFinancialYearLabel(
    row.financial_year
    ?? row.accounting_fy
    ?? row.invoice_fy
    ?? row.fy
    ?? "",
  );
  if (financialYearStartYear(explicit) !== null) return explicit;
  const dateCandidates = [
    row.accounting_date,
    row.date,
    row.voucher_date,
    row.invoice_date,
    row.ledger_period_start,
    row.ledger_period_end,
    row.opening_date,
    row.closing_date,
  ];
  for (const candidate of dateCandidates) {
    const fy = financialYearFromDateValue(candidate);
    if (fy) return fy;
  }
  return "";
}

function buildLedgerFinancialYearOptions(
  rows: LedgerPreviewRow[] = [],
  mappings: LedgerVoucherMappingRow[] = [],
  selectedFinancialYear: string = "",
): string[] {
  const fyCandidates: unknown[] = [...FIXED_DROPDOWN_FY_OPTIONS, selectedFinancialYear];
  rows.forEach((row) => {
    fyCandidates.push(resolveLedgerRowFinancialYear(row as Record<string, unknown>));
  });
  mappings.forEach((mapping) => {
    fyCandidates.push(mapping.financial_year);
  });
  const options = buildSortedFinancialYearOptions(fyCandidates);
  return options.length ? options : [...FIXED_DROPDOWN_FY_OPTIONS];
}

function inferSingleLedgerVoucherMappingFinancialYear(rows: LedgerVoucherMappingRow[]): string {
  const years = new Set<string>();
  rows.forEach((row) => {
    const explicit = normalizeFinancialYearLabel(row.financial_year);
    if (explicit) {
      years.add(explicit);
      return;
    }
    const keyFy = normalizeFinancialYearLabel(String(row.row_key || "").split("||")[0] || "");
    if (keyFy) years.add(keyFy);
  });
  if (years.size !== 1) return "";
  return Array.from(years)[0];
}

function inferSingleLedgerPreviewFinancialYear(rows: LedgerPreviewRow[] = []): string {
  const years = new Set<string>();
  rows.forEach((row) => {
    const normalized = normalizeLedgerRowShape(row as Record<string, unknown>);
    const fy = normalizeFinancialYearLabel(resolveLedgerRowFinancialYear(normalized));
    if (fy) years.add(fy);
  });
  if (years.size !== 1) return "";
  return Array.from(years)[0];
}

function isSameFinancialYear(a: unknown, b: unknown): boolean {
  const left = normalizeFinancialYearLabel(a);
  const right = normalizeFinancialYearLabel(b);
  if (!left || !right) return false;
  return left === right;
}

function slugifyKey(value: string): string {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80);
}

const TDS_COMPUTE_DATA_VERSION_STORAGE_KEY = "tds_compute_data_version";
const TDS_COMPUTE_SOURCE_CHANGED_EVENT = "tds-compute-source-changed";
const TDS_COMPUTE_RELEVANT_INGESTION_TYPES = new Set(["transactions", "tds_working", "ledger", "chart_of_accounts"]);

function notifyTdsComputeDataChanged(ingestionType: string, companyId: number) {
  if (!TDS_COMPUTE_RELEVANT_INGESTION_TYPES.has(ingestionType) || typeof window === "undefined") return;
  const version = `${Date.now()}:${ingestionType}:${companyId}`;
  try {
    window.localStorage.setItem(TDS_COMPUTE_DATA_VERSION_STORAGE_KEY, version);
  } catch {
    // Storage may be unavailable in private/embedded contexts; the same-tab event still keeps the page fresh.
  }
  window.dispatchEvent(new CustomEvent(TDS_COMPUTE_SOURCE_CHANGED_EVENT, {
    detail: {
      company_id: companyId,
      ingestion_type: ingestionType,
      version,
    },
  }));
}

function getSelectedEntityContext(): number | null {
  const scoped = (globalThis as any).__TAXLENS_26AS_TDS_SCOPE__;
  if (scoped && typeof scoped === "object") {
    const parsedScoped = Number((scoped as any).companyId ?? (scoped as any).entityId ?? "");
    if (Number.isFinite(parsedScoped) && parsedScoped > 0) return parsedScoped;
  }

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
  const scoped = (globalThis as any).__TAXLENS_26AS_TDS_SCOPE__;
  if (scoped && typeof scoped === "object") {
    const scopedName = String((scoped as any).companyName ?? (scoped as any).entityName ?? "").trim();
    if (scopedName) return scopedName;
  }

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

function normalizeUploadConfigSource(value: unknown): UploadConfigSource {
  const raw = String(value || "").trim().toLowerCase();
  if (raw === "edox_connector" || raw === "edox connector") return "edox_connector";
  if (raw === "edox_books" || raw === "edox books") return "edox_books";
  if (raw === "zoho") return "zoho";
  return "tally";
}

function normalizeUploadConfigBranchMode(value: unknown): UploadConfigBranchMode {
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

function normalizeUploadMatchValue(value: unknown): string {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function removeFilterKey(filters: Record<string, string[]>, key: string): Record<string, string[]> {
  if (!filters[key]?.length) return filters;
  const next = { ...filters };
  delete next[key];
  return next;
}

function deriveBranchNameFromEntityName(entityName: unknown): string {
  const words = String(entityName || "")
    .replace(/[^a-z0-9]+/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "";
  return words.map((word) => word[0]).join("").toUpperCase();
}

function isUploadConfigTallyMatch(uploadedCompanyName: string, configuredTallyName: string): boolean {
  const uploaded = normalizeUploadMatchValue(uploadedCompanyName);
  const configured = normalizeUploadMatchValue(configuredTallyName);
  if (!uploaded || !configured) return false;
  return uploaded === configured;
}

function normalizeUploadConfigMasterRows(rows: Array<Record<string, any>>, entityName: string): UploadConfigMasterRow[] {
  const fallbackBranchName = deriveBranchNameFromEntityName(entityName);
  return (rows || []).map((row) => {
    const payload = (row?.payload || {}) as Record<string, unknown>;
    const source = normalizeUploadConfigSource(payload.source ?? payload.data_source ?? "tally");
    const hasMultipleRaw = payload.has_multiple_branches ?? payload.multiple_branches ?? payload.is_multiple_branch ?? false;
    const hasMultipleBranches = ["yes", "y", "true", "1"].includes(String(hasMultipleRaw || "").trim().toLowerCase());
    let tallyBranchMode = normalizeUploadConfigBranchMode(payload.tally_branch_mode ?? payload.branch_mode ?? payload.tally_mode ?? "");
    let branchName = String(payload.branch_name ?? payload.branch ?? "").trim();
    let tallyName = String(payload.tally_name ?? payload.tally ?? "").trim();

    if (source !== "tally") {
      tallyBranchMode = "";
      branchName = "";
      tallyName = "";
    } else if (!hasMultipleBranches) {
      tallyBranchMode = "";
      branchName = "";
    } else if (tallyBranchMode !== "multiple_tally_per_branch") {
      branchName = "";
    } else if (!branchName && fallbackBranchName) {
      branchName = fallbackBranchName;
    }

    return {
      source,
      has_multiple_branches: source === "tally" ? hasMultipleBranches : false,
      tally_branch_mode: source === "tally" ? tallyBranchMode : "",
      branch_name: branchName,
      tally_name: tallyName,
      status: normalizeUploadConfigStatus(row?.status),
    };
  });
}

async function loadTdsUploadConfigMasterRows(entityId: number | null, entityName: string): Promise<UploadConfigMasterRow[]> {
  const scopedEntityId = getSelectedEntityContext() || entityId || undefined;
  const scopedEntityName = getSelectedEntityNameContext() || entityName;
  const params = scopedEntityId ? { entity_id: scopedEntityId } : undefined;
  let response;
  try {
    response = await tdsApi.listMaster("upload_config", params);
  } catch (error: any) {
    if (!params?.entity_id || Number(error?.response?.status || 0) !== 403) throw error;
    response = await tdsApi.listMaster("upload_config");
  }
  const normalized = normalizeUploadConfigMasterRows(response?.rows || [], scopedEntityName);
  return normalized.filter((row) => row.status !== "deleted");
}

const uploadCompanyLabelTokens = new Set([
  "company",
  "companyname",
  "nameofcompany",
  "companytitle",
  "tally",
  "tallyname",
]);

function isUploadCompanyHeaderCell(value: unknown): boolean {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  const token = normalizeUploadMatchValue(text);
  if (uploadCompanyLabelTokens.has(token)) return true;
  const lower = text.toLowerCase();
  if (lower.includes("company name")) return true;
  if (lower.includes("name of company")) return true;
  if (lower.includes("tally name")) return true;
  if (lower.includes("company") && lower.includes("name")) return true;
  return false;
}

function isLikelyTopRowCompanyCell(value: unknown): boolean {
  const text = String(value || "").replace(/\s+/g, " ").trim();
  if (!text) return false;
  if (isUploadCompanyHeaderCell(text)) return false;
  if (text.length < 3 || text.length > 120) return false;
  if (text.includes(":")) return false;

  const lower = text.toLowerCase();
  if (/\b(gst|pan|cin|tan|pin|address|mobile|phone|email)\b/.test(lower)) return false;
  if (/\b(ledger|voucher|report|summary|statement|register|trial|balance|daybook|day book|profit|loss)\b/.test(lower)) return false;
  if ((text.match(/,/g) || []).length >= 2) return false;
  if ((text.match(/\//g) || []).length >= 2) return false;

  const alphaCount = (text.match(/[a-z]/gi) || []).length;
  if (!alphaCount) return false;
  const digitCount = (text.match(/\d/g) || []).length;
  if (digitCount > Math.max(4, Math.ceil(text.length * 0.25))) return false;

  return true;
}

function extractCompanyNamesFromSheetGrid(grid: unknown[][]): string[] {
  const found = new Map<string, string>();
  const addCandidate = (value: unknown) => {
    const label = String(value || "").replace(/\s+/g, " ").trim();
    if (!label) return;
    const key = normalizeUploadMatchValue(label);
    if (!key || key === "company" || key === "companyname" || key === "tallyname" || key === "tally") return;
    if (!found.has(key)) found.set(key, label);
  };

  const scanLimit = Math.min(grid.length, 80);
  for (let rowIndex = 0; rowIndex < scanLimit; rowIndex += 1) {
    const row = Array.isArray(grid[rowIndex]) ? grid[rowIndex] : [];
    const cells = row.map((value) => String(value ?? "").replace(/\s+/g, " ").trim());
    if (!cells.length) continue;
    for (let colIndex = 0; colIndex < cells.length; colIndex += 1) {
      const cellText = cells[colIndex];
      if (!cellText) continue;

      const inlineMatch = cellText.match(/(?:^|\b)(?:company\s*name|name\s*of\s*company|company|tally\s*name)\s*[:\-]\s*(.+)$/i);
      if (inlineMatch && inlineMatch[1]) addCandidate(inlineMatch[1]);

      if (isUploadCompanyHeaderCell(cellText)) {
        for (let nextIndex = colIndex + 1; nextIndex < cells.length; nextIndex += 1) {
          if (!cells[nextIndex]) continue;
          addCandidate(cells[nextIndex]);
          break;
        }
      }
    }
  }

  // Fallback for files where company/tally name is provided as plain text in top rows
  // (common in Tally exports) without a "Company Name"/"Tally Name" label.
  const topRowLimit = Math.min(grid.length, 10);
  for (let rowIndex = 0; rowIndex < topRowLimit; rowIndex += 1) {
    const row = Array.isArray(grid[rowIndex]) ? grid[rowIndex] : [];
    const firstNonEmpty = row
      .map((value) => String(value ?? "").replace(/\s+/g, " ").trim())
      .find((cell) => Boolean(cell));
    if (!firstNonEmpty) continue;
    if (isLikelyTopRowCompanyCell(firstNonEmpty)) {
      addCandidate(firstNonEmpty);
      break;
    }
  }

  const headerScanLimit = Math.min(grid.length, 20);
  for (let headerRowIndex = 0; headerRowIndex < headerScanLimit; headerRowIndex += 1) {
    const headerRow = Array.isArray(grid[headerRowIndex]) ? grid[headerRowIndex] : [];
    const companyColumns: number[] = [];
    headerRow.forEach((cell, columnIndex) => {
      if (isUploadCompanyHeaderCell(cell)) companyColumns.push(columnIndex);
    });
    if (!companyColumns.length) continue;
    for (const columnIndex of companyColumns) {
      let emptyStreak = 0;
      for (let rowIndex = headerRowIndex + 1; rowIndex < Math.min(grid.length, headerRowIndex + 500); rowIndex += 1) {
        const row = Array.isArray(grid[rowIndex]) ? grid[rowIndex] : [];
        const cell = String(row[columnIndex] ?? "").replace(/\s+/g, " ").trim();
        if (!cell) {
          emptyStreak += 1;
          if (emptyStreak >= 12) break;
          continue;
        }
        emptyStreak = 0;
        addCandidate(cell);
      }
    }
  }

  return Array.from(found.values());
}

const UPLOAD_COMPANY_NAME_SCAN_SHEET_LIMIT = 4;
const UPLOAD_COMPANY_NAME_SCAN_ROW_LIMIT = 650;
const uploadCompanyNameCache = new Map<string, string[]>();

function buildUploadCompanyNameCacheKey(file: File): string {
  return [file.name, file.size, file.lastModified].join("::");
}

async function extractCompanyNamesFromUploadFile(file: File): Promise<string[]> {
  try {
    const cacheKey = buildUploadCompanyNameCacheKey(file);
    const cached = uploadCompanyNameCache.get(cacheKey);
    if (cached) return [...cached];

    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, {
      type: "array",
      raw: false,
      cellText: true,
      // We only need top rows to detect company/tally name.
      sheetRows: UPLOAD_COMPANY_NAME_SCAN_ROW_LIMIT,
    });
    const found = new Map<string, string>();
    const addCandidate = (value: unknown) => {
      const label = String(value || "").replace(/\s+/g, " ").trim();
      if (!label) return;
      const key = normalizeUploadMatchValue(label);
      if (!key || key === "company" || key === "companyname" || key === "tallyname" || key === "tally") return;
      if (!found.has(key)) found.set(key, label);
    };

    for (const sheetName of workbook.SheetNames.slice(0, UPLOAD_COMPANY_NAME_SCAN_SHEET_LIMIT)) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;

      const gridRows = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: false, defval: "" }) as unknown[][];
      extractCompanyNamesFromSheetGrid(gridRows).forEach(addCandidate);
    }
    const result = Array.from(found.values());
    uploadCompanyNameCache.set(cacheKey, result);
    return result;
  } catch {
    return [];
  }
}

export default function DataIngestionPage() {
  const normalizeFilterValue = (v: unknown): string => String(v ?? "").trim();
  const [entityId, setEntityId] = useState<number | null>(() => getSelectedEntityContext());
  const [entityName, setEntityName] = useState<string>(() => getSelectedEntityNameContext());
  const entityIdRef = useRef<number | null>(entityId);
  const entityNameRef = useRef<string>(entityName);
  const [uploadConfigRows, setUploadConfigRows] = useState<UploadConfigMasterRow[]>([]);
  const [uploadConfigLoading, setUploadConfigLoading] = useState(false);
  const [selectedUploadBranch, setSelectedUploadBranch] = useState("");
  const previousSelectedUploadBranchRef = useRef("");
  const [active, setActive] = useState<IngestionType>("transactions");
  const [tracesConsoFetchOpen, setTracesConsoFetchOpen] = useState(false);
  const [booksDataSource, setBooksDataSource] = useState<BooksDataSource>("tally");
  const [booksDataWrapperExpanded, setBooksDataWrapperExpanded] = useState(true);
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [validationProgressText, setValidationProgressText] = useState("");
  const [validationEtaText, setValidationEtaText] = useState("");
  const [validationEtaSeconds, setValidationEtaSeconds] = useState<number | null>(null);
  const [validation, setValidation] = useState<ValidateResponse | null>(null);
  const [previewRows, setPreviewRows] = useState<Record<string, unknown>[]>([]);
  const [splitEntryRows, setSplitEntryRows] = useState<LedgerPreviewRow[]>([]);
  const [splitEntryDirty, setSplitEntryDirty] = useState(false);
  const [mergeEntryRows, setMergeEntryRows] = useState<LedgerPreviewRow[]>([]);
  const [mergeEntryDirty, setMergeEntryDirty] = useState(false);
  const [finalFlowRows, setFinalFlowRows] = useState<LedgerPreviewRow[]>([]);
  const [finalFlowDirty, setFinalFlowDirty] = useState(false);
  const [mergeEntrySelectedFirstLevelEdoxIds, setMergeEntrySelectedFirstLevelEdoxIds] = useState<string[]>([]);
  const [mergeEntryPopupOpen, setMergeEntryPopupOpen] = useState(false);
  const [mergeEntryPopupRightRowIds, setMergeEntryPopupRightRowIds] = useState<Record<string, boolean>>({});
  const [mergeEntryPopupMergedRows, setMergeEntryPopupMergedRows] = useState<LedgerPreviewRow[]>([]);
  const [mergeEntryPopupMergedSourceRowIds, setMergeEntryPopupMergedSourceRowIds] = useState<string[]>([]);
  const [mergeEntryPopupNextFirstLevelSerial, setMergeEntryPopupNextFirstLevelSerial] = useState(1);
  const [mergeEntryHistoryUndo, setMergeEntryHistoryUndo] = useState<MergeEntryHistorySnapshot[]>([]);
  const [mergeEntryHistoryRedo, setMergeEntryHistoryRedo] = useState<MergeEntryHistorySnapshot[]>([]);
  const mergeEntryHistoryApplyingRef = useRef(false);
  const [serverPagedPreviewRows, setServerPagedPreviewRows] = useState<Record<string, unknown>[]>([]);
  const [serverPagedPreviewTotal, setServerPagedPreviewTotal] = useState(0);
  const [serverPagedPreviewLoading, setServerPagedPreviewLoading] = useState(false);
  const [serverPagedPreviewError, setServerPagedPreviewError] = useState("");
  const [txSummaryServerMode, setTxSummaryServerMode] = useState(false);
  const [txSummaryServerJobId, setTxSummaryServerJobId] = useState("");
  const [txSummaryServerTotal, setTxSummaryServerTotal] = useState(0);
  const [txSummaryServerLoading, setTxSummaryServerLoading] = useState(false);
  const [txSummaryServerError, setTxSummaryServerError] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string>("");
  const [, setAmountFormatVersion] = useState(0);
  const [ignoredCount, setIgnoredCount] = useState<number>(0);
  const [structuredData, setStructuredData] = useState<any>(null);
  const [selectedTab, setSelectedTab] = useState<"deductor" | "challans" | "deductees">("deductor");
  const [meta, setMeta] = useState({ fy: "", ay: "", quarter: "", return_type: "" });
  const [savedView, setSavedView] = useState<any>(null);
  const [loadedTracesScope, setLoadedTracesScope] = useState<{
    fy: string;
    ay: string;
    quarter: string;
    return_type: string;
    company_id?: number;
    rows_loaded: number;
    file_count: number;
  } | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [saveConflict, setSaveConflict] = useState<{ show: boolean; existingCount: number }>({ show: false, existingCount: 0 });
  const [challanFilters, setChallanFilters] = useState<Record<string, string[]>>({});
  const [deducteeFilters, setDeducteeFilters] = useState<Record<string, string[]>>({});
  const [sortState, setSortState] = useState<{ table: FilterTable; col: string; dir: "asc" | "desc" } | null>(null);
  const [filterPopup, setFilterPopup] = useState<FilterPopupState>(DEFAULT_FILTER_POPUP_STATE);
  const [filterSearch, setFilterSearch] = useState("");
  const [filterTempSelection, setFilterTempSelection] = useState<string[]>([]);
  const filterSearchInputRef = useRef<HTMLInputElement | null>(null);
  const serverPagedPreviewRequestIdRef = useRef(0);
  const txSummaryServerRequestIdRef = useRef(0);
  const [savedOptions, setSavedOptions] = useState<{ fy: string[]; ay: string[]; quarter: string[]; return_type: string[] }>({
    fy: [],
    ay: [],
    quarter: [],
    return_type: [],
  });
  const [txSearch, setTxSearch] = useState("");
  const [txSortBy, setTxSortBy] = useState("voucher_no");
  const [txSortDir, setTxSortDir] = useState<"asc" | "desc">("asc");
  const [txPage, setTxPage] = useState(1);
  const [txFy, setTxFy] = useState("");
  const [txBasis, setTxBasis] = useState<"accounting" | "invoice">("accounting");
  const [txFyOptions, setTxFyOptions] = useState<string[]>(FIXED_DROPDOWN_FY_OPTIONS);
  const [ledgerPage, setLedgerPage] = useState(1);
  const [shouldAutoLoadLedgerSavedData, setShouldAutoLoadLedgerSavedData] = useState(true);
  const [ledgerTransactionPage, setLedgerTransactionPage] = useState(1);
  const [ledgerFy, setLedgerFy] = useState("");
  const [ledgerFyOptions, setLedgerFyOptions] = useState<string[]>(FIXED_DROPDOWN_FY_OPTIONS);
  const [txLoadedKeys, setTxLoadedKeys] = useState<string[]>([]);
  const [ledgerLoadedKeys, setLedgerLoadedKeys] = useState<string[]>([]);
  const [txFilters, setTxFilters] = useState<Record<string, string[]>>({});
  const [ledgerTransactionFilters, setLedgerTransactionFilters] = useState<Record<string, string[]>>({});
  const [ledgerBalanceFilters, setLedgerBalanceFilters] = useState<Record<string, string[]>>({});
  const [ledgerReportFilters, setLedgerReportFilters] = useState<Record<string, string[]>>({});
  const [mergeLeftRowFilters, setMergeLeftRowFilters] = useState<Record<string, string[]>>({});
  const [mergeRightRowFilters, setMergeRightRowFilters] = useState<Record<string, string[]>>({});
  const [mergeLeftTotalsFilters, setMergeLeftTotalsFilters] = useState<Record<string, string[]>>({});
  const [mergeRightTotalsFilters, setMergeRightTotalsFilters] = useState<Record<string, string[]>>({});
  const [mergeLeftHiddenRowColumns, setMergeLeftHiddenRowColumns] = useState<Record<string, boolean>>({});
  const [mergeRightHiddenRowColumns, setMergeRightHiddenRowColumns] = useState<Record<string, boolean>>({});
  const [mergeLeftHiddenTotalsColumns, setMergeLeftHiddenTotalsColumns] = useState<Record<string, boolean>>({});
  const [mergeRightHiddenTotalsColumns, setMergeRightHiddenTotalsColumns] = useState<Record<string, boolean>>({});
  const [ledgerReportDifferenceOnly, setLedgerReportDifferenceOnly] = useState(false);
  const [ledgerReportViewType, setLedgerReportViewType] = useState<LedgerReportViewType>("debit_credit_diff");
  const [ledgerViewTab, setLedgerViewTab] = useState<LedgerViewTab>("preview");
  const [ledgerNarrationExpanded, setLedgerNarrationExpanded] = useState<Record<string, boolean>>({});
  const [splitLedgerNarrationExpanded, setSplitLedgerNarrationExpanded] = useState<Record<string, boolean>>({});
  const [mergeLedgerNarrationExpanded, setMergeLedgerNarrationExpanded] = useState<Record<string, boolean>>({});
  const [finalFlowLedgerNarrationExpanded, setFinalFlowLedgerNarrationExpanded] = useState<Record<string, boolean>>({});
  const [ledgerTransactionMapEditing, setLedgerTransactionMapEditing] = useState<Record<string, boolean>>({});
  const [ledgerTransactionMapDrafts, setLedgerTransactionMapDrafts] = useState<Record<string, string>>({});
  const [ledgerTransactionEffectDrafts, setLedgerTransactionEffectDrafts] = useState<Record<string, string>>({});
  const [ledgerTransactionSourceOverrides, setLedgerTransactionSourceOverrides] = useState<Record<string, LedgerTransactionSourceOverride>>({});
  const [keywordSelectedYear, setKeywordSelectedYear] = useState<string>(() => getCurrentFinancialYearLabel());
  const [keywordMasterRows, setKeywordMasterRows] = useState<MasterRecordRow[]>([]);
  const [keywordApplicabilityRows, setKeywordApplicabilityRows] = useState<MasterRecordRow[]>([]);
  const [keywordEditableRows, setKeywordEditableRows] = useState<KeywordEditableRow[]>([]);
  const [keywordNatureOptions, setKeywordNatureOptions] = useState<string[]>([]);
  const [keywordInputDrafts, setKeywordInputDrafts] = useState<Record<string, string>>({});
  const [keywordLoading, setKeywordLoading] = useState(false);
  const [keywordSaving, setKeywordSaving] = useState(false);
  const [keywordMessage, setKeywordMessage] = useState("");
  const [keywordError, setKeywordError] = useState("");
  const [ledgerVoucherMappingRows, setLedgerVoucherMappingRows] = useState<LedgerVoucherMappingRow[]>([]);
  const [ledgerVoucherSavedMappings, setLedgerVoucherSavedMappings] = useState<LedgerVoucherMappingRow[]>([]);
  const [ledgerVoucherSavingMappings, setLedgerVoucherSavingMappings] = useState(false);
  const [txSummaryOpen, setTxSummaryOpen] = useState(false);
  const [txSummaryItems, setTxSummaryItems] = useState<TxSaveSummaryItem[]>([]);
  const [txSummarySelection, setTxSummarySelection] = useState<Record<string, boolean>>({});
  const [txSummaryFailures, setTxSummaryFailures] = useState<Record<string, string>>({});
  const [txSummarySubmitting, setTxSummarySubmitting] = useState(false);
  const [txSummarySearch, setTxSummarySearch] = useState("");
  const [txSummaryCategoryFilter, setTxSummaryCategoryFilter] = useState<"all" | TxSaveSummaryCategory>("all");
  const [txSummarySortBy, setTxSummarySortBy] = useState<TxSaveSummarySortBy>("category");
  const [txSummarySortDir, setTxSummarySortDir] = useState<TxSaveSummarySortDir>("asc");
  const [txSummaryPage, setTxSummaryPage] = useState(1);
  const [txSummaryPageSize, setTxSummaryPageSize] = useState(10);
  const [txDuplicateSaveMode, setTxDuplicateSaveMode] = useState<"overwrite" | "append">("overwrite");
  const [txSummarySourceRows, setTxSummarySourceRows] = useState<TxPreviewRow[]>([]);
  const [txSummaryRowEditing, setTxSummaryRowEditing] = useState<Record<string, boolean>>({});
  const [txSummaryRowDrafts, setTxSummaryRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [txRowEditing, setTxRowEditing] = useState<Record<string, boolean>>({});
  const [txRowDrafts, setTxRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [txRowBaselines, setTxRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [txRowUndoSnapshots, setTxRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [splitTxRowEditing, setSplitTxRowEditing] = useState<Record<string, boolean>>({});
  const [splitTxRowDrafts, setSplitTxRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [splitTxRowBaselines, setSplitTxRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [splitTxRowUndoSnapshots, setSplitTxRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [splitEntryActiveSession, setSplitEntryActiveSession] = useState<SplitEntryActiveSession | null>(null);
  const [splitEntryExpandedParents, setSplitEntryExpandedParents] = useState<Record<string, boolean>>({});
  const [mergeTxRowEditing, setMergeTxRowEditing] = useState<Record<string, boolean>>({});
  const [mergeTxRowDrafts, setMergeTxRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [mergeTxRowBaselines, setMergeTxRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [mergeTxRowUndoSnapshots, setMergeTxRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [finalFlowTxRowEditing, setFinalFlowTxRowEditing] = useState<Record<string, boolean>>({});
  const [finalFlowTxRowDrafts, setFinalFlowTxRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [finalFlowTxRowBaselines, setFinalFlowTxRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [finalFlowTxRowUndoSnapshots, setFinalFlowTxRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const [mergeEntryActiveSession, setMergeEntryActiveSession] = useState<SplitEntryActiveSession | null>(null);
  const [mergeEntryExpandedParents, setMergeEntryExpandedParents] = useState<Record<string, boolean>>({});
  const [finalFlowActiveSession, setFinalFlowActiveSession] = useState<SplitEntryActiveSession | null>(null);
  const [finalFlowExpandedParents, setFinalFlowExpandedParents] = useState<Record<string, boolean>>({});
  const [txExporting, setTxExporting] = useState(false);
  const [ledgerExporting, setLedgerExporting] = useState(false);
  const [txRefreshingSaved, setTxRefreshingSaved] = useState(false);
  const [ledgerRefreshingSaved, setLedgerRefreshingSaved] = useState(false);
  const ledgerSavedAutoloadCacheRef = useRef<{
    key: string;
    cachedAt: number;
    result: LedgerSavedLoadResult;
  } | null>(null);
  const ledgerSavedInFlightRef = useRef<Map<string, Promise<LedgerSavedLoadResult | null>>>(new Map());
  const ledgerCoaReferenceAutoloadCacheRef = useRef<{
    key: string;
    cachedAt: number;
    result: LedgerCoaReferenceLoadResult;
  } | null>(null);
  const ledgerCoaReferenceInFlightRef = useRef<Map<string, Promise<LedgerCoaReferenceLoadResult | null>>>(new Map());
  const ledgerVoucherMappingAutoloadCacheRef = useRef<{
    key: string;
    cachedAt: number;
    result: LedgerVoucherMappingRow[];
  } | null>(null);
  const ledgerVoucherMappingInFlightRef = useRef<Map<string, Promise<LedgerVoucherMappingRow[] | null>>>(new Map());
  const ledgerVoucherMappingRequestVersionRef = useRef(0);
  const ledgerCoaReferenceLoadedKeyRef = useRef<string>("");
  const ledgerVoucherLoadedKeyRef = useRef<string>("");
  const [coaSearch, setCoaSearch] = useState("");
  const [coaPage, setCoaPage] = useState(1);
  const [coaFilters, setCoaFilters] = useState<Record<string, string[]>>({});
  const [tdsLedgerFilters, setTdsLedgerFilters] = useState<Record<string, string[]>>({});
  const [tdsKeywordFilters, setTdsKeywordFilters] = useState<Record<string, string[]>>({});
  const [tdsLedgerPage, setTdsLedgerPage] = useState(1);
  const [tdsKeywordPage, setTdsKeywordPage] = useState(1);
  const [coaViewTab, setCoaViewTab] = useState<CoaViewTab>("preview");
  const [coaMappingRows, setCoaMappingRows] = useState<CoaMappingRow[]>([]);
  const [coaSavedMappings, setCoaSavedMappings] = useState<CoaMappingRow[]>([]);
  const [ledgerCoaPreviewRows, setLedgerCoaPreviewRows] = useState<ChartOfAccountsPreviewRow[]>([]);
  const [tdsLedgerMappingRows, setTdsLedgerMappingRows] = useState<TdsPayableLedgerMappingRow[]>([]);
  const [tdsLedgerSavedMappings, setTdsLedgerSavedMappings] = useState<TdsPayableLedgerMappingRow[]>([]);
  const [tdsLedgerSelection, setTdsLedgerSelection] = useState<Record<string, boolean>>({});
  const [tdsKeywordSelection, setTdsKeywordSelection] = useState<Record<string, boolean>>({});
  const [tdsLedgerAiBusy, setTdsLedgerAiBusy] = useState<Record<string, boolean>>({});
  const [tdsLedgerAiSuggestions, setTdsLedgerAiSuggestions] = useState<Record<string, TdsLedgerAiSuggestion>>({});
  const [tdsLedgerAiBulkRunning, setTdsLedgerAiBulkRunning] = useState(false);
  const [tdsKeywordAiBusy, setTdsKeywordAiBusy] = useState<Record<string, boolean>>({});
  const [tdsKeywordAiSuggestions, setTdsKeywordAiSuggestions] = useState<Record<string, TdsKeywordAiSuggestion>>({});
  const [tdsKeywordAiBulkRunning, setTdsKeywordAiBulkRunning] = useState(false);
  const [tdsLedgerBulkAction, setTdsLedgerBulkAction] = useState<LedgerMappingCategory>("tds_payable");
  const [tdsKeywordFy, setTdsKeywordFy] = useState<string>(() => normalizeFinancialYearLabel(getCurrentFinancialYearLabel()));
  const [tdsKeywordBulkAction, setTdsKeywordBulkAction] = useState("");
  const [tdsKeywordOptions, setTdsKeywordOptions] = useState<string[]>([]);
  const [tdsLedgerSavingMappings, setTdsLedgerSavingMappings] = useState(false);
  const [coaEditingPrimary, setCoaEditingPrimary] = useState<string>("");
  const [coaLoadingSaved, setCoaLoadingSaved] = useState(false);
  const [coaSavingMappings, setCoaSavingMappings] = useState(false);
  const [coaSummaryOpen, setCoaSummaryOpen] = useState(false);
  const [coaSummaryItems, setCoaSummaryItems] = useState<CoaSaveSummaryItem[]>([]);
  const [coaSummarySourceRows, setCoaSummarySourceRows] = useState<ChartOfAccountsPreviewRow[]>([]);
  const [coaSummarySelection, setCoaSummarySelection] = useState<Record<string, boolean>>({});
  const [coaSummarySearch, setCoaSummarySearch] = useState("");
  const [coaSummaryCategoryFilter, setCoaSummaryCategoryFilter] = useState<"all" | CoaSaveSummaryCategory>("all");
  const [coaSummaryPage, setCoaSummaryPage] = useState(1);
  const [coaSummaryPageSize, setCoaSummaryPageSize] = useState(15);
  const [coaSummarySubmitting, setCoaSummarySubmitting] = useState(false);
  const [saveProgressPopup, setSaveProgressPopup] = useState<SaveProgressPopupState>({
    open: false,
    stage: "saving",
    percent: 0,
    label: "",
  });
  const saveProgressIntervalRef = useRef<number | null>(null);
  const saveProgressHideTimeoutRef = useRef<number | null>(null);
  const [deleteProgressPopup, setDeleteProgressPopup] = useState<DeleteProgressPopupState>({
    open: false,
    stage: "deleting",
    percent: 0,
    label: "",
  });
  const deleteProgressIntervalRef = useRef<number | null>(null);
  const deleteProgressHideTimeoutRef = useRef<number | null>(null);
  const [coaDeleteConfirm, setCoaDeleteConfirm] = useState<CoaDeleteConfirmState>({
    open: false,
    record_keys: [],
    total_rows: 0,
  });
  const [coaDeleting, setCoaDeleting] = useState(false);
  const [coaDuplicateSaveMode, setCoaDuplicateSaveMode] = useState<"overwrite" | "append">("overwrite");
  const [coaExportingSummary, setCoaExportingSummary] = useState(false);
  const [coaRowEditing, setCoaRowEditing] = useState<Record<string, boolean>>({});
  const [coaRowDrafts, setCoaRowDrafts] = useState<Record<string, Record<string, unknown>>>({});
  const [coaRowBaselines, setCoaRowBaselines] = useState<Record<string, Record<string, unknown>>>({});
  const [coaRowUndoSnapshots, setCoaRowUndoSnapshots] = useState<Record<string, Record<string, unknown>>>({});
  const txPageSize = 25;
  const ledgerPageSize = 200;
  const ledgerTransactionPageSize = 200;
  const coaPageSize = 200;
  const tdsLedgerPageSize = 200;
  const deferredTxSearch = useDeferredValue(txSearch);
  const deferredCoaSearch = useDeferredValue(coaSearch);
  const isTracesMode = active === "traces";
  const isLedgerMode = active === "ledger";
  const isChartOfAccountsMode = active === "chart_of_accounts";
  const isTransactionMode = active === "transactions" || active === "tds_working";
  const isServerPagedPreview = Boolean((validation as any)?.preview_truncated && String((validation as any)?.validation_job_id || "").trim());
  const isServerPagedTransactionPreview = Boolean(isServerPagedPreview && isTransactionMode);
  const isServerPagedLedgerPreview = Boolean(isServerPagedPreview && isLedgerMode);
  const isLedgerPreviewLikeTab = ledgerViewTab === "preview" || ledgerViewTab === "split_entry" || ledgerViewTab === "merge_entry" || ledgerViewTab === "final_flow";
  const isMergeEntryView = isLedgerMode && ledgerViewTab === "merge_entry";
  const isFinalFlowView = isLedgerMode && ledgerViewTab === "final_flow";
  const isSplitEntryView = isLedgerMode && (ledgerViewTab === "split_entry" || ledgerViewTab === "merge_entry" || ledgerViewTab === "final_flow");
  const activeSplitEntryLabel = isMergeEntryView ? "Merge Entry" : isFinalFlowView ? "Final Flow" : "Split Entry";
  const needsLedgerVoucherMappings = isLedgerMode && (ledgerViewTab === "transactions" || ledgerViewTab === "voucher_mapping");
  const activeLedgerTxRowEditing = isSplitEntryView
    ? (isMergeEntryView ? mergeTxRowEditing : isFinalFlowView ? finalFlowTxRowEditing : splitTxRowEditing)
    : txRowEditing;
  const activeLedgerTxRowDrafts = isSplitEntryView
    ? (isMergeEntryView ? mergeTxRowDrafts : isFinalFlowView ? finalFlowTxRowDrafts : splitTxRowDrafts)
    : txRowDrafts;
  const activeLedgerTxRowBaselines = isSplitEntryView
    ? (isMergeEntryView ? mergeTxRowBaselines : isFinalFlowView ? finalFlowTxRowBaselines : splitTxRowBaselines)
    : txRowBaselines;
  const activeLedgerTxRowUndoSnapshots = isSplitEntryView
    ? (isMergeEntryView ? mergeTxRowUndoSnapshots : isFinalFlowView ? finalFlowTxRowUndoSnapshots : splitTxRowUndoSnapshots)
    : txRowUndoSnapshots;
  const activeLedgerNarrationExpanded = isSplitEntryView
    ? (isMergeEntryView ? mergeLedgerNarrationExpanded : isFinalFlowView ? finalFlowLedgerNarrationExpanded : splitLedgerNarrationExpanded)
    : ledgerNarrationExpanded;
  const activeSplitEntryRows = isMergeEntryView ? mergeEntryRows : isFinalFlowView ? finalFlowRows : splitEntryRows;
  const activeSplitEntryActiveSession = isMergeEntryView ? mergeEntryActiveSession : isFinalFlowView ? finalFlowActiveSession : splitEntryActiveSession;
  const activeSplitEntryExpandedParents = isMergeEntryView ? mergeEntryExpandedParents : isFinalFlowView ? finalFlowExpandedParents : splitEntryExpandedParents;
  const ingestionApiType: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts" = active;
  const transactionIngestionType: "transactions" | "tds_working" = active === "tds_working" ? "tds_working" : "transactions";
  const saveSummaryIngestionType: "transactions" | "tds_working" | "ledger" = isLedgerMode ? "ledger" : transactionIngestionType;
  const activeColumnLabels: Record<string, string> = isLedgerMode
    ? { ...txColumnLabels, ...ledgerColumnLabels, ...ledgerReportColumnLabels }
    : isChartOfAccountsMode
      ? (coaViewTab === "tds_ledger"
        ? { ...chartOfAccountsColumnLabels, ...tdsLedgerMappingColumnLabels }
        : coaViewTab === "keyword_mapping"
          ? { ...chartOfAccountsColumnLabels, ...tdsKeywordMappingColumnLabels }
        : { ...chartOfAccountsColumnLabels })
      : txColumnLabels;
  const activeGroup = getIngestionGroup(active);
  const activeGroupLabel = ingestionGroupTabs.find((tab) => tab.key === activeGroup)?.label || "Data Ingestion";
  const entityDisplayName = entityName || (entityId ? `Entity ${entityId}` : "Select Entity / Company");
  const entityBranchFallback = useMemo(() => deriveBranchNameFromEntityName(entityName), [entityName]);
  const isBooksDataGroup = activeGroup === "books_data";
  const canUploadBooksData = supportsBooksUpload(booksDataSource);
  const showUploadTypeSwitch = isBooksDataGroup && (booksDataSource === "tally" || booksDataSource === "zoho");
  const showBooksUploadTabs = isBooksDataGroup && canUploadBooksData && (booksDataSource === "tally" || booksDataSource === "zoho");
  const canUploadActiveBooksTab = isBooksDataGroup ? supportsBooksTabForSource(active, booksDataSource) : true;
  const hideBooksDataUploadActions = isBooksDataGroup && !canUploadActiveBooksTab;
  const showBooksDataWrapperContent = booksDataWrapperExpanded;
  const previewTableHeightStyle = {
    height: booksDataWrapperExpanded ? "20rem" : "clamp(18rem, calc(100vh - 24rem), 38rem)",
  } as const;
  const activeUploadConfigRows = useMemo(
    () => uploadConfigRows.filter((row) => row.status === "active"),
    [uploadConfigRows],
  );
  const activeTallyUploadConfigRows = useMemo(
    () => activeUploadConfigRows.filter((row) => row.source === "tally"),
    [activeUploadConfigRows],
  );
  const primaryUploadConfigRow = useMemo(
    () => (booksDataSource === "tally" ? activeTallyUploadConfigRows[0] : activeUploadConfigRows[0]) || null,
    [activeUploadConfigRows, activeTallyUploadConfigRows, booksDataSource],
  );
  const isUploadConfigPerBranchMode = useMemo(
    () =>
      Boolean(
        primaryUploadConfigRow
        && primaryUploadConfigRow.source === "tally"
        && primaryUploadConfigRow.has_multiple_branches
        && primaryUploadConfigRow.tally_branch_mode === "multiple_tally_per_branch",
      ),
    [primaryUploadConfigRow],
  );
  const uploadConfigBranchOptions = useMemo(() => {
    if (!isUploadConfigPerBranchMode) return [];
    const unique = new Map<string, string>();
    activeUploadConfigRows.forEach((row) => {
      const branch = String(row.branch_name || "").trim();
      if (!branch) return;
      const key = normalizeUploadMatchValue(branch);
      if (!key || unique.has(key)) return;
      unique.set(key, branch);
    });
    return Array.from(unique.values()).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
  }, [activeUploadConfigRows, isUploadConfigPerBranchMode]);
  const isAllUploadBranchesSelected = selectedUploadBranch === ALL_UPLOAD_BRANCHES_VALUE;
  const selectedUploadBranchName = isAllUploadBranchesSelected ? "" : selectedUploadBranch.trim();
  const selectedBranchUploadConfigRow = useMemo(() => {
    if (!isUploadConfigPerBranchMode) return null;
    const branchToken = normalizeUploadMatchValue(selectedUploadBranchName);
    if (!branchToken) return null;
    return (
      activeUploadConfigRows.find((row) => normalizeUploadMatchValue(row.branch_name) === branchToken)
      || null
    );
  }, [activeUploadConfigRows, isUploadConfigPerBranchMode, selectedUploadBranchName]);
  const selectedBranchExpectedTallyName = useMemo(
    () => String(selectedBranchUploadConfigRow?.tally_name || "").trim(),
    [selectedBranchUploadConfigRow],
  );
  const branchNoExpectedTallyName = useMemo(() => {
    const row = activeTallyUploadConfigRows.find((item) =>
      !item.has_multiple_branches && String(item.tally_name || "").trim());
    return String(row?.tally_name || "").trim();
  }, [activeTallyUploadConfigRows]);
  const primaryExpectedTallyName = useMemo(
    () => {
      if (primaryUploadConfigRow?.source === "tally") {
        return String(primaryUploadConfigRow?.tally_name || "").trim();
      }
      const fallback = activeTallyUploadConfigRows.find((row) => String(row.tally_name || "").trim());
      return String(fallback?.tally_name || "").trim();
    },
    [primaryUploadConfigRow, activeTallyUploadConfigRows],
  );
  const expectedTallyNameForCurrentUpload = useMemo(
    () => {
      if (isUploadConfigPerBranchMode) return selectedBranchExpectedTallyName;
      if (branchNoExpectedTallyName) return branchNoExpectedTallyName;
      if (primaryExpectedTallyName) return primaryExpectedTallyName;
      const fallback = activeTallyUploadConfigRows.find((row) => String(row.tally_name || "").trim());
      return String(fallback?.tally_name || "").trim();
    },
    [
      isUploadConfigPerBranchMode,
      selectedBranchExpectedTallyName,
      branchNoExpectedTallyName,
      primaryExpectedTallyName,
      activeTallyUploadConfigRows,
    ],
  );
  const shouldShowBranchSelector = booksDataSource === "tally" && isUploadConfigPerBranchMode && (isChartOfAccountsMode || isLedgerMode);
  const uploadBranchFallback = shouldShowBranchSelector && isAllUploadBranchesSelected ? "" : entityBranchFallback;
  const currentFinancialYear = useMemo(() => getCurrentFinancialYearLabel(), []);
  const keywordYearOptions = useMemo(() => {
    const fromRows = keywordMasterRows
      .map((row) => toDisplayFinancialYearLabel(row.payload?.financial_year || row.payload?.financialYear || ""))
      .filter(Boolean);
    const baseOptions = buildFinancialYearWindow(keywordSelectedYear);
    return Array.from(new Set([keywordSelectedYear, currentFinancialYear, ...baseOptions, ...fromRows]))
      .filter(Boolean)
      .sort((a, b) => {
        const left = financialYearStartYear(a);
        const right = financialYearStartYear(b);
        if (left !== null && right !== null) return left - right;
        if (left !== null) return -1;
        if (right !== null) return 1;
        return a.localeCompare(b);
      });
  }, [keywordMasterRows, keywordSelectedYear, currentFinancialYear]);
  const tdsKeywordFyOptions = useMemo(() => {
    const normalized = buildSortedFinancialYearOptions([
      tdsKeywordFy,
      currentFinancialYear,
      ...FIXED_DROPDOWN_FY_OPTIONS,
      ...buildFinancialYearWindow(tdsKeywordFy),
    ]);
    return normalized.length
      ? normalized
      : [normalizeFinancialYearLabel(getCurrentFinancialYearLabel())].filter(Boolean);
  }, [tdsKeywordFy, currentFinancialYear]);

  const clearSaveProgressTimers = () => {
    if (saveProgressIntervalRef.current !== null) {
      window.clearInterval(saveProgressIntervalRef.current);
      saveProgressIntervalRef.current = null;
    }
    if (saveProgressHideTimeoutRef.current !== null) {
      window.clearTimeout(saveProgressHideTimeoutRef.current);
      saveProgressHideTimeoutRef.current = null;
    }
  };

  const resetSaveProgressPopup = () => {
    clearSaveProgressTimers();
    setSaveProgressPopup({
      open: false,
      stage: "saving",
      percent: 0,
      label: "",
    });
  };

  const clearDeleteProgressTimers = () => {
    if (deleteProgressIntervalRef.current !== null) {
      window.clearInterval(deleteProgressIntervalRef.current);
      deleteProgressIntervalRef.current = null;
    }
    if (deleteProgressHideTimeoutRef.current !== null) {
      window.clearTimeout(deleteProgressHideTimeoutRef.current);
      deleteProgressHideTimeoutRef.current = null;
    }
  };

  const resetDeleteProgressPopup = () => {
    clearDeleteProgressTimers();
    setDeleteProgressPopup({
      open: false,
      stage: "deleting",
      percent: 0,
      label: "",
    });
  };

  const startDeleteProgressPopup = (label: string) => {
    clearDeleteProgressTimers();
    setDeleteProgressPopup({
      open: true,
      stage: "deleting",
      percent: DELETE_PROGRESS_START_PERCENT,
      label,
    });
    deleteProgressIntervalRef.current = window.setInterval(() => {
      setDeleteProgressPopup((prev) => {
        if (!prev.open || prev.stage !== "deleting" || prev.percent >= DELETE_PROGRESS_CAP_PERCENT) {
          return prev;
        }
        const remaining = DELETE_PROGRESS_CAP_PERCENT - prev.percent;
        const bump = Math.max(1, Math.ceil(remaining / 5));
        return { ...prev, percent: Math.min(DELETE_PROGRESS_CAP_PERCENT, prev.percent + bump) };
      });
    }, DELETE_PROGRESS_TICK_MS);
  };

  const updateDeleteProgressPopup = (percent: number, label?: string) => {
    const safePercent = Math.min(DELETE_PROGRESS_CAP_PERCENT, Math.max(1, Math.round(percent)));
    setDeleteProgressPopup((prev) => {
      if (!prev.open || prev.stage !== "deleting") return prev;
      return {
        ...prev,
        percent: Math.max(prev.percent, safePercent),
        label: label || prev.label,
      };
    });
  };

  const completeDeleteProgressPopup = () => {
    clearDeleteProgressTimers();
    setDeleteProgressPopup((prev) => ({
      ...prev,
      open: true,
      stage: "deleted",
      percent: 100,
    }));
    deleteProgressHideTimeoutRef.current = window.setTimeout(() => {
      setDeleteProgressPopup({
        open: false,
        stage: "deleting",
        percent: 0,
        label: "",
      });
    }, DELETE_PROGRESS_HIDE_DELAY_MS);
  };

  const startSaveProgressPopup = (label: string) => {
    clearSaveProgressTimers();
    setSaveProgressPopup({
      open: true,
      stage: "saving",
      percent: SAVE_PROGRESS_START_PERCENT,
      label,
    });
    saveProgressIntervalRef.current = window.setInterval(() => {
      setSaveProgressPopup((prev) => {
        if (!prev.open || prev.stage !== "saving" || prev.percent >= SAVE_PROGRESS_CAP_PERCENT) {
          return prev;
        }
        const remaining = SAVE_PROGRESS_CAP_PERCENT - prev.percent;
        const bump = Math.max(1, Math.ceil(remaining / 5));
        return { ...prev, percent: Math.min(SAVE_PROGRESS_CAP_PERCENT, prev.percent + bump) };
      });
    }, SAVE_PROGRESS_TICK_MS);
  };

  const updateSaveProgressPopup = (percent: number, label?: string) => {
    const safePercent = Math.min(SAVE_PROGRESS_CAP_PERCENT, Math.max(1, Math.round(percent)));
    setSaveProgressPopup((prev) => {
      if (!prev.open || prev.stage !== "saving") return prev;
      return {
        ...prev,
        percent: Math.max(prev.percent, safePercent),
        label: label || prev.label,
      };
    });
  };

  const completeSaveProgressPopup = () => {
    clearSaveProgressTimers();
    setSaveProgressPopup((prev) => ({
      ...prev,
      open: true,
      stage: "saved",
      percent: 100,
    }));
    saveProgressHideTimeoutRef.current = window.setTimeout(() => {
      setSaveProgressPopup({
        open: false,
        stage: "saving",
        percent: 0,
        label: "",
      });
    }, SAVE_PROGRESS_HIDE_DELAY_MS);
  };

  useEffect(
    () =>
      onAmountDecimalPreferenceChange(() => {
        setAmountFormatVersion((version) => version + 1);
      }),
    [],
  );
  useEffect(
    () => () => {
      clearSaveProgressTimers();
      clearDeleteProgressTimers();
    },
    [],
  );
  useEffect(() => {
    setLedgerNarrationExpanded({});
    setSplitLedgerNarrationExpanded({});
    setMergeLedgerNarrationExpanded({});
    setFinalFlowLedgerNarrationExpanded({});
    setMergeLeftRowFilters({});
    setMergeRightRowFilters({});
    setMergeLeftTotalsFilters({});
    setMergeRightTotalsFilters({});
    setMergeLeftHiddenRowColumns({});
    setMergeRightHiddenRowColumns({});
    setMergeLeftHiddenTotalsColumns({});
    setMergeRightHiddenTotalsColumns({});
    setLedgerBalanceFilters({});
    setLedgerReportFilters({});
    setLedgerTransactionMapEditing({});
    setLedgerTransactionMapDrafts({});
    setLedgerTransactionEffectDrafts({});
    setLedgerTransactionSourceOverrides({});
    setSplitTxRowEditing({});
    setSplitTxRowDrafts({});
    setSplitTxRowBaselines({});
    setSplitTxRowUndoSnapshots({});
    setMergeTxRowEditing({});
    setMergeTxRowDrafts({});
    setMergeTxRowBaselines({});
    setMergeTxRowUndoSnapshots({});
    setFinalFlowTxRowEditing({});
    setFinalFlowTxRowDrafts({});
    setFinalFlowTxRowBaselines({});
    setFinalFlowTxRowUndoSnapshots({});
    setFinalFlowTxRowEditing({});
    setFinalFlowTxRowDrafts({});
    setFinalFlowTxRowBaselines({});
    setFinalFlowTxRowUndoSnapshots({});
    setFinalFlowTxRowEditing({});
    setFinalFlowTxRowDrafts({});
    setFinalFlowTxRowBaselines({});
    setFinalFlowTxRowUndoSnapshots({});
    setSplitEntryActiveSession(null);
    setSplitEntryExpandedParents({});
    setMergeEntryActiveSession(null);
    setMergeEntryExpandedParents({});
    setFinalFlowActiveSession(null);
    setFinalFlowExpandedParents({});
    setMergeEntrySelectedFirstLevelEdoxIds([]);
    setMergeEntryPopupOpen(false);
    setMergeEntryPopupRightRowIds({});
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
    setMergeEntryPopupNextFirstLevelSerial(1);
    setMergeEntryHistoryUndo([]);
    setMergeEntryHistoryRedo([]);
    setFinalFlowRows([]);
    setFinalFlowDirty(false);
  }, [active, validation?.upload_id]);

  useEffect(() => {
    const shouldSyncSplitRows =
      isSplitEntryView
      || splitEntryRows.length > 0
      || mergeEntrySelectedFirstLevelEdoxIds.length > 0;
    if (!isLedgerMode || splitEntryDirty || !shouldSyncSplitRows) return;
    // Keep split rows linked to current preview snapshot to avoid expensive full-row cloning
    // on every split/merge/final tab open for large uploads.
    setSplitEntryRows((previewRows || []) as LedgerPreviewRow[]);
  }, [isLedgerMode, isSplitEntryView, previewRows, splitEntryDirty, splitEntryRows.length, mergeEntrySelectedFirstLevelEdoxIds.length]);
  useEffect(() => {
    const shouldSyncMergeRows =
      isMergeEntryView
      || isFinalFlowView
      || mergeEntryRows.length > 0
      || mergeEntrySelectedFirstLevelEdoxIds.length > 0;
    if (!isLedgerMode || mergeEntryDirty || !shouldSyncMergeRows) return;
    if (mergeEntryHistoryApplyingRef.current) {
      mergeEntryHistoryApplyingRef.current = false;
      return;
    }
    setMergeEntryRows(buildMergeEntryRowsFromSplit((splitEntryRows || []) as LedgerPreviewRow[]));
    setMergeEntryHistoryUndo([]);
    setMergeEntryHistoryRedo([]);
  }, [
    isLedgerMode,
    isMergeEntryView,
    isFinalFlowView,
    splitEntryRows,
    mergeEntryDirty,
    mergeEntryRows.length,
    mergeEntrySelectedFirstLevelEdoxIds.length,
  ]);
  useEffect(() => {
    const shouldSyncFinalFlowRows =
      isFinalFlowView
      || finalFlowRows.length > 0
      || mergeEntrySelectedFirstLevelEdoxIds.length > 0;
    if (!isLedgerMode || !shouldSyncFinalFlowRows) return;
    setFinalFlowRows(buildFinalFlowRowsFromMerge((mergeEntryRows || []) as LedgerPreviewRow[], mergeEntrySelectedFirstLevelEdoxIds));
    if (finalFlowDirty) setFinalFlowDirty(false);
  }, [
    isLedgerMode,
    isFinalFlowView,
    mergeEntryRows,
    mergeEntrySelectedFirstLevelEdoxIds,
    finalFlowDirty,
    finalFlowRows.length,
  ]);
  useEffect(() => {
    let maxFirstLevelSerial = 0;
    (mergeEntryRows || []).forEach((row) => {
      const serial = extractMergeEntryFirstLevelSerialFromEdoxId(String((row as any)?.edox_id || ""));
      if (serial > maxFirstLevelSerial) maxFirstLevelSerial = serial;
    });
    if (maxFirstLevelSerial <= 0) return;
    setMergeEntryPopupNextFirstLevelSerial((prev) => Math.max(prev, maxFirstLevelSerial + 1));
  }, [mergeEntryRows]);
  useEffect(() => {
    if (isMergeEntryView) return;
    setMergeEntryPopupOpen(false);
  }, [isMergeEntryView]);
  useEffect(() => {
    if (!mergeEntryPopupOpen) return;
    if (mergeEntrySelectedFirstLevelEdoxIds.length > 0) return;
    setMergeEntryPopupOpen(false);
    setMergeEntryPopupRightRowIds({});
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
  }, [mergeEntryPopupOpen, mergeEntrySelectedFirstLevelEdoxIds.length]);

  useEffect(() => {
    if (booksDataSource !== "tally") {
      setUploadConfigRows([]);
      setUploadConfigLoading(false);
      return;
    }

    let cancelled = false;
    (async () => {
      setUploadConfigLoading(true);
      try {
        const rows = await loadTdsUploadConfigMasterRows(entityId, entityName);
        if (cancelled) return;
        setUploadConfigRows(rows);
      } catch {
        if (cancelled) return;
        setUploadConfigRows([]);
      } finally {
        if (!cancelled) setUploadConfigLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [booksDataSource, entityId, entityName]);

  useEffect(() => {
    if (!shouldShowBranchSelector) {
      setSelectedUploadBranch("");
      return;
    }
    setSelectedUploadBranch((prev) => {
      if (
        prev === ALL_UPLOAD_BRANCHES_VALUE
        || (prev && uploadConfigBranchOptions.some((option) => normalizeUploadMatchValue(option) === normalizeUploadMatchValue(prev)))
      ) {
        return prev;
      }
      return uploadConfigBranchOptions.length ? ALL_UPLOAD_BRANCHES_VALUE : "";
    });
  }, [shouldShowBranchSelector, uploadConfigBranchOptions]);

  useEffect(() => {
    previousSelectedUploadBranchRef.current = "";
  }, [entityId, entityName]);

  useEffect(() => {
    const validationUploadId = String(validation?.upload_id || "");
    const isSavedPreview = validationUploadId.startsWith("saved-");
    if (isSavedPreview && shouldShowBranchSelector) return;

    const currentBranch = (
      shouldShowBranchSelector
        ? selectedUploadBranchName
        : (selectedUploadBranchName || deriveBranchNameFromEntityName(entityName))
    ).trim();
    const previousBranch = previousSelectedUploadBranchRef.current.trim();
    previousSelectedUploadBranchRef.current = currentBranch;
    if (!currentBranch) return;
    if (!isLedgerMode && !isChartOfAccountsMode) return;

    const currentToken = normalizeUploadMatchValue(currentBranch);
    const previousToken = normalizeUploadMatchValue(previousBranch);
    const shouldForceCurrentBranch =
      !shouldShowBranchSelector
      && booksDataSource === "tally"
      && Boolean(currentToken);

    const applyBranchUpdate = (rows: Array<Record<string, unknown>>) => {
      if (!rows.length) return rows;
      let changed = false;
      const nextRows = rows.map((row) => {
        const existingBranch = String(
          (row as any)?.branch
          ?? (row as any)?.Branch
          ?? (row as any)?.["Branch Name"]
          ?? (row as any)?.branch_name
          ?? "",
        ).trim();
        const branchToken = normalizeUploadMatchValue(existingBranch);
        const shouldReplace =
          shouldForceCurrentBranch
          || shouldShowBranchSelector
          || !branchToken
          || (previousToken && branchToken === previousToken);
        if (!shouldReplace) return row;

        const alreadySet =
          branchToken === currentToken
          && String((row as any)?.Branch || "").trim() === currentBranch
          && String((row as any)?.["Branch Name"] || "").trim() === currentBranch
          && String((row as any)?.branch_name || "").trim() === currentBranch;
        if (alreadySet) return row;

        changed = true;
        return {
          ...row,
          branch: currentBranch,
          Branch: currentBranch,
          "Branch Name": currentBranch,
          branch_name: currentBranch,
        };
      });
      return changed ? nextRows : rows;
    };

    setPreviewRows((prevRows) => applyBranchUpdate(prevRows));
    if (isLedgerMode) {
      setSplitEntryRows((prevRows) => applyBranchUpdate(prevRows) as LedgerPreviewRow[]);
      setMergeEntryRows((prevRows) => applyBranchUpdate(prevRows) as LedgerPreviewRow[]);
      setFinalFlowRows((prevRows) => applyBranchUpdate(prevRows) as LedgerPreviewRow[]);
    }
  }, [selectedUploadBranchName, entityName, isLedgerMode, isChartOfAccountsMode, shouldShowBranchSelector, booksDataSource, previewRows, validation?.upload_id]);

  async function loadLedgerKeywordMasters(options?: { silent?: boolean }) {
    const scopedEntityId = getSelectedEntityContext() || entityId || undefined;
    if (!options?.silent) {
      setKeywordMessage("");
      setKeywordError("");
    }
    setKeywordLoading(true);
    try {
      const [keywordResponse, applicabilityResponse] = await Promise.all([
        tdsApi.listMaster("keyword", { entity_id: scopedEntityId }),
        tdsApi.listMaster("applicability", { entity_id: scopedEntityId }),
      ]);
      setKeywordMasterRows((keywordResponse?.rows || []) as MasterRecordRow[]);
      setKeywordApplicabilityRows((applicabilityResponse?.rows || []) as MasterRecordRow[]);
      if (!options?.silent) setKeywordMessage("Keyword mappings loaded.");
    } catch (error: any) {
      setKeywordMasterRows([]);
      setKeywordApplicabilityRows([]);
      setKeywordEditableRows([]);
      setKeywordNatureOptions([]);
      setKeywordInputDrafts({});
      setKeywordError(error?.response?.data?.detail || error?.message || "Unable to load keyword mappings.");
    } finally {
      setKeywordLoading(false);
    }
  }

  async function loadCoaKeywordOptions(options?: { silent?: boolean; fy?: string }) {
    const scopedEntityId = getSelectedEntityContext() || entityId || undefined;
    const selectedFy = normalizeFinancialYearLabel(options?.fy || tdsKeywordFy);
    try {
      const applicabilityResponse = await tdsApi.listMaster("applicability", { entity_id: scopedEntityId });
      const optionMap = new Map<string, string>();
      defaultApplicabilityNatures.forEach((item) => {
        const normalized = String(item || "").trim();
        if (!normalized) return;
        const key = normalized.toLowerCase();
        if (!optionMap.has(key)) optionMap.set(key, normalized);
      });
      ((applicabilityResponse?.rows || []) as MasterRecordRow[]).forEach((row) => {
        if (String(row.status || "").trim().toLowerCase() === "deleted") return;
        const rowFy = normalizeFinancialYearLabel(
          (row.payload as any)?.financial_year
          ?? (row.payload as any)?.financialYear
          ?? "",
        );
        if (selectedFy && rowFy && rowFy !== selectedFy) return;
        const nature = pickFromPayload(
          row.payload || {},
          ["nature_of_transaction", "natureOfTransaction", "transaction_nature", "nature of transaction", "nature"],
          "",
        );
        const normalized = String(nature || "").trim();
        if (!normalized) return;
        const key = normalized.toLowerCase();
        if (!optionMap.has(key)) optionMap.set(key, normalized);
      });
      const optionsList = Array.from(optionMap.values()).sort((a, b) => a.localeCompare(b));
      setTdsKeywordOptions(optionsList);
      setTdsKeywordBulkAction((prev) => {
        const current = normalizeMainKeywordValue(prev);
        if (!current) return "";
        return optionsList.some((option) => option.trim().toLowerCase() === current.toLowerCase()) ? current : "";
      });
    } catch (error: any) {
      setTdsKeywordOptions([]);
      setTdsKeywordBulkAction("");
      if (!options?.silent) {
        setMessage(error?.response?.data?.detail || error?.message || "Unable to load Main Keyword options.");
      }
    }
  }

  useEffect(() => {
    const mapped = (keywordMasterRows || [])
      .filter((row) => {
        const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
        return !keywordSelectedYear || isSameFinancialYear(fy, keywordSelectedYear);
      })
      .map((row, idx) => {
        const rawKeywords = row.payload?.keywords ?? row.payload?.keyword_set ?? row.payload?.nature_keywords ?? row.payload?.keyword ?? "";
        const normalizedKeywords = Array.isArray(rawKeywords)
          ? rawKeywords.map((x: unknown) => String(x).trim()).filter(Boolean).join(", ")
          : normalizeKeywordCsv(String(rawKeywords || ""));
        return {
          local_id: `kw-ledger-${row.id || row.record_key || idx}`,
          record_key: String(row.record_key || ""),
          nature: pickFromPayload(row.payload || {}, ["nature_of_transaction", "nature", "natureOfTransaction", "transaction_nature"], ""),
          keywords: normalizedKeywords,
          financial_year: String(row.payload?.financial_year || row.payload?.financialYear || keywordSelectedYear || "").trim(),
          status: normalizeKeywordStatus(row.status),
          is_new: false,
          is_editing: false,
        } as KeywordEditableRow;
      });
    setKeywordEditableRows(mapped);
    setKeywordInputDrafts({});
  }, [keywordMasterRows, keywordSelectedYear]);

  useEffect(() => {
    const optionMap = new Map<string, string>();
    const addOption = (value: unknown) => {
      const next = String(value || "").trim();
      if (!next) return;
      const key = next.toLowerCase();
      if (!optionMap.has(key)) optionMap.set(key, next);
    };
    defaultApplicabilityNatures.forEach(addOption);
    (keywordMasterRows || []).forEach((row) => {
      if (String(row.status || "").trim().toLowerCase() === "deleted") return;
      const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
      if (keywordSelectedYear && fy && !isSameFinancialYear(fy, keywordSelectedYear)) return;
      addOption(pickFromPayload(row.payload || {}, ["nature_of_transaction", "nature", "natureOfTransaction", "transaction_nature"], ""));
    });
    (keywordApplicabilityRows || []).forEach((row) => {
      if (String(row.status || "").trim().toLowerCase() === "deleted") return;
      const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
      if (keywordSelectedYear && fy && !isSameFinancialYear(fy, keywordSelectedYear)) return;
      addOption(pickFromPayload(row.payload || {}, ["nature_of_transaction", "natureOfTransaction", "transaction_nature", "nature"], ""));
    });
    setKeywordNatureOptions(Array.from(optionMap.values()).sort((a, b) => a.localeCompare(b)));
  }, [keywordMasterRows, keywordApplicabilityRows, keywordSelectedYear]);

  useEffect(() => {
    if (!isLedgerMode || ledgerViewTab !== "keyword") return;
    void loadLedgerKeywordMasters({ silent: true });
  }, [isLedgerMode, ledgerViewTab, entityId]);

  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "keyword_mapping") return;
    void loadCoaKeywordOptions({ silent: true, fy: tdsKeywordFy });
  }, [isChartOfAccountsMode, coaViewTab, entityId, tdsKeywordFy]);

  const resolveTransactionDataSource = (ingestionType: IngestionType): string => {
    if (ingestionType === "tds_working") return "TDS Working Upload";
    return getBooksUploadSourceLabel(booksDataSource, ingestionType);
  };

  const fyToAy = (fy: string): string => {
    const m = /^(\d{4})-(\d{2})$/.exec((fy || "").trim());
    if (!m) return "";
    const start = Number(m[1]) + 1;
    const end2 = String((Number(m[2]) + 1) % 100).padStart(2, "0");
    return `${start}-${end2}`;
  };

  const tracesSummary = useMemo(() => {
    const s = validation?.summary || structuredData?.summary || {};
    return {
      challans: Number(s.total_challans || s.challan_count || 0),
      deductees: Number(s.total_deductees || s.deductee_count || 0),
      tax: Number(s.total_tax || 0),
    };
  }, [validation, structuredData]);

  const fyOptions = useMemo(() => {
    const set = new Set<string>(["2023-24", "2024-25", "2025-26", "2026-27"]);
    (savedOptions.fy || []).forEach((x) => x && set.add(x));
    if (meta.fy) set.add(meta.fy);
    return Array.from(set).sort();
  }, [savedOptions.fy, meta.fy]);
  const quarterOptions = useMemo(() => {
    const set = new Set<string>(["Q1", "Q2", "Q3", "Q4"]);
    (savedOptions.quarter || []).forEach((x) => x && set.add(x));
    if (meta.quarter) set.add(meta.quarter);
    return Array.from(set);
  }, [savedOptions.quarter, meta.quarter]);
  const returnTypeOptions = useMemo(() => {
    const set = new Set<string>(["24Q", "26Q", "27Q", "27EQ"]);
    (savedOptions.return_type || []).forEach((x) => x && set.add(x));
    if (meta.return_type) set.add(meta.return_type);
    return Array.from(set);
  }, [savedOptions.return_type, meta.return_type]);

  const challanRows = useMemo(() => {
    const batchHeader = structuredData?.batch_header || {};
    return (structuredData?.challans || []).map((row: any) => {
      const challan = row || {};
      const details = challan?.challan_details || challan || {};
      const deductees = Array.isArray(challan?.deductees) ? challan.deductees : [];
      return {
        ...details,
        ...challan,
        deductees,
        batch_no: challan?.batch_no ?? details?.batch_no ?? "",
        challan_serial_index: challan?.challan_serial_index ?? details?.challan_serial_index ?? details?.challan_serial_no ?? "",
        challan_date: challan?.challan_date ?? details?.challan_date ?? details?.booking_date ?? "",
        deductee_count: challan?.deductee_count ?? details?.deductee_count ?? deductees.length,
        financial_year: challan?.financial_year ?? details?.financial_year ?? batchHeader?.financial_year ?? "",
        quarter: challan?.quarter ?? details?.quarter ?? batchHeader?.quarter ?? "",
        return_type: challan?.return_type ?? details?.return_type ?? batchHeader?.return_type ?? "",
      };
    });
  }, [structuredData]);
  const deducteeRows = useMemo(() => {
    const batchHeader = structuredData?.batch_header || {};
    return (structuredData?.challans || []).flatMap((row: any) => {
      const challan = row || {};
      const details = challan?.challan_details || challan || {};
      const deductees = Array.isArray(challan?.deductees) ? challan.deductees : [];
      const financialYear = challan?.financial_year ?? details?.financial_year ?? batchHeader?.financial_year ?? "";
      const quarter = challan?.quarter ?? details?.quarter ?? batchHeader?.quarter ?? "";
      const returnType = challan?.return_type ?? details?.return_type ?? batchHeader?.return_type ?? "";
      const challanSerialIndex = challan?.challan_serial_index ?? details?.challan_serial_index ?? details?.challan_serial_no ?? "";
      const challanDate = challan?.challan_date ?? details?.challan_date ?? details?.booking_date ?? "";
      return deductees.map((deductee: any) => ({
        ...details,
        ...deductee,
        challan_serial_index: challanSerialIndex,
        challan_date: challanDate,
        financial_year: financialYear,
        quarter,
        return_type: returnType,
      }));
    });
  }, [structuredData]);
  const filteredChallanRows = useMemo(
    () =>
      challanRows.filter((r: any) => {
        if (meta.fy && String(r.financial_year || "") !== meta.fy) return false;
        if (meta.quarter && String(r.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(r.return_type || "") !== meta.return_type) return false;
        for (const [k, selected] of Object.entries(challanFilters)) {
          if (selected?.length) {
            const value = normalizeFilterValue(k === "deductee_count" ? r?.deductee_count ?? r?.deductees?.length ?? 0 : r?.[k]);
            const normalizedSelected = selected.map((x) => normalizeFilterValue(x));
            if (!normalizedSelected.includes(value)) return false;
          }
        }
        return true;
      }),
    [challanRows, meta, challanFilters],
  );
  const filteredDeducteeRows = useMemo(
    () =>
      deducteeRows.filter((r: any) => {
        if (meta.fy && String(r.financial_year || "") !== meta.fy) return false;
        if (meta.quarter && String(r.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(r.return_type || "") !== meta.return_type) return false;
        for (const [k, selected] of Object.entries(deducteeFilters)) {
          if (selected?.length) {
            const value = normalizeFilterValue(r?.[k]);
            const normalizedSelected = selected.map((x) => normalizeFilterValue(x));
            if (!normalizedSelected.includes(value)) return false;
          }
        }
        return true;
      }),
    [deducteeRows, meta, deducteeFilters],
  );

  const buildScopedFilterOptions = <TRow,>({
    rows,
    col,
    filters,
    resolveValue,
    includeRow,
  }: {
    rows: TRow[];
    col: string;
    filters: Record<string, string[]>;
    resolveValue: (row: TRow, key: string) => string;
    includeRow?: (row: TRow) => boolean;
  }): string[] => {
    const normalizedFilterSet = buildNormalizedFilterSet(filters, normalizeFilterValue);
    const scopedRows = rows.filter((row) => {
      if (includeRow && !includeRow(row)) return false;
      for (const [key, selectedValues] of Object.entries(normalizedFilterSet)) {
        if (key === col || !selectedValues?.size) continue;
        const rowValue = resolveValue(row, key);
        if (!selectedValues.has(rowValue)) return false;
      }
      return true;
    });
    const selectedValues = filters[col] || [];
    const optionValues = [
      ...scopedRows.map((row) => resolveValue(row, col)),
      ...selectedValues,
    ].map((value) => normalizeFilterValue(value)).filter(Boolean);
    return Array.from(new Set(optionValues)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  };

  const getChallanOptionsForColumn = (col: string): string[] =>
    buildScopedFilterOptions({
      rows: challanRows,
      col,
      filters: challanFilters,
      resolveValue: (row: any, key: string) => normalizeFilterValue(
        key === "deductee_count" ? row?.deductee_count ?? row?.deductees?.length ?? 0 : row?.[key],
      ),
      includeRow: (row: any) => {
        if (meta.fy && String(row.financial_year || "") !== meta.fy) return false;
        if (meta.quarter && String(row.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(row.return_type || "") !== meta.return_type) return false;
        return true;
      },
    });

  const getDeducteeOptionsForColumn = (col: string): string[] =>
    buildScopedFilterOptions({
      rows: deducteeRows,
      col,
      filters: deducteeFilters,
      resolveValue: (row: any, key: string) => normalizeFilterValue(row?.[key]),
      includeRow: (row: any) => {
        if (meta.fy && String(row.financial_year || "") !== meta.fy) return false;
        if (meta.quarter && String(row.quarter || "") !== meta.quarter) return false;
        if (meta.return_type && String(row.return_type || "") !== meta.return_type) return false;
        return true;
      },
    });

  const sortedChallanRows = useMemo(() => {
    const rows = [...filteredChallanRows];
    if (!sortState || sortState.table !== "challan") return rows;
    rows.sort((a: any, b: any) => {
      const av = String(sortState.col === "deductee_count" ? (a?.deductee_count ?? a?.deductees?.length ?? 0) : (a?.[sortState.col] ?? ""));
      const bv = String(sortState.col === "deductee_count" ? (b?.deductee_count ?? b?.deductees?.length ?? 0) : (b?.[sortState.col] ?? ""));
      return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
    return rows;
  }, [filteredChallanRows, sortState]);

  const sortedDeducteeRows = useMemo(() => {
    const rows = [...filteredDeducteeRows];
    if (!sortState || sortState.table !== "deductee") return rows;
    rows.sort((a: any, b: any) => {
      const av = String(a?.[sortState.col] ?? "");
      const bv = String(b?.[sortState.col] ?? "");
      return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
    return rows;
  }, [filteredDeducteeRows, sortState]);

  const closeFilterPopup = () => {
    setFilterPopup(DEFAULT_FILTER_POPUP_STATE);
    setFilterSearch("");
  };

  const ledgerValidationErrorsBySourceRow = useMemo(() => {
    const grouped = new Map<number, string[]>();
    if (!isLedgerMode) return grouped;
    (validation?.errors || []).forEach((issue) => {
      const rowNumber = Number((issue as any)?.row_number || 0);
      if (!rowNumber) return;
      const message = normalizeValidationIssueMessage(issue as any);
      if (!message) return;
      const bucket = grouped.get(rowNumber) || [];
      bucket.push(message);
      grouped.set(rowNumber, bucket);
    });
    return grouped;
  }, [isLedgerMode, validation?.errors]);
  const ledgerReportRows = useMemo<LedgerReportRow[]>(() => {
    if (!isLedgerMode || ledgerViewTab !== "report") return [];
    const splitRows = (splitEntryRows || []) as LedgerPreviewRow[];
    const hasSplitEntryExclusions = splitRows.some((row) => (
      Boolean((row as any)?.__row_deleted)
      || Boolean((row as any)?.__split_excluded_saved_locked)
    ));
    const rows = (hasSplitEntryExclusions ? splitRows : ((previewRows || []) as LedgerPreviewRow[]));
    const baselineSnapshots = hasSplitEntryExclusions ? splitTxRowUndoSnapshots : txRowUndoSnapshots;
    const reportRows: LedgerReportRow[] = [];
    rows.forEach((row, index) => {
      const rowId = String(row?.__row_id || `ledger-${index}`);
      const sourceRowNumber = Number((row as any)?.__source_row_number || index + 2);
      const baseline = baselineSnapshots[rowId] || {};
      const current = stripLedgerUiRow(row || {});
      const changed = Boolean(Object.keys(baseline).length) && hasTxEditableChanges(baseline, current);
      const changedFields = changed ? getTxEditableChangedFields(baseline, current) : [];
      const rowValidationErrors = Array.from(new Set(ledgerValidationErrorsBySourceRow.get(sourceRowNumber) || []));
      const invalid = String((row as any)?.status || "").trim().toLowerCase() === "invalid" || rowValidationErrors.length > 0;
      const deleted = Boolean((row as any)?.__row_deleted);
      if (!changed && !invalid && !deleted) return;
      let reportType: LedgerReportType = "invalid";
      if (deleted) reportType = "deleted";
      else if (changed && invalid) reportType = "changed_invalid";
      else if (changed) reportType = "changed";
      else reportType = "invalid";
      reportRows.push({
        row_id: rowId,
        source_row_number: sourceRowNumber,
        report_type: reportType,
        status: String((row as any)?.status || ""),
        changed_fields: changedFields,
        validation_errors: rowValidationErrors,
        baseline_data: baseline,
        current_data: current,
      });
    });
    const rank: Record<LedgerReportType, number> = { changed_invalid: 1, invalid: 2, changed: 3, deleted: 4 };
    return reportRows.sort((a, b) => {
      const diff = rank[a.report_type] - rank[b.report_type];
      if (diff !== 0) return diff;
      return a.source_row_number - b.source_row_number;
    });
  }, [isLedgerMode, ledgerViewTab, previewRows, splitEntryRows, txRowUndoSnapshots, splitTxRowUndoSnapshots, ledgerValidationErrorsBySourceRow]);
  const ledgerReportCounts = useMemo(
    () => ({
      total: ledgerReportRows.length,
      changed_invalid: ledgerReportRows.filter((row) => row.report_type === "changed_invalid").length,
      invalid: ledgerReportRows.filter((row) => row.report_type === "invalid").length,
      changed: ledgerReportRows.filter((row) => row.report_type === "changed").length,
      deleted: ledgerReportRows.filter((row) => row.report_type === "deleted").length,
    }),
    [ledgerReportRows],
  );
  const ledgerChangedInvalidReportRows = useMemo(
    () => ledgerReportRows.filter((row) => row.report_type !== "deleted"),
    [ledgerReportRows],
  );
  const ledgerExclusionReportRows = useMemo(
    () => ledgerReportRows.filter((row) => row.report_type === "deleted"),
    [ledgerReportRows],
  );
  const ledgerBlankVoucherReportRows = useMemo<LedgerBlankVoucherReportRow[]>(() => {
    if (!isLedgerMode || ledgerViewTab !== "report") return [];
    const splitRows = (splitEntryRows || []) as LedgerPreviewRow[];
    const hasSplitEntryExclusions = splitRows.some((row) => (
      Boolean((row as any)?.__row_deleted)
      || Boolean((row as any)?.__split_excluded_saved_locked)
    ));
    const rows = (hasSplitEntryExclusions ? splitRows : ((previewRows || []) as LedgerPreviewRow[]));
    const reportRows = rows
      .map((row, index) => {
        const current = normalizeLedgerRowShape(stripLedgerUiRow(row || {}));
        const voucherNo = String(getLedgerValue(current, "voucher_no") || "").trim();
        if (!isBlankVoucherNoValue(voucherNo)) return null;
        return {
          row_id: String((row as any)?.__row_id || `ledger-blank-vch-${index}`),
          source_row_number: Number((row as any)?.__source_row_number || index + 2),
          status: String((row as any)?.status || ""),
          deleted: Boolean((row as any)?.__row_deleted) || Boolean((row as any)?.__split_excluded_saved_locked),
          current_data: current,
        };
      })
      .filter((row): row is LedgerBlankVoucherReportRow => Boolean(row));
    return reportRows.sort((a, b) => a.source_row_number - b.source_row_number);
  }, [isLedgerMode, ledgerViewTab, previewRows, splitEntryRows]);
  const resolveLedgerExclusionReportFilterValue = (row: LedgerReportRow, col: string): string => {
    const current = normalizeLedgerRowShape(row.current_data || {});
    if (col === "report_type") return normalizeFilterValue("Deleted / Excluded");
    if (col === "row") return normalizeFilterValue(row.source_row_number);
    if (col === "status") return normalizeFilterValue(row.status || "");
    if (col === "exclusion_details") {
      const details = row.validation_errors.length
        ? row.validation_errors.join(" | ")
        : "Marked as excluded/deleted in preview.";
      return normalizeFilterValue(details);
    }
    if (col === "branch") return normalizeFilterValue(getLedgerValue(current, "branch"));
    if (col === "accounting_date") return normalizeFilterValue(getLedgerValue(current, "accounting_date"));
    if (col === "voucher_type") return normalizeFilterValue(getLedgerValue(current, "voucher_type"));
    if (col === "voucher_no") return normalizeFilterValue(getLedgerValue(current, "voucher_no"));
    if (col === "ref_data") return normalizeFilterValue(getLedgerValue(current, "ref_data"));
    if (col === "ref_no") return normalizeFilterValue(getLedgerValue(current, "ref_no"));
    if (col === "books_ledger_name") return normalizeFilterValue(getLedgerValue(current, "books_ledger_name"));
    if (col === "debit_amount") return normalizeFilterValue(getLedgerValue(current, "debit_amount"));
    if (col === "credit_amount") return normalizeFilterValue(getLedgerValue(current, "credit_amount"));
    return normalizeFilterValue((current as any)?.[col]);
  };
  const ledgerExclusionFilteredRows = useMemo(() => {
    const normalizedLedgerReportFilters = buildNormalizedFilterSet(ledgerReportFilters, normalizeFilterValue);
    const filtered = ledgerExclusionReportRows.filter((row) => {
      for (const [key, selectedValues] of Object.entries(normalizedLedgerReportFilters)) {
        if (!selectedValues?.size) continue;
        const value = resolveLedgerExclusionReportFilterValue(row, key);
        if (!selectedValues.has(value)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === "ledger_report" && sortState.col) {
      const sortCol = sortState.col;
      const numericColumns = new Set(["row", "debit_amount", "credit_amount"]);
      if (numericColumns.has(sortCol)) {
        sorted.sort((a, b) => {
          const av = Number(resolveLedgerExclusionReportFilterValue(a, sortCol) || 0);
          const bv = Number(resolveLedgerExclusionReportFilterValue(b, sortCol) || 0);
          return sortState.dir === "asc" ? av - bv : bv - av;
        });
      } else {
        sorted.sort((a, b) => {
          const av = resolveLedgerExclusionReportFilterValue(a, sortCol);
          const bv = resolveLedgerExclusionReportFilterValue(b, sortCol);
          return sortState.dir === "asc"
            ? av.localeCompare(bv, undefined, { numeric: true })
            : bv.localeCompare(av, undefined, { numeric: true });
        });
      }
      return sorted;
    }
    return sorted.sort((a, b) => a.source_row_number - b.source_row_number);
  }, [ledgerExclusionReportRows, ledgerReportFilters, sortState]);
  const ledgerReportSummaryRows = useMemo<LedgerReportSummaryRow[]>(() => {
    if (!isLedgerMode || ledgerViewTab !== "report") return [];
    const groupedTextValue = (current: string, next: string): string => {
      const currentText = String(current || "").trim();
      const nextText = String(next || "").trim();
      if (!nextText) return currentText;
      if (!currentText) return nextText;
      return currentText === nextText || currentText === "Multiple" ? currentText : "Multiple";
    };
    const latestDateTimeValue = (current: string, next: string): string => {
      const currentText = String(current || "").trim();
      const nextText = String(next || "").trim();
      if (!currentText) return nextText;
      if (!nextText) return currentText;
      const currentTime = Date.parse(currentText);
      const nextTime = Date.parse(nextText);
      if (Number.isFinite(currentTime) && Number.isFinite(nextTime)) {
        return nextTime > currentTime ? nextText : currentText;
      }
      return nextText > currentText ? nextText : currentText;
    };
    const grouped = new Map<string, LedgerReportSummaryRow>();
    ((previewRows || []) as LedgerPreviewRow[]).forEach((row) => {
      if ((row as any)?.__row_deleted) return;
      const source = normalizeLedgerRowShape(stripLedgerUiRow(row || {}));
      const uploadMeta = withUploadMeta(row as Record<string, unknown>, {});
      const branch = String(getLedgerValue(source, "branch") ?? "").trim();
      const voucherType = String(getLedgerValue(source, "voucher_type") ?? "").trim();
      const voucherNo = String(getLedgerValue(source, "voucher_no") ?? "").trim();
      const branchLabel = branch || "-";
      const uniqueId = `${branchLabel} + ${voucherType || "-"} + ${voucherNo || "-"}`;
      const groupKeyParts = [canonicalText(branch), canonicalText(voucherType), canonicalText(voucherNo)];
      const groupKey = groupKeyParts.some(Boolean) ? groupKeyParts.join("||") : "__blank__";
      const existing = grouped.get(groupKey) || {
        row_key: groupKey,
        unique_id: uniqueId,
        branch,
        voucher_type: voucherType,
        voucher_no: voucherNo,
        total_debit: 0,
        total_credit: 0,
        difference: 0,
        row_count: 0,
        data_source: "",
        uploaded_by: "",
        last_updated_at: "",
      };
      existing.total_debit += toNumber(getLedgerValue(source, "debit_amount"));
      existing.total_credit += toNumber(getLedgerValue(source, "credit_amount"));
      existing.difference = existing.total_debit - existing.total_credit;
      existing.row_count += 1;
      existing.data_source = groupedTextValue(existing.data_source, String(uploadMeta.data_source || "").trim());
      existing.uploaded_by = groupedTextValue(existing.uploaded_by, String(uploadMeta.uploaded_by || "").trim());
      existing.last_updated_at = latestDateTimeValue(existing.last_updated_at, String(uploadMeta.last_updated_at || "").trim());
      if (!existing.branch && branch) existing.branch = branch;
      if (!existing.voucher_type && voucherType) existing.voucher_type = voucherType;
      if (!existing.voucher_no && voucherNo) existing.voucher_no = voucherNo;
      grouped.set(groupKey, existing);
    });
    return Array.from(grouped.values()).sort((a, b) => {
      const branchDiff = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
      if (branchDiff !== 0) return branchDiff;
      const voucherTypeDiff = a.voucher_type.localeCompare(b.voucher_type, undefined, { sensitivity: "base", numeric: true });
      if (voucherTypeDiff !== 0) return voucherTypeDiff;
      return a.voucher_no.localeCompare(b.voucher_no, undefined, { sensitivity: "base", numeric: true });
    });
  }, [isLedgerMode, ledgerViewTab, previewRows]);
  const ledgerReportSummaryDifferenceRowsCount = useMemo(
    () => ledgerReportSummaryRows.filter((row) => Math.abs(Number(row.difference || 0)) > 0.0001).length,
    [ledgerReportSummaryRows],
  );
  const ledgerReportSummaryTotals = useMemo(
    () => ({
      total_debit: ledgerReportSummaryRows.reduce((sum, row) => sum + row.total_debit, 0),
      total_credit: ledgerReportSummaryRows.reduce((sum, row) => sum + row.total_credit, 0),
      difference: ledgerReportSummaryRows.reduce((sum, row) => sum + row.difference, 0),
    }),
    [ledgerReportSummaryRows],
  );
  const ledgerReportSummaryFilteredRows = useMemo(() => {
    const normalizedLedgerReportFilters = buildNormalizedFilterSet(ledgerReportFilters, normalizeFilterValue);
    const rows = ledgerReportSummaryRows.filter((row) => {
      if (ledgerReportDifferenceOnly && Math.abs(Number(row.difference || 0)) <= 0.0001) return false;
      for (const [key, selectedValues] of Object.entries(normalizedLedgerReportFilters)) {
        if (!selectedValues?.size) continue;
        const rowValue = normalizeFilterValue((row as any)?.[key]);
        if (!selectedValues.has(rowValue)) return false;
      }
      return true;
    });
    const sorted = [...rows];
    if (sortState && sortState.table === "ledger_report" && sortState.col) {
      const numericColumns = new Set<LedgerReportSummaryColumnKey>(["total_debit", "total_credit", "difference", "row_count"]);
      const sortCol = sortState.col as LedgerReportSummaryColumnKey;
      if (numericColumns.has(sortCol)) {
        sorted.sort((a, b) => {
          const av = Number((a as any)?.[sortCol] ?? 0);
          const bv = Number((b as any)?.[sortCol] ?? 0);
          return sortState.dir === "asc" ? av - bv : bv - av;
        });
      } else {
        sorted.sort((a, b) => {
          const av = String((a as any)?.[sortCol] ?? "");
          const bv = String((b as any)?.[sortCol] ?? "");
          return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
        });
      }
      return sorted;
    }
    return sorted.sort((a, b) => a.unique_id.localeCompare(b.unique_id, undefined, { sensitivity: "base", numeric: true }));
  }, [ledgerReportSummaryRows, ledgerReportFilters, sortState, ledgerReportDifferenceOnly]);
  const ledgerBalanceDifferenceRows = useMemo<LedgerBalanceRow[]>(() => {
    if (!isLedgerMode || ledgerViewTab !== "report") return [];
    return computeLedgerBalanceRows((previewRows || []) as LedgerPreviewRow[])
      .filter((row) => Math.abs(Number(row.difference || 0)) > 0.0001)
      .sort((a, b) => {
        const branchDiff = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
        if (branchDiff !== 0) return branchDiff;
        return a.ledger_name.localeCompare(b.ledger_name, undefined, { sensitivity: "base", numeric: true });
      });
  }, [isLedgerMode, ledgerViewTab, previewRows]);
  const ledgerBalanceDifferenceTotals = useMemo(
    () => ({
      opening_balance: ledgerBalanceDifferenceRows.reduce((sum, row) => sum + Number(row.opening_balance || 0), 0),
      total_debit: ledgerBalanceDifferenceRows.reduce((sum, row) => sum + Number(row.total_debit || 0), 0),
      total_credit: ledgerBalanceDifferenceRows.reduce((sum, row) => sum + Number(row.total_credit || 0), 0),
      closing_balance: ledgerBalanceDifferenceRows.reduce((sum, row) => sum + Number(row.closing_balance || 0), 0),
      calculated_closing_balance: ledgerBalanceDifferenceRows.reduce((sum, row) => sum + Number(row.calculated_closing_balance || 0), 0),
      difference: ledgerBalanceDifferenceRows.reduce((sum, row) => sum + Number(row.difference || 0), 0),
    }),
    [ledgerBalanceDifferenceRows],
  );

  const getTdsLedgerUpdateDisplay = (row: TdsPayableLedgerMappingRow): string => {
    if (!hasValue(row.last_updated_at)) return "-";
    return formatDateTimeDisplay(row.last_updated_at);
  };

  const getTdsLedgerTaggingStatusDisplay = (row: TdsPayableLedgerMappingRow): string =>
    row.mapping_update === "manual" ? "Manual" : "Auto";

  const getTdsLedgerCellValue = (row: TdsPayableLedgerMappingRow, col: string): string => {
    if (col === "ledger_mapping_category") return getLedgerMappingCategoryLabel(row.ledger_mapping_category);
    if (col === "treat_as_tds_payable") return row.treat_as_tds_payable ? "Yes" : "No";
    if (col === "mapping_update") return normalizeFilterValue(getTdsLedgerTaggingStatusDisplay(row));
    return normalizeFilterValue((row as any)?.[col]);
  };

  const getTdsKeywordCellValue = (row: TdsPayableLedgerMappingRow, col: string): string => {
    if (col === "main_keyword") return normalizeFilterValue(row.main_keyword || "");
    if (col === "mapping_update") return normalizeFilterValue(getTdsLedgerTaggingStatusDisplay(row));
    return normalizeFilterValue((row as any)?.[col]);
  };

  const ledgerVoucherStatusByKey = useMemo(() => {
    const map = new Map<string, LedgerVoucherMappingStatus>();
    ledgerVoucherMappingRows.forEach((row) => {
      const mappingKey = buildLedgerVoucherMappingKey(
        row.financial_year || ledgerFy,
        row.branch,
        row.voucher_type,
      );
      if (!mappingKey) return;
      map.set(mappingKey, normalizeLedgerVoucherMappingStatus(row.tds_computation_status));
    });
    return map;
  }, [ledgerVoucherMappingRows, ledgerFy]);

  const coaCategoryByPrimaryGroup = useMemo(() => {
    const map = new Map<string, CoaCategory>();
    const sourceRows = coaMappingRows.length ? coaMappingRows : coaSavedMappings;
    sourceRows.forEach((row) => {
      const primaryGroup = String(row.primary_group || "").trim();
      const primaryKey = canonicalText(primaryGroup);
      const category = normalizeCoaCategory(row.category);
      if (!primaryKey || !category) return;
      if (!map.has(primaryKey)) map.set(primaryKey, category);
    });
    return map;
  }, [coaMappingRows, coaSavedMappings]);

  const coaClassificationByLedgerName = useMemo(() => {
    const byLedger = new Map<string, { primary_group: string; category: CoaCategory | ""; secondary_group: string; score: number }>();
    (ledgerCoaPreviewRows || []).forEach((rawRow) => {
      const normalized = normalizeChartOfAccountsRowShape(rawRow as Record<string, unknown>);
      const ledgerName = normalizeLedgerPlaceholderText((normalized as any)?.ledger_name);
      const ledgerKey = canonicalText(ledgerName);
      if (!ledgerKey) return;
      const primaryGroup = normalizeLedgerPlaceholderText((normalized as any)?.primary_group);
      const secondaryGroup = normalizeLedgerPlaceholderText((normalized as any)?.secondary_group);
      const primaryKey = canonicalText(primaryGroup);
      const categoryFromPrimary = primaryKey ? (coaCategoryByPrimaryGroup.get(primaryKey) || "") : "";
      const category = categoryFromPrimary || normalizeCoaCategory((normalized as any)?.category) || "";
      const score = (primaryGroup ? 4 : 0) + (category ? 2 : 0) + (secondaryGroup ? 1 : 0);
      const existing = byLedger.get(ledgerKey);
      if (!existing || score > existing.score) {
        byLedger.set(ledgerKey, {
          primary_group: primaryGroup,
          secondary_group: secondaryGroup,
          category,
          score,
        });
      }
    });
    return byLedger;
  }, [ledgerCoaPreviewRows, coaCategoryByPrimaryGroup]);

  const ledgerTransactionMappingByLedgerName = useMemo(() => {
    const sourceRows = tdsLedgerMappingRows.length ? tdsLedgerMappingRows : tdsLedgerSavedMappings;
    const byLedger = new Map<string, { primary_group: string; category: CoaCategory | ""; ledger_mapping_category: LedgerMappingCategory | ""; score: number }>();
    sourceRows.forEach((row) => {
      const ledgerName = String(row.ledger_name || "").trim();
      const ledgerKey = canonicalText(ledgerName);
      if (!ledgerKey) return;
      const primaryGroup = String(row.primary_group || "").trim();
      const primaryKey = canonicalText(primaryGroup);
      const categoryFromRow = normalizeCoaCategory((row as any)?.category);
      const categoryFromPrimary = primaryKey ? (coaCategoryByPrimaryGroup.get(primaryKey) || "") : "";
      const category = categoryFromRow || categoryFromPrimary || "";
      const ledgerMappingCategory = normalizeLedgerMappingCategory(row.ledger_mapping_category)
        || (row.treat_as_tds_payable ? "tds_payable" : "");
      const score = (primaryGroup ? 4 : 0) + (category ? 2 : 0) + (ledgerMappingCategory ? 1 : 0);
      const existing = byLedger.get(ledgerKey);
      if (!existing || score > existing.score) {
        byLedger.set(ledgerKey, {
          primary_group: primaryGroup,
          category,
          ledger_mapping_category: ledgerMappingCategory,
          score,
        });
      }
    });
    return byLedger;
  }, [tdsLedgerMappingRows, tdsLedgerSavedMappings, coaCategoryByPrimaryGroup]);

  const ledgerTransactionRows = useMemo(() => {
    if (!isLedgerMode || ledgerViewTab !== "transactions") return [];
    const searchText = deferredTxSearch.trim().toLowerCase();
    const normalizedTxFilterSet = buildNormalizedFilterSet(ledgerTransactionFilters, normalizeFilterValue);
    const sourceRows = applyLedgerTransactionSourceOverrides(
      (finalFlowRows.length ? finalFlowRows : (previewRows || [])) as LedgerPreviewRow[],
      ledgerTransactionSourceOverrides,
    );
    const rowsWithCoaMappings = sourceRows
      .filter((row) => !Boolean((row as any)?.__row_deleted))
      .map((row) => {
        const resolved = resolveLedgerDerivedClassification(
          row as Record<string, unknown>,
          ledgerTransactionMappingByLedgerName,
          coaClassificationByLedgerName,
          coaCategoryByPrimaryGroup,
        );
        return {
          ...row,
          primary_group: resolved.primary_group,
          category: resolved.category,
          ledger_mapping_category: resolved.ledger_mapping_category,
        } as LedgerPreviewRow;
      });
    const includedRows = rowsWithCoaMappings.filter((row) => {
      const normalized = normalizeLedgerRowShape(row || {});
      const branch = String(getLedgerValue(normalized, "branch") ?? "").trim();
      const voucherType = String(getLedgerValue(normalized, "voucher_type") ?? "").trim();
      if (!voucherType) return false;
      const rowFinancialYear = resolveLedgerRowFinancialYear(normalized) || normalizeFinancialYearLabel(ledgerFy);
      const mappingKey = buildLedgerVoucherMappingKey(rowFinancialYear, branch, voucherType);
      const mappingStatus = ledgerVoucherStatusByKey.get(mappingKey);
      return mappingStatus === "include";
    });
    const shouldRestrictToActualEntries = finalFlowRows.length > 0;
    const finalFlowRowsWithActualEffectOnly = shouldRestrictToActualEntries
      ? (() => {
          const derivedEffectByRowId = buildSplitEntryTransactionEffectByRowId(includedRows as LedgerPreviewRow[]);
          return (includedRows as LedgerPreviewRow[])
            .map((row, index) => {
              const rowId = String((row as any)?.__row_id || `ledger-final-flow-filter-${index + 1}`).trim();
              const explicitEffect = normalizeLedgerTransactionEffect(
                getLedgerValue(row as Record<string, unknown>, "transaction_effect"),
              );
              const resolvedEffect = explicitEffect || (rowId ? (derivedEffectByRowId.get(rowId) || "") : "");
              if (resolvedEffect !== "Actual Entry") return null;
              if (explicitEffect || !resolvedEffect) return row;
              return {
                ...row,
                transaction_effect: resolvedEffect,
              } as LedgerPreviewRow;
            })
            .filter((row): row is LedgerPreviewRow => row !== null);
        })()
      : (includedRows as LedgerPreviewRow[]);
    const enrichedRows = withLedgerTransactionRelationColumns(finalFlowRowsWithActualEffectOnly);
    const suggestedMapByRowId = buildLedgerTransactionSuggestedMapByRowId(enrichedRows as Record<string, unknown>[]);
    const filtered = enrichedRows.filter((row) => {
      if (searchText && !JSON.stringify(row).toLowerCase().includes(searchText)) return false;
      for (const [key, selected] of Object.entries(normalizedTxFilterSet)) {
        if (!selected?.size) continue;
        const value = resolveLedgerTransactionFilterValue(
          row as Record<string, unknown>,
          key,
          normalizeFilterValue,
          suggestedMapByRowId,
        );
        if (!selected.has(value)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === "ledger_transactions" && sortState.col) {
      sorted.sort((a, b) => {
        const av = resolveLedgerTransactionFilterValue(
          a as Record<string, unknown>,
          sortState.col,
          normalizeFilterValue,
          suggestedMapByRowId,
        );
        const bv = resolveLedgerTransactionFilterValue(
          b as Record<string, unknown>,
          sortState.col,
          normalizeFilterValue,
          suggestedMapByRowId,
        );
        return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
      });
      return sorted;
    }
    return sorted.sort((a, b) => compareLedgerTransactionRows(a, b));
  }, [
    isLedgerMode,
    ledgerViewTab,
    finalFlowRows,
    previewRows,
    ledgerTransactionSourceOverrides,
    deferredTxSearch,
    ledgerTransactionFilters,
    ledgerVoucherStatusByKey,
    ledgerTransactionMappingByLedgerName,
    coaClassificationByLedgerName,
    coaCategoryByPrimaryGroup,
    ledgerFy,
    sortState,
  ]);
  const ledgerTransactionSaveRows = useMemo(() => {
    if (!isLedgerMode || ledgerViewTab !== "transactions") return [];
    const sourceRows = applyLedgerTransactionSourceOverrides(
      (finalFlowRows.length ? finalFlowRows : (previewRows || [])) as LedgerPreviewRow[],
      ledgerTransactionSourceOverrides,
    );
    const rowsWithCoaMappings = sourceRows
      .filter((row) => !Boolean((row as any)?.__row_deleted))
      .map((row) => {
        const resolved = resolveLedgerDerivedClassification(
          row as Record<string, unknown>,
          ledgerTransactionMappingByLedgerName,
          coaClassificationByLedgerName,
          coaCategoryByPrimaryGroup,
        );
        return {
          ...row,
          primary_group: resolved.primary_group,
          category: resolved.category,
          ledger_mapping_category: resolved.ledger_mapping_category,
        } as LedgerPreviewRow;
      });
    const includedRows = rowsWithCoaMappings.filter((row) => {
      const normalized = normalizeLedgerRowShape(row || {});
      const branch = String(getLedgerValue(normalized, "branch") ?? "").trim();
      const voucherType = String(getLedgerValue(normalized, "voucher_type") ?? "").trim();
      if (!voucherType) return false;
      const rowFinancialYear = resolveLedgerRowFinancialYear(normalized) || normalizeFinancialYearLabel(ledgerFy);
      const mappingKey = buildLedgerVoucherMappingKey(rowFinancialYear, branch, voucherType);
      const mappingStatus = ledgerVoucherStatusByKey.get(mappingKey);
      return mappingStatus === "include";
    });
    const shouldRestrictToActualEntries = finalFlowRows.length > 0;
    const finalFlowRowsWithActualEffectOnly = shouldRestrictToActualEntries
      ? (() => {
          const derivedEffectByRowId = buildSplitEntryTransactionEffectByRowId(includedRows as LedgerPreviewRow[]);
          return (includedRows as LedgerPreviewRow[])
            .map((row, index) => {
              const rowId = String((row as any)?.__row_id || `ledger-final-flow-save-filter-${index + 1}`).trim();
              const explicitEffect = normalizeLedgerTransactionEffect(
                getLedgerValue(row as Record<string, unknown>, "transaction_effect"),
              );
              const resolvedEffect = explicitEffect || (rowId ? (derivedEffectByRowId.get(rowId) || "") : "");
              if (resolvedEffect !== "Actual Entry") return null;
              if (explicitEffect || !resolvedEffect) return row;
              return {
                ...row,
                transaction_effect: resolvedEffect,
              } as LedgerPreviewRow;
            })
            .filter((row): row is LedgerPreviewRow => row !== null);
        })()
      : (includedRows as LedgerPreviewRow[]);
    const transactionRowsForSave = withLedgerTransactionRelationColumns(finalFlowRowsWithActualEffectOnly);
    return buildLedgerTransactionSaveSourceRows(
      sourceRows,
      transactionRowsForSave as LedgerPreviewRow[],
      ledgerTransactionMappingByLedgerName,
      coaClassificationByLedgerName,
      coaCategoryByPrimaryGroup,
    );
  }, [
    isLedgerMode,
    ledgerViewTab,
    finalFlowRows,
    previewRows,
    ledgerTransactionSourceOverrides,
    ledgerFy,
    ledgerVoucherStatusByKey,
    ledgerTransactionMappingByLedgerName,
    coaClassificationByLedgerName,
    coaCategoryByPrimaryGroup,
  ]);
  const ledgerTransactionMapMetaByRowId = useMemo(() => {
    const scopePrefixGroupOrder = new Map<string, string[]>();
    const rowGroupKeyByRowId = new Map<string, string>();
    ledgerTransactionRows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const prefix = ledgerTransactionMapPrefix(row as Record<string, unknown>);
      const scopeLabel = buildLedgerTransactionScopeLabel(row);
      const scopePrefixKey = `${scopeLabel}||${prefix}`;
      const groupKey = buildLedgerTransactionMapGroupKey(row as Record<string, unknown>, prefix);
      const existingOrder = scopePrefixGroupOrder.get(scopePrefixKey) || [];
      if (!existingOrder.includes(groupKey)) {
        existingOrder.push(groupKey);
        scopePrefixGroupOrder.set(scopePrefixKey, existingOrder);
      }
      rowGroupKeyByRowId.set(rowId, groupKey);
    });

    const meta = new Map<string, { scopeLabel: string; prefix: string; options: string[]; suggestedTag: string }>();
    ledgerTransactionRows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const prefix = ledgerTransactionMapPrefix(row as Record<string, unknown>);
      const scopeLabel = buildLedgerTransactionScopeLabel(row);
      const scopePrefixKey = `${scopeLabel}||${prefix}`;
      const groupOrder = scopePrefixGroupOrder.get(scopePrefixKey) || [];
      const groupKey = rowGroupKeyByRowId.get(rowId) || "";
      const groupIndex = Math.max(0, groupOrder.indexOf(groupKey));
      const suggestedTag = `${prefix}_${groupIndex + 1}`;
      const options = Array.from(
        { length: Math.max(1, groupOrder.length) },
        (_, index) => `${prefix}_${index + 1}`,
      );
      const existing = String((row as any)?.transaction_map || "").trim();
      const withExisting = existing && !options.includes(existing) ? [existing, ...options] : options;
      meta.set(rowId, {
        scopeLabel,
        prefix,
        options: withExisting,
        suggestedTag,
      });
    });
    return meta;
  }, [ledgerTransactionRows]);
  const ledgerTransactionSuggestedMapByRowId = useMemo(
    () => new Map(Array.from(ledgerTransactionMapMetaByRowId.entries()).map(([rowId, meta]) => [rowId, meta.suggestedTag])),
    [ledgerTransactionMapMetaByRowId],
  );
  const ledgerTransactionEffectByRowId = useMemo(() => {
    const rowsByScopeMap = new Map<
      string,
      {
        voucherType: string;
        debitCategories: Set<string>;
        creditCategories: Set<string>;
        debitPrimaryGroups: Set<string>;
        creditPrimaryGroups: Set<string>;
        nonGstRowCount: number;
      }
    >();
    const scopeMapByRowId = new Map<string, string>();

    ledgerTransactionRows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const mapMeta = ledgerTransactionMapMetaByRowId.get(rowId);
      const transactionMap = String((row as any)?.transaction_map || "").trim() || mapMeta?.suggestedTag || "";
      const scopeLabel = buildLedgerTransactionScopeLabel(row);
      const scopeMapKey = `${scopeLabel}||${transactionMap || "__default__"}`;
      scopeMapByRowId.set(rowId, scopeMapKey);
      if (!rowsByScopeMap.has(scopeMapKey)) {
        rowsByScopeMap.set(scopeMapKey, {
          voucherType: String(getLedgerValue(row as Record<string, unknown>, "voucher_type") || "").trim(),
          debitCategories: new Set<string>(),
          creditCategories: new Set<string>(),
          debitPrimaryGroups: new Set<string>(),
          creditPrimaryGroups: new Set<string>(),
          nonGstRowCount: 0,
        });
      }
      const bucket = rowsByScopeMap.get(scopeMapKey);
      if (!bucket) return;
      const ledgerMappingCategory = deriveLedgerMappingCategoryFromLedger(row as Record<string, unknown>);
      const isGstLedger = ledgerMappingCategory === "gst_input"
        || ledgerMappingCategory === "gst_output"
        || ledgerMappingCategory === "gst_input_rcm"
        || ledgerMappingCategory === "gst_output_rcm";
      if (isGstLedger) return;
      bucket.nonGstRowCount += 1;

      const category = normalizeLedgerEffectCategory(getLedgerValue(row as Record<string, unknown>, "category"));
      const primaryGroup = canonicalText(getLedgerValue(row as Record<string, unknown>, "primary_group"));
      const debitAmount = toNumber(getLedgerValue(row as Record<string, unknown>, "debit_amount"));
      const creditAmount = toNumber(getLedgerValue(row as Record<string, unknown>, "credit_amount"));
      if (category && debitAmount > 0) {
        bucket.debitCategories.add(category);
      }
      if (primaryGroup && debitAmount > 0) bucket.debitPrimaryGroups.add(primaryGroup);
      if (category && creditAmount > 0) {
        bucket.creditCategories.add(category);
      }
      if (primaryGroup && creditAmount > 0) bucket.creditPrimaryGroups.add(primaryGroup);
    });

    const effectByScopeMap = new Map<string, LedgerTransactionEffect>();

    rowsByScopeMap.forEach((bucket, scopeMapKey) => {
      const voucherTypeKey = canonicalText(bucket.voucherType);
      if (voucherTypeKey.includes("payment") || voucherTypeKey.includes("receipt")) {
        effectByScopeMap.set(scopeMapKey, "Actual Entry");
        return;
      }
      // System preference for GST-only scopes: treat as Transfer Entry.
      let resolved: LedgerTransactionEffect = "Transfer Entry";
      if (bucket.nonGstRowCount > 0) {
        const debitCategorySignature = Array.from(bucket.debitCategories).sort().join("|");
        const creditCategorySignature = Array.from(bucket.creditCategories).sort().join("|");
        if (debitCategorySignature === creditCategorySignature) {
          const debitPrimarySignature = Array.from(bucket.debitPrimaryGroups).sort().join("|");
          const creditPrimarySignature = Array.from(bucket.creditPrimaryGroups).sort().join("|");
          resolved = debitPrimarySignature === creditPrimarySignature ? "Transfer Entry" : "Reclassification Entry";
        } else {
          resolved = "Actual Entry";
        }
      }
      effectByScopeMap.set(scopeMapKey, resolved);
    });

    const byRow = new Map<string, LedgerTransactionEffect>();
    ledgerTransactionRows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const existing = normalizeLedgerTransactionEffect((row as any)?.transaction_effect);
      if (existing) {
        byRow.set(rowId, existing);
        return;
      }
      const scopeMapKey = scopeMapByRowId.get(rowId) || "";
      byRow.set(rowId, effectByScopeMap.get(scopeMapKey) || "Transfer Entry");
    });
    return byRow;
  }, [ledgerTransactionRows, ledgerTransactionMapMetaByRowId]);
  const splitEntryDerivedValuesByRowId = useMemo(() => {
    const byRowId = new Map<string, {
      primary_group: string;
      category: string;
      ledger_mapping_category: string;
      transaction_map: string;
      transaction_effect: string;
    }>();
    if (!isLedgerMode || !isSplitEntryView) return byRowId;
    const sourceRows = (activeSplitEntryRows || []) as LedgerPreviewRow[];
    const rowsWithCoaMappings = sourceRows.map((row) => {
      const resolved = resolveLedgerDerivedClassification(
        row as Record<string, unknown>,
        ledgerTransactionMappingByLedgerName,
        coaClassificationByLedgerName,
        coaCategoryByPrimaryGroup,
      );
      return {
        ...row,
        primary_group: resolved.primary_group,
        category: resolved.category,
        ledger_mapping_category: resolved.ledger_mapping_category,
      } as LedgerPreviewRow;
    });
    const suggestedMapByRowId = buildLedgerTransactionSuggestedMapByRowId(rowsWithCoaMappings as Record<string, unknown>[]);
    const resolvedEffectByRowId = buildSplitEntryTransactionEffectByRowId(rowsWithCoaMappings);
    rowsWithCoaMappings.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const explicitMap = normalizeLedgerPlaceholderText(
        getLedgerValue(row as Record<string, unknown>, "transaction_map"),
      );
      const explicitEffect = normalizeLedgerTransactionEffect(
        getLedgerValue(row as Record<string, unknown>, "transaction_effect"),
      );
      const suggestedEffect = resolvedEffectByRowId.get(rowId) || "";
      byRowId.set(rowId, {
        primary_group: normalizeLedgerPlaceholderText(
          getLedgerValue(row as Record<string, unknown>, "primary_group"),
        ),
        category: normalizeLedgerPlaceholderText(
          getLedgerValue(row as Record<string, unknown>, "category"),
        ),
        ledger_mapping_category: normalizeLedgerPlaceholderText(
          getLedgerValue(row as Record<string, unknown>, "ledger_mapping_category"),
        ),
        transaction_map: explicitMap || String(suggestedMapByRowId.get(rowId) || "").trim(),
        transaction_effect: explicitEffect || suggestedEffect,
      });
    });
    return byRowId;
  }, [
    isLedgerMode,
    isSplitEntryView,
    activeSplitEntryRows,
    ledgerTransactionMappingByLedgerName,
    coaClassificationByLedgerName,
    coaCategoryByPrimaryGroup,
  ]);

  const splitEntryEdoxIdByRowId = useMemo(() => {
    if (!isLedgerMode) return new Map<string, string>();
    const sourceRows = (isSplitEntryView ? activeSplitEntryRows : splitEntryRows) as Record<string, unknown>[];
    return buildSplitEntryEdoxIdByRowId(sourceRows);
  }, [isLedgerMode, isSplitEntryView, activeSplitEntryRows, splitEntryRows]);
  const splitEntryVoucherAnalysisByRowId = useMemo(() => {
    const byRowId = new Map<string, string>();
    if (!isLedgerMode || !isSplitEntryView) return byRowId;
    const rows = (activeSplitEntryRows || []) as LedgerPreviewRow[];
    const countsByFirstLevelEdoxId = new Map<string, Map<string, number>>();
    const firstLevelByRowId = new Map<string, string>();
    const splitParentRowIds = new Set<string>();

    rows.forEach((row) => {
      if (Boolean((row as any)?.__row_deleted)) return;
      const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
      if (parentRowId) splitParentRowIds.add(parentRowId);
    });

    rows.forEach((row, index) => {
      const rowId = String((row as any)?.__row_id || `voucher-analysis-${index + 1}`).trim();
      if (!rowId) return;
      const rowEdoxId = String(splitEntryEdoxIdByRowId.get(rowId) || "").trim();
      const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId) || extractMergeEntryFirstLevelEdoxId(rowEdoxId);
      if (!firstLevelEdoxId) return;
      firstLevelByRowId.set(rowId, firstLevelEdoxId);
      if (Boolean((row as any)?.__row_deleted)) return;
      const splitRowRole = String((row as any)?.split_row_role || "").trim().toLowerCase();
      if (splitParentRowIds.has(rowId) || splitRowRole === "parent_with_splits") return;

      const rawLedgerMapping = splitEntryDerivedValuesByRowId.get(rowId)?.ledger_mapping_category
        ?? getLedgerValue(row as Record<string, unknown>, "ledger_mapping_category");
      const normalizedLedgerMapping = normalizeLedgerMappingCategory(rawLedgerMapping) || "unmapped";
      const ledgerMappingLabel = getLedgerMappingCategoryLabel(normalizedLedgerMapping);
      const bucket = countsByFirstLevelEdoxId.get(firstLevelEdoxId) || new Map<string, number>();
      bucket.set(ledgerMappingLabel, (bucket.get(ledgerMappingLabel) || 0) + 1);
      countsByFirstLevelEdoxId.set(firstLevelEdoxId, bucket);
    });

    const summaryByFirstLevelEdoxId = new Map<string, string>();
    countsByFirstLevelEdoxId.forEach((bucket, firstLevelEdoxId) => {
      const summary = Array.from(bucket.entries())
        .sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0], undefined, { sensitivity: "base", numeric: true }))
        .map(([label, count]) => `${label}: ${count}`)
        .join(" | ");
      summaryByFirstLevelEdoxId.set(firstLevelEdoxId, summary);
    });

    rows.forEach((row, index) => {
      const rowId = String((row as any)?.__row_id || `voucher-analysis-${index + 1}`).trim();
      if (!rowId) return;
      const rowEdoxId = String(splitEntryEdoxIdByRowId.get(rowId) || "").trim();
      const firstLevelEdoxId = firstLevelByRowId.get(rowId)
        || extractSplitEntryFirstLevelEdoxId(rowEdoxId)
        || extractMergeEntryFirstLevelEdoxId(rowEdoxId);
      if (!firstLevelEdoxId) return;
      byRowId.set(rowId, summaryByFirstLevelEdoxId.get(firstLevelEdoxId) || "");
    });
    return byRowId;
  }, [
    isLedgerMode,
    isSplitEntryView,
    activeSplitEntryRows,
    splitEntryEdoxIdByRowId,
    splitEntryDerivedValuesByRowId,
  ]);
  const splitEntryCommentByRowId = useMemo(() => {
    const byRowId = new Map<string, string>();
    if (!isLedgerMode || !isSplitEntryView || isFinalFlowView) return byRowId;
    const rows = (activeSplitEntryRows || []) as LedgerPreviewRow[];
    const countsByFirstLevelEdoxId = new Map<string, Map<LedgerMappingCategory, number>>();
    const firstLevelByRowId = new Map<string, string>();
    const splitParentRowIds = new Set<string>();

    rows.forEach((row) => {
      if (Boolean((row as any)?.__row_deleted)) return;
      const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
      if (parentRowId) splitParentRowIds.add(parentRowId);
    });

    rows.forEach((row, index) => {
      const rowId = String((row as any)?.__row_id || `comment-analysis-${index + 1}`).trim();
      if (!rowId) return;
      const rowEdoxId = String(splitEntryEdoxIdByRowId.get(rowId) || "").trim();
      const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId) || extractMergeEntryFirstLevelEdoxId(rowEdoxId);
      if (!firstLevelEdoxId) return;
      firstLevelByRowId.set(rowId, firstLevelEdoxId);
      if (Boolean((row as any)?.__row_deleted)) return;
      const splitRowRole = String((row as any)?.split_row_role || "").trim().toLowerCase();
      if (splitParentRowIds.has(rowId) || splitRowRole === "parent_with_splits") return;

      const rawLedgerMapping = splitEntryDerivedValuesByRowId.get(rowId)?.ledger_mapping_category
        ?? getLedgerValue(row as Record<string, unknown>, "ledger_mapping_category");
      const normalizedLedgerMapping = (normalizeLedgerMappingCategory(rawLedgerMapping) || "unmapped") as LedgerMappingCategory;
      const bucket = countsByFirstLevelEdoxId.get(firstLevelEdoxId) || new Map<LedgerMappingCategory, number>();
      bucket.set(normalizedLedgerMapping, (bucket.get(normalizedLedgerMapping) || 0) + 1);
      countsByFirstLevelEdoxId.set(firstLevelEdoxId, bucket);
    });

    const commentByFirstLevelEdoxId = new Map<string, string>();
    countsByFirstLevelEdoxId.forEach((bucket, firstLevelEdoxId) => {
      if (isMergeEntryView && isMergeEntryTdsDeductedWithoutPartyBucket(bucket)) {
        commentByFirstLevelEdoxId.set(firstLevelEdoxId, MERGE_ENTRY_TDS_WITHOUT_PARTY_COMMENT);
        return;
      }
      if (isMergeEntryView && isMergeEntryTdsDeductedWithoutExpenseBookingBucket(bucket)) {
        commentByFirstLevelEdoxId.set(firstLevelEdoxId, MERGE_ENTRY_TDS_WITHOUT_EXPENSE_BOOKING_COMMENT);
        return;
      }

      const repeatedNonGstMappings = Array.from(bucket.entries())
        .filter(([category, count]) => count > 1 && !voucherAnalysisCommentExcludedLedgerMappingCategories.has(category))
        .sort((a, b) => (b[1] - a[1]) || getLedgerMappingCategoryLabel(a[0]).localeCompare(getLedgerMappingCategoryLabel(b[0]), undefined, { sensitivity: "base", numeric: true }))
        .map(([category, count]) => `${getLedgerMappingCategoryLabel(category)}: ${count}`);

      if (repeatedNonGstMappings.length) {
        commentByFirstLevelEdoxId.set(
          firstLevelEdoxId,
          `Repeated ledger mapping count (>1): ${repeatedNonGstMappings.join(" | ")}`,
        );
      }
    });

    rows.forEach((row, index) => {
      const rowId = String((row as any)?.__row_id || `comment-analysis-${index + 1}`).trim();
      if (!rowId) return;
      const rowEdoxId = String(splitEntryEdoxIdByRowId.get(rowId) || "").trim();
      const firstLevelEdoxId = firstLevelByRowId.get(rowId)
        || extractSplitEntryFirstLevelEdoxId(rowEdoxId)
        || extractMergeEntryFirstLevelEdoxId(rowEdoxId);
      if (!firstLevelEdoxId) return;
      byRowId.set(rowId, commentByFirstLevelEdoxId.get(firstLevelEdoxId) || "");
    });
    return byRowId;
  }, [
    isLedgerMode,
    isSplitEntryView,
    isMergeEntryView,
    isFinalFlowView,
    activeSplitEntryRows,
    splitEntryEdoxIdByRowId,
    splitEntryDerivedValuesByRowId,
  ]);
  const resolveSplitMergePostActionDisplayValue = (row: Record<string, unknown>, col: string): string => {
    const rowId = String((row as any)?.__row_id || "").trim();
    const derivedValues = rowId ? splitEntryDerivedValuesByRowId.get(rowId) : undefined;
    if (col === "comment") return normalizeFilterValue(rowId ? splitEntryCommentByRowId.get(rowId) || "" : "");
    if (col === "primary_group") {
      return normalizeFilterValue(derivedValues?.primary_group ?? getLedgerValue(row, "primary_group"));
    }
    if (col === "category") {
      return normalizeFilterValue(derivedValues?.category ?? getLedgerValue(row, "category"));
    }
    if (col === "ledger_mapping_category") {
      const rawCategory = derivedValues?.ledger_mapping_category ?? getLedgerValue(row, "ledger_mapping_category");
      return normalizeFilterValue(getLedgerMappingCategoryLabel(String(rawCategory || "unmapped")));
    }
    if (col === "transaction_map") {
      return normalizeFilterValue(derivedValues?.transaction_map ?? getLedgerValue(row, "transaction_map"));
    }
    if (col === "transaction_effect") {
      const normalizedEffect = normalizeLedgerTransactionEffect(
        derivedValues?.transaction_effect ?? getLedgerValue(row, "transaction_effect"),
      );
      return normalizeFilterValue(normalizedEffect || DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL);
    }
    if (col === "voucher_analysis") return normalizeFilterValue(rowId ? splitEntryVoucherAnalysisByRowId.get(rowId) || "" : "");
    return "";
  };
  const resolveActiveLedgerPreviewFilterValue = (row: Record<string, unknown>, col: string): string => {
    if (isSplitEntryView && splitMergeFilterablePostActionColumnKeySet.has(col)) {
      return resolveSplitMergePostActionDisplayValue(row, col);
    }
    return resolveLedgerPreviewFilterValue(
      row,
      col,
      normalizeFilterValue,
      isSplitEntryView ? splitEntryEdoxIdByRowId : undefined,
      isSplitEntryView ? splitMergeStatusByRowId : undefined,
    );
  };
  const splitEntryVoucherTypeOptions = useMemo(
    () => Array.from(
      new Set(
        ((previewRows || []) as LedgerPreviewRow[])
          .map((row) => String(getLedgerValue(row, "voucher_type") || "").trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })),
    [previewRows],
  );
  const splitEntryLedgerNameOptions = useMemo(
    () => Array.from(
      new Set(
        ((previewRows || []) as LedgerPreviewRow[])
          .map((row) => String(getLedgerValue(row, "books_ledger_name") || "").trim())
          .filter(Boolean),
      ),
    ).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true })),
    [previewRows],
  );
  const splitEntryActiveFirstLevelEdoxId = useMemo(() => {
    if (!isSplitEntryView || !activeSplitEntryActiveSession) return "";
    if (activeSplitEntryActiveSession.first_level_edox_id) return activeSplitEntryActiveSession.first_level_edox_id;
    const parentEdoxId = splitEntryEdoxIdByRowId.get(activeSplitEntryActiveSession.parent_row_id) || "";
    return extractSplitEntryFirstLevelEdoxId(parentEdoxId);
  }, [isSplitEntryView, activeSplitEntryActiveSession, splitEntryEdoxIdByRowId]);
  const splitEntryActiveTone = useMemo(
    () => getSplitEntryToneForLevel(splitEntryActiveFirstLevelEdoxId || "EDOX#1"),
    [splitEntryActiveFirstLevelEdoxId],
  );
  const splitEntryActiveGroupSummary = useMemo(() => {
    if (!isSplitEntryView || !splitEntryActiveFirstLevelEdoxId) return null;
    const groupedRows = (activeSplitEntryRows || []).filter((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
      return extractSplitEntryFirstLevelEdoxId(rowEdoxId) === splitEntryActiveFirstLevelEdoxId;
    });
    const activeSplitParents = new Set(
      groupedRows
        .filter((row) => !Boolean((row as any)?.__row_deleted))
        .map((row) => String((row as any)?.__split_parent_row_id || "").trim())
        .filter(Boolean),
    );
    let totalDebit = 0;
    let totalCredit = 0;
    let activeRows = 0;
    let splitRows = 0;
    let hasOpenEdits = false;
    groupedRows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      const isDeleted = Boolean((row as any)?.__row_deleted);
      const parentRowId = String((row as any)?.__split_parent_row_id || "").trim();
      const isSplitChildRow = Boolean(parentRowId);
      if (isSplitChildRow) splitRows += 1;
      if (activeLedgerTxRowEditing[rowId]) hasOpenEdits = true;
      if (isDeleted) return;
      if (!isSplitChildRow && activeSplitParents.has(rowId)) return;
      activeRows += 1;
      totalDebit += toNumber(getLedgerValue(row, "debit_amount"));
      totalCredit += toNumber(getLedgerValue(row, "credit_amount"));
    });
    const difference = totalDebit - totalCredit;
    const roundedDifference = Math.abs(difference) < 0.00001 ? 0 : difference;
    return {
      firstLevelEdoxId: splitEntryActiveFirstLevelEdoxId,
      rows: groupedRows,
      activeRows,
      splitRows,
      totalDebit,
      totalCredit,
      difference: roundedDifference,
      isBalanced: Math.abs(roundedDifference) < 0.00001,
      hasOpenEdits,
    };
  }, [isSplitEntryView, splitEntryActiveFirstLevelEdoxId, activeSplitEntryRows, splitEntryEdoxIdByRowId, activeLedgerTxRowEditing]);
  const mergeEntrySelectedFirstLevelEdoxIdSet = useMemo(
    () => new Set(
      (mergeEntrySelectedFirstLevelEdoxIds || [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    ),
    [mergeEntrySelectedFirstLevelEdoxIds],
  );
  useEffect(() => {
    if (!isMergeEntryView) return;
    const availableFirstLevelEdoxIds = new Set(
      (activeSplitEntryRows || [])
        .filter((row) => !Boolean((row as any)?.__row_deleted))
        .map((row) => {
          const rowId = String((row as any)?.__row_id || "").trim();
          if (!rowId) return "";
          const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
          return extractSplitEntryFirstLevelEdoxId(rowEdoxId);
        })
        .filter(Boolean),
    );
    setMergeEntrySelectedFirstLevelEdoxIds((prev) => {
      const next = (prev || []).filter((value) => availableFirstLevelEdoxIds.has(String(value || "").trim()));
      if (next.length === (prev || []).length) return prev;
      return next;
    });
  }, [isMergeEntryView, activeSplitEntryRows, splitEntryEdoxIdByRowId]);
  const mergeEntryPopupSelectedRows = useMemo(() => {
    if (!isMergeEntryView || !mergeEntrySelectedFirstLevelEdoxIdSet.size) return [] as LedgerPreviewRow[];
    return (activeSplitEntryRows || []).filter((row) => {
      if (Boolean((row as any)?.__row_deleted)) return false;
      if (Boolean((row as any)?.__merged_entry) || Boolean((row as any)?.__merged_source_locked)) return false;
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return false;
      const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
      const rowFirstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId);
      return Boolean(rowFirstLevelEdoxId && mergeEntrySelectedFirstLevelEdoxIdSet.has(rowFirstLevelEdoxId));
    });
  }, [isMergeEntryView, activeSplitEntryRows, splitEntryEdoxIdByRowId, mergeEntrySelectedFirstLevelEdoxIdSet]);
  useEffect(() => {
    const selectableRowIds = new Set(
      mergeEntryPopupSelectedRows
        .map((row) => String((row as any)?.__row_id || "").trim())
        .filter(Boolean),
    );
    setMergeEntryPopupRightRowIds((prev) => {
      const next: Record<string, boolean> = {};
      let changed = false;
      Object.entries(prev || {}).forEach(([rowId, selected]) => {
        if (!selected) return;
        if (selectableRowIds.has(rowId)) next[rowId] = true;
        else changed = true;
      });
      if (!changed && Object.keys(next).length === Object.keys(prev || {}).length) return prev;
      return next;
    });
  }, [mergeEntryPopupSelectedRows]);
  const mergeEntryPopupLeftRows = useMemo(
    () =>
      mergeEntryPopupSelectedRows.filter((row) => {
        const rowId = String((row as any)?.__row_id || "").trim();
        return !Boolean(rowId && (mergeEntryPopupRightRowIds[rowId] || mergeEntryPopupMergedSourceRowIds.includes(rowId)));
      }),
    [mergeEntryPopupSelectedRows, mergeEntryPopupRightRowIds, mergeEntryPopupMergedSourceRowIds],
  );
  const mergeEntryPopupRightRows = useMemo(
    () =>
      mergeEntryPopupSelectedRows.filter((row) => {
        const rowId = String((row as any)?.__row_id || "").trim();
        return Boolean(rowId && mergeEntryPopupRightRowIds[rowId] && !mergeEntryPopupMergedSourceRowIds.includes(rowId));
      }),
    [mergeEntryPopupSelectedRows, mergeEntryPopupRightRowIds, mergeEntryPopupMergedSourceRowIds],
  );
  const summarizeMergeEntryGroupTotals = (rows: LedgerPreviewRow[]): MergeEntryGroupTotalsRow[] => {
    const totalsByFirstLevelEdoxId = new Map<string, { debit: number; credit: number }>();
    (mergeEntrySelectedFirstLevelEdoxIds || []).forEach((edoxId) => {
      const normalized = String(edoxId || "").trim();
      if (!normalized || totalsByFirstLevelEdoxId.has(normalized)) return;
      totalsByFirstLevelEdoxId.set(normalized, { debit: 0, credit: 0 });
    });
    rows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
      const rowFirstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId);
      if (!rowFirstLevelEdoxId || !totalsByFirstLevelEdoxId.has(rowFirstLevelEdoxId)) return;
      const bucket = totalsByFirstLevelEdoxId.get(rowFirstLevelEdoxId);
      if (!bucket) return;
      bucket.debit += toNumber(getLedgerValue(row, "debit_amount"));
      bucket.credit += toNumber(getLedgerValue(row, "credit_amount"));
    });
    return Array.from(totalsByFirstLevelEdoxId.entries())
      .map(([edox_id, totals]) => {
        const difference = totals.debit - totals.credit;
        const roundedDifference = Math.abs(difference) < 0.00001 ? 0 : Number(difference.toFixed(2));
        return {
          edox_id,
          total_debit: Number(totals.debit.toFixed(2)),
          total_credit: Number(totals.credit.toFixed(2)),
          difference: roundedDifference,
        };
      })
      .sort((a, b) => a.edox_id.localeCompare(b.edox_id, undefined, { sensitivity: "base", numeric: true }));
  };
  const mergeEntryPopupLeftTotals = useMemo(
    () => summarizeMergeEntryGroupTotals(mergeEntryPopupLeftRows as LedgerPreviewRow[]),
    [mergeEntryPopupLeftRows, mergeEntrySelectedFirstLevelEdoxIds, splitEntryEdoxIdByRowId],
  );
  const mergeEntryPopupCurrentFirstLevelEdoxId = useMemo(
    () => `M_EDOX#${Math.max(1, mergeEntryPopupNextFirstLevelSerial)}`,
    [mergeEntryPopupNextFirstLevelSerial],
  );
  const mergeEntryPopupRightTotals = useMemo(() => {
    const rows = (mergeEntryPopupRightRows || []) as LedgerPreviewRow[];
    if (!rows.length) return [] as MergeEntryGroupTotalsRow[];
    const totals = rows.reduce(
      (acc, row) => {
        acc.debit += toNumber(getLedgerValue(row, "debit_amount"));
        acc.credit += toNumber(getLedgerValue(row, "credit_amount"));
        return acc;
      },
      { debit: 0, credit: 0 },
    );
    const difference = totals.debit - totals.credit;
    return [
      {
        edox_id: mergeEntryPopupCurrentFirstLevelEdoxId,
        total_debit: Number(totals.debit.toFixed(2)),
        total_credit: Number(totals.credit.toFixed(2)),
        difference: Math.abs(difference) < 0.00001 ? 0 : Number(difference.toFixed(2)),
      },
    ];
  }, [mergeEntryPopupRightRows, mergeEntryPopupCurrentFirstLevelEdoxId]);
  const mergeEntryPopupRightMappedEdoxByRowId = useMemo(() => {
    const map = new Map<string, string>();
    const rows = (mergeEntryPopupRightRows || []) as LedgerPreviewRow[];
    const orderedRows: Array<{ rowId: string; edoxId: string }> = [];
    rows.forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const originalEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
      orderedRows.push({ rowId, edoxId: originalEdoxId });
    });
    [...orderedRows]
      .sort((a, b) => a.edoxId.localeCompare(b.edoxId, undefined, { sensitivity: "base", numeric: true }))
      .forEach((row, rowIndex) => {
        map.set(row.rowId, `${mergeEntryPopupCurrentFirstLevelEdoxId}.${rowIndex + 1}`);
      });
    return map;
  }, [mergeEntryPopupRightRows, splitEntryEdoxIdByRowId, mergeEntryPopupCurrentFirstLevelEdoxId]);
  const mergeEntryPopupCanMergeRightRows = useMemo(() => {
    if (!mergeEntryPopupRightRows.length) return false;
    const noDifference = (rows: MergeEntryGroupTotalsRow[]) => rows.every((row) => Math.abs(Number(row.difference || 0)) < 0.00001);
    return noDifference(mergeEntryPopupLeftTotals) && noDifference(mergeEntryPopupRightTotals);
  }, [mergeEntryPopupLeftTotals, mergeEntryPopupRightTotals, mergeEntryPopupRightRows.length]);
  const mergePopupRowColumnKeys = useMemo(
    () => [
      "branch",
      "edox_id",
      "accounting_date",
      "voucher_type",
      "voucher_no",
      "ref_type",
      "ref_data",
      "ref_no",
      "narration",
      "books_ledger_name",
      "debit_amount",
      "credit_amount",
      LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY,
      ...splitMergeFilterablePostActionColumnKeys,
    ] as string[],
    [],
  );
  const mergePopupRowColumnLabelByKey = useMemo(() => {
    const labels = new Map<string, string>();
    ledgerPreviewColumns.forEach((column) => {
      labels.set(column.key, column.label);
    });
    labels.set("edox_id", "edox ID");
    labels.set(LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY, "Status");
    splitEntryPostActionColumns.forEach((column) => {
      labels.set(column.key, column.label);
    });
    return labels;
  }, []);
  const mergePopupTotalsColumnKeys = useMemo(
    () => ["edox_id", "total_debit", "total_credit", "difference"] as const,
    [],
  );
  const mergePopupTotalsColumnLabelByKey = useMemo(
    () => ({
      edox_id: "EDOX ID",
      total_debit: "TOTAL DEBIT",
      total_credit: "TOTAL CREDIT",
      difference: "DIFFERENCE (DEBIT - CREDIT)",
    }),
    [],
  );
  const resolveMergePopupRowFilterValue = (
    row: LedgerPreviewRow,
    col: string,
    table: "merge_left_rows" | "merge_right_rows",
  ): string => {
    if (col === "edox_id" && table === "merge_right_rows") {
      const rowId = String((row as any)?.__row_id || "").trim();
      return normalizeFilterValue(mergeEntryPopupRightMappedEdoxByRowId.get(rowId) || "");
    }
    return resolveActiveLedgerPreviewFilterValue(row as Record<string, unknown>, col);
  };
  const filterAndSortMergePopupRows = (
    rows: LedgerPreviewRow[],
    filters: Record<string, string[]>,
    table: "merge_left_rows" | "merge_right_rows",
  ): LedgerPreviewRow[] => {
    const normalizedFilterSet = buildNormalizedFilterSet(filters, normalizeFilterValue);
    const filtered = rows.filter((row) => {
      for (const [key, selectedValues] of Object.entries(normalizedFilterSet)) {
        if (!selectedValues?.size) continue;
        const value = resolveMergePopupRowFilterValue(row, key, table);
        if (!selectedValues.has(value)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === table && sortState.col) {
      sorted.sort((a, b) => {
        const aValue = resolveMergePopupRowFilterValue(a, sortState.col, table);
        const bValue = resolveMergePopupRowFilterValue(b, sortState.col, table);
        return sortState.dir === "asc"
          ? aValue.localeCompare(bValue, undefined, { numeric: true })
          : bValue.localeCompare(aValue, undefined, { numeric: true });
      });
      return sorted;
    }
    sorted.sort((a, b) => {
      const aEdox = resolveMergePopupRowFilterValue(a, "edox_id", table);
      const bEdox = resolveMergePopupRowFilterValue(b, "edox_id", table);
      return aEdox.localeCompare(bEdox, undefined, { numeric: true });
    });
    return sorted;
  };
  const filterAndSortMergePopupTotals = (
    rows: MergeEntryGroupTotalsRow[],
    filters: Record<string, string[]>,
    table: FilterTable,
  ): MergeEntryGroupTotalsRow[] => {
    const normalizedFilterSet = buildNormalizedFilterSet(filters, normalizeFilterValue);
    const filtered = rows.filter((row) => {
      for (const [key, selectedValues] of Object.entries(normalizedFilterSet)) {
        if (!selectedValues?.size) continue;
        const value = normalizeFilterValue((row as any)?.[key]);
        if (!selectedValues.has(value)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === table && sortState.col) {
      sorted.sort((a, b) => {
        const aValue = normalizeFilterValue((a as any)?.[sortState.col]);
        const bValue = normalizeFilterValue((b as any)?.[sortState.col]);
        return sortState.dir === "asc"
          ? aValue.localeCompare(bValue, undefined, { numeric: true })
          : bValue.localeCompare(aValue, undefined, { numeric: true });
      });
      return sorted;
    }
    sorted.sort((a, b) => String(a.edox_id || "").localeCompare(String(b.edox_id || ""), undefined, { numeric: true }));
    return sorted;
  };
  const splitMergeStatusByRowId = useMemo(() => {
    const statusByRowId = new Map<string, LedgerSplitMergeStatusLabel>();
    if (!isSplitEntryView) return statusByRowId;
    const parentWithActiveChildren = new Set(
      (activeSplitEntryRows || [])
        .filter((row) => !Boolean((row as any)?.__row_deleted))
        .map((row) => String((row as any)?.__split_parent_row_id || "").trim())
        .filter(Boolean),
    );
    (activeSplitEntryRows || []).forEach((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return;
      const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
      const rowFirstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId);
      const splitParentRowId = String((row as any)?.__split_parent_row_id || "").trim();
      const splitRowRole = String((row as any)?.split_row_role || "").trim().toLowerCase();
      const persistedSplitChildIndex = Number((row as any)?.split_child_index || 0);
      const showMergeStatusInCurrentView = isMergeEntryView || isFinalFlowView;
      const mergeSplitMarker = Boolean((row as any)?.__split_merge_marker);
      const mergeSourceIsSplit = Boolean((row as any)?.__merge_source_is_split);
      const isMergedEntryRow = Boolean(showMergeStatusInCurrentView && (row as any)?.__merged_entry);
      const isMergedSourceLockedRow = Boolean(showMergeStatusInCurrentView && (row as any)?.__merged_source_locked);
      const isSplitRow = Boolean(
        splitParentRowId
        || parentWithActiveChildren.has(rowId)
        || splitRowRole === "child"
        || splitRowRole === "parent_with_splits"
        || (Number.isFinite(persistedSplitChildIndex) && persistedSplitChildIndex > 0)
        || (showMergeStatusInCurrentView && (mergeSplitMarker || mergeSourceIsSplit)),
      );
      const isSelectedForMerge = Boolean(
        isMergeEntryView
        && rowFirstLevelEdoxId
        && mergeEntrySelectedFirstLevelEdoxIdSet.has(rowFirstLevelEdoxId)
      );
      statusByRowId.set(
        rowId,
        isMergedEntryRow
          ? (isSplitRow ? "Split & Merged" : "Merged")
          : isMergedSourceLockedRow
            ? "Selected for Merge"
            : isSplitRow
            ? "Splitted"
            : isSelectedForMerge
              ? "Selected for Merge"
              : "Original",
      );
    });
    return statusByRowId;
  }, [isSplitEntryView, isMergeEntryView, isFinalFlowView, activeSplitEntryRows, splitEntryEdoxIdByRowId, mergeEntrySelectedFirstLevelEdoxIdSet]);
  const filteredMergeEntryPopupLeftRows = useMemo(
    () => filterAndSortMergePopupRows(mergeEntryPopupLeftRows as LedgerPreviewRow[], mergeLeftRowFilters, "merge_left_rows"),
    [mergeEntryPopupLeftRows, mergeLeftRowFilters, sortState, splitEntryEdoxIdByRowId, splitMergeStatusByRowId, splitEntryDerivedValuesByRowId, splitEntryCommentByRowId, splitEntryVoucherAnalysisByRowId, mergeEntryPopupRightMappedEdoxByRowId],
  );
  const filteredMergeEntryPopupRightRows = useMemo(
    () => filterAndSortMergePopupRows(mergeEntryPopupRightRows as LedgerPreviewRow[], mergeRightRowFilters, "merge_right_rows"),
    [mergeEntryPopupRightRows, mergeRightRowFilters, sortState, splitEntryEdoxIdByRowId, splitMergeStatusByRowId, splitEntryDerivedValuesByRowId, splitEntryCommentByRowId, splitEntryVoucherAnalysisByRowId, mergeEntryPopupRightMappedEdoxByRowId],
  );
  const filteredMergeEntryPopupLeftTotals = useMemo(
    () => filterAndSortMergePopupTotals(mergeEntryPopupLeftTotals, mergeLeftTotalsFilters, "merge_left_totals"),
    [mergeEntryPopupLeftTotals, mergeLeftTotalsFilters, sortState],
  );
  const filteredMergeEntryPopupRightTotals = useMemo(
    () => filterAndSortMergePopupTotals(mergeEntryPopupRightTotals, mergeRightTotalsFilters, "merge_right_totals"),
    [mergeEntryPopupRightTotals, mergeRightTotalsFilters, sortState],
  );

  useEffect(() => {
    if (!isSplitEntryView || !activeSplitEntryActiveSession) return;
    const parentRowId = String(activeSplitEntryActiveSession.parent_row_id || "").trim();
    if (!parentRowId) {
      if (isMergeEntryView) setMergeEntryActiveSession(null);
      else if (isFinalFlowView) setFinalFlowActiveSession(null);
      else setSplitEntryActiveSession(null);
      return;
    }
    const parentRow = (activeSplitEntryRows || []).find((row) => String(row.__row_id || "").trim() === parentRowId);
    if (!parentRow || parentRow.__row_deleted) {
      if (isMergeEntryView) setMergeEntryActiveSession(null);
      else if (isFinalFlowView) setFinalFlowActiveSession(null);
      else setSplitEntryActiveSession(null);
      return;
    }
    const hasActiveChildren = (activeSplitEntryRows || []).some((row) => (
      !Boolean((row as any)?.__row_deleted)
      && String((row as any)?.__split_parent_row_id || "").trim() === parentRowId
    ));
    if (!hasActiveChildren) {
      if (isMergeEntryView) {
        setMergeEntryExpandedParents((prev) => ({ ...prev, [parentRowId]: false }));
        setMergeEntryActiveSession(null);
      } else if (isFinalFlowView) {
        setFinalFlowExpandedParents((prev) => ({ ...prev, [parentRowId]: false }));
        setFinalFlowActiveSession(null);
      } else {
        setSplitEntryExpandedParents((prev) => ({ ...prev, [parentRowId]: false }));
        setSplitEntryActiveSession(null);
      }
      return;
    }
    const resolvedParentEdoxId = splitEntryEdoxIdByRowId.get(parentRowId) || "";
    const firstLevel = extractSplitEntryFirstLevelEdoxId(resolvedParentEdoxId);
    if (!firstLevel) {
      if (isMergeEntryView) setMergeEntryActiveSession(null);
      else if (isFinalFlowView) setFinalFlowActiveSession(null);
      else setSplitEntryActiveSession(null);
      return;
    }
    if (activeSplitEntryActiveSession.first_level_edox_id !== firstLevel) {
      if (isMergeEntryView) {
        setMergeEntryActiveSession((prev) =>
          prev && prev.parent_row_id === parentRowId
            ? { ...prev, first_level_edox_id: firstLevel }
            : prev);
      } else if (isFinalFlowView) {
        setFinalFlowActiveSession((prev) =>
          prev && prev.parent_row_id === parentRowId
            ? { ...prev, first_level_edox_id: firstLevel }
            : prev);
      } else {
        setSplitEntryActiveSession((prev) =>
          prev && prev.parent_row_id === parentRowId
            ? { ...prev, first_level_edox_id: firstLevel }
            : prev);
      }
    }
  }, [isSplitEntryView, isMergeEntryView, isFinalFlowView, activeSplitEntryActiveSession, activeSplitEntryRows, splitEntryEdoxIdByRowId]);

  const getSelectedFiltersForColumn = (table: FilterTable, col: string): string[] => {
    if (table === "challan") return challanFilters[col] || [];
    if (table === "deductee") return deducteeFilters[col] || [];
    if (table === "coa") return coaFilters[col] || [];
    if (table === "tds_ledger") return tdsLedgerFilters[col] || [];
    if (table === "tds_keyword") return tdsKeywordFilters[col] || [];
    if (table === "ledger_report") return ledgerReportFilters[col] || [];
    if (table === "ledger_balance") return ledgerBalanceFilters[col] || [];
    if (table === "ledger_transactions") return ledgerTransactionFilters[col] || [];
    if (table === "merge_left_rows") return mergeLeftRowFilters[col] || [];
    if (table === "merge_right_rows") return mergeRightRowFilters[col] || [];
    if (table === "merge_left_totals") return mergeLeftTotalsFilters[col] || [];
    if (table === "merge_right_totals") return mergeRightTotalsFilters[col] || [];
    return txFilters[col] || [];
  };

  const getFilterOptionsForColumn = (table: FilterTable, col: string): string[] => {
    if (table === "challan") return getChallanOptionsForColumn(col);
    if (table === "deductee") return getDeducteeOptionsForColumn(col);
    if (table === "coa") {
      const searchText = deferredCoaSearch.trim().toLowerCase();
      const rows = applyMappingsToCoaRows((previewRows || []) as ChartOfAccountsPreviewRow[], coaMappingRows);
      return buildScopedFilterOptions({
        rows,
        col,
        filters: coaFilters,
        resolveValue: (row: any, key: string) => normalizeFilterValue(row?.[key]),
        includeRow: (row) => !searchText || JSON.stringify(row).toLowerCase().includes(searchText),
      });
    }
    if (table === "tds_ledger") {
      const searchText = deferredCoaSearch.trim().toLowerCase();
      return buildScopedFilterOptions({
        rows: tdsLedgerMappingRows,
        col,
        filters: tdsLedgerFilters,
        resolveValue: (row, key) => getTdsLedgerCellValue(row, key),
        includeRow: (row) => {
          if (!searchText) return true;
          const haystack = [
            row.ledger_name,
            row.hierarchy,
            row.primary_group,
            row.secondary_group,
            row.immediate_group,
            row.branch,
            row.ledger_mapping_category,
            getLedgerMappingCategoryLabel(row.ledger_mapping_category),
            row.main_keyword,
            row.treat_as_tds_payable ? "yes" : "no",
            getTdsLedgerTaggingStatusDisplay(row),
            getTdsLedgerUpdateDisplay(row),
          ]
            .join(" | ")
            .toLowerCase();
          return haystack.includes(searchText);
        },
      });
    }
    if (table === "tds_keyword") {
      const searchText = deferredCoaSearch.trim().toLowerCase();
      return buildScopedFilterOptions({
        rows: tdsLedgerMappingRows,
        col,
        filters: tdsKeywordFilters,
        resolveValue: (row, key) => getTdsKeywordCellValue(row, key),
        includeRow: (row) => {
          if (!searchText) return true;
          const haystack = [
            row.ledger_name,
            row.hierarchy,
            row.primary_group,
            row.secondary_group,
            row.immediate_group,
            row.category,
            row.branch,
            row.main_keyword,
            row.mapping_update,
            getTdsLedgerTaggingStatusDisplay(row),
            getTdsLedgerUpdateDisplay(row),
          ]
            .join(" | ")
            .toLowerCase();
          return haystack.includes(searchText);
        },
      });
    }
    if (table === "ledger_report") {
      if (ledgerReportViewType === "exclusion") {
        return buildScopedFilterOptions({
          rows: ledgerExclusionReportRows,
          col,
          filters: ledgerReportFilters,
          resolveValue: (row, key) => resolveLedgerExclusionReportFilterValue(row, key),
        });
      }
      return buildScopedFilterOptions({
        rows: ledgerReportSummaryRows,
        col,
        filters: ledgerReportFilters,
        resolveValue: (row: any, key: string) => normalizeFilterValue(row?.[key]),
        includeRow: (row) => !ledgerReportDifferenceOnly || Math.abs(Number((row as any)?.difference || 0)) > 0.0001,
      });
    }
    if (table === "ledger_balance") {
      return buildScopedFilterOptions({
        rows: ledgerBalanceRows,
        col,
        filters: ledgerBalanceFilters,
        resolveValue: (row: any, key: string) => normalizeFilterValue(row?.[key]),
      });
    }
    if (table === "merge_left_rows" || table === "merge_right_rows") {
      const sourceRows = (table === "merge_left_rows" ? mergeEntryPopupLeftRows : mergeEntryPopupRightRows) as LedgerPreviewRow[];
      const filters = table === "merge_left_rows" ? mergeLeftRowFilters : mergeRightRowFilters;
      return buildScopedFilterOptions({
        rows: sourceRows,
        col,
        filters,
        resolveValue: (row, key) => resolveMergePopupRowFilterValue(row, key, table),
      });
    }
    if (table === "merge_left_totals" || table === "merge_right_totals") {
      const sourceRows = table === "merge_left_totals" ? mergeEntryPopupLeftTotals : mergeEntryPopupRightTotals;
      const filters = table === "merge_left_totals" ? mergeLeftTotalsFilters : mergeRightTotalsFilters;
      return buildScopedFilterOptions({
        rows: sourceRows,
        col,
        filters,
        resolveValue: (row: any, key: string) => normalizeFilterValue(row?.[key]),
      });
    }
    const isLedgerTransactionTable = table === "ledger_transactions";
    const sourceRows = (
      isLedgerTransactionTable
        ? (ledgerTransactionRows as Record<string, unknown>[])
        : ((isLedgerMode && isSplitEntryView ? activeSplitEntryRows : (previewRows || [])) as Record<string, unknown>[])
    );
    const normalizedTxFilterSet = buildNormalizedFilterSet(
      isLedgerTransactionTable ? ledgerTransactionFilters : txFilters,
      normalizeFilterValue,
    );
    const searchText = deferredTxSearch.trim().toLowerCase();
    const scopedRows = sourceRows.filter((r: Record<string, unknown>) => {
      if (searchText && !JSON.stringify(r).toLowerCase().includes(searchText)) return false;
      for (const [key, selectedValues] of Object.entries(normalizedTxFilterSet)) {
        if (key === col || !selectedValues?.size) continue;
        const rowValue = isLedgerTransactionTable
          ? resolveLedgerTransactionFilterValue(
            r,
            key,
            normalizeFilterValue,
            ledgerTransactionSuggestedMapByRowId,
          )
          : resolveActiveLedgerPreviewFilterValue(r, key);
        if (!selectedValues.has(rowValue)) return false;
      }
      return true;
    });
    const selectedValues = getSelectedFiltersForColumn(table, col);
    const optionValues = [
      ...scopedRows.map((r: Record<string, unknown>) =>
        isLedgerTransactionTable
          ? resolveLedgerTransactionFilterValue(
            r,
            col,
            normalizeFilterValue,
            ledgerTransactionSuggestedMapByRowId,
          )
          : resolveActiveLedgerPreviewFilterValue(r, col),
      ),
      ...selectedValues,
    ].map((value) => normalizeFilterValue(value)).filter(Boolean);
    return Array.from(new Set(optionValues)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  };

  const applyFilterSelection = (table: FilterTable, col: string, selection: string[]) => {
    const allOptions = getFilterOptionsForColumn(table, col).map((x) => normalizeFilterValue(x)).filter(Boolean);
    const normalizedSelection = Array.from(new Set(selection.map((x) => normalizeFilterValue(x)).filter(Boolean)));
    const shouldClear = normalizedSelection.length === 0 || (allOptions.length > 0 && allOptions.every((x) => normalizedSelection.includes(x)));
    const nextValues = shouldClear ? [] : normalizedSelection;
    if (table === "challan") {
      setChallanFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "deductee") {
      setDeducteeFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "coa") {
      setCoaFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "tds_ledger") {
      setTdsLedgerFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "tds_keyword") {
      setTdsKeywordFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "ledger_report") {
      setLedgerReportFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "ledger_balance") {
      setLedgerBalanceFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "ledger_transactions") {
      setLedgerTransactionFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "merge_left_rows") {
      setMergeLeftRowFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "merge_right_rows") {
      setMergeRightRowFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "merge_left_totals") {
      setMergeLeftTotalsFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    if (table === "merge_right_totals") {
      setMergeRightTotalsFilters((prev) => {
        const next = { ...prev };
        if (nextValues.length) next[col] = nextValues;
        else delete next[col];
        return next;
      });
      return;
    }
    setTxFilters((prev) => {
      const next = { ...prev };
      if (nextValues.length) next[col] = nextValues;
      else delete next[col];
      return next;
    });
  };

  const clearBranchColumnFilters = () => {
    setTxFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerTransactionFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerBalanceFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerReportFilters((prev) => removeFilterKey(prev, "branch"));
    setCoaFilters((prev) => removeFilterKey(prev, "branch"));
    setTdsLedgerFilters((prev) => removeFilterKey(prev, "branch"));
    setTdsKeywordFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeLeftRowFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeRightRowFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeLeftTotalsFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeRightTotalsFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerPage(1);
    setLedgerTransactionPage(1);
    setCoaPage(1);
    setTdsLedgerPage(1);
    setTdsKeywordPage(1);
  };

  useEffect(() => {
    if (!shouldShowBranchSelector || !isAllUploadBranchesSelected) return;
    setTxFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerTransactionFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerBalanceFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerReportFilters((prev) => removeFilterKey(prev, "branch"));
    setCoaFilters((prev) => removeFilterKey(prev, "branch"));
    setTdsLedgerFilters((prev) => removeFilterKey(prev, "branch"));
    setTdsKeywordFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeLeftRowFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeRightRowFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeLeftTotalsFilters((prev) => removeFilterKey(prev, "branch"));
    setMergeRightTotalsFilters((prev) => removeFilterKey(prev, "branch"));
    setLedgerPage(1);
    setLedgerTransactionPage(1);
    setCoaPage(1);
    setTdsLedgerPage(1);
    setTdsKeywordPage(1);
  }, [shouldShowBranchSelector, isAllUploadBranchesSelected]);

  const isColumnFiltered = (table: FilterTable, col: string): boolean => Boolean(getSelectedFiltersForColumn(table, col).length);
  const sortDirForColumn = (table: FilterTable, col: string): "asc" | "desc" | null =>
    sortState && sortState.table === table && sortState.col === col ? sortState.dir : null;

  const resolveFilterPopupWidth = (table: FilterTable, col: string): number => {
    const colKey = canonicalText(col);
    // Ledger names are long and commonly include account numbers/branches.
    if (table === "ledger_balance" && colKey === "ledgername") return 700;
    if (colKey === "booksledgername" || colKey === "tdsledgername" || colKey === "ledgername") return 620;
    return 360;
  };

  const openFilterPopup = (table: FilterTable, col: string, anchorEl?: HTMLElement | null) => {
    const current = getSelectedFiltersForColumn(table, col);
    const fallbackAll = getFilterOptionsForColumn(table, col);
    const viewportPadding = 12;
    const popupGap = 8;
    const minVisiblePopupHeight = 220;
    const preferredPopupHeight = 460;
    const popupWidth = Math.min(
      resolveFilterPopupWidth(table, col),
      Math.max(260, window.innerWidth - (viewportPadding * 2)),
    );
    let top = Math.max(viewportPadding, Math.round(window.innerHeight * 0.2));
    let left = Math.max(viewportPadding, Math.round((window.innerWidth - popupWidth) / 2));
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      const spaceAbove = rect.top - popupGap - viewportPadding;
      const spaceBelow = window.innerHeight - rect.bottom - popupGap - viewportPadding;
      const canOpenBelow = spaceBelow >= minVisiblePopupHeight || spaceBelow >= spaceAbove;
      if (canOpenBelow) {
        top = Math.round(rect.bottom + popupGap);
      } else {
        const popupHeightWhenOpeningUp = Math.min(
          preferredPopupHeight,
          Math.max(minVisiblePopupHeight, Math.round(spaceAbove)),
        );
        top = Math.round(rect.top - popupGap - popupHeightWhenOpeningUp);
      }
      left = Math.round(rect.left);
    }
    const maxTop = Math.max(viewportPadding, window.innerHeight - viewportPadding - minVisiblePopupHeight);
    top = Math.min(Math.max(viewportPadding, top), maxTop);
    left = Math.min(Math.max(viewportPadding, left), window.innerWidth - popupWidth - viewportPadding);
    const maxHeight = Math.max(180, window.innerHeight - top - viewportPadding);
    setFilterTempSelection(current.length ? [...current] : [...fallbackAll]);
    setFilterSearch("");
    setFilterPopup({ open: true, table, col, top, left, width: popupWidth, maxHeight });
  };

  const popupOptions = useMemo(() => {
    if (!filterPopup.open) return [];
    const options = getFilterOptionsForColumn(filterPopup.table, filterPopup.col);
    return options.filter((x) => x.toLowerCase().includes(filterSearch.toLowerCase()));
  }, [
    filterPopup,
    filterSearch,
    challanRows,
    deducteeRows,
    previewRows,
    activeSplitEntryRows,
    splitEntryEdoxIdByRowId,
    splitMergeStatusByRowId,
    splitEntryDerivedValuesByRowId,
    splitEntryCommentByRowId,
    splitEntryVoucherAnalysisByRowId,
    isLedgerMode,
    ledgerViewTab,
    ledgerTransactionRows,
    ledgerTransactionSuggestedMapByRowId,
    deferredTxSearch,
    txFilters,
    ledgerTransactionFilters,
    ledgerBalanceFilters,
    coaFilters,
    tdsLedgerFilters,
    tdsLedgerMappingRows,
    ledgerReportFilters,
    ledgerReportViewType,
    ledgerReportSummaryRows,
    ledgerExclusionReportRows,
    mergeLeftRowFilters,
    mergeRightRowFilters,
    mergeLeftTotalsFilters,
    mergeRightTotalsFilters,
    mergeEntryPopupLeftRows,
    mergeEntryPopupRightRows,
    mergeEntryPopupLeftTotals,
    mergeEntryPopupRightTotals,
    mergeEntryPopupRightMappedEdoxByRowId,
  ]);

  const txRows = useMemo(() => {
    if (!isTransactionMode) return [];
    if (isServerPagedTransactionPreview) {
      return (serverPagedPreviewRows || []) as TxPreviewRow[];
    }
    const searchText = deferredTxSearch.trim().toLowerCase();
    const normalizedTxFilterSet = buildNormalizedFilterSet(txFilters, normalizeFilterValue);
    const rows = (previewRows || []) as TxPreviewRow[];
    const filtered = rows.filter((r) => {
      if (searchText && !JSON.stringify(r).toLowerCase().includes(searchText)) return false;
      for (const [k, selected] of Object.entries(normalizedTxFilterSet)) {
        if (!selected?.size) continue;
        const value = normalizeFilterValue((r as any)?.[k]);
        if (!selected.has(value)) return false;
      }
      return true;
    });
    return [...filtered].sort((a, b) => {
      const av = String(a?.[txSortBy] ?? "");
      const bv = String(b?.[txSortBy] ?? "");
      return txSortDir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
    });
  }, [isTransactionMode, isServerPagedTransactionPreview, serverPagedPreviewRows, previewRows, deferredTxSearch, txSortBy, txSortDir, txFilters]);

  const txColumns = useMemo(() => {
    const keys = Array.from(
      new Set(
        txRows.flatMap((row) =>
          Object.keys(row || {}).filter((k) => !txInternalKeys.has(k)),
        ),
      ),
    );
    if (!keys.length) return withTransactionPreviewMetaColumns(transactionDefaultColumns);
    const templateColumns = txTemplateHeaders.filter((header) => {
      if (header === "TDS Deducted Date") return true;
      if (keys.includes(header)) return true;
      const canonical = txTemplateToCanonical[header];
      return Boolean(canonical && keys.includes(canonical));
    });
    if (templateColumns.length >= Math.min(8, txTemplateHeaders.length)) {
      const tail = keys.filter((k) => !templateColumns.includes(k) && (k === "status" || k === "errors"));
      return withTransactionPreviewMetaColumns([...templateColumns, ...tail]);
    }
    return withTransactionPreviewMetaColumns(keys);
  }, [txRows]);

  const txTotalRowCount = isServerPagedTransactionPreview ? serverPagedPreviewTotal : txRows.length;
  const txTotalPages = Math.max(1, Math.ceil(txTotalRowCount / txPageSize));
  const txSafePage = Math.min(txPage, txTotalPages);
  const txPageStart = txTotalRowCount ? ((txSafePage - 1) * txPageSize) + 1 : 0;
  const txPageEnd = txTotalRowCount ? Math.min(txSafePage * txPageSize, txTotalRowCount) : 0;
  const txPagedRows = useMemo(
    () => (isServerPagedTransactionPreview ? txRows : txRows.slice((txSafePage - 1) * txPageSize, txSafePage * txPageSize)),
    [isServerPagedTransactionPreview, txRows, txSafePage],
  );
  const txTotals = useMemo(
    () => ({
      amount: txRows.reduce((s, r: any) => s + (r?.__row_deleted ? 0 : toNumber(r?.amount ?? r?.["taxable value"] ?? r?.taxable_value)), 0),
      booksTds: txRows.reduce((s, r: any) => s + (r?.__row_deleted ? 0 : toNumber(r?.books_tds ?? r?.["TDS Payable amount"] ?? r?.tds_payable_amount)), 0),
      valid: txRows.filter((r: any) => !r?.__row_deleted && String(r?.status || "") === "valid").length,
      invalid: txRows.filter((r: any) => !r?.__row_deleted && String(r?.status || "") === "invalid").length,
    }),
    [txRows],
  );
  const ledgerRows = useMemo(() => {
    if (!isLedgerMode) return [];
    if (isServerPagedLedgerPreview) {
      return (serverPagedPreviewRows || []) as LedgerPreviewRow[];
    }
    const searchText = deferredTxSearch.trim().toLowerCase();
    const normalizedTxFilterSet = buildNormalizedFilterSet(txFilters, normalizeFilterValue);
    const rows = (isSplitEntryView ? activeSplitEntryRows : (previewRows || [])) as LedgerPreviewRow[];
    const filtered = rows.filter((r) => {
      if (searchText && !JSON.stringify(r).toLowerCase().includes(searchText)) return false;
      for (const [k, selected] of Object.entries(normalizedTxFilterSet)) {
        if (!selected?.size) continue;
        const value = resolveActiveLedgerPreviewFilterValue(r as Record<string, unknown>, k);
        if (!selected.has(value)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === "tx" && sortState.col) {
      sorted.sort((a: any, b: any) => {
        const av = resolveActiveLedgerPreviewFilterValue(a as Record<string, unknown>, sortState.col);
        const bv = resolveActiveLedgerPreviewFilterValue(b as Record<string, unknown>, sortState.col);
        return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
      });
      return sorted;
    }
    if (isSplitEntryView) {
      return sorted.sort((a: any, b: any) => {
        const av = resolveActiveLedgerPreviewFilterValue(a as Record<string, unknown>, "edox_id");
        const bv = resolveActiveLedgerPreviewFilterValue(b as Record<string, unknown>, "edox_id");
        return av.localeCompare(bv, undefined, { numeric: true });
      });
    }
    return sorted.sort((a, b) => String(a?.voucher_no ?? "").localeCompare(String(b?.voucher_no ?? ""), undefined, { numeric: true }));
  }, [isLedgerMode, isServerPagedLedgerPreview, serverPagedPreviewRows, isSplitEntryView, activeSplitEntryRows, splitEntryEdoxIdByRowId, splitMergeStatusByRowId, splitEntryDerivedValuesByRowId, splitEntryCommentByRowId, splitEntryVoucherAnalysisByRowId, previewRows, deferredTxSearch, txFilters, sortState]);
  const ledgerVoucherSavedStatusByKey = useMemo(() => {
    const map = new Map<string, LedgerVoucherMappingStatus>();
    ledgerVoucherSavedMappings.forEach((row) => {
      const mappingKey = buildLedgerVoucherMappingKey(
        row.financial_year || ledgerFy,
        row.branch,
        row.voucher_type,
      );
      if (!mappingKey) return;
      map.set(mappingKey, normalizeLedgerVoucherMappingStatus(row.tds_computation_status));
    });
    return map;
  }, [ledgerVoucherSavedMappings, ledgerFy]);
  const hasUnsavedLedgerVoucherMappingChanges = useMemo(() => {
    for (const row of ledgerVoucherMappingRows) {
      const voucherType = String(row.voucher_type || "").trim();
      if (!voucherType) continue;
      const mappingKey = buildLedgerVoucherMappingKey(
        row.financial_year || ledgerFy,
        row.branch,
        voucherType,
      );
      if (!mappingKey) continue;
      const currentStatus = normalizeLedgerVoucherMappingStatus(row.tds_computation_status);
      const savedStatus = ledgerVoucherSavedStatusByKey.get(mappingKey);
      if (savedStatus !== currentStatus) {
        if (savedStatus || currentStatus === "exclude") return true;
      }
    }
    return false;
  }, [ledgerVoucherMappingRows, ledgerVoucherSavedStatusByKey, ledgerFy]);
  const ledgerTransactionTotals = useMemo(
    () => ({
      rows: ledgerTransactionRows.length,
      branches: new Set(
        ledgerTransactionRows
          .map((row) => String(getLedgerValue(row, "branch") ?? "").trim())
          .filter(Boolean),
      ).size,
      voucherTypes: new Set(
        ledgerTransactionRows
          .map((row) => String(getLedgerValue(row, "voucher_type") ?? "").trim())
          .filter(Boolean),
      ).size,
      expenses: new Set(
        ledgerTransactionRows
          .map((row) => String(getLedgerValue(row, "books_ledger_name") ?? "").trim())
          .filter(Boolean),
      ).size,
      debit: ledgerTransactionRows.reduce((sum, row) => sum + toNumber(getLedgerValue(row, "debit_amount")), 0),
      credit: ledgerTransactionRows.reduce((sum, row) => sum + toNumber(getLedgerValue(row, "credit_amount")), 0),
    }),
    [ledgerTransactionRows],
  );
  const ledgerTransactionTotalPages = Math.max(1, Math.ceil(ledgerTransactionRows.length / ledgerTransactionPageSize));
  const ledgerTransactionSafePage = Math.min(ledgerTransactionPage, ledgerTransactionTotalPages);
  const ledgerTransactionPageRows = useMemo(
    () => ledgerTransactionRows.slice((ledgerTransactionSafePage - 1) * ledgerTransactionPageSize, ledgerTransactionSafePage * ledgerTransactionPageSize),
    [ledgerTransactionRows, ledgerTransactionSafePage, ledgerTransactionPageSize],
  );
  const ledgerTransactionPageStart = ledgerTransactionRows.length ? ((ledgerTransactionSafePage - 1) * ledgerTransactionPageSize) + 1 : 0;
  const ledgerTransactionPageEnd = ledgerTransactionRows.length ? Math.min(ledgerTransactionSafePage * ledgerTransactionPageSize, ledgerTransactionRows.length) : 0;
  const ledgerTotalRowCount = isServerPagedLedgerPreview ? serverPagedPreviewTotal : ledgerRows.length;
  const ledgerTotalPages = Math.max(1, Math.ceil(ledgerTotalRowCount / ledgerPageSize));
  const ledgerSafePage = Math.min(ledgerPage, ledgerTotalPages);
  const ledgerPageStart = ledgerTotalRowCount ? ((ledgerSafePage - 1) * ledgerPageSize) + 1 : 0;
  const ledgerPageEnd = ledgerTotalRowCount ? Math.min(ledgerSafePage * ledgerPageSize, ledgerTotalRowCount) : 0;
  const ledgerPagedRows = useMemo(
    () => (isServerPagedLedgerPreview ? ledgerRows : ledgerRows.slice((ledgerSafePage - 1) * ledgerPageSize, ledgerSafePage * ledgerPageSize)),
    [isServerPagedLedgerPreview, ledgerRows, ledgerSafePage],
  );
  const visibleLedgerPagedRows = useMemo(() => {
    if (!isSplitEntryView) return ledgerPagedRows;
    const activeParentRowId = String(activeSplitEntryActiveSession?.parent_row_id || "").trim();
    return ledgerPagedRows.filter((row: any) => {
      const parentRowId = String(row?.__split_parent_row_id || "").trim();
      if (!parentRowId) return true;
      if (activeParentRowId && parentRowId === activeParentRowId) return true;
      return Boolean(activeSplitEntryExpandedParents[parentRowId]);
    });
  }, [isSplitEntryView, ledgerPagedRows, activeSplitEntryActiveSession, activeSplitEntryExpandedParents]);
  const ledgerPreviewColumnKeys = useMemo<LedgerPreviewColumnKey[]>(() => ledgerPreviewColumns.map((column) => column.key), []);
  const splitEntryPreviewColumns = useMemo<Array<{ key: SplitEntryPreviewColumnKey; label: string }>>(
    () => ledgerPreviewColumns.flatMap((column) => (
      column.key === "branch"
        ? [column, { key: "edox_id", label: "edox ID" }]
        : [column]
    )),
    [],
  );
  const activeLedgerPreviewColumns = useMemo<Array<{ key: SplitEntryPreviewColumnKey; label: string }>>(
    () => (isSplitEntryView ? splitEntryPreviewColumns : ledgerPreviewColumns),
    [isSplitEntryView, splitEntryPreviewColumns],
  );
  const activeLedgerPreviewColumnKeys = useMemo<SplitEntryPreviewColumnKey[]>(
    () => activeLedgerPreviewColumns.map((column) => column.key),
    [activeLedgerPreviewColumns],
  );
  const ledgerTransactionColumnKeys = useMemo<LedgerTransactionColumnKey[]>(() => ledgerTransactionColumns.map((column) => column.key), []);
  const ledgerBalanceRows = useMemo<LedgerBalanceRow[]>(() => {
    if (!isLedgerMode || ledgerViewTab !== "balance") return [];
    return computeLedgerBalanceRows((previewRows || []) as LedgerPreviewRow[]);
  }, [isLedgerMode, ledgerViewTab, previewRows]);
  const filteredLedgerBalanceRows = useMemo<LedgerBalanceRow[]>(() => {
    const normalizedLedgerBalanceFilters = buildNormalizedFilterSet(ledgerBalanceFilters, normalizeFilterValue);
    const filtered = ledgerBalanceRows.filter((row) => {
      for (const [key, selectedValues] of Object.entries(normalizedLedgerBalanceFilters)) {
        if (!selectedValues?.size) continue;
        const rowValue = normalizeFilterValue((row as any)?.[key]);
        if (!selectedValues.has(rowValue)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === "ledger_balance" && sortState.col) {
      const numericColumns = new Set<LedgerBalanceColumnKey>([
        "opening_balance",
        "total_debit",
        "total_credit",
        "closing_balance",
        "calculated_closing_balance",
        "difference",
      ]);
      const sortCol = sortState.col as LedgerBalanceColumnKey;
      if (numericColumns.has(sortCol)) {
        sorted.sort((a, b) => {
          const av = Number((a as any)?.[sortCol] ?? 0);
          const bv = Number((b as any)?.[sortCol] ?? 0);
          return sortState.dir === "asc" ? av - bv : bv - av;
        });
      } else {
        sorted.sort((a, b) => {
          const av = String((a as any)?.[sortCol] ?? "");
          const bv = String((b as any)?.[sortCol] ?? "");
          return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
        });
      }
      return sorted;
    }
    return sorted;
  }, [ledgerBalanceRows, ledgerBalanceFilters, sortState]);
  const ledgerTotals = useMemo(
    () => {
      const activeSplitParents = isSplitEntryView
        ? new Set(
          (ledgerRows || [])
            .filter((row: any) => !row?.__row_deleted)
            .map((row: any) => String(row?.__split_parent_row_id || "").trim())
            .filter(Boolean),
        )
        : new Set<string>();
      const debit = ledgerRows.reduce((s, r: any) => {
        if (r?.__row_deleted) return s;
        const rowId = String(r?.__row_id || "").trim();
        const isSplitChildRow = Boolean(String(r?.__split_parent_row_id || "").trim());
        if (isSplitEntryView && !isSplitChildRow && activeSplitParents.has(rowId)) return s;
        return s + toNumber(r?.debit_amount ?? r?.["Debit Amount"]);
      }, 0);
      const credit = ledgerRows.reduce((s, r: any) => {
        if (r?.__row_deleted) return s;
        const rowId = String(r?.__row_id || "").trim();
        const isSplitChildRow = Boolean(String(r?.__split_parent_row_id || "").trim());
        if (isSplitEntryView && !isSplitChildRow && activeSplitParents.has(rowId)) return s;
        return s + toNumber(r?.credit_amount ?? r?.["Credit Amount"]);
      }, 0);
      return {
        debit,
        credit,
        difference: debit - credit,
      };
    },
    [ledgerRows, isSplitEntryView],
  );
  const ledgerPreviewedRows = useMemo(
    () => ledgerRows.filter((row: any) => !row?.__row_deleted).length,
    [ledgerRows],
  );
  useEffect(() => {
    if (!isLedgerMode) return;
    setLedgerPage(1);
  }, [isLedgerMode, validation?.upload_id, txSearch, txFilters, sortState]);
  useEffect(() => {
    if (!isLedgerMode) return;
    if (ledgerPage !== ledgerSafePage) setLedgerPage(ledgerSafePage);
  }, [isLedgerMode, ledgerPage, ledgerSafePage]);
  useEffect(() => {
    if (!isLedgerMode || ledgerViewTab !== "transactions") return;
    setLedgerTransactionPage(1);
  }, [isLedgerMode, ledgerViewTab, validation?.upload_id, deferredTxSearch, ledgerTransactionFilters, ledgerFy]);
  useEffect(() => {
    if (!isLedgerMode || ledgerViewTab !== "transactions") return;
    if (ledgerTransactionPage !== ledgerTransactionSafePage) setLedgerTransactionPage(ledgerTransactionSafePage);
  }, [isLedgerMode, ledgerViewTab, ledgerTransactionPage, ledgerTransactionSafePage]);
  const chartOfAccountsRows = useMemo(() => {
    if (!isChartOfAccountsMode) return [];
    const searchText = deferredCoaSearch.trim().toLowerCase();
    const normalizedCoaFilterSet = buildNormalizedFilterSet(coaFilters, normalizeFilterValue);
    const rows = applyMappingsToCoaRows((previewRows || []) as ChartOfAccountsPreviewRow[], coaMappingRows);
    const filtered = rows.filter((row) => {
      if (searchText && !JSON.stringify(row).toLowerCase().includes(searchText)) return false;
      for (const [key, selected] of Object.entries(normalizedCoaFilterSet)) {
        if (!selected?.size) continue;
        const value = normalizeFilterValue((row as any)?.[key]);
        if (!selected.has(value)) return false;
      }
      return true;
    });
    const sorted = [...filtered];
    if (sortState && sortState.table === "coa" && sortState.col) {
      sorted.sort((a: any, b: any) => {
        const av = String(a?.[sortState.col] ?? "");
        const bv = String(b?.[sortState.col] ?? "");
        return sortState.dir === "asc" ? av.localeCompare(bv, undefined, { numeric: true }) : bv.localeCompare(av, undefined, { numeric: true });
      });
      return sorted;
    }
    return sorted.sort((a, b) => String(a?.ledger_name ?? "").localeCompare(String(b?.ledger_name ?? ""), undefined, { sensitivity: "base", numeric: true }));
  }, [isChartOfAccountsMode, previewRows, coaMappingRows, deferredCoaSearch, coaFilters, sortState]);
  const chartOfAccountsColumns = useMemo(() => {
    if (!chartOfAccountsRows.length) return chartOfAccountsDefaultColumns;
    const keys = Array.from(
      new Set(
        chartOfAccountsRows.flatMap((row) =>
          Object.keys(row || {}).filter((k) => !txInternalKeys.has(k)),
        ),
      ),
    );
    const preferred = chartOfAccountsDefaultColumns.filter((key) => keys.includes(key));
    const tail = keys.filter((key) => !preferred.includes(key) && (key === "category" || key === "mapping_update" || key === "status"));
    return preferred.length ? [...preferred, ...tail] : chartOfAccountsDefaultColumns;
  }, [chartOfAccountsRows]);
  const chartOfAccountsTotals = useMemo(
    () => ({
      valid: chartOfAccountsRows.filter((r: any) => String(r?.status || "") === "valid").length,
      invalid: chartOfAccountsRows.filter((r: any) => String(r?.status || "") === "invalid").length,
    }),
    [chartOfAccountsRows],
  );
  const chartOfAccountsTotalPages = Math.max(1, Math.ceil(chartOfAccountsRows.length / coaPageSize));
  const chartOfAccountsSafePage = Math.min(coaPage, chartOfAccountsTotalPages);
  const chartOfAccountsPageRows = useMemo(
    () => chartOfAccountsRows.slice((chartOfAccountsSafePage - 1) * coaPageSize, chartOfAccountsSafePage * coaPageSize),
    [chartOfAccountsRows, chartOfAccountsSafePage, coaPageSize],
  );
  const chartOfAccountsPageStart = chartOfAccountsRows.length ? ((chartOfAccountsSafePage - 1) * coaPageSize) + 1 : 0;
  const chartOfAccountsPageEnd = chartOfAccountsRows.length ? Math.min(chartOfAccountsSafePage * coaPageSize, chartOfAccountsRows.length) : 0;
  const ledgerVoucherRows = useMemo(
    () =>
      [...ledgerVoucherMappingRows].sort((a, b) => {
        const branchDiff = a.branch.localeCompare(b.branch, undefined, { sensitivity: "base", numeric: true });
        if (branchDiff !== 0) return branchDiff;
        return a.voucher_type.localeCompare(b.voucher_type, undefined, { sensitivity: "base", numeric: true });
      }),
    [ledgerVoucherMappingRows],
  );
  const ledgerVoucherCounts = useMemo(
    () => ({
      total: ledgerVoucherRows.length,
      include: ledgerVoucherRows.filter((row) => row.tds_computation_status === "include").length,
      exclude: ledgerVoucherRows.filter((row) => row.tds_computation_status === "exclude").length,
    }),
    [ledgerVoucherRows],
  );
  const filteredTdsLedgerRows = useMemo(() => {
    const q = deferredCoaSearch.trim().toLowerCase();
    const normalizedTdsLedgerFilterSet = buildNormalizedFilterSet(tdsLedgerFilters, normalizeFilterValue);
    const rows = tdsLedgerMappingRows.filter((row) => {
      if (q) {
        const haystack = [
          row.ledger_name,
          row.hierarchy,
          row.primary_group,
          row.secondary_group,
          row.immediate_group,
          row.branch,
          row.ledger_mapping_category,
          getLedgerMappingCategoryLabel(row.ledger_mapping_category),
          row.main_keyword,
          row.treat_as_tds_payable ? "yes" : "no",
          getTdsLedgerTaggingStatusDisplay(row),
          getTdsLedgerUpdateDisplay(row),
        ]
          .join(" | ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      for (const [key, selected] of Object.entries(normalizedTdsLedgerFilterSet)) {
        if (!selected?.size) continue;
        const value = getTdsLedgerCellValue(row, key);
        if (!selected.has(value)) return false;
      }
      return true;
    });
    const sorted = [...rows];
    if (sortState && sortState.table === "tds_ledger" && sortState.col) {
      sorted.sort((a, b) => {
        const av = getTdsLedgerCellValue(a, sortState.col);
        const bv = getTdsLedgerCellValue(b, sortState.col);
        return sortState.dir === "asc"
          ? av.localeCompare(bv, undefined, { sensitivity: "base", numeric: true })
          : bv.localeCompare(av, undefined, { sensitivity: "base", numeric: true });
      });
      return sorted;
    }
    return sorted.sort((a, b) => a.ledger_name.localeCompare(b.ledger_name, undefined, { sensitivity: "base", numeric: true }));
  }, [tdsLedgerMappingRows, deferredCoaSearch, tdsLedgerFilters, sortState]);
  const tdsLedgerTotalPages = Math.max(1, Math.ceil(filteredTdsLedgerRows.length / tdsLedgerPageSize));
  const tdsLedgerSafePage = Math.min(tdsLedgerPage, tdsLedgerTotalPages);
  const tdsLedgerPageRows = useMemo(
    () => filteredTdsLedgerRows.slice((tdsLedgerSafePage - 1) * tdsLedgerPageSize, tdsLedgerSafePage * tdsLedgerPageSize),
    [filteredTdsLedgerRows, tdsLedgerSafePage, tdsLedgerPageSize],
  );
  const tdsLedgerPageStart = filteredTdsLedgerRows.length ? ((tdsLedgerSafePage - 1) * tdsLedgerPageSize) + 1 : 0;
  const tdsLedgerPageEnd = filteredTdsLedgerRows.length ? Math.min(tdsLedgerSafePage * tdsLedgerPageSize, filteredTdsLedgerRows.length) : 0;
  const tdsLedgerCounts = useMemo(
    () => ({
      total: tdsLedgerMappingRows.length,
      mapped: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category !== "unmapped").length,
      payable: tdsLedgerMappingRows.filter((row) => row.treat_as_tds_payable).length,
      gst_input: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category === "gst_input").length,
      gst_output: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category === "gst_output").length,
      gst_input_rcm: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category === "gst_input_rcm").length,
      gst_output_rcm: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category === "gst_output_rcm").length,
      tds_receivable: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category === "tds_receivable").length,
      cash_bank: tdsLedgerMappingRows.filter((row) => row.ledger_mapping_category === "cash_bank").length,
      selected: Object.keys(tdsLedgerSelection).filter((key) => tdsLedgerSelection[key]).length,
    }),
    [tdsLedgerMappingRows, tdsLedgerSelection],
  );
  const filteredTdsKeywordRows = useMemo(() => {
    const q = deferredCoaSearch.trim().toLowerCase();
    const normalizedTdsKeywordFilterSet = buildNormalizedFilterSet(tdsKeywordFilters, normalizeFilterValue);
    const rows = tdsLedgerMappingRows.filter((row) => {
      if (q) {
        const haystack = [
          row.ledger_name,
          row.hierarchy,
          row.primary_group,
          row.secondary_group,
          row.immediate_group,
          row.category,
          row.branch,
          row.main_keyword,
          row.mapping_update,
          getTdsLedgerTaggingStatusDisplay(row),
          getTdsLedgerUpdateDisplay(row),
        ]
          .join(" | ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      for (const [key, selected] of Object.entries(normalizedTdsKeywordFilterSet)) {
        if (!selected?.size) continue;
        const value = getTdsKeywordCellValue(row, key);
        if (!selected.has(value)) return false;
      }
      return true;
    });
    const sorted = [...rows];
    if (sortState && sortState.table === "tds_keyword" && sortState.col) {
      sorted.sort((a, b) => {
        const av = getTdsKeywordCellValue(a, sortState.col);
        const bv = getTdsKeywordCellValue(b, sortState.col);
        return sortState.dir === "asc"
          ? av.localeCompare(bv, undefined, { sensitivity: "base", numeric: true })
          : bv.localeCompare(av, undefined, { sensitivity: "base", numeric: true });
      });
      return sorted;
    }
    return sorted.sort((a, b) => a.ledger_name.localeCompare(b.ledger_name, undefined, { sensitivity: "base", numeric: true }));
  }, [tdsLedgerMappingRows, deferredCoaSearch, tdsKeywordFilters, sortState]);
  const tdsKeywordTotalPages = Math.max(1, Math.ceil(filteredTdsKeywordRows.length / tdsLedgerPageSize));
  const tdsKeywordSafePage = Math.min(tdsKeywordPage, tdsKeywordTotalPages);
  const tdsKeywordPageRows = useMemo(
    () => filteredTdsKeywordRows.slice((tdsKeywordSafePage - 1) * tdsLedgerPageSize, tdsKeywordSafePage * tdsLedgerPageSize),
    [filteredTdsKeywordRows, tdsKeywordSafePage, tdsLedgerPageSize],
  );
  const tdsKeywordPageStart = filteredTdsKeywordRows.length ? ((tdsKeywordSafePage - 1) * tdsLedgerPageSize) + 1 : 0;
  const tdsKeywordPageEnd = filteredTdsKeywordRows.length ? Math.min(tdsKeywordSafePage * tdsLedgerPageSize, filteredTdsKeywordRows.length) : 0;
  const tdsKeywordCounts = useMemo(
    () => ({
      total: tdsLedgerMappingRows.length,
      mapped: tdsLedgerMappingRows.filter((row) => normalizeMainKeywordValue(row.main_keyword).length > 0).length,
      unmapped: tdsLedgerMappingRows.filter((row) => normalizeMainKeywordValue(row.main_keyword).length === 0).length,
      selected: Object.keys(tdsKeywordSelection).filter((key) => tdsKeywordSelection[key]).length,
    }),
    [tdsLedgerMappingRows, tdsKeywordSelection],
  );
  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "preview") return;
    setCoaPage(1);
  }, [isChartOfAccountsMode, coaViewTab, validation?.upload_id, deferredCoaSearch, coaFilters, sortState]);
  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "preview") return;
    if (coaPage !== chartOfAccountsSafePage) setCoaPage(chartOfAccountsSafePage);
  }, [isChartOfAccountsMode, coaViewTab, coaPage, chartOfAccountsSafePage]);
  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "tds_ledger") return;
    setTdsLedgerPage(1);
  }, [isChartOfAccountsMode, coaViewTab, validation?.upload_id, deferredCoaSearch, tdsLedgerFilters, sortState]);
  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "tds_ledger") return;
    if (tdsLedgerPage !== tdsLedgerSafePage) setTdsLedgerPage(tdsLedgerSafePage);
  }, [isChartOfAccountsMode, coaViewTab, tdsLedgerPage, tdsLedgerSafePage]);
  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "keyword_mapping") return;
    setTdsKeywordPage(1);
  }, [isChartOfAccountsMode, coaViewTab, validation?.upload_id, deferredCoaSearch, tdsKeywordFilters, sortState]);
  useEffect(() => {
    if (!isChartOfAccountsMode || coaViewTab !== "keyword_mapping") return;
    if (tdsKeywordPage !== tdsKeywordSafePage) setTdsKeywordPage(tdsKeywordSafePage);
  }, [isChartOfAccountsMode, coaViewTab, tdsKeywordPage, tdsKeywordSafePage]);
  const txSummaryCounts = useMemo(() => {
    const base: Record<TxSaveSummaryCategory, number> = { new: 0, modified: 0, split: 0, deleted: 0, duplicate: 0, invalid: 0 };
    txSummaryItems.forEach((item) => {
      base[item.category] += 1;
    });
    return base;
  }, [txSummaryItems]);
  const txSummarySelectedCount = useMemo(
    () => txSummaryItems.filter((item) => txSummarySelection[item.local_id]).length,
    [txSummaryItems, txSummarySelection],
  );
  const txSummarySelectedValidCount = useMemo(
    () => txSummaryItems.filter((item) => txSummarySelection[item.local_id] && item.saveable).length,
    [txSummaryItems, txSummarySelection],
  );
  const txSummaryCategorySelectionStats = useMemo(() => {
    const base: Record<TxSaveSummaryCategory, { total: number; selected: number; saveable: number; selectedSaveable: number }> = {
      new: { total: 0, selected: 0, saveable: 0, selectedSaveable: 0 },
      modified: { total: 0, selected: 0, saveable: 0, selectedSaveable: 0 },
      split: { total: 0, selected: 0, saveable: 0, selectedSaveable: 0 },
      deleted: { total: 0, selected: 0, saveable: 0, selectedSaveable: 0 },
      duplicate: { total: 0, selected: 0, saveable: 0, selectedSaveable: 0 },
      invalid: { total: 0, selected: 0, saveable: 0, selectedSaveable: 0 },
    };
    txSummaryItems.forEach((item) => {
      const bucket = base[item.category];
      bucket.total += 1;
      if (item.saveable) bucket.saveable += 1;
      if (txSummarySelection[item.local_id]) {
        bucket.selected += 1;
        if (item.saveable) bucket.selectedSaveable += 1;
      }
    });
    return base;
  }, [txSummaryItems, txSummarySelection]);
  const mergeEntrySaveSummaryStats = useMemo<MergeEntrySaveSummaryStats>(() => {
    const base: MergeEntrySaveSummaryStats = {
      source_total: 0,
      source_selected: 0,
      source_saveable: 0,
      source_selected_saveable: 0,
      merged_total: 0,
      merged_selected: 0,
      merged_saveable: 0,
      merged_selected_saveable: 0,
    };
    if (!isLedgerMode || !isMergeEntryView) return base;
    txSummaryItems.forEach((item, index) => {
      const sourceRow = txSummarySourceRows[index] as LedgerPreviewRow | undefined;
      if (!sourceRow) return;
      const isMergedEntryRow = Boolean((sourceRow as any)?.__merged_entry);
      const isMergedSourceLockedRow = Boolean((sourceRow as any)?.__merged_source_locked);
      const isSelected = Boolean(txSummarySelection[item.local_id]);
      if (isMergedEntryRow) {
        base.merged_total += 1;
        if (item.saveable) base.merged_saveable += 1;
        if (isSelected) {
          base.merged_selected += 1;
          if (item.saveable) base.merged_selected_saveable += 1;
        }
        return;
      }
      if (isMergedSourceLockedRow) {
        base.source_total += 1;
        if (item.saveable) base.source_saveable += 1;
        if (isSelected) {
          base.source_selected += 1;
          if (item.saveable) base.source_selected_saveable += 1;
        }
      }
    });
    return base;
  }, [isLedgerMode, isMergeEntryView, txSummaryItems, txSummarySourceRows, txSummarySelection]);
  const txSummaryFiltered = useMemo(() => {
    if (txSummaryServerMode) {
      return txSummaryItems;
    }
    const q = txSummarySearch.trim().toLowerCase();
    let data = [...txSummaryItems];
    if (txSummaryCategoryFilter !== "all") data = data.filter((item) => item.category === txSummaryCategoryFilter);
    if (q) {
      data = data.filter((item) =>
        item.record_key.toLowerCase().includes(q)
        || item.voucher_no.toLowerCase().includes(q)
        || item.party_name.toLowerCase().includes(q)
        || item.party_pan.toLowerCase().includes(q)
        || item.row_status.toLowerCase().includes(q)
        || item.validation_errors.join(" ").toLowerCase().includes(q)
        || item.changed_fields.join(" ").toLowerCase().includes(q),
      );
    }
    data.sort((a, b) => {
      const direction = txSummarySortDir === "asc" ? 1 : -1;
      const categoryOrder: Record<TxSaveSummaryCategory, number> = { new: 1, split: 2, modified: 3, deleted: 4, duplicate: 5, invalid: 6 };
      if (txSummarySortBy === "category") return (categoryOrder[a.category] - categoryOrder[b.category]) * direction;
      if (txSummarySortBy === "voucher_no") return a.voucher_no.localeCompare(b.voucher_no) * direction;
      if (txSummarySortBy === "party_name") return a.party_name.localeCompare(b.party_name) * direction;
      return a.row_status.localeCompare(b.row_status) * direction;
    });
    return data;
  }, [txSummaryServerMode, txSummaryItems, txSummarySearch, txSummaryCategoryFilter, txSummarySortBy, txSummarySortDir]);
  const txSummaryTotalRows = txSummaryServerMode ? txSummaryServerTotal : txSummaryFiltered.length;
  const txSummaryTotalPages = Math.max(1, Math.ceil(txSummaryTotalRows / Math.max(1, txSummaryPageSize)));
  const txSummarySafePage = Math.min(txSummaryPage, txSummaryTotalPages);
  const txSummaryPageRows = txSummaryServerMode
    ? txSummaryItems
    : txSummaryFiltered.slice((txSummarySafePage - 1) * txSummaryPageSize, txSummarySafePage * txSummaryPageSize);
  const txSummaryIndexByLocalId = useMemo(() => {
    const indexById: Record<string, number> = {};
    txSummaryItems.forEach((item, index) => {
      if (indexById[item.local_id] === undefined) {
        indexById[item.local_id] = index;
      }
    });
    return indexById;
  }, [txSummaryItems]);
  const coaSummaryCounts = useMemo(() => {
    const base: Record<CoaSaveSummaryCategory, number> = { new: 0, modified: 0, duplicate: 0, invalid: 0 };
    coaSummaryItems.forEach((item) => {
      base[item.summary_category] += 1;
    });
    return base;
  }, [coaSummaryItems]);
  const coaSummarySelectedCount = useMemo(
    () => coaSummaryItems.filter((item) => coaSummarySelection[item.local_id]).length,
    [coaSummaryItems, coaSummarySelection],
  );
  const coaSummarySelectedValidCount = useMemo(
    () => coaSummaryItems.filter((item) => coaSummarySelection[item.local_id] && item.saveable).length,
    [coaSummaryItems, coaSummarySelection],
  );
  const coaSummaryFiltered = useMemo(() => {
    const q = coaSummarySearch.trim().toLowerCase();
    let rows = [...coaSummaryItems];
    if (coaSummaryCategoryFilter !== "all") {
      rows = rows.filter((item) => item.summary_category === coaSummaryCategoryFilter);
    }
    if (q) {
      rows = rows.filter((item) =>
        item.record_key.toLowerCase().includes(q)
        || item.ledger_name.toLowerCase().includes(q)
        || item.hierarchy.toLowerCase().includes(q)
        || item.primary_group.toLowerCase().includes(q)
        || item.secondary_group.toLowerCase().includes(q)
        || item.immediate_group.toLowerCase().includes(q)
        || item.category.toLowerCase().includes(q)
        || item.summary_status.toLowerCase().includes(q)
        || item.changed_fields.join(" ").toLowerCase().includes(q),
      );
    }
    const rank: Record<CoaSaveSummaryCategory, number> = { new: 1, modified: 2, duplicate: 3, invalid: 4 };
    rows.sort((a, b) => {
      const diff = rank[a.summary_category] - rank[b.summary_category];
      if (diff !== 0) return diff;
      return a.ledger_name.localeCompare(b.ledger_name, undefined, { sensitivity: "base" });
    });
    return rows;
  }, [coaSummaryItems, coaSummaryCategoryFilter, coaSummarySearch]);
  const coaSummaryTotalPages = Math.max(1, Math.ceil(coaSummaryFiltered.length / coaSummaryPageSize));
  const coaSummarySafePage = Math.min(coaSummaryPage, coaSummaryTotalPages);
  const coaSummaryPageRows = coaSummaryFiltered.slice((coaSummarySafePage - 1) * coaSummaryPageSize, coaSummarySafePage * coaSummaryPageSize);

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
      if (!entityIdChanged) return;
      ledgerSavedAutoloadCacheRef.current = null;
      ledgerCoaReferenceAutoloadCacheRef.current = null;
      ledgerVoucherMappingAutoloadCacheRef.current = null;
      ledgerCoaReferenceLoadedKeyRef.current = "";
      ledgerVoucherLoadedKeyRef.current = "";
      ledgerSavedInFlightRef.current.clear();
      ledgerCoaReferenceInFlightRef.current.clear();
      ledgerVoucherMappingInFlightRef.current.clear();
      setCoaSearch("");
      setCoaFilters({});
      setTdsLedgerFilters({});
      setTdsKeywordFilters({});
      setCoaViewTab("preview");
      setCoaMappingRows([]);
      setLedgerCoaPreviewRows([]);
      setTdsLedgerMappingRows([]);
      setTdsLedgerSavedMappings([]);
      setTdsLedgerSelection({});
      setTdsKeywordSelection({});
      setTdsKeywordOptions([]);
      setTdsKeywordFy(normalizeFinancialYearLabel(getCurrentFinancialYearLabel()));
      setTdsKeywordBulkAction("");
      setCoaSummaryOpen(false);
      setCoaSummaryItems([]);
      setCoaSummarySourceRows([]);
      setCoaSummarySelection({});
      setCoaSummarySearch("");
      setCoaSummaryCategoryFilter("all");
      setCoaSummaryPage(1);
      setLedgerVoucherSavedMappings([]);
      setLedgerVoucherMappingRows([]);
      setLedgerTransactionMapEditing({});
      setLedgerTransactionMapDrafts({});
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
    if (!isTransactionMode) return;
    if (txPage !== txSafePage) setTxPage(txSafePage);
  }, [isTransactionMode, txPage, txSafePage]);

  useEffect(() => {
    if (!isServerPagedPreview) {
      setServerPagedPreviewRows([]);
      setServerPagedPreviewTotal(0);
      setServerPagedPreviewLoading(false);
      setServerPagedPreviewError("");
      return;
    }
    if (!isServerPagedTransactionPreview && !isServerPagedLedgerPreview) {
      setServerPagedPreviewRows([]);
      setServerPagedPreviewTotal(0);
      setServerPagedPreviewLoading(false);
      setServerPagedPreviewError("");
      return;
    }
    const jobId = String((validation as any)?.validation_job_id || "").trim();
    if (!jobId) {
      setServerPagedPreviewRows([]);
      setServerPagedPreviewTotal(0);
      setServerPagedPreviewLoading(false);
      setServerPagedPreviewError("Validation session not found. Please validate again.");
      return;
    }

    const requestId = serverPagedPreviewRequestIdRef.current + 1;
    serverPagedPreviewRequestIdRef.current = requestId;
    setServerPagedPreviewLoading(true);
    setServerPagedPreviewError("");

    const fetchRows = async () => {
      try {
        const scopedEntityId = getSelectedEntityContext() || entityId;
        if (!scopedEntityId) {
          if (serverPagedPreviewRequestIdRef.current !== requestId) return;
          setServerPagedPreviewRows([]);
          setServerPagedPreviewTotal(0);
          setServerPagedPreviewError("Select an entity/company first.");
          return;
        }
        const page = isServerPagedTransactionPreview ? txPage : ledgerPage;
        const pageSize = isServerPagedTransactionPreview ? txPageSize : ledgerPageSize;
        const sortBy = isServerPagedTransactionPreview
          ? txSortBy
          : (sortState && sortState.table === "tx" && sortState.col ? sortState.col : "voucher_no");
        const sortDir = isServerPagedTransactionPreview
          ? txSortDir
          : (sortState && sortState.table === "tx" ? sortState.dir : "asc");
        const filtersPayload: Record<string, string[]> = {};
        Object.entries(txFilters || {}).forEach(([key, values]) => {
          const cleaned = (values || []).map((value) => String(value ?? "").trim()).filter(Boolean);
          if (cleaned.length) filtersPayload[key] = cleaned;
        });
        const response: IngestionValidationRowsResponse = await tdsApi.getValidateIngestionRows(
          ingestionApiType,
          jobId,
          {
            page,
            page_size: pageSize,
            q: txSearch.trim(),
            sort_by: sortBy,
            sort_dir: sortDir,
            filters: filtersPayload,
            company_id: scopedEntityId,
          },
        );
        if (serverPagedPreviewRequestIdRef.current !== requestId) return;
        const remoteRows = (response?.rows || []) as Record<string, unknown>[];
        const decoratedRows: Record<string, unknown>[] = isServerPagedTransactionPreview
          ? withTxUiRows(remoteRows, {
              defaultDataSource: resolveTransactionDataSource(active),
              defaultUploadedBy: resolveUploadActor(),
              defaultLastUpdatedAt: new Date().toISOString(),
            })
          : (() => {
              const normalizedRows = withLedgerUiRows(remoteRows, {
                fallbackBranchName: uploadBranchFallback,
                defaultDataSource: resolveTransactionDataSource(active),
                defaultUploadedBy: resolveUploadActor(),
                defaultLastUpdatedAt: new Date().toISOString(),
              });
              const selectedBranch = selectedUploadBranchName;
              if (!selectedBranch || !shouldShowBranchSelector) return normalizedRows;
              return normalizedRows.map((row) => ({ ...row, branch: selectedBranch, Branch: selectedBranch }));
            })();
        setServerPagedPreviewRows(decoratedRows);
        setServerPagedPreviewTotal(Number(response?.total || 0));
        setServerPagedPreviewError("");
      } catch (error: any) {
        if (serverPagedPreviewRequestIdRef.current !== requestId) return;
        setServerPagedPreviewRows([]);
        setServerPagedPreviewTotal(0);
        const detail = error?.response?.data?.detail;
        setServerPagedPreviewError(typeof detail === "string" && detail ? detail : (error?.message || "Failed to load paged preview rows."));
      } finally {
        if (serverPagedPreviewRequestIdRef.current === requestId) {
          setServerPagedPreviewLoading(false);
        }
      }
    };
    void fetchRows();
  }, [
    isServerPagedPreview,
    isServerPagedTransactionPreview,
    isServerPagedLedgerPreview,
    validation,
    ingestionApiType,
    txPage,
    ledgerPage,
    txSearch,
    txFilters,
    txSortBy,
    txSortDir,
    sortState,
    active,
    entityId,
    selectedUploadBranchName,
    shouldShowBranchSelector,
    uploadBranchFallback,
    txPageSize,
    ledgerPageSize,
  ]);

  useEffect(() => {
    if (!filterPopup.open) return;
    filterSearchInputRef.current?.focus();
  }, [filterPopup.open]);

  useEffect(() => {
    if (!filterPopup.open) return;
    const onResize = () => closeFilterPopup();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [filterPopup.open]);

  useEffect(() => {
    if (!filterPopup.open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        closeFilterPopup();
        return;
      }
      if (event.key === "Enter") {
        applyFilterSelection(filterPopup.table, filterPopup.col, filterTempSelection);
        closeFilterPopup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [applyFilterSelection, closeFilterPopup, filterPopup, filterTempSelection]);

  const validateTallyUploadAgainstMasterConfig = async (): Promise<string | null> => {
    if ((!isChartOfAccountsMode && !isLedgerMode) || booksDataSource !== "tally") return null;
    let rowsForValidation = uploadConfigRows;
    let uploadConfigLoadError = "";
    setUploadConfigLoading(true);
    try {
      rowsForValidation = await loadTdsUploadConfigMasterRows(entityId, entityName);
      setUploadConfigRows(rowsForValidation);
    } catch (error: any) {
      uploadConfigLoadError = String(error?.response?.data?.detail || error?.message || "").trim();
    } finally {
      setUploadConfigLoading(false);
    }

    const activeRowsForValidation = rowsForValidation.filter((row) => row.status === "active");
    const activeTallyRowsForValidation = activeRowsForValidation.filter((row) => row.source === "tally");
    const primaryRowForValidation =
      (booksDataSource === "tally" ? activeTallyRowsForValidation[0] : activeRowsForValidation[0]) || null;
    const isPerBranchModeForValidation = Boolean(
      primaryRowForValidation
      && primaryRowForValidation.source === "tally"
      && primaryRowForValidation.has_multiple_branches
      && primaryRowForValidation.tally_branch_mode === "multiple_tally_per_branch",
    );
    const branchOptionsForValidation = (() => {
      if (!isPerBranchModeForValidation) return [];
      const unique = new Map<string, string>();
      activeRowsForValidation.forEach((row) => {
        const branch = String(row.branch_name || "").trim();
        if (!branch) return;
        const key = normalizeUploadMatchValue(branch);
        if (!key || unique.has(key)) return;
        unique.set(key, branch);
      });
      return Array.from(unique.values()).sort((a, b) =>
        a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
    })();
    const selectedBranchForValidation =
      selectedUploadBranch || (isPerBranchModeForValidation && branchOptionsForValidation.length ? ALL_UPLOAD_BRANCHES_VALUE : "");
    if (!selectedUploadBranch && selectedBranchForValidation === ALL_UPLOAD_BRANCHES_VALUE) {
      setSelectedUploadBranch(ALL_UPLOAD_BRANCHES_VALUE);
    }
    const allBranchesSelectedForValidation = selectedBranchForValidation === ALL_UPLOAD_BRANCHES_VALUE;
    const selectedBranchNameForValidation = allBranchesSelectedForValidation ? "" : selectedBranchForValidation.trim();
    const selectedBranchRowForValidation = isPerBranchModeForValidation && selectedBranchNameForValidation
      ? activeRowsForValidation.find((row) => normalizeUploadMatchValue(row.branch_name) === normalizeUploadMatchValue(selectedBranchNameForValidation))
      : null;
    const selectedBranchTallyNameForValidation = String(selectedBranchRowForValidation?.tally_name || "").trim();
    const branchNoTallyNameForValidation = String(
      activeTallyRowsForValidation.find((row) => !row.has_multiple_branches && String(row.tally_name || "").trim())?.tally_name || "",
    ).trim();
    const primaryTallyNameForValidation = String(
      primaryRowForValidation?.source === "tally"
        ? primaryRowForValidation.tally_name
        : activeTallyRowsForValidation.find((row) => String(row.tally_name || "").trim())?.tally_name || "",
    ).trim();
    const expectedTallyNameForValidation = (() => {
      if (isPerBranchModeForValidation) return selectedBranchTallyNameForValidation;
      if (branchNoTallyNameForValidation) return branchNoTallyNameForValidation;
      if (primaryTallyNameForValidation) return primaryTallyNameForValidation;
      return String(activeTallyRowsForValidation.find((row) => String(row.tally_name || "").trim())?.tally_name || "").trim();
    })();

    const hasActiveTallyConfig = activeTallyRowsForValidation.length > 0;
    if (!hasActiveTallyConfig) {
      if (uploadConfigLoadError) {
        return `Unable to read Upload Config master. ${uploadConfigLoadError}`;
      }
      return "Tally source is selected, but no active Tally row exists in Upload Config master.";
    }
    if (isPerBranchModeForValidation) {
      if (!branchOptionsForValidation.length) {
        return "No branch-wise tally mapping found in Upload Config master.";
      }
      if (!allBranchesSelectedForValidation) {
        if (!selectedBranchNameForValidation) {
          return "Select branch name before upload.";
        }
        if (!selectedBranchTallyNameForValidation) {
          return "Selected branch does not have tally name in Upload Config master.";
        }
      }
    } else if (!expectedTallyNameForValidation) {
      return "Tally name is not configured in Upload Config master.";
    }
    if (!file) return "Choose a file first.";
    if (allBranchesSelectedForValidation) return null;

    const expectedTallyName = expectedTallyNameForValidation;
    if (!expectedTallyName) {
      return "Tally name is not configured in Upload Config master.";
    }

    const companyNames = await extractCompanyNamesFromUploadFile(file);
    const tallyMatched = companyNames.some((companyName) => isUploadConfigTallyMatch(companyName, expectedTallyName));
    if (tallyMatched) return null;
    const uploadLabel = isLedgerMode ? "Ledger upload" : "Chart of Accounts upload";
    if (companyNames.length) {
      const detected = companyNames.slice(0, 5).join(" | ");
      return `${uploadLabel} tally name is not matched with Upload Config master tally name. Expected: ${expectedTallyName}. Detected company names: ${detected}`;
    }
    return `${uploadLabel} tally name is not matched with Upload Config master tally name. Expected: ${expectedTallyName}. Could not detect company name from uploaded file header.`;
  };

  const runValidation = async () => {
    if (!file) return setMessage("Choose a file first.");
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) return setMessage("Select an entity/company first.");
    setUploading(true);
    setProgress(2);
    setValidationProgressText("Checking upload settings...");
    setValidationEtaText("");
    setValidationEtaSeconds(null);
    setMessage("");
    setTxLoadedKeys([]);
    setLedgerLoadedKeys([]);
    try {
      const tallyValidationError = await validateTallyUploadAgainstMasterConfig();
      if (tallyValidationError) {
        setProgress(0);
        setValidationProgressText("");
        setValidationEtaText("");
        setValidationEtaSeconds(null);
        setMessage(tallyValidationError);
        return;
      }
      setProgress(5);
      setValidationProgressText("Uploading file...");
      const validationOptions: Record<string, string | boolean> =
        shouldShowBranchSelector && selectedUploadBranchName
          ? { branch_name: selectedUploadBranchName }
          : {};
      const startResponse = await tdsApi.startValidateIngestion(
        ingestionApiType,
        file,
        validationOptions,
        (event: IngestionValidationProgress) => {
          const nextPercent = Math.min(90, Math.max(1, Math.round(Number(event?.percent || 0))));
          setProgress(nextPercent);
          setValidationProgressText(`Uploading file... ${nextPercent}%`);
          setValidationEtaText("");
          setValidationEtaSeconds(null);
        },
        { company_id: scopedEntityId },
      );
      const jobId = String(startResponse?.job_id || "").trim();
      if (!jobId) {
        throw new Error("Validation job could not be started. Please retry.");
      }

      const pollStartedAt = Date.now();
      const fileSizeMb = file.size / (1024 * 1024);
      const maxPollMs = Math.max(300_000, Math.min(2_700_000, 300_000 + Math.ceil(fileSizeMb / 5) * 60_000));
      let etaSampleAtMs = 0;
      let etaSampleProcessedRows = 0;
      let smoothedRowsPerSecond = 0;
      let response: ValidateResponse | null = null;
      while (!response) {
        const status = await tdsApi.getValidateIngestionStatus(ingestionApiType, jobId, { company_id: scopedEntityId });
        const statusName = String(status?.status || "").toLowerCase();
        const stageName = String(status?.stage || "").toLowerCase();
        const processedRows = Number(status?.processed_rows || 0);
        const totalRows = Number(status?.total_rows || 0);
        const serverPercentRaw = Number(status?.progress_percent || 0);
        const nextPercent = statusName === "completed"
          ? 100
          : Math.min(99, Math.max(1, Math.round(serverPercentRaw)));
        setProgress((prev) => Math.max(prev, nextPercent));

        let nextMessage = String(status?.message || "").trim();
        if (stageName === "parsing") {
          nextMessage = "Parsing uploaded file...";
        } else if (stageName === "queued") {
          nextMessage = "Validation job queued...";
        } else if (stageName === "validating" && totalRows > 0) {
          const rowPercent = Math.min(100, Math.max(0, Math.round((processedRows / totalRows) * 100)));
          nextMessage = `Validating rows on server... ${processedRows}/${totalRows} (${rowPercent}%)`;
        } else if (nextPercent < 100) {
          nextMessage = nextMessage || "Validating rows on server...";
          if (!/\d+%/.test(nextMessage)) {
            nextMessage = `${nextMessage} ${nextPercent}%`;
          }
        }
        if (statusName === "completed") {
          nextMessage = "Validation completed. 100%";
        }
        setValidationProgressText(nextMessage);
        if (statusName === "completed") {
          setValidationEtaText("Estimated time remaining: 0s");
          setValidationEtaSeconds(0);
        } else if (stageName === "validating" && totalRows > 0 && processedRows > 0) {
          const nowMs = Date.now();
          if (!etaSampleAtMs || processedRows < etaSampleProcessedRows) {
            etaSampleAtMs = nowMs;
            etaSampleProcessedRows = processedRows;
          } else {
            const deltaRows = processedRows - etaSampleProcessedRows;
            const deltaSeconds = (nowMs - etaSampleAtMs) / 1000;
            if (deltaRows > 0 && deltaSeconds >= 0.5) {
              const instantRowsPerSecond = deltaRows / deltaSeconds;
              smoothedRowsPerSecond = smoothedRowsPerSecond > 0
                ? (smoothedRowsPerSecond * 0.7) + (instantRowsPerSecond * 0.3)
                : instantRowsPerSecond;
              etaSampleAtMs = nowMs;
              etaSampleProcessedRows = processedRows;
            }
          }
          const elapsedSeconds = Math.max(0.001, (Date.now() - pollStartedAt) / 1000);
          const overallRowsPerSecond = processedRows / elapsedSeconds;
          const effectiveRowsPerSecond = smoothedRowsPerSecond > 0 ? smoothedRowsPerSecond : overallRowsPerSecond;
          const remainingRows = Math.max(0, totalRows - processedRows);
          if (effectiveRowsPerSecond > 0.1 && processedRows >= Math.min(totalRows, 25)) {
            const etaSeconds = Math.max(1, Math.round(remainingRows / effectiveRowsPerSecond));
            const rowsPerSecond = Math.max(1, Math.round(effectiveRowsPerSecond));
            setValidationEtaText(`Estimated time remaining: ${formatDurationSeconds(etaSeconds)} (~${rowsPerSecond} rows/sec)`);
            setValidationEtaSeconds(etaSeconds);
          } else {
            setValidationEtaText("Estimated time remaining: calculating...");
            setValidationEtaSeconds(null);
          }
        } else {
          setValidationEtaText("");
          setValidationEtaSeconds(null);
        }

        if (statusName === "completed") {
          const payload = (status?.result || null) as ValidateResponse | null;
          if (!payload) {
            throw new Error("Validation completed but response payload is empty. Please retry.");
          }
          response = payload;
          break;
        }
        if (statusName === "failed") {
          throw new Error(String(status?.error || status?.message || "Validation failed."));
        }
        if (Date.now() - pollStartedAt > maxPollMs) {
          throw new Error("Validation is taking longer than expected. Please retry, or upload a smaller file split if this keeps happening.");
        }
        await new Promise<void>((resolve) => window.setTimeout(resolve, 800));
      }
      if (!response) {
        throw new Error("Validation response missing. Please retry.");
      }
      const responseWithJob = ({ ...response, validation_job_id: jobId } as ValidateResponse);
      const hasTruncatedValidationResult = Boolean(
        responseWithJob.preview_truncated || responseWithJob.errors_truncated || responseWithJob.ignored_truncated,
      );
      if (isTransactionMode && !hasTruncatedValidationResult) {
        const allErrors = responseWithJob.errors || [];
        const filteredErrors = allErrors.filter((err) => {
          const code = String(err?.error_code || "").toUpperCase();
          const msg = String(err?.message || "").toLowerCase();
          return code !== "INVALID_VENDOR" && !msg.includes("vendor master");
        });
        const errorsByRow = new Map<number, number>();
        filteredErrors.forEach((err) => {
          const rowNumber = Number(err?.row_number || 0);
          if (!rowNumber) return;
          errorsByRow.set(rowNumber, (errorsByRow.get(rowNumber) || 0) + 1);
        });
        const normalizedRows = (responseWithJob.preview_rows || []).map((row, index) => {
          const rowNumber = index + 2;
          const hasError = (errorsByRow.get(rowNumber) || 0) > 0;
          return { ...row, status: hasError ? "invalid" : "valid" };
        });
        const totalRows = normalizedRows.length;
        const invalidRows = normalizedRows.filter((row: any) => String(row?.status || "") === "invalid").length;
        const validRows = totalRows - invalidRows;
        setValidation({
          ...responseWithJob,
          preview_rows: normalizedRows,
          errors: filteredErrors,
          total_rows: totalRows,
          valid_rows: validRows,
          invalid_rows: invalidRows,
          error_count: filteredErrors.length,
        });
        setPreviewRows(
          withTxUiRows(normalizedRows, {
            defaultDataSource: resolveTransactionDataSource(active),
            defaultUploadedBy: resolveUploadActor(),
            defaultLastUpdatedAt: new Date().toISOString(),
          }),
        );
        setTxRowEditing({});
        setTxRowDrafts({});
        setTxRowBaselines({});
        setTxRowUndoSnapshots({});
      } else {
        setValidation(responseWithJob);
        if (isLedgerMode) {
          setShouldAutoLoadLedgerSavedData(false);
          const selectedBranch = selectedUploadBranchName;
          const normalizedRows = withLedgerUiRows(responseWithJob.preview_rows || [], {
            fallbackBranchName: uploadBranchFallback,
            defaultDataSource: resolveTransactionDataSource(active),
            defaultUploadedBy: resolveUploadActor(),
            defaultLastUpdatedAt: new Date().toISOString(),
          });
          const resolvedRows = (
            shouldShowBranchSelector && selectedBranch
              ? normalizedRows.map((row) => ({ ...row, branch: selectedBranch, Branch: selectedBranch }))
              : normalizedRows
          );
          setPreviewRows(resolvedRows);
          setTxLoadedKeys([]);
          setLedgerLoadedKeys([]);
          setSplitEntryDirty(false);
          setMergeEntryRows([]);
          setMergeEntryDirty(false);
          setFinalFlowRows([]);
          setFinalFlowDirty(false);
          setMergeEntrySelectedFirstLevelEdoxIds([]);
        }
        else if (isChartOfAccountsMode) {
          setMergeEntryRows([]);
          setMergeEntryDirty(false);
          setPreviewRows(withChartOfAccountsUiRows(responseWithJob.preview_rows || [], {
            fallbackBranchName: uploadBranchFallback,
            defaultDataSource: resolveTransactionDataSource(active),
            defaultUploadedBy: resolveUploadActor(),
            defaultLastUpdatedAt: new Date().toISOString(),
          }));
          setCoaViewTab("preview");
          setCoaSearch("");
          setCoaFilters({});
          setTdsLedgerFilters({});
          setTdsKeywordFilters({});
          setTdsLedgerSelection({});
          setTdsKeywordSelection({});
        } else {
          setMergeEntryRows([]);
          setMergeEntryDirty(false);
          setPreviewRows(responseWithJob.preview_rows || []);
        }
      }
      setStructuredData(responseWithJob.structured_data || null);
      if (isLedgerMode) setIgnoredCount((responseWithJob.ignored_rows || []).length);
      setProgress(100);
      setValidationProgressText("Validation completed. 100%");
      setValidationEtaText("Estimated time remaining: 0s");
      setValidationEtaSeconds(0);
      const validationTimingSuffix = formatTimingSuffix(responseWithJob, "validate");
      if (hasTruncatedValidationResult) {
        const shownRows = Number(responseWithJob.preview_returned_rows || (responseWithJob.preview_rows || []).length || 0);
        const totalRows = Number(responseWithJob.preview_total_rows || responseWithJob.total_rows || shownRows);
        setMessage(
          `Large file validated. Showing ${shownRows.toLocaleString()} of ${totalRows.toLocaleString()} rows for fast preview. Save will commit all validated rows from server.${validationTimingSuffix}`,
        );
      }
    } catch (error: any) {
      const errorCode = String(error?.code || "").toUpperCase();
      const rawMessage = String(error?.message || "");
      if (errorCode === "ECONNABORTED" || rawMessage.toLowerCase().includes("timeout")) {
        setValidationProgressText("");
        setValidationEtaText("");
        setValidationEtaSeconds(null);
        setMessage("Validation is taking longer than expected. Please retry, or upload a smaller file split if this keeps happening.");
        return;
      }
      setValidationProgressText("");
      setValidationEtaText("");
      setValidationEtaSeconds(null);
      const detail = error?.response?.data?.detail;
      const msg = typeof detail === "string" ? detail : detail ? JSON.stringify(detail) : (error?.message || "Validation failed.");
      setMessage(msg);
    } finally {
      setUploading(false);
    }
  };

  const parseTraces = async () => {
    if (!file) return setMessage("Choose a .tds file first.");
    setUploading(true);
    setMessage("");
    try {
      const response = await tdsApi.parseTracesFile(file);
      setPreviewRows(response.preview_rows || []);
      setStructuredData(response.structured_data || null);
      setValidation({
        upload_id: "",
        total_rows: (response.preview_rows || []).length,
        valid_rows: (response.preview_rows || []).filter((x: any) => x.status === "valid").length,
        invalid_rows: (response.preview_rows || []).filter((x: any) => x.status === "invalid").length,
        error_count: (response.errors || []).length,
        preview_rows: response.preview_rows || [],
        errors: response.errors || [],
        warnings: response.warnings || [],
        summary: response.summary || {},
        structured_data: response.structured_data || {},
      });
      const bh = response?.structured_data?.batch_header || {};
      setMeta((prev) => ({
        fy: String(bh.financial_year || prev.fy || ""),
        ay: String(bh.assessment_year || prev.ay || ""),
        quarter: String(bh.quarter || prev.quarter || ""),
        return_type: String(bh.return_type || prev.return_type || ""),
      }));
      const s = response.summary || {};
      const hasNoTracesRecords = Number(s.total_challans || s.challan_count || 0) === 0 && Number(s.total_deductees || s.deductee_count || 0) === 0;
      if (hasNoTracesRecords) {
        setMessage("TRACES records were not detected. This may be because the uploaded file is encrypted, zipped incorrectly, or invalid.");
      } else {
        setMessage("TRACES parsed successfully.");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "TRACES parse failed.");
    } finally {
      setUploading(false);
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = window.URL.createObjectURL(new Blob([blob]));
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", filename);
    document.body.appendChild(link);
    link.click();
    link.parentNode?.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const extractApiErrorMessage = async (error: any, fallback: string): Promise<string> => {
    const detail = error?.response?.data?.detail;
    if (typeof detail === "string" && detail.trim()) return detail;
    if (detail) return JSON.stringify(detail);
    const payload = error?.response?.data;
    if (payload instanceof Blob) {
      try {
        const text = await payload.text();
        if (text) {
          try {
            const parsed = JSON.parse(text);
            const parsedDetail = parsed?.detail ?? parsed?.message ?? parsed;
            if (typeof parsedDetail === "string" && parsedDetail.trim()) return parsedDetail;
            return JSON.stringify(parsedDetail);
          } catch {
            return text;
          }
        }
      } catch {
        // no-op
      }
    }
    return error?.message || fallback;
  };

  const resolvePublicAssetUrl = (relativePath: string) => {
    const baseUrl = (import.meta.env.BASE_URL || "/").replace(/\/+$/, "");
    const normalizedPath = relativePath.replace(/^\/+/, "");
    return `${baseUrl}/${normalizedPath}`;
  };

  const downloadCoaTdlFile = async () => {
    try {
      const response = await fetch(resolvePublicAssetUrl("tds/COA.tdl"));
      if (!response.ok) throw new Error(`Unable to fetch COA.tdl (${response.status})`);
      const blob = await response.blob();
      downloadBlob(blob, "COA.tdl");
      setMessage("COA TDL downloaded.");
    } catch {
      setMessage("Unable to download COA TDL file.");
    }
  };

  const downloadTemplateFile = async () => {
    const templateName = `tds_${active}_template.xlsx`;
    const templateTypes: Array<"transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts"> =
      active === "tds_working" ? ["tds_working", "transactions"] : [ingestionApiType];
    let lastError: any = null;
    for (const templateType of templateTypes) {
      try {
        const blob = await tdsApi.downloadTemplate(templateType);
        downloadBlob(blob, templateName);
        if (templateType !== ingestionApiType) {
          setMessage("TDS Working template endpoint is unavailable in current backend. Downloaded transaction template as fallback.");
        }
        return;
      } catch (error: any) {
        lastError = error;
      }
    }
    const msg = await extractApiErrorMessage(lastError, "Template download failed.");
    setMessage(msg);
  };

  const saveParsedTraces = async (mode: "prompt" | "overwrite" | "append" | unknown = "prompt") => {
    if (!structuredData) return setMessage("Parse TRACES first.");
    setSaving(true);
    setMessage("");
    try {
      const safeMode: "prompt" | "overwrite" | "append" =
        mode === "overwrite" || mode === "append" || mode === "prompt" ? mode : "prompt";
      if (typeof (tdsApi as any).saveParsedTraces !== "function") {
        throw new Error("saveParsedTraces API method is unavailable in current frontend bundle.");
      }
      const response = await tdsApi.saveParsedTraces({
        upload_id: validation?.upload_id || "",
        structured_data: structuredData,
        summary: structuredData?.summary || validation?.summary || {},
        meta: {
          ...meta,
          fy: meta.fy || structuredData?.batch_header?.financial_year || "",
          ay: meta.ay || structuredData?.batch_header?.assessment_year || fyToAy(meta.fy) || "",
          quarter: meta.quarter || structuredData?.batch_header?.quarter || "",
          return_type: meta.return_type || structuredData?.batch_header?.return_type || "",
          tan: structuredData?.batch_header?.tan || "",
        },
        mode: safeMode,
      });
      if (response?.conflict) {
        setSaveConflict({ show: true, existingCount: Number(response?.existing_count || 0) });
        setMessage("Data already exists for selected criteria. Choose overwrite or append.");
        return;
      }
      setSaveConflict({ show: false, existingCount: 0 });
      setMessage(`TRACES saved (id ${response.id}).`);
      try {
        const options = await tdsApi.getSavedTracesOptions({ company_id: getSelectedEntityContext() || entityId || undefined });
        setSavedOptions({
          fy: options?.fy || [],
          ay: options?.ay || [],
          quarter: options?.quarter || [],
          return_type: options?.return_type || [],
        });
      } catch {
        // Do not fail save if options endpoint is unavailable in current backend runtime.
      }
    } catch (error: any) {
      const backendDetail = error?.response?.data?.detail;
      const backendMsg = typeof backendDetail === "string" ? backendDetail : backendDetail ? JSON.stringify(backendDetail) : "";
      setMessage(backendMsg || error?.message || "TRACES save failed.");
    } finally {
      setSaving(false);
    }
  };

  const exportFromSaved = async (format: "xlsx" | "pdf") => {
    try {
      const blob = await tdsApi.exportTracesFromSaved({
        structured_data: structuredData || undefined,
        format,
        fy: meta.fy,
        ay: meta.ay,
        quarter: meta.quarter,
        return_type: meta.return_type,
      });
      downloadBlob(blob, `traces_export.${format}`);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Export failed.");
    }
  };

  const loadSaved = async () => {
    try {
      const params: { fy?: string; quarter?: string; type?: string; company_id?: number } = {};
      const scopedEntityId = getSelectedEntityContext() || entityId || undefined;
      if (scopedEntityId) params.company_id = scopedEntityId;
      if (meta.fy) params.fy = meta.fy;
      if (meta.quarter) params.quarter = meta.quarter;
      if (meta.return_type) params.type = meta.return_type;
      const data = await tdsApi.getLatestSavedTraces(params);
      setSavedView(data);
      if (data?.found) {
        setStructuredData(data.structured_data || null);
        setPreviewRows(data.rows || []);
        setValidation((prev) =>
          prev
            ? {
                ...prev,
                summary: data.summary || prev.summary,
              }
            : null,
        );
        const scopeParts = [
          params.fy ? `FY/Tax Year=${params.fy}` : "FY/Tax Year=All",
          params.quarter ? `Quarter=${params.quarter}` : "Quarter=All",
          params.type ? `Return Type=${params.type}` : "Return Type=All",
        ];
        const loadedRows = Number(data?.rows?.length || 0);
        const selectedFy = String(params.fy || "");
        const selectedAy = selectedFy ? String(fyToAy(selectedFy) || "") : "";
        const selectedQuarter = String(params.quarter || "");
        const selectedReturnType = String(params.type || "");
        setLoadedTracesScope({
          fy: selectedFy,
          ay: selectedAy,
          quarter: selectedQuarter,
          return_type: selectedReturnType,
          company_id: scopedEntityId || undefined,
          rows_loaded: loadedRows,
          file_count: Number(data?.meta?.file_count || 0),
        });
        setMessage(`Loaded saved data (${scopeParts.join(", ")}). Rows loaded: ${loadedRows}.`);
      } else {
        setLoadedTracesScope(null);
        const hasSelection = Boolean(params.fy || params.quarter || params.type);
        setMessage(hasSelection ? "Data not found for selected filters." : "No saved data found.");
      }
    } catch (error: any) {
      setLoadedTracesScope(null);
      setMessage(error?.response?.data?.detail || "Failed to load saved TRACES.");
    }
  };

  const deleteSaved = async () => {
    try {
      if (!loadedTracesScope) {
        setMessage("Load saved data first, then delete the loaded dataset.");
        return;
      }
      const params = {
        fy: String(loadedTracesScope.fy || ""),
        ay: String(loadedTracesScope.ay || ""),
        quarter: String(loadedTracesScope.quarter || ""),
        return_type: String(loadedTracesScope.return_type || ""),
        company_id: loadedTracesScope.company_id,
      };

      const scopeParts = [
        params.fy ? `FY/Tax Year=${params.fy}` : "FY/Tax Year=All",
        params.quarter ? `Quarter=${params.quarter}` : "Quarter=All",
        params.return_type ? `Return Type=${params.return_type}` : "Return Type=All",
      ];
      const fileCountLabel = loadedTracesScope.file_count > 0 ? loadedTracesScope.file_count : "matching";
      const rowCountLabel = loadedTracesScope.rows_loaded > 0 ? loadedTracesScope.rows_loaded : "matching";
      if (!window.confirm(`Delete loaded saved TRACES data (${scopeParts.join(", ")})? This removes ${fileCountLabel} file(s) and ${rowCountLabel} row(s) permanently.`)) {
        setMessage("Delete cancelled.");
        return;
      }

      const response = await tdsApi.deleteSavedTraces(params);
      const deletedFiles = Number(response?.deleted_files ?? response?.deleted ?? 0);
      const deletedRows = Number(response?.deleted_rows ?? 0);
      setMessage(`Deleted loaded data (${scopeParts.join(", ")}). Files: ${deletedFiles}, Rows: ${deletedRows}.`);
      setSavedView(null);
      setLoadedTracesScope(null);
      setStructuredData(null);
      setPreviewRows([]);
      const options = await tdsApi.getSavedTracesOptions({ company_id: getSelectedEntityContext() || entityId || undefined });
      setSavedOptions({
        fy: options?.fy || [],
        ay: options?.ay || [],
        quarter: options?.quarter || [],
        return_type: options?.return_type || [],
      });
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to delete saved data.");
    }
  };

  const onDropFile = (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragActive(false);
    const picked = e.dataTransfer.files?.[0];
    if (!picked) return;
    const name = picked.name.toLowerCase();
    const validForTraces = name.endsWith(".tds");
    const validForNonTraces = name.endsWith(".csv") || name.endsWith(".xlsx") || name.endsWith(".xls");
    if ((isTracesMode && !validForTraces) || (!isTracesMode && !validForNonTraces)) {
      setMessage(isTracesMode ? "Only .tds files are allowed." : "Only .csv/.xlsx/.xls files are allowed.");
      return;
    }
    setFile(picked);
  };

  useEffect(() => {
    if (!isTracesMode) return;
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setSavedOptions({ fy: [], ay: [], quarter: [], return_type: [] });
      return;
    }
    (async () => {
      try {
        const options = await tdsApi.getSavedTracesOptions({ company_id: scopedEntityId });
        setSavedOptions({
          fy: options?.fy || [],
          ay: options?.ay || [],
          quarter: options?.quarter || [],
          return_type: options?.return_type || [],
        });
      } catch {
        // keep UI usable even if options endpoint fails
      }
    })();
  }, [isTracesMode, entityId]);

  useEffect(() => {
    if (!isTransactionMode) return;
    setTxFyOptions(FIXED_DROPDOWN_FY_OPTIONS);
    if (txFy && !FIXED_DROPDOWN_FY_OPTIONS.includes(txFy)) setTxFy("");
  }, [isTransactionMode, txFy]);
  useEffect(() => {
    if (!isLedgerMode) return;
    const options = buildLedgerFinancialYearOptions(
      (previewRows || []) as LedgerPreviewRow[],
      ledgerVoucherSavedMappings,
      ledgerFy,
    );
    setLedgerFyOptions(options);
    if (ledgerFy && !options.includes(ledgerFy)) setLedgerFy("");
  }, [isLedgerMode, previewRows, ledgerVoucherSavedMappings, ledgerFy]);
  useEffect(() => {
    if (!isLedgerMode || !needsLedgerVoucherMappings || ledgerFy) return;
    const inferredFy =
      inferSingleLedgerPreviewFinancialYear((previewRows || []) as LedgerPreviewRow[])
      || inferSingleLedgerVoucherMappingFinancialYear(ledgerVoucherMappingRows)
      || inferSingleLedgerVoucherMappingFinancialYear(ledgerVoucherSavedMappings);
    if (inferredFy) setLedgerFy(inferredFy);
  }, [isLedgerMode, needsLedgerVoucherMappings, ledgerFy, previewRows, ledgerVoucherMappingRows, ledgerVoucherSavedMappings]);
  useEffect(() => {
    if (!isChartOfAccountsMode) return;
    (async () => {
      try {
        const [coaMappingsResponse, tdsLedgerMappingsResponse] = await Promise.all([
          tdsApi.listChartOfAccountsMappings({ company_id: entityId || undefined }),
          tdsApi.listTdsPayableLedgerMappings({ company_id: entityId || undefined }),
        ]);
        const mappings = normalizeCoaMappingsFromServer(coaMappingsResponse?.rows || []);
        setCoaSavedMappings(mappings);
        setTdsLedgerSavedMappings(normalizeTdsLedgerMappingsFromServer(tdsLedgerMappingsResponse?.rows || []));
      } catch {
        // keep page usable
      }
    })();
  }, [isChartOfAccountsMode, entityId]);
  useEffect(() => {
    if (txSummaryPage !== txSummarySafePage) setTxSummaryPage(txSummarySafePage);
  }, [txSummaryPage, txSummarySafePage]);
  useEffect(() => {
    if (!txSummaryOpen) return;
    const defaults: Record<string, boolean> = {};
    txSummaryItems.forEach((item) => {
      if (item.saveable) defaults[item.local_id] = true;
    });
    setTxSummarySelection(defaults);
  }, [txSummaryOpen]);
  useEffect(() => {
    if (!txSummaryOpen) return;
    setTxSummaryRowEditing({});
    setTxSummaryRowDrafts({});
  }, [txSummaryOpen]);
  useEffect(() => {
    if (!txSummaryOpen || !txSummaryServerMode) return;
    const jobId = String(txSummaryServerJobId || "").trim();
    if (!jobId) {
      setTxSummaryItems([]);
      setTxSummarySourceRows([]);
      setTxSummaryServerTotal(0);
      setTxSummaryServerLoading(false);
      setTxSummaryServerError("Validation session not found. Please validate again.");
      return;
    }
    const requestId = txSummaryServerRequestIdRef.current + 1;
    txSummaryServerRequestIdRef.current = requestId;
    setTxSummaryServerLoading(true);
    setTxSummaryServerError("");
    const fetchRows = async () => {
      try {
        const scopedEntityId = getSelectedEntityContext() || entityId;
        if (!scopedEntityId) {
          if (txSummaryServerRequestIdRef.current !== requestId) return;
          setTxSummaryItems([]);
          setTxSummarySourceRows([]);
          setTxSummaryServerTotal(0);
          setTxSummaryServerError("Select an entity/company first.");
          return;
        }
        const response = await tdsApi.getTransactionSaveSummaryRows(
          saveSummaryIngestionType,
          {
            validation_job_id: jobId,
            page: txSummaryPage,
            page_size: txSummaryPageSize,
            q: txSummarySearch.trim(),
            sort_by: txSummarySortBy,
            sort_dir: txSummarySortDir,
            company_id: scopedEntityId,
          },
        );
        if (txSummaryServerRequestIdRef.current !== requestId) return;
        const responsePage = Math.max(1, Number((response as any)?.page || txSummaryPage));
        const responsePageSize = Math.max(1, Number((response as any)?.page_size || txSummaryPageSize));
        const baseIndex = (responsePage - 1) * responsePageSize;
        const rawItems = ((response as any)?.items || []) as TxSaveSummaryItem[];
        const serverPairs = rawItems.map((item, index) => {
          const payloadSource = (() => {
            if (item.new_data && Object.keys(item.new_data || {}).length) return item.new_data as Record<string, unknown>;
            if (item.existing_data && Object.keys(item.existing_data || {}).length) return item.existing_data as Record<string, unknown>;
            return {};
          })();
          const normalizedSource = isLedgerMode
            ? withLedgerUiRows([payloadSource], {
                fallbackBranchName: uploadBranchFallback,
                defaultDataSource: resolveTransactionDataSource(active),
                defaultUploadedBy: resolveUploadActor(),
                defaultLastUpdatedAt: new Date().toISOString(),
              })[0]
            : withTxUiRows([payloadSource], {
                defaultDataSource: resolveTransactionDataSource(active),
                defaultUploadedBy: resolveUploadActor(),
                defaultLastUpdatedAt: new Date().toISOString(),
              })[0];
          const sourceRow = {
            ...(normalizedSource || {}),
            __source_row_number: Number((normalizedSource as any)?.__source_row_number || (baseIndex + index + 2)),
          } as TxPreviewRow;
          return { row: sourceRow, item };
        });
        const seen = new Map<string, number>();
        const dedupedPairs = serverPairs.map((entry, index) => {
          const fallbackId = `${saveSummaryIngestionType}-summary-${baseIndex + index + 1}`;
          const rawId = String(entry.item.local_id || fallbackId).trim() || fallbackId;
          const serial = (seen.get(rawId) || 0) + 1;
          seen.set(rawId, serial);
          if (serial === 1) return entry;
          return {
            ...entry,
            item: {
              ...entry.item,
              local_id: `${rawId}__${serial}`,
            },
          };
        });
        setTxSummarySourceRows(dedupedPairs.map((entry) => entry.row as TxPreviewRow));
        setTxSummaryItems(dedupedPairs.map((entry) => entry.item));
        setTxSummarySelection({});
        setTxSummaryFailures({});
        setTxSummaryServerTotal(Number((response as any)?.total || 0));
        setTxSummaryServerError("");
        if (responsePage !== txSummaryPage) setTxSummaryPage(responsePage);
        if (responsePageSize !== txSummaryPageSize) setTxSummaryPageSize(responsePageSize);
      } catch (error: any) {
        if (txSummaryServerRequestIdRef.current !== requestId) return;
        setTxSummaryItems([]);
        setTxSummarySourceRows([]);
        setTxSummaryServerTotal(0);
        const detail = error?.response?.data?.detail;
        setTxSummaryServerError(typeof detail === "string" && detail ? detail : (error?.message || "Could not load server save summary rows."));
      } finally {
        if (txSummaryServerRequestIdRef.current === requestId) {
          setTxSummaryServerLoading(false);
        }
      }
    };
    void fetchRows();
  }, [
    txSummaryOpen,
    txSummaryServerMode,
    txSummaryServerJobId,
    txSummaryPage,
    txSummaryPageSize,
    txSummarySearch,
    txSummarySortBy,
    txSummarySortDir,
    entityId,
    saveSummaryIngestionType,
    isLedgerMode,
    active,
  ]);
  useEffect(() => {
    if (coaSummaryPage !== coaSummarySafePage) setCoaSummaryPage(coaSummarySafePage);
  }, [coaSummaryPage, coaSummarySafePage]);
  useEffect(() => {
    if (!coaSummaryOpen) return;
    const defaults: Record<string, boolean> = {};
    coaSummaryItems.forEach((item) => {
      if (item.saveable) defaults[item.local_id] = true;
    });
    setCoaSummarySelection(defaults);
  }, [coaSummaryOpen, coaSummaryItems]);
  useEffect(() => {
    if (!isChartOfAccountsMode) return;
    const rows = (previewRows || []) as ChartOfAccountsPreviewRow[];
    setCoaMappingRows((prev) => mergeCoaMappings(rows, prev, coaSavedMappings));
  }, [isChartOfAccountsMode, previewRows, coaSavedMappings]);
  useEffect(() => {
    if (!isChartOfAccountsMode) return;
    const rows = (previewRows || []) as ChartOfAccountsPreviewRow[];
    setTdsLedgerMappingRows((prev) => mergeTdsLedgerMappings(rows, prev, tdsLedgerSavedMappings));
  }, [isChartOfAccountsMode, previewRows, tdsLedgerSavedMappings]);
  useEffect(() => {
    if (!isLedgerMode || !needsLedgerVoucherMappings) return;
    const rows = (previewRows || []) as LedgerPreviewRow[];
    setLedgerVoucherMappingRows((prev) => mergeLedgerVoucherMappings(rows, prev, ledgerVoucherSavedMappings, ledgerFy));
  }, [isLedgerMode, needsLedgerVoucherMappings, previewRows, ledgerVoucherSavedMappings, ledgerFy]);
  useEffect(() => {
    if (!isLedgerMode) return;
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setLedgerVoucherSavedMappings([]);
      setLedgerVoucherMappingRows((prev) => mergeLedgerVoucherMappings((previewRows || []) as LedgerPreviewRow[], prev, [], ledgerFy));
      setCoaSavedMappings([]);
      setLedgerCoaPreviewRows([]);
      setTdsLedgerSavedMappings([]);
      ledgerCoaReferenceLoadedKeyRef.current = "";
      ledgerVoucherLoadedKeyRef.current = "";
      return;
    }
    const normalizedLedgerFy = normalizeFinancialYearLabel(ledgerFy);
    const voucherLoadKey = normalizedLedgerFy ? `${scopedEntityId}|${normalizedLedgerFy}` : "";
    const shouldLoadCoaReferences = ledgerViewTab === "transactions" || isSplitEntryView;
    if (needsLedgerVoucherMappings && voucherLoadKey && ledgerVoucherLoadedKeyRef.current !== voucherLoadKey) {
      void loadSavedLedgerVoucherMappings({ silent: true });
    }
    if (shouldLoadCoaReferences && ledgerCoaReferenceLoadedKeyRef.current !== String(scopedEntityId)) {
      void loadSavedLedgerCoaReferences({ silent: true });
    }
  }, [isLedgerMode, entityId, needsLedgerVoucherMappings, ledgerViewTab, isSplitEntryView, ledgerFy]);
  useEffect(() => {
    const available = new Set(tdsLedgerMappingRows.map((row) => row.row_key));
    setTdsLedgerSelection((prev) => {
      const next: Record<string, boolean> = {};
      Object.entries(prev).forEach(([key, checked]) => {
        if (checked && available.has(key)) next[key] = true;
      });
      return next;
    });
  }, [tdsLedgerMappingRows]);
  useEffect(() => {
    const available = new Set(tdsLedgerMappingRows.map((row) => row.row_key));
    setTdsKeywordSelection((prev) => {
      const next: Record<string, boolean> = {};
      Object.entries(prev).forEach(([key, checked]) => {
        if (checked && available.has(key)) next[key] = true;
      });
      return next;
    });
  }, [tdsLedgerMappingRows]);

  const saveRows = async (
    mode: "prompt" | "overwrite" | "append" = "prompt",
    rowsToSave: Record<string, unknown>[] = previewRows,
    options?: { useServerValidatedRows?: boolean },
  ) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first, then save.");
      return null;
    }
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then save to database.");
      return null;
    }
    const validationJobId = String((validation as any)?.validation_job_id || "").trim();
    const autoUseServerValidationRows = Boolean((validation as any)?.preview_truncated && validationJobId);
    const shouldUseServerValidationRows = Boolean((options?.useServerValidatedRows ?? autoUseServerValidationRows) && validationJobId);
    const uploadMeta = {
      data_source: getIngestionGroup(ingestionApiType) === "books_data" || ingestionApiType === "tds_working"
        ? resolveTransactionDataSource(ingestionApiType as IngestionType)
        : "",
      uploaded_by: resolveUploadActor(),
      last_updated_at: new Date().toISOString(),
    };
    const ledgerRowsWithPersistenceMetadata = ingestionApiType === "ledger"
      ? addSplitEntryPersistenceMetadata((rowsToSave || []) as LedgerPreviewRow[])
      : [];
    const preparedRows = shouldUseServerValidationRows
      ? []
      : (ingestionApiType === "ledger" ? ledgerRowsWithPersistenceMetadata : (rowsToSave || []))
          .filter((row) => !Boolean((row as any)?.__row_deleted))
          .map((row) => {
            if (ingestionApiType === "chart_of_accounts") return withPersistedUploadMeta(normalizeChartOfAccountsRowShape(row), row, uploadMeta);
            if (ingestionApiType === "ledger") return withPersistedUploadMeta(stripLedgerUiRow(row), row, uploadMeta);
            if (ingestionApiType === "transactions" || ingestionApiType === "tds_working") return withPersistedUploadMeta(stripTxUiRow(row), row, uploadMeta);
            return row;
          });
    if (!shouldUseServerValidationRows && !preparedRows.length) {
      setMessage("No preview rows available to save.");
      return null;
    }
    const estimatedRowsForCommit = shouldUseServerValidationRows
      ? Math.max(
          1,
          Number((validation as any)?.total_rows || (validation as any)?.preview_total_rows || (validation?.preview_rows || []).length || 0),
        )
      : preparedRows.length;
    const useAsyncCommit = shouldUseServerValidationRows || estimatedRowsForCommit >= ASYNC_COMMIT_MIN_ROWS;
    setSaving(true);
    setMessage("");
    try {
      let response: any = null;
      if (useAsyncCommit) {
        const managesSavePopup = !saveProgressPopup.open;
        if (managesSavePopup) {
          startSaveProgressPopup("Saving rows in background...");
        } else {
          updateSaveProgressPopup(12, "Saving rows in background...");
        }
        const startResponse = await tdsApi.startCommitIngestion(
          ingestionApiType,
          {
            upload_id: validation.upload_id,
            rows: preparedRows,
            validation_job_id: shouldUseServerValidationRows ? validationJobId : "",
            mode,
            ...uploadMeta,
          },
          { company_id: scopedEntityId },
        );
        const commitJobId = String(startResponse?.job_id || "").trim();
        if (!commitJobId) {
          if (managesSavePopup) resetSaveProgressPopup();
          throw new Error("Commit job could not be started. Please retry.");
        }
        const pollStartedAt = Date.now();
        let commitResponse: Record<string, unknown> | null = null;
        while (!commitResponse) {
          const status = await tdsApi.getCommitIngestionStatus(ingestionApiType, commitJobId, { company_id: scopedEntityId });
          const statusName = String(status?.status || "").toLowerCase();
          const stageName = String(status?.stage || "").toLowerCase();
          const serverPercentRaw = Number(status?.progress_percent || 0);
          const nextPercent = statusName === "completed"
            ? 100
            : Math.min(99, Math.max(5, Math.round(serverPercentRaw)));
          const nextLabel = String(status?.message || "").trim()
            || (stageName === "queued" ? "Commit job queued..." : "Saving rows on server...");
          if (managesSavePopup) {
            if (statusName === "completed") {
              completeSaveProgressPopup();
            } else {
              updateSaveProgressPopup(nextPercent, nextLabel);
            }
          } else {
            updateSaveProgressPopup(nextPercent, nextLabel);
          }
          if (statusName === "completed") {
            commitResponse = (status?.result || {}) as Record<string, unknown>;
            break;
          }
          if (statusName === "failed") {
            if (managesSavePopup) resetSaveProgressPopup();
            throw new Error(String(status?.error || status?.message || "Commit failed."));
          }
          if (Date.now() - pollStartedAt > ASYNC_COMMIT_MAX_POLL_MS) {
            if (managesSavePopup) resetSaveProgressPopup();
            throw new Error("Commit is taking longer than expected. Please wait and retry.");
          }
          await new Promise<void>((resolve) => window.setTimeout(resolve, ASYNC_COMMIT_POLL_MS));
        }
        response = commitResponse || {};
      } else {
        response = await tdsApi.commitIngestion(
          ingestionApiType,
          validation.upload_id,
          preparedRows,
          mode,
          { company_id: scopedEntityId },
          { validation_job_id: shouldUseServerValidationRows ? validationJobId : "", ...uploadMeta },
        );
      }
      if (response?.conflict) {
        const duplicateCount = Number(response?.duplicates_count || 0);
        const conflictMessage = String(response?.message || "Duplicate records found.");
        const timingSuffix = formatTimingSuffix(response, "save");
        setMessage(
          duplicateCount > 0
            ? `${conflictMessage} Duplicates: ${duplicateCount}. Choose overwrite/append and save again.${timingSuffix}`
            : `${conflictMessage}${timingSuffix}`,
        );
        return null;
      }
      const timingSuffix = formatTimingSuffix(response, "save");
      setMessage(
        shouldUseServerValidationRows
          ? `Saved full validated dataset from server. Inserted ${response.inserted}, skipped ${response.skipped}.${timingSuffix}`
          : `Saved. Inserted ${response.inserted}, skipped ${response.skipped}.${timingSuffix}`,
      );
      notifyTdsComputeDataChanged(ingestionApiType, scopedEntityId);
      if (isLedgerMode) {
        ledgerSavedAutoloadCacheRef.current = null;
        ledgerVoucherMappingAutoloadCacheRef.current = null;
        ledgerVoucherLoadedKeyRef.current = "";
        const ignored = await tdsApi.listIgnoredLedger({ company_id: scopedEntityId });
        setIgnoredCount(ignored.count || 0);
      }
      return response;
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Commit failed.");
      return null;
    } finally {
      setSaving(false);
    }
  };

  const applySplitEntryDerivedDefaultsForSave = (rows: LedgerPreviewRow[]): LedgerPreviewRow[] =>
    (rows || []).map((row) => {
      const rowId = String((row as any)?.__row_id || "").trim();
      if (!rowId) return row;
      const derived = splitEntryDerivedValuesByRowId.get(rowId);
      if (!derived) return row;
      const explicitEffect = normalizeLedgerTransactionEffect(getLedgerValue(row as Record<string, unknown>, "transaction_effect"));
      const derivedEffect = normalizeLedgerTransactionEffect(derived.transaction_effect);
      const resolvedEffect = explicitEffect || derivedEffect;
      if (!resolvedEffect || resolvedEffect === explicitEffect) return row;
      return {
        ...row,
        transaction_effect: resolvedEffect,
      } as LedgerPreviewRow;
    });

  const openTransactionSaveSummary = async () => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first.");
      return;
    }
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then open save summary.");
      return;
    }
    const validationJobId = String((validation as any)?.validation_job_id || "").trim();
    const isLedgerSplitSummary = Boolean(isLedgerMode && isSplitEntryView);
    const isLedgerTransactionsSummary = Boolean(isLedgerMode && ledgerViewTab === "transactions");
    const useServerSummaryRows = Boolean((validation as any)?.preview_truncated && validationJobId && !isLedgerSplitSummary);
    const summaryRows = (isLedgerSplitSummary
      ? applySplitEntryDerivedDefaultsForSave(
          buildEffectiveSplitEntryRowsForSave((activeSplitEntryRows || []) as LedgerPreviewRow[], { includeReplacedParentDeletes: false }),
        )
      : isLedgerTransactionsSummary
        ? ledgerTransactionSaveRows
        : previewRows) as TxPreviewRow[];
    const sourceUndoSnapshots = isLedgerSplitSummary
      ? activeLedgerTxRowUndoSnapshots
      : txRowUndoSnapshots;
    if (useServerSummaryRows) {
      const initialPageSize = Math.max(25, txSummaryPageSize || 25);
      setTxSummaryServerMode(true);
      setTxSummaryServerJobId(validationJobId);
      setTxSummaryServerTotal(0);
      setTxSummaryServerError("");
      setTxSummaryItems([]);
      setTxSummarySourceRows([]);
      setTxSummarySelection({});
      setTxSummaryFailures({});
      setTxSummarySearch("");
      setTxSummaryCategoryFilter("all");
      setTxSummarySortBy("voucher_no");
      setTxSummarySortDir("asc");
      setTxSummaryPage(1);
      setTxSummaryPageSize(initialPageSize);
      setTxDuplicateSaveMode("overwrite");
      setTxSummaryRowEditing({});
      setTxSummaryRowDrafts({});
      setTxSummaryOpen(true);
      setMessage("Opening server-paged save summary. You can browse all validated rows page-wise; Save will commit all validated rows.");
      return;
    }
    setTxSummaryServerMode(false);
    setTxSummaryServerJobId("");
    setTxSummaryServerTotal(0);
    setTxSummaryServerLoading(false);
    setTxSummaryServerError("");
    if (!summaryRows.length) {
      setMessage("No preview rows available to summarize.");
      return;
    }
    try {
      setTxSummarySubmitting(true);
      setMessage("");
      const res = await tdsApi.getTransactionSaveSummary(
        saveSummaryIngestionType,
        summaryRows.map((row) => (isLedgerMode ? buildLedgerSummaryRow(row as LedgerPreviewRow) : buildTxSummaryRow(row))),
        { company_id: scopedEntityId },
      );
      const rawItems = (res?.items || []) as TxSaveSummaryItem[];
      const validationErrorsByRow = new Map<number, string[]>();
      const validationErrorsByRecordKey = new Map<string, string[]>();
      (validation?.errors || []).forEach((issue) => {
        const message = normalizeValidationIssueMessage(issue as any);
        if (!message) return;
        const rowNumber = Number((issue as any)?.row_number || 0);
        if (rowNumber > 0) {
          const existing = validationErrorsByRow.get(rowNumber) || [];
          existing.push(message);
          validationErrorsByRow.set(rowNumber, existing);
        }
        const issueRecordKey = String(((issue as any)?.row_data || {})?.record_key || "").trim().toLowerCase();
        if (issueRecordKey) {
          const existing = validationErrorsByRecordKey.get(issueRecordKey) || [];
          existing.push(message);
          validationErrorsByRecordKey.set(issueRecordKey, existing);
        }
      });
      const splitSummaryParentRowIds = new Set(
        isLedgerSplitSummary
          ? ((summaryRows as LedgerPreviewRow[])
              .filter((row) => !Boolean((row as any)?.__row_deleted))
              .map((row) => String((row as any)?.__split_parent_row_id || "").trim())
              .filter(Boolean))
          : [],
      );
      const pairedItems = summaryRows.map((row, index) => {
        const rowId = String((row as any)?.__row_id || "");
        const splitParentRowId = String((row as any)?.__split_parent_row_id || "").trim();
        const isSplitSummaryRow = Boolean(isLedgerSplitSummary && (splitParentRowId || splitSummaryParentRowIds.has(rowId)));
        const localBaseline = sourceUndoSnapshots[rowId];
        const localCurrent = isLedgerMode ? stripLedgerUiRow(row as LedgerPreviewRow) : stripTxUiRow(row);
        const sourceItem = rawItems[index] || ({
          local_id: `${saveSummaryIngestionType}-summary-${index + 1}`,
          record_key: "",
          voucher_no: "",
          accounting_date: "",
          invoice_date: "",
          tds_deducted_date: "",
          party_name: "",
          party_pan: "",
          section: "",
          amount: 0,
          status: "",
          category: "new",
          row_status: "New",
          saveable: true,
          changed_fields: [],
          validation_errors: [],
          existing_data: {},
          new_data: {},
        } as TxSaveSummaryItem);
        const sourceRowNumber = Number((row as any)?.__source_row_number || index + 2);
        const inferredRecordKey = String(
          sourceItem.record_key
          || (row as any)?.record_key
          || (row as any)?.voucher_no
          || (row as any)?.reference
          || "",
        ).trim().toLowerCase();
        const rowValidationErrors = validationErrorsByRow.get(sourceRowNumber) || [];
        const recordValidationErrors = inferredRecordKey ? (validationErrorsByRecordKey.get(inferredRecordKey) || []) : [];
        const mergedValidationErrors = Array.from(
          new Set(
            [...(sourceItem.validation_errors || []), ...rowValidationErrors, ...recordValidationErrors]
              .map((value) => String(value || "").trim())
              .filter(Boolean),
          ),
        );
        let resolvedItem: TxSaveSummaryItem = sourceItem;
        if (!row.__row_deleted) {
          const isMergeSummaryRow = Boolean(isLedgerSplitSummary && (isMergeEntryView || isFinalFlowView));
          const isMergedEntryRow = Boolean((row as any)?.__merged_entry);
          const isMergedSourceLockedRow = Boolean((row as any)?.__merged_source_locked);
          const isReconstructedMergeSourceRow = Boolean((row as any)?.__merge_reconstructed_source);
          const hasLocalEdits = Boolean(localBaseline) && hasTxEditableChanges(localBaseline || {}, localCurrent);
          if (hasLocalEdits && sourceItem.category === "new") {
            resolvedItem = {
              ...sourceItem,
              category: "modified" as TxSaveSummaryCategory,
              row_status: "Modified",
              changed_fields: getTxEditableChangedFields(localBaseline || {}, localCurrent),
              existing_data: localBaseline || {},
              new_data: localCurrent,
            };
          } else {
            resolvedItem = sourceItem;
          }
          if (isMergeSummaryRow && resolvedItem.category !== "invalid" && resolvedItem.category !== "deleted") {
            const mergeRowStatus = isMergedEntryRow
              ? (Boolean((row as any)?.__merge_source_is_split) ? "Split & Merged" : "Merged")
              : isMergedSourceLockedRow
                ? "Selected for Merge"
                : resolvedItem.row_status;
            resolvedItem = {
              ...resolvedItem,
              row_status: mergeRowStatus,
            };
          }
          if (isReconstructedMergeSourceRow) {
            resolvedItem = {
              ...resolvedItem,
              row_status: "Selected for Merge",
              saveable: false,
              validation_errors: Array.from(
                new Set([...(resolvedItem.validation_errors || []), ...mergedValidationErrors, "Reconstructed source row is view-only and excluded from save."]),
              ),
            };
          }
          if (isSplitSummaryRow && !isMergeEntryView && !isFinalFlowView && resolvedItem.category !== "invalid" && resolvedItem.category !== "deleted") {
            resolvedItem = {
              ...resolvedItem,
              category: "split" as TxSaveSummaryCategory,
              row_status: "Split",
            };
          }
          if (mergedValidationErrors.length) {
            resolvedItem = { ...resolvedItem, validation_errors: mergedValidationErrors };
          }
          return { row, item: resolvedItem };
        }

        const recordKey = String(
          sourceItem.record_key
          || (row as any)?.record_key
          || (row as any)?.voucher_no
          || (row as any)?.reference
          || (row as any)?.["vch no"]
          || "",
        ).trim();
        const saveable = Boolean(recordKey);
        const isSplitExcludedRow = Boolean(
          isLedgerSplitSummary
          && !isMergeEntryView
          && !isFinalFlowView
          && (Boolean((row as any)?.__split_excluded_by_action) || Boolean((row as any)?.__split_excluded_saved_locked)),
        );
        resolvedItem = {
          ...sourceItem,
          record_key: recordKey,
          category: "deleted" as TxSaveSummaryCategory,
          row_status: saveable ? (isSplitExcludedRow ? "Excluded" : "Deleted") : (isSplitExcludedRow ? "Exclude Skipped" : "Delete Skipped"),
          saveable,
          changed_fields: [],
          validation_errors: saveable
            ? mergedValidationErrors
            : [isSplitExcludedRow ? "Excluded row has no record key, so it cannot be excluded in saved data." : "Deleted row has no record key, so it cannot be deleted from saved data."],
          new_data: isLedgerMode ? buildLedgerSummaryRow(row as LedgerPreviewRow) : buildTxSummaryRow(row),
        };
        return { row, item: resolvedItem };
      });
      const serverPairs = useServerSummaryRows
        ? rawItems.map((item, index) => {
            const payloadSource = (() => {
              if (item.new_data && Object.keys(item.new_data || {}).length) return item.new_data as Record<string, unknown>;
              if (item.existing_data && Object.keys(item.existing_data || {}).length) return item.existing_data as Record<string, unknown>;
              return {};
            })();
            const normalizedSource = isLedgerMode
              ? withLedgerUiRows([payloadSource], {
                  fallbackBranchName: uploadBranchFallback,
                  defaultDataSource: resolveTransactionDataSource(active),
                  defaultUploadedBy: resolveUploadActor(),
                  defaultLastUpdatedAt: new Date().toISOString(),
                })[0]
              : withTxUiRows([payloadSource], {
                  defaultDataSource: resolveTransactionDataSource(active),
                  defaultUploadedBy: resolveUploadActor(),
                  defaultLastUpdatedAt: new Date().toISOString(),
                })[0];
            const sourceRow = {
              ...(normalizedSource || {}),
              __source_row_number: Number((normalizedSource as any)?.__source_row_number || index + 2),
            } as TxPreviewRow;
            return { row: sourceRow, item };
          })
        : [];
      const basePairs = useServerSummaryRows ? serverPairs : pairedItems;
      const dedupedPairs = (() => {
        const seen = new Map<string, number>();
        return basePairs.map((entry, index) => {
          const fallbackId = `${saveSummaryIngestionType}-summary-${index + 1}`;
          const rawId = String(entry.item.local_id || fallbackId).trim() || fallbackId;
          const serial = (seen.get(rawId) || 0) + 1;
          seen.set(rawId, serial);
          if (serial === 1) return entry;
          return {
            ...entry,
            item: {
              ...entry.item,
              local_id: `${rawId}__${serial}`,
            },
          };
        });
      })();
      const changedCategories = new Set<TxSaveSummaryCategory>(["modified", "split", "deleted", "invalid"]);
      const changedOnlyPairs = dedupedPairs.filter((entry) => changedCategories.has(entry.item.category));
      const effectivePairs = isLedgerMode ? dedupedPairs : (changedOnlyPairs.length ? changedOnlyPairs : dedupedPairs);
      setTxSummarySourceRows(effectivePairs.map((entry) => entry.row as TxPreviewRow));
      setTxSummaryItems(effectivePairs.map((entry) => entry.item));
      setTxSummaryFailures({});
      setTxSummarySearch("");
      setTxSummaryCategoryFilter("all");
      setTxSummarySortBy("category");
      setTxSummarySortDir("asc");
      setTxSummaryPage(1);
      setTxDuplicateSaveMode("overwrite");
      setTxSummaryRowEditing({});
      setTxSummaryRowDrafts({});
      setTxSummaryOpen(true);
      if (!isLedgerMode && changedOnlyPairs.length) {
        setMessage("Showing changed rows only (Modified / Deleted / Invalid).");
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Could not prepare save summary.");
    } finally {
      setTxSummarySubmitting(false);
    }
  };

  const loadSavedLedgerRecordKeysForScope = async (scope: { fy?: string; companyId: number }) => {
    const uniqueRecordKeys = new Set<string>();
    let page = 1;
    for (; page <= 5000; page += 1) {
      const response = await tdsApi.loadSavedTransactions("ledger", {
        fy: scope.fy || undefined,
        company_id: scope.companyId,
        keys_only: true,
        page,
        page_size: LEDGER_SAVED_KEYS_PAGE_SIZE,
      });
      const pageRows = ((response?.rows || []) as Array<Record<string, unknown>>);
      pageRows
        .map((row) => String((row as any)?.record_key || "").trim())
        .filter(Boolean)
        .forEach((recordKey) => uniqueRecordKeys.add(recordKey));
      if (!Boolean((response as any)?.has_more) || !pageRows.length) {
        break;
      }
    }
    return Array.from(uniqueRecordKeys);
  };

  const saveLedgerTransactionsDirectly = async () => {
    if (!isLedgerMode || ledgerViewTab !== "transactions") {
      await openTransactionSaveSummary();
      return;
    }
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first.");
      return;
    }
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then save.");
      return;
    }
    const validationJobId = String((validation as any)?.validation_job_id || "").trim();
    const requiresServerPagedSave = Boolean((validation as any)?.preview_truncated && validationJobId);
    if (requiresServerPagedSave) {
      await openTransactionSaveSummary();
      return;
    }
    const rowsForSave = ledgerTransactionSaveRows as Record<string, unknown>[];
    if (!rowsForSave.length) {
      setMessage("No transaction rows are available to save from Ledger Transactions tab.");
      return;
    }
    const cleanupStaleLedgerRowsWithinScope = async () => {
      const scopedEntityId = getSelectedEntityContext() || entityId;
      if (!scopedEntityId) {
        return { deleted: 0, skipped: true, note: "Entity not selected." };
      }
      const selectedFy = normalizeFinancialYearLabel(ledgerFy);
      let saveScopeFy = selectedFy;
      if (!saveScopeFy) {
        const fySet = new Set(
          (rowsForSave as LedgerPreviewRow[])
            .map((row) => normalizeFinancialYearLabel(resolveLedgerRowFinancialYear(normalizeLedgerRowShape(row as Record<string, unknown>)) || ""))
            .filter(Boolean),
        );
        if (fySet.size === 1) {
          saveScopeFy = Array.from(fySet)[0];
        }
      }
      if (!saveScopeFy) {
        return {
          deleted: 0,
          skipped: true,
          note: "Old saved rows were not auto-removed because save scope FY is not uniquely identified. Select FY and re-save to replace that FY scope.",
        };
      }

      const incomingKeys = new Set(
        rowsForSave
          .map((row) => String((row as any)?.record_key || "").trim().toLowerCase())
          .filter(Boolean),
      );
      if (!incomingKeys.size) {
        return {
          deleted: 0,
          skipped: true,
          note: "Old saved rows were not auto-removed because incoming rows have no record keys.",
        };
      }

      const existingRecordKeys = await loadSavedLedgerRecordKeysForScope({
        fy: saveScopeFy,
        companyId: scopedEntityId,
      });
      const staleRecordKeys = existingRecordKeys
        .filter((key) => Boolean(key) && !incomingKeys.has(key.toLowerCase()));
      if (!staleRecordKeys.length) {
        return { deleted: 0, skipped: false, note: "" };
      }

      let deleted = 0;
      for (let index = 0; index < staleRecordKeys.length; index += COA_DELETE_CHUNK_SIZE) {
        const chunk = staleRecordKeys.slice(index, index + COA_DELETE_CHUNK_SIZE);
        if (!chunk.length) continue;
        const response = await tdsApi.deleteSavedTransactions("ledger", chunk, {
          company_id: scopedEntityId,
        });
        deleted += Number(response?.deleted || 0);
      }
      return {
        deleted,
        skipped: false,
        note: deleted > 0 ? `Removed ${deleted} stale saved row(s) in FY ${saveScopeFy} before saving.` : "",
      };
    };
    startSaveProgressPopup("Saving ledger transaction rows...");
    updateSaveProgressPopup(18, "Preparing transaction rows...");
    let saveSucceeded = false;
    let cleanupNote = "";
    try {
      setTxSummarySubmitting(true);
      if (hasUnsavedLedgerVoucherMappingChanges) {
        updateSaveProgressPopup(35, "Saving voucher mapping changes...");
        const mappingResponse = await saveLedgerVoucherMappings(ledgerVoucherMappingRows, { silent: true });
        if (!mappingResponse) {
          setMessage("Failed to save Voucher Mapping changes. Please try saving Voucher Mapping again.");
          return;
        }
      }
      updateSaveProgressPopup(48, "Aligning saved ledger scope...");
      const cleanupResult = await cleanupStaleLedgerRowsWithinScope();
      cleanupNote = String(cleanupResult?.note || "").trim();

      updateSaveProgressPopup(62, "Saving transaction rows to server...");
      const response = await saveRows("overwrite", rowsForSave, { useServerValidatedRows: false });
      if (!response) return;
      const inserted = Number(response?.inserted || 0);
      const skipped = Number(response?.skipped || 0);
      const saveTimingSuffix = formatTimingSuffix(response, "save");
      updateSaveProgressPopup(90, "Finalizing transaction save...");
      const cleanupSuffix = cleanupNote ? ` ${cleanupNote}` : "";
      setMessage(`Saved Ledger Transactions rows. Inserted ${inserted}, skipped ${skipped}.${saveTimingSuffix} Transaction view kept as-is (no reverse sync).${cleanupSuffix}`);
      saveSucceeded = true;
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || error?.message || "Save failed.");
    } finally {
      setTxSummarySubmitting(false);
      if (saveSucceeded) {
        completeSaveProgressPopup();
      } else {
        resetSaveProgressPopup();
      }
    }
  };

  const toggleTxSummaryRow = (localId: string, checked: boolean) => {
    if (txSummaryServerMode) return;
    const sourceItem = txSummaryItems.find((item) => item.local_id === localId);
    if (!sourceItem?.saveable && checked) return;
    setTxSummarySelection((prev) => {
      if (!checked) {
        const next = { ...prev };
        delete next[localId];
        return next;
      }
      return { ...prev, [localId]: true };
    });
  };

  const applyTxSummaryCategorySelection = (category: TxSaveSummaryCategory, checked: boolean) => {
    if (txSummaryServerMode) return;
    setTxSummarySelection((prev) => {
      const next = { ...prev };
      txSummaryItems
        .filter((item) => item.category === category)
        .forEach((item) => {
          if (!checked || !item.saveable) delete next[item.local_id];
          else next[item.local_id] = true;
        });
      return next;
    });
  };

  const applyTxSummaryGlobalSelection = (checked: boolean) => {
    if (txSummaryServerMode) return;
    setTxSummarySelection((prev) => {
      const next = { ...prev };
      txSummaryItems.forEach((item) => {
        if (!checked || !item.saveable) delete next[item.local_id];
        else next[item.local_id] = true;
      });
      return next;
    });
  };
  const applyTxSummaryMergeSelection = (target: MergeSummarySelectionTarget) => {
    if (txSummaryServerMode || !isLedgerMode || !isMergeEntryView) return;
    setTxSummarySelection((prev) => {
      const next: Record<string, boolean> = target === "clear" ? {} : { ...prev };
      txSummaryItems.forEach((item, index) => {
        const sourceRow = txSummarySourceRows[index] as LedgerPreviewRow | undefined;
        if (!sourceRow) return;
        const isMergedEntryRow = Boolean((sourceRow as any)?.__merged_entry);
        const isMergedSourceLockedRow = Boolean((sourceRow as any)?.__merged_source_locked);
        const matchesTarget = target === "both"
          ? (isMergedEntryRow || isMergedSourceLockedRow)
          : target === "merged"
            ? isMergedEntryRow
            : target === "source_locked"
              ? isMergedSourceLockedRow
              : false;
        if (!matchesTarget) return;
        if (target === "clear" || !item.saveable) {
          delete next[item.local_id];
          return;
        }
        next[item.local_id] = true;
      });
      return next;
    });
  };

  const startLedgerSummaryRowEdit = (localId: string) => {
    if (!isLedgerMode || txSummaryServerMode) return;
    const sourceIndex = txSummaryIndexByLocalId[localId] ?? -1;
    if (sourceIndex < 0) return;
    const sourceRow = txSummarySourceRows[sourceIndex] as LedgerPreviewRow | undefined;
    if (!sourceRow || sourceRow.__row_deleted) return;
    const base = normalizeLedgerRowShape(stripLedgerUiRow(sourceRow as Record<string, unknown>));
    setTxSummaryRowEditing((prev) => ({ ...prev, [localId]: true }));
    setTxSummaryRowDrafts((prev) => ({ ...prev, [localId]: { ...base } }));
  };

  const updateLedgerSummaryRowDraft = (localId: string, key: LedgerPreviewColumnKey, value: string) => {
    setTxSummaryRowDrafts((prev) => {
      const base = prev[localId] || {};
      return { ...prev, [localId]: { ...base, [key]: value } };
    });
  };

  const cancelLedgerSummaryRowEdit = (localId: string) => {
    setTxSummaryRowEditing((prev) => {
      const next = { ...prev };
      delete next[localId];
      return next;
    });
    setTxSummaryRowDrafts((prev) => {
      const next = { ...prev };
      delete next[localId];
      return next;
    });
  };

  const applyLedgerSummaryRowEdit = (localId: string) => {
    if (!isLedgerMode || txSummaryServerMode) return;
    const sourceIndex = txSummaryIndexByLocalId[localId] ?? -1;
    if (sourceIndex < 0) return;
    const sourceItem = txSummaryItems[sourceIndex];
    const sourceRow = txSummarySourceRows[sourceIndex] as LedgerPreviewRow | undefined;
    if (!sourceRow) return;
    const rowId = String(sourceRow.__row_id || "");
    const baseline = stripLedgerUiRow(sourceRow as Record<string, unknown>);
    const draft = normalizeLedgerRowShape({ ...baseline, ...(txSummaryRowDrafts[localId] || {}) });
    const normalizedDraft = stripLedgerUiRow(draft as Record<string, unknown>);
    if (!hasTxEditableChanges(baseline, normalizedDraft)) {
      cancelLedgerSummaryRowEdit(localId);
      return;
    }
    const requiredErrors = getLedgerRequiredFieldErrors(draft);
    const nextStatus = requiredErrors.length ? "invalid" : "valid";
    const changedFields = getTxEditableChangedFields(baseline, normalizedDraft);

    setPreviewRows((prev) =>
      (prev as TxPreviewRow[]).map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              ...normalizedDraft,
              status: nextStatus,
              data_source: String((row as any)?.data_source || resolveTransactionDataSource(active)),
              last_updated_at: new Date().toISOString(),
            } as TxPreviewRow)
          : row,
      ),
    );
    setTxSummarySourceRows((prev) =>
      prev.map((row, idx) =>
        idx === sourceIndex
          ? ({
              ...(row as any),
              ...normalizedDraft,
              status: nextStatus,
            } as TxPreviewRow)
          : row,
      ),
    );
    setTxSummaryItems((prev) =>
      prev.map((item, idx) => {
        if (idx !== sourceIndex) return item;
        const nextCategory: TxSaveSummaryCategory = requiredErrors
          ? "invalid"
          : sourceItem.category === "split"
            ? "split"
            : "modified";
        return {
          ...item,
          category: nextCategory,
          row_status: requiredErrors.length ? "Invalid" : nextCategory === "split" ? "Split" : "Modified",
          saveable: !requiredErrors.length && sourceItem.category !== "deleted",
          changed_fields: changedFields,
          validation_errors: requiredErrors,
          status: nextStatus,
          new_data: normalizedDraft,
        };
      }),
    );
    setTxSummarySelection((prev) => ({
      ...prev,
      [localId]: requiredErrors.length ? false : true,
    }));
    setTxRowUndoSnapshots((prev) => ({ ...prev, [rowId]: baseline }));
    cancelLedgerSummaryRowEdit(localId);
  };

  const clearTxRowInlineState = (rowId: string, keepUndo = false) => {
    const setEditing = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowEditing : isFinalFlowView ? setFinalFlowTxRowEditing : setSplitTxRowEditing)
      : setTxRowEditing;
    const setDrafts = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowDrafts : isFinalFlowView ? setFinalFlowTxRowDrafts : setSplitTxRowDrafts)
      : setTxRowDrafts;
    const setBaselines = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowBaselines : isFinalFlowView ? setFinalFlowTxRowBaselines : setSplitTxRowBaselines)
      : setTxRowBaselines;
    const setUndo = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowUndoSnapshots : isFinalFlowView ? setFinalFlowTxRowUndoSnapshots : setSplitTxRowUndoSnapshots)
      : setTxRowUndoSnapshots;

    setEditing((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setBaselines((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    if (!keepUndo) {
      setUndo((prev) => {
        const next = { ...prev };
        delete next[rowId];
        return next;
      });
    }
  };

  const isSplitEntryRowInActiveGroup = (rowId: string): boolean => {
    if (!isSplitEntryView || !splitEntryActiveFirstLevelEdoxId) return true;
    const rowEdoxId = splitEntryEdoxIdByRowId.get(String(rowId || "").trim()) || "";
    return extractSplitEntryFirstLevelEdoxId(rowEdoxId) === splitEntryActiveFirstLevelEdoxId;
  };

  const saveSplitEntryGroup = (rowId: string) => {
    if (!isLedgerMode || !isSplitEntryView) return;
    if (!activeSplitEntryActiveSession || activeSplitEntryActiveSession.parent_row_id !== rowId) return;
    if (!splitEntryActiveGroupSummary) return;
    if (splitEntryActiveGroupSummary.hasOpenEdits) {
      setMessage(`Finish all ${activeSplitEntryLabel.toLowerCase()} row edits (click Done) before saving this group.`);
      return;
    }
    if (!splitEntryActiveGroupSummary.isBalanced) {
      setMessage(`${activeSplitEntryLabel} group can be saved only when total debit equals total credit.`);
      return;
    }
    if (isMergeEntryView) {
      setMergeEntryExpandedParents((prev) => ({ ...prev, [rowId]: false }));
      setMergeEntryActiveSession(null);
    } else if (isFinalFlowView) {
      setFinalFlowExpandedParents((prev) => ({ ...prev, [rowId]: false }));
      setFinalFlowActiveSession(null);
    } else {
      setSplitEntryExpandedParents((prev) => ({ ...prev, [rowId]: false }));
      setSplitEntryActiveSession(null);
    }
    setMessage(`${splitEntryActiveGroupSummary.firstLevelEdoxId} ${activeSplitEntryLabel.toLowerCase()} saved in working view.`);
  };

  const isSplitEntryParentExpanded = (parentRowId: string): boolean => {
    if (activeSplitEntryActiveSession && activeSplitEntryActiveSession.parent_row_id === parentRowId) return true;
    return Boolean(activeSplitEntryExpandedParents[parentRowId]);
  };

  const toggleSplitEntryParentExpanded = (parentRowId: string) => {
    if (isMergeEntryView) {
      setMergeEntryExpandedParents((prev) => ({
        ...prev,
        [parentRowId]: !Boolean(prev[parentRowId]),
      }));
    } else if (isFinalFlowView) {
      setFinalFlowExpandedParents((prev) => ({
        ...prev,
        [parentRowId]: !Boolean(prev[parentRowId]),
      }));
    } else {
      setSplitEntryExpandedParents((prev) => ({
        ...prev,
        [parentRowId]: !Boolean(prev[parentRowId]),
      }));
    }
  };

  const startTxRowEdit = (rowId: string) => {
    if (isLedgerMode && isSplitEntryView && !isSplitEntryRowInActiveGroup(rowId)) return;
    const sourceRows = (isLedgerMode && isSplitEntryView
      ? activeSplitEntryRows
      : previewRows) as TxPreviewRow[];
    const source = sourceRows.find((row) => row.__row_id === rowId);
    if (!source || source.__row_deleted) return;
    const baseline = isLedgerMode ? stripLedgerUiRow(source) : stripTxUiRow(source);
    const setEditing = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowEditing : isFinalFlowView ? setFinalFlowTxRowEditing : setSplitTxRowEditing)
      : setTxRowEditing;
    const setBaselines = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowBaselines : isFinalFlowView ? setFinalFlowTxRowBaselines : setSplitTxRowBaselines)
      : setTxRowBaselines;
    const setDrafts = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowDrafts : isFinalFlowView ? setFinalFlowTxRowDrafts : setSplitTxRowDrafts)
      : setTxRowDrafts;
    setEditing((prev) => ({ ...prev, [rowId]: true }));
    setBaselines((prev) => ({ ...prev, [rowId]: baseline }));
    setDrafts((prev) => ({ ...prev, [rowId]: { ...baseline } }));
  };

  const updateTxRowDraft = (rowId: string, key: string, value: string) => {
    if (isLedgerMode && isSplitEntryView && !isSplitEntryRowInActiveGroup(rowId)) return;
    const isSplitEntryReferenceOnlyMode = Boolean(isLedgerMode && ledgerViewTab === "split_entry");
    if (isSplitEntryReferenceOnlyMode && !splitEntryEditableColumnKeys.has(key as LedgerPreviewColumnKey)) return;
    if (isLedgerMode && isSplitEntryView && (key === "accounting_date" || key === "voucher_type" || key === "voucher_no")) return;
    if (isLedgerMode && isSplitEntryView && key === "branch") {
      const sourceRow = (activeSplitEntryRows || []).find((row) => row.__row_id === rowId);
      const isSplitChildRow = Boolean(String((sourceRow as any)?.__split_parent_row_id || "").trim());
      if (isSplitChildRow) return;
    }
    const setDrafts = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowDrafts : isFinalFlowView ? setFinalFlowTxRowDrafts : setSplitTxRowDrafts)
      : setTxRowDrafts;
    setDrafts((prev) => {
      const base = prev[rowId] || {};
      const next = isLedgerMode ? { ...(base || {}), [key]: value } : syncTxAliasField(base, key, value);
      return { ...prev, [rowId]: next };
    });
  };

  const cancelTxRowEdit = (rowId: string) => {
    clearTxRowInlineState(rowId, true);
  };

  const commitTxRowEdit = (rowId: string) => {
    if (isLedgerMode && isSplitEntryView && !isSplitEntryRowInActiveGroup(rowId)) return;
    const sourceRows = (isLedgerMode && isSplitEntryView
      ? activeSplitEntryRows
      : previewRows) as TxPreviewRow[];
    const source = sourceRows.find((row) => row.__row_id === rowId);
    const sourceBaselines = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? mergeTxRowBaselines : isFinalFlowView ? finalFlowTxRowBaselines : splitTxRowBaselines)
      : txRowBaselines;
    const sourceDrafts = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? mergeTxRowDrafts : isFinalFlowView ? finalFlowTxRowDrafts : splitTxRowDrafts)
      : txRowDrafts;
    const setUndo = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? setMergeTxRowUndoSnapshots : isFinalFlowView ? setFinalFlowTxRowUndoSnapshots : setSplitTxRowUndoSnapshots)
      : setTxRowUndoSnapshots;
    const baseline = sourceBaselines[rowId] || (source ? (isLedgerMode ? stripLedgerUiRow(source) : stripTxUiRow(source)) : {});
    const draft = sourceDrafts[rowId] || baseline;
    if (!hasTxEditableChanges(baseline, draft)) {
      clearTxRowInlineState(rowId, true);
      return;
    }
    const updateRows = (rows: TxPreviewRow[]) =>
      rows.map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              ...draft,
              data_source: String((row as any)?.data_source || resolveTransactionDataSource(active)),
              last_updated_at: new Date().toISOString(),
            } as TxPreviewRow)
          : row,
      );
    if (isLedgerMode && isSplitEntryView) {
      if (isMergeEntryView) {
        setMergeEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setMergeEntryDirty(true);
      } else if (isFinalFlowView) {
        setFinalFlowRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setFinalFlowDirty(true);
      } else {
        setSplitEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setSplitEntryDirty(true);
      }
    } else {
      setPreviewRows((prev) => updateRows(prev as TxPreviewRow[]));
    }
    setUndo((prev) => ({ ...prev, [rowId]: baseline }));
    clearTxRowInlineState(rowId, true);
  };

  const undoTxCommittedRowEdit = (rowId: string) => {
    if (isLedgerMode && isSplitEntryView && !isSplitEntryRowInActiveGroup(rowId)) return;
    const sourceUndo = isLedgerMode && isSplitEntryView
      ? (isMergeEntryView ? mergeTxRowUndoSnapshots : isFinalFlowView ? finalFlowTxRowUndoSnapshots : splitTxRowUndoSnapshots)
      : txRowUndoSnapshots;
    const snapshot = sourceUndo[rowId];
    if (!snapshot) return;
    if (typeof window !== "undefined" && !window.confirm("Undo this row change?")) return;
    const updateRows = (rows: TxPreviewRow[]) =>
      rows.map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              ...snapshot,
              data_source: String((row as any)?.data_source || resolveTransactionDataSource(active)),
              last_updated_at: new Date().toISOString(),
            } as TxPreviewRow)
          : row,
      );
    if (isLedgerMode && isSplitEntryView) {
      if (isMergeEntryView) {
        setMergeEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setMergeEntryDirty(true);
      } else if (isFinalFlowView) {
        setFinalFlowRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setFinalFlowDirty(true);
      } else {
        setSplitEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setSplitEntryDirty(true);
      }
    } else {
      setPreviewRows((prev) => updateRows(prev as TxPreviewRow[]));
    }
    clearTxRowInlineState(rowId);
  };

  const toggleTxRowDelete = (rowId: string) => {
    if (isLedgerMode && isSplitEntryView && !isSplitEntryRowInActiveGroup(rowId)) return;
    clearTxRowInlineState(rowId);
    if (isLedgerMode && isSplitEntryView) {
      const currentRows = (activeSplitEntryRows || []) as LedgerPreviewRow[];
      const currentRow = currentRows.find((row) => row.__row_id === rowId);
      if (currentRow && Boolean((currentRow as any)?.__split_excluded_saved_locked)) {
        setMessage("Excluded rows are locked after save and cannot be changed.");
        return;
      }
    }
    if (isLedgerMode && isSplitEntryView && !isMergeEntryView && !isFinalFlowView) {
      const sourceRows = (activeSplitEntryRows || []) as LedgerPreviewRow[];
      const targetRow = sourceRows.find((row) => row.__row_id === rowId);
      if (!targetRow) return;
      const targetEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
      const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(targetEdoxId);
      if (firstLevelEdoxId) {
        const groupedRowIds = new Set(
          sourceRows
            .filter((row) => extractSplitEntryFirstLevelEdoxId(splitEntryEdoxIdByRowId.get(String(row.__row_id || "").trim()) || "") === firstLevelEdoxId)
            .map((row) => String(row.__row_id || "").trim())
            .filter(Boolean),
        );
        if (!groupedRowIds.size) return;
        const hasLockedExcludedRows = sourceRows.some((row) => (
          groupedRowIds.has(String(row.__row_id || "").trim())
          && Boolean((row as any)?.__split_excluded_saved_locked)
        ));
        if (hasLockedExcludedRows) {
          setMessage("Excluded rows are locked after save and cannot be changed.");
          return;
        }
        const groupHasActiveRows = sourceRows.some((row) => (
          groupedRowIds.has(String(row.__row_id || "").trim())
          && !Boolean((row as any)?.__row_deleted)
        ));
        const updateGroupedRows = (rows: TxPreviewRow[]) =>
          rows.map((row) => {
            const candidateRowId = String(row.__row_id || "").trim();
            if (!groupedRowIds.has(candidateRowId)) return row;
            const payload = {
              ...row,
              data_source: String((row as any)?.data_source || resolveTransactionDataSource(active)),
              last_updated_at: new Date().toISOString(),
            } as any;
            if (groupHasActiveRows) {
              if (Boolean((row as any)?.__row_deleted)) return row;
              payload.__row_deleted = true;
              payload.__split_excluded_by_action = true;
              return payload as TxPreviewRow;
            }
            if (!Boolean((row as any)?.__split_excluded_by_action)) return row;
            payload.__row_deleted = false;
            delete payload.__split_excluded_by_action;
            return payload as TxPreviewRow;
          });
        setSplitEntryRows((prev) => updateGroupedRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setSplitEntryDirty(true);
        return;
      }
    }
    const updateRows = (rows: TxPreviewRow[]) =>
      rows.map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              data_source: String((row as any)?.data_source || resolveTransactionDataSource(active)),
              last_updated_at: new Date().toISOString(),
              __row_deleted: !row.__row_deleted,
            } as TxPreviewRow)
          : row,
      );
    if (isLedgerMode && isSplitEntryView) {
      if (isMergeEntryView) {
        setMergeEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setMergeEntryDirty(true);
      } else if (isFinalFlowView) {
        setFinalFlowRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setFinalFlowDirty(true);
      } else {
        setSplitEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
        setSplitEntryDirty(true);
      }
    } else {
      setPreviewRows((prev) => updateRows(prev as TxPreviewRow[]));
    }
  };

  const hasSplitChildRowUpdatedData = (row: LedgerPreviewRow): boolean => {
    const ledgerName = String(getLedgerValue(row as Record<string, unknown>, "books_ledger_name") || "").trim();
    const narration = String(getLedgerValue(row as Record<string, unknown>, "narration") || "").trim();
    const debit = Math.abs(toNumber(getLedgerValue(row as Record<string, unknown>, "debit_amount")));
    const credit = Math.abs(toNumber(getLedgerValue(row as Record<string, unknown>, "credit_amount")));
    return Boolean(ledgerName || narration || debit > 0.00001 || credit > 0.00001);
  };

  const findRemovableSplitChildRowId = (parentRowId: string): string => {
    const normalizedParentRowId = String(parentRowId || "").trim();
    if (!normalizedParentRowId) return "";
    const activeChildren = ((activeSplitEntryRows || []) as LedgerPreviewRow[])
      .filter((row) => (
        !Boolean((row as any)?.__row_deleted)
        && String((row as any)?.__split_parent_row_id || "").trim() === normalizedParentRowId
      ))
      .sort((a, b) => Number((b as any)?.__split_child_index || 0) - Number((a as any)?.__split_child_index || 0));
    for (const childRow of activeChildren) {
      const childRowId = String((childRow as any)?.__row_id || "").trim();
      if (!childRowId) continue;
      if (activeLedgerTxRowEditing[childRowId]) continue;
      if (hasSplitChildRowUpdatedData(childRow)) continue;
      return childRowId;
    }
    return "";
  };

  const removeSplitChildRow = (parentRowId: string) => {
    if (!isLedgerMode || !isSplitEntryView || isMergeEntryView || isFinalFlowView) return;
    if (!isSplitEntryRowInActiveGroup(parentRowId)) return;
    const removableRowId = findRemovableSplitChildRowId(parentRowId);
    if (!removableRowId) {
      setMessage("Cannot remove split row. -Row is enabled only for split rows with no updated data.");
      return;
    }
    clearTxRowInlineState(removableRowId);
    const updateRows = (rows: TxPreviewRow[]) =>
      rows.map((row) =>
        row.__row_id === removableRowId
          ? ({
              ...row,
              data_source: String((row as any)?.data_source || resolveTransactionDataSource(active)),
              last_updated_at: new Date().toISOString(),
              __row_deleted: true,
            } as TxPreviewRow)
          : row,
      );
    setSplitEntryRows((prev) => updateRows(prev as TxPreviewRow[]) as LedgerPreviewRow[]);
    setSplitEntryDirty(true);
  };

  const splitLedgerRow = (rowId: string, requestedRowsToCreate?: number) => {
    if (!isLedgerMode || !isSplitEntryView || isFinalFlowView) return;
    if (!isSplitEntryRowInActiveGroup(rowId)) return;
    const sourceRows = (activeSplitEntryRows || []) as LedgerPreviewRow[];
    const sourceIndex = sourceRows.findIndex((row) => row.__row_id === rowId);
    if (sourceIndex < 0) return;
    const sourceRow = sourceRows[sourceIndex];
    if (!sourceRow || sourceRow.__row_deleted) return;
    const splitParentRowId = String((sourceRow as any)?.__split_parent_row_id || "").trim();
    if (splitParentRowId) return;
    const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "";
    const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId);
    if (!firstLevelEdoxId) return;
    if (activeSplitEntryActiveSession && activeSplitEntryActiveSession.first_level_edox_id && activeSplitEntryActiveSession.first_level_edox_id !== firstLevelEdoxId) {
      setMessage(`Finish and save ${activeSplitEntryActiveSession.first_level_edox_id} ${activeSplitEntryLabel.toLowerCase()} group first.`);
      return;
    }

    const existingChildren = sourceRows.filter((row) => String((row as any)?.__split_parent_row_id || "").trim() === rowId);
    const activeChildren = existingChildren.filter((row) => !Boolean((row as any)?.__row_deleted));
    const highestChildIndex = existingChildren.reduce((max, row) => {
      const current = Number((row as any)?.__split_child_index || 0);
      return Number.isFinite(current) && current > max ? current : max;
    }, 0);
    const requested = Number.isFinite(requestedRowsToCreate as number)
      ? Math.floor(Number(requestedRowsToCreate))
      : 1;
    const sanitizedRequested = requested < 1 ? 1 : requested > 50 ? 50 : requested;
    const rowsToCreate = activeChildren.length ? sanitizedRequested : Math.max(2, sanitizedRequested);
    const newRows = createSplitEntryChildRows(sourceRow, highestChildIndex, rowsToCreate);
    if (!newRows.length) return;

    let insertAt = sourceIndex + 1;
    while (insertAt < sourceRows.length && String((sourceRows[insertAt] as any)?.__split_parent_row_id || "").trim() === rowId) {
      insertAt += 1;
    }
    const nextRows = [...sourceRows.slice(0, insertAt), ...newRows, ...sourceRows.slice(insertAt)];

    if (isMergeEntryView) {
      setMergeEntryRows(nextRows);
      setMergeEntryDirty(true);
    } else if (isFinalFlowView) {
      setFinalFlowRows(nextRows);
      setFinalFlowDirty(true);
    } else {
      setSplitEntryRows(nextRows);
      setSplitEntryDirty(true);
    }
    const setActiveSplitEditing = isMergeEntryView ? setMergeTxRowEditing : isFinalFlowView ? setFinalFlowTxRowEditing : setSplitTxRowEditing;
    const setActiveSplitBaselines = isMergeEntryView ? setMergeTxRowBaselines : isFinalFlowView ? setFinalFlowTxRowBaselines : setSplitTxRowBaselines;
    const setActiveSplitDrafts = isMergeEntryView ? setMergeTxRowDrafts : isFinalFlowView ? setFinalFlowTxRowDrafts : setSplitTxRowDrafts;
    setActiveSplitEditing((prev) => {
      const next = { ...prev };
      newRows.forEach((row) => { next[row.__row_id] = true; });
      return next;
    });
    setActiveSplitBaselines((prev) => {
      const next = { ...prev };
      newRows.forEach((row) => { next[row.__row_id] = stripLedgerUiRow(row as Record<string, unknown>); });
      return next;
    });
    setActiveSplitDrafts((prev) => {
      const next = { ...prev };
      newRows.forEach((row) => { next[row.__row_id] = stripLedgerUiRow(row as Record<string, unknown>); });
      return next;
    });
    if (isMergeEntryView) {
      setMergeEntryExpandedParents((prev) => ({ ...prev, [rowId]: true }));
      setMergeEntryActiveSession({
        parent_row_id: rowId,
        first_level_edox_id: firstLevelEdoxId,
      });
    } else if (isFinalFlowView) {
      setFinalFlowExpandedParents((prev) => ({ ...prev, [rowId]: true }));
      setFinalFlowActiveSession({
        parent_row_id: rowId,
        first_level_edox_id: firstLevelEdoxId,
      });
    } else {
      setSplitEntryExpandedParents((prev) => ({ ...prev, [rowId]: true }));
      setSplitEntryActiveSession({
        parent_row_id: rowId,
        first_level_edox_id: firstLevelEdoxId,
      });
    }
  };
  const toggleMergeEntryGroupSelection = (rowId: string) => {
    if (!isLedgerMode || !isMergeEntryView) return;
    const normalizedRowId = String(rowId || "").trim();
    if (!normalizedRowId) return;
    const rowEdoxId = splitEntryEdoxIdByRowId.get(normalizedRowId) || "";
    const firstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(rowEdoxId);
    if (!firstLevelEdoxId) {
      setMessage("EDOX ID is unavailable for this row. Cannot select merge group.");
      return;
    }
    setMergeEntrySelectedFirstLevelEdoxIds((prev) => {
      const current = new Set((prev || []).map((value) => String(value || "").trim()).filter(Boolean));
      if (current.has(firstLevelEdoxId)) current.delete(firstLevelEdoxId);
      else current.add(firstLevelEdoxId);
      return Array.from(current).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true }));
    });
  };
  const buildMergeEntryHistorySnapshot = (
    rows: LedgerPreviewRow[] = mergeEntryRows,
    selectedFirstLevelEdoxIds: string[] = mergeEntrySelectedFirstLevelEdoxIds,
    dirty: boolean = mergeEntryDirty,
  ): MergeEntryHistorySnapshot => ({
    rows: (rows || []).map((row) => ({ ...row } as LedgerPreviewRow)),
    selectedFirstLevelEdoxIds: [...(selectedFirstLevelEdoxIds || [])],
    dirty: Boolean(dirty),
  });
  const applyMergeEntryHistorySnapshot = (snapshot: MergeEntryHistorySnapshot, feedbackMessage: string) => {
    mergeEntryHistoryApplyingRef.current = true;
    setMergeEntryRows((snapshot.rows || []).map((row) => ({ ...row } as LedgerPreviewRow)));
    setMergeEntrySelectedFirstLevelEdoxIds([...(snapshot.selectedFirstLevelEdoxIds || [])]);
    setMergeEntryDirty(Boolean(snapshot.dirty));
    setMergeEntryPopupOpen(false);
    setMergeEntryPopupRightRowIds({});
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
    setMessage(feedbackMessage);
  };
  const pushMergeEntryHistoryUndo = (snapshot: MergeEntryHistorySnapshot) => {
    setMergeEntryHistoryUndo((prev) => [...prev.slice(-24), snapshot]);
    setMergeEntryHistoryRedo([]);
  };
  const undoMergeEntryTableUpdate = () => {
    if (!mergeEntryHistoryUndo.length) {
      setMessage("No merge-table changes to undo.");
      return;
    }
    if (typeof window !== "undefined" && !window.confirm("Undo the latest merge-table change?")) return;
    const previousSnapshot = mergeEntryHistoryUndo[mergeEntryHistoryUndo.length - 1];
    const currentSnapshot = buildMergeEntryHistorySnapshot();
    setMergeEntryHistoryUndo((prev) => prev.slice(0, -1));
    setMergeEntryHistoryRedo((prev) => [...prev.slice(-24), currentSnapshot]);
    applyMergeEntryHistorySnapshot(previousSnapshot, "Merge table changes undone.");
  };
  const redoMergeEntryTableUpdate = () => {
    if (!mergeEntryHistoryRedo.length) {
      setMessage("No merge-table changes to redo.");
      return;
    }
    const nextSnapshot = mergeEntryHistoryRedo[mergeEntryHistoryRedo.length - 1];
    const currentSnapshot = buildMergeEntryHistorySnapshot();
    setMergeEntryHistoryRedo((prev) => prev.slice(0, -1));
    setMergeEntryHistoryUndo((prev) => [...prev.slice(-24), currentSnapshot]);
    applyMergeEntryHistorySnapshot(nextSnapshot, "Merge table changes restored.");
  };
  const undoSingleMergeEntryGroup = (rowId: string) => {
    if (!isLedgerMode || !isMergeEntryView) return;
    const normalizedRowId = String(rowId || "").trim();
    if (!normalizedRowId) return;
    const targetRow = (mergeEntryRows || []).find((row) => String((row as any)?.__row_id || "").trim() === normalizedRowId);
    if (!targetRow || !Boolean((targetRow as any)?.__merged_entry)) {
      setMessage("Only merged rows can be undone at entry level.");
      return;
    }
    const mergeGroupEdoxId = extractMergeEntryFirstLevelEdoxId(String((targetRow as any)?.edox_id || ""));
    if (!mergeGroupEdoxId) {
      setMessage("Merge group EDOX ID was not found for this row.");
      return;
    }
    if (typeof window !== "undefined" && !window.confirm(`Undo merge entry group ${mergeGroupEdoxId}?`)) return;
    const rows = (mergeEntryRows || []) as LedgerPreviewRow[];
    const snapshotBeforeUndoEntry = buildMergeEntryHistorySnapshot(rows, mergeEntrySelectedFirstLevelEdoxIds, true);
    const groupsToRemove = new Set<string>();
    const sourceRowIdsFromRemovedGroup = new Set<string>();
    rows.forEach((row) => {
      if (!Boolean((row as any)?.__merged_entry)) return;
      const rowGroupEdoxId = extractMergeEntryFirstLevelEdoxId(String((row as any)?.edox_id || ""));
      if (!rowGroupEdoxId || rowGroupEdoxId !== mergeGroupEdoxId) return;
      const sourceRowId = String((row as any)?.__merge_source_row_id || "").trim();
      if (sourceRowId) sourceRowIdsFromRemovedGroup.add(sourceRowId);
      const rowIdValue = String((row as any)?.__row_id || "").trim();
      if (rowIdValue) groupsToRemove.add(rowIdValue);
    });
    if (!groupsToRemove.size) return;
    const rowsAfterRemoval = rows.filter((row) => !groupsToRemove.has(String((row as any)?.__row_id || "").trim()));
    const stillLinkedSourceRowIds = new Set<string>();
    rowsAfterRemoval.forEach((row) => {
      if (!Boolean((row as any)?.__merged_entry)) return;
      const sourceRowId = String((row as any)?.__merge_source_row_id || "").trim();
      if (sourceRowId) stillLinkedSourceRowIds.add(sourceRowId);
    });
    const nextRows = rowsAfterRemoval.map((row) => {
      const candidateRowId = String((row as any)?.__row_id || "").trim();
      if (!candidateRowId || !sourceRowIdsFromRemovedGroup.has(candidateRowId) || stillLinkedSourceRowIds.has(candidateRowId)) {
        return row;
      }
      const next = { ...(row as any) } as LedgerPreviewRow;
      delete (next as any).__merged_source_locked;
      return next;
    });
    setMergeEntryHistoryRedo((prev) => [...prev.slice(-24), snapshotBeforeUndoEntry]);
    setMergeEntryRows(nextRows);
    setMergeEntryDirty(true);
    setMessage(`Merge entry ${mergeGroupEdoxId} undone.`);
  };
  const openMergeEntryPopup = () => {
    if (!isLedgerMode || !isMergeEntryView) return;
    if (!mergeEntrySelectedFirstLevelEdoxIds.length) {
      setMessage("Select at least one EDOX first-level group before merge.");
      return;
    }
    let maxSavedFirstLevelSerial = 0;
    (mergeEntryRows || []).forEach((row) => {
      const serial = extractMergeEntryFirstLevelSerialFromEdoxId(String((row as any)?.edox_id || ""));
      if (serial > maxSavedFirstLevelSerial) maxSavedFirstLevelSerial = serial;
    });
    setMergeEntryPopupNextFirstLevelSerial(Math.max(1, maxSavedFirstLevelSerial + 1));
    setMergeEntryPopupRightRowIds({});
    setMergeLeftRowFilters({});
    setMergeRightRowFilters({});
    setMergeLeftTotalsFilters({});
    setMergeRightTotalsFilters({});
    setMergeLeftHiddenRowColumns({});
    setMergeRightHiddenRowColumns({});
    setMergeLeftHiddenTotalsColumns({});
    setMergeRightHiddenTotalsColumns({});
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
    setMergeEntryPopupOpen(true);
  };
  const closeMergeEntryPopup = () => {
    setMergeEntryPopupOpen(false);
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
    let maxSavedFirstLevelSerial = 0;
    (mergeEntryRows || []).forEach((row) => {
      const serial = extractMergeEntryFirstLevelSerialFromEdoxId(String((row as any)?.edox_id || ""));
      if (serial > maxSavedFirstLevelSerial) maxSavedFirstLevelSerial = serial;
    });
    setMergeEntryPopupNextFirstLevelSerial(Math.max(1, maxSavedFirstLevelSerial + 1));
  };
  const moveMergeEntryPopupRowRight = (rowId: string) => {
    const normalizedRowId = String(rowId || "").trim();
    if (!normalizedRowId) return;
    setMergeEntryPopupRightRowIds((prev) => ({ ...prev, [normalizedRowId]: true }));
  };
  const moveMergeEntryPopupRowLeft = (rowId: string) => {
    const normalizedRowId = String(rowId || "").trim();
    if (!normalizedRowId) return;
    setMergeEntryPopupRightRowIds((prev) => {
      const next = { ...(prev || {}) };
      delete next[normalizedRowId];
      return next;
    });
  };
  const moveAllMergeEntryPopupRowsRight = () => {
    const sourceRows = filteredMergeEntryPopupLeftRows as LedgerPreviewRow[];
    const sourceRowIds = sourceRows
      .map((row) => String((row as any)?.__row_id || "").trim())
      .filter(Boolean);
    if (!sourceRowIds.length) return;
    setMergeEntryPopupRightRowIds((prev) => {
      const next = { ...(prev || {}) };
      sourceRowIds.forEach((rowId) => {
        next[rowId] = true;
      });
      return next;
    });
  };
  const moveAllMergeEntryPopupRowsLeft = () => {
    const sourceRows = filteredMergeEntryPopupRightRows as LedgerPreviewRow[];
    const sourceRowIds = sourceRows
      .map((row) => String((row as any)?.__row_id || "").trim())
      .filter(Boolean);
    if (!sourceRowIds.length) return;
    setMergeEntryPopupRightRowIds((prev) => {
      const next = { ...(prev || {}) };
      sourceRowIds.forEach((rowId) => {
        delete next[rowId];
      });
      return next;
    });
  };
  const mergeRightSectionRowsInPopup = () => {
    if (!mergeEntryPopupCanMergeRightRows) {
      setMessage("All selected EDOX groups must have zero difference in both left and right sections before merging.");
      return;
    }
    if (!mergeEntryPopupRightRows.length) {
      setMessage("Move rows to the right section first.");
      return;
    }
    const timestamp = Date.now();
    const sourceRowIds = mergeEntryPopupRightRows
      .map((row) => String((row as any)?.__row_id || "").trim())
      .filter(Boolean);
    const mergedRows = mergeEntryPopupRightRows.map((row, index) => {
      const sourceRowId = String((row as any)?.__row_id || "").trim();
      const mappedEdoxId = mergeEntryPopupRightMappedEdoxByRowId.get(sourceRowId) || `${mergeEntryPopupCurrentFirstLevelEdoxId}.${index + 1}`;
      const sourceRecordKey = String((row as any)?.record_key || "").trim();
      const sourceEdoxId = String(splitEntryEdoxIdByRowId.get(sourceRowId) || "").trim();
      const mergedRecordKeySeed = `${mappedEdoxId}|${sourceRowId}|${sourceRecordKey}|${sourceEdoxId}|${index + 1}`;
      const mergedRecordKeyHash = splitEntryRecordKeyHash(mergedRecordKeySeed);
      const mergedRecordKeyToken = splitEntryRecordKeyToken(mappedEdoxId || sourceRecordKey || `${index + 1}`);
      const mergedRecordKey = `MERGE-${mergedRecordKeyHash}-${mergedRecordKeyToken || (index + 1)}`.slice(0, 128);
      const sourceSplitParentRowId = String((row as any)?.__split_parent_row_id || "").trim();
      const sourceSplitChildIndex = Number((row as any)?.split_child_index || (row as any)?.__split_child_index || 0);
      const sourceSplitRole = String((row as any)?.split_row_role || "").trim().toLowerCase();
      const sourceMergeSplitMarker = Boolean((row as any)?.__split_merge_marker);
      const sourceIsSplit = Boolean(
        sourceMergeSplitMarker
        || sourceSplitParentRowId
        || sourceSplitRole === "child"
        || sourceSplitRole === "parent_with_splits"
        || (Number.isFinite(sourceSplitChildIndex) && sourceSplitChildIndex > 0),
      );
      const base = normalizeLedgerRowShape(stripLedgerUiRow(row as Record<string, unknown>));
      // Merged rows should not retain split-parent linkage metadata, otherwise
      // reload can incorrectly treat source rows as collapsible split parents.
      delete (base as any).split_parent_edox_id;
      delete (base as any).split_child_index;
      delete (base as any).split_parent_record_key;
      delete (base as any).split_first_level_edox_id;
      delete (base as any).split_row_role;
      return {
        ...base,
        __row_id: `merge-created-${timestamp}-${index + 1}`,
        __row_deleted: false,
        record_key: mergedRecordKey,
        edox_id: mappedEdoxId,
        split_source_edox_id: splitEntryEdoxIdByRowId.get(sourceRowId) || "",
        merge_source_record_key: sourceRecordKey,
        __merged_entry: true,
        __merge_source_row_id: sourceRowId,
        __merge_source_is_split: sourceIsSplit,
      } as LedgerPreviewRow;
    });
    setMergeEntryPopupMergedRows((prev) => [...(prev || []), ...mergedRows]);
    setMergeEntryPopupMergedSourceRowIds((prev) => Array.from(new Set([...(prev || []), ...sourceRowIds])));
    setMergeEntryPopupRightRowIds((prev) => {
      const next = { ...(prev || {}) };
      sourceRowIds.forEach((rowId) => {
        delete next[rowId];
      });
      return next;
    });
    setMergeEntryPopupNextFirstLevelSerial((prev) => prev + 1);
    const preparedCount = (mergeEntryPopupMergedRows || []).length + mergedRows.length;
    setMessage(`Prepared ${mergedRows.length} merged row(s). Total prepared: ${preparedCount}. Click Save Merged Entries to apply in Merge Entry table.`);
  };
  const saveMergedRowsToMergeEntryTable = () => {
    if (!mergeEntryPopupMergedRows.length) {
      setMessage("No merged rows to save.");
      return;
    }
    const sourceRowIds = new Set(
      (mergeEntryPopupMergedSourceRowIds || [])
        .map((value) => String(value || "").trim())
        .filter(Boolean),
    );
    pushMergeEntryHistoryUndo(buildMergeEntryHistorySnapshot());
    setMergeEntryRows((prev) => {
      const sourceLockedRows = (prev || []).map((row) => {
        const rowId = String((row as any)?.__row_id || "").trim();
        if (!rowId || !sourceRowIds.has(rowId)) return row;
        return {
          ...row,
          __merged_source_locked: true,
        } as LedgerPreviewRow;
      });
      return [...sourceLockedRows, ...(mergeEntryPopupMergedRows as LedgerPreviewRow[])];
    });
    setMergeEntryDirty(true);
    setMergeEntryPopupOpen(false);
    setMergeEntryPopupRightRowIds({});
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
    setMergeEntrySelectedFirstLevelEdoxIds([]);
    setMessage("Merged entries saved to Merge Entry table.");
  };
  const toggleMergePopupHiddenColumn = (
    key: string,
    setHiddenColumns: (updater: (prev: Record<string, boolean>) => Record<string, boolean>) => void,
  ) => {
    setHiddenColumns((prev) => ({ ...prev, [key]: !Boolean(prev[key]) }));
  };
  const renderMergeEntryPopupRowsTable = (
    rows: LedgerPreviewRow[],
    direction: "to_right" | "to_left",
    table: "merge_left_rows" | "merge_right_rows",
    hiddenColumns: Record<string, boolean>,
  ) => {
    const actionFirst = direction === "to_left";
    const visibleColumns = mergePopupRowColumnKeys.filter((key) => !hiddenColumns[key]);
    return (
      <div className="max-h-[34vh] overflow-auto rounded-lg border border-slate-200 lg:max-h-[38vh]">
        <table className="min-w-full text-xs tds-nonsticky-table">
          <thead className="bg-slate-100">
            <tr>
              {actionFirst ? <th className="px-2 py-2 text-left">Action</th> : null}
              {visibleColumns.map((column) => (
                <th key={`merge-popup-head-${direction}-${column}`} className="px-2 py-2 text-left">
                  <button
                    type="button"
                    className={`flex items-center gap-1 ${isColumnFiltered(table, column) || sortDirForColumn(table, column) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openFilterPopup(table, column, event.currentTarget);
                    }}
                  >
                    <span>{mergePopupRowColumnLabelByKey.get(column) || column}</span>
                    <FilterHeaderIcon active={isColumnFiltered(table, column)} sortDir={sortDirForColumn(table, column)} />
                  </button>
                </th>
              ))}
              {!actionFirst ? <th className="px-2 py-2 text-left">Action</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const rowId = String((row as any)?.__row_id || `merge-popup-${direction}-${index}`);
              const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "-";
              const mappedRightEdoxId = mergeEntryPopupRightMappedEdoxByRowId.get(rowId) || "";
              const rowSplitMergeStatus = splitMergeStatusByRowId.get(rowId) || "Original";
              const actionNode = direction === "to_right" ? (
                <button
                  type="button"
                  onClick={() => moveMergeEntryPopupRowRight(rowId)}
                  className="rounded border border-cyan-300 bg-cyan-50 px-2 py-1 text-[11px] font-semibold text-cyan-700"
                >
                  -&gt;
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => moveMergeEntryPopupRowLeft(rowId)}
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                >
                  &lt;-
                </button>
              );
              return (
                <tr
                  key={`${direction}-${rowId}`}
                  className={`${String((row as any)?.status || "") === "invalid" ? "bg-rose-50" : "bg-white"}`}
                >
                  {actionFirst ? <td className="border-t border-slate-100 px-2 py-1">{actionNode}</td> : null}
                  {visibleColumns.map((column) => {
                    if (column === LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY) {
                      return (
                        <td key={`${direction}-${rowId}-${column}`} className="border-t border-slate-100 px-2 py-1">
                          <span
                            className={`inline-flex rounded border px-2 py-1 text-[11px] font-semibold ${
                              rowSplitMergeStatus === "Split & Merged"
                                ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                                : rowSplitMergeStatus === "Merged"
                                  ? "border-teal-300 bg-teal-100 text-teal-800"
                                  : rowSplitMergeStatus === "Selected for Merge"
                                    ? "border-violet-300 bg-violet-100 text-violet-800"
                                    : rowSplitMergeStatus === "Splitted"
                                      ? "border-amber-300 bg-amber-100 text-amber-800"
                                      : "border-slate-300 bg-slate-100 text-slate-700"
                            }`}
                          >
                            {rowSplitMergeStatus}
                          </span>
                        </td>
                      );
                    }
                    if (splitMergeFilterablePostActionColumnKeySet.has(column)) {
                      const textValue = resolveSplitMergePostActionDisplayValue(row as Record<string, unknown>, column);
                      if (column === "transaction_map") {
                        return (
                          <td key={`${direction}-${rowId}-${column}`} className="border-t border-slate-100 px-2 py-1">
                            <span className="inline-flex rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                              {textValue || "-"}
                            </span>
                          </td>
                        );
                      }
                      if (column === "transaction_effect") {
                        return (
                          <td key={`${direction}-${rowId}-${column}`} className="border-t border-slate-100 px-2 py-1">
                            <span className="inline-flex rounded-full border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                              {textValue || DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL}
                            </span>
                          </td>
                        );
                      }
                      return (
                        <td key={`${direction}-${rowId}-${column}`} className="border-t border-slate-100 px-2 py-1">
                          {textValue || "-"}
                        </td>
                      );
                    }
                    const rawValue = column === "edox_id"
                      ? (table === "merge_right_rows" ? (mappedRightEdoxId || rowEdoxId) : rowEdoxId)
                      : getLedgerValue(row as Record<string, unknown>, column as LedgerPreviewColumnKey);
                    return (
                      <td key={`${direction}-${rowId}-${column}`} className="border-t border-slate-100 px-2 py-1">
                        {column === "edox_id" ? (
                          <span className="inline-flex rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700">
                            {String(rawValue || "-")}
                          </span>
                        ) : (
                          formatCellValue(column, rawValue)
                        )}
                      </td>
                    );
                  })}
                  {!actionFirst ? <td className="border-t border-slate-100 px-2 py-1">{actionNode}</td> : null}
                </tr>
              );
            })}
            {!rows.length ? (
              <tr>
                <td colSpan={visibleColumns.length + 1} className="px-2 py-4 text-center text-slate-500">
                  No rows available.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    );
  };
  const renderMergeEntryPopupTotalsTable = (
    rows: MergeEntryGroupTotalsRow[],
    table: "merge_left_totals" | "merge_right_totals",
    hiddenColumns: Record<string, boolean>,
  ) => {
    const visibleColumns = mergePopupTotalsColumnKeys.filter((key) => !hiddenColumns[key]);
    if (!visibleColumns.length) {
      return (
        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-500">
          All totals columns are hidden.
        </div>
      );
    }
    return (
      <div className="overflow-auto rounded-lg border border-slate-200 bg-white">
        <table className="min-w-full text-xs tds-nonsticky-table">
          <thead className="bg-slate-100">
            <tr>
              {visibleColumns.map((column) => (
                <th
                  key={`merge-popup-total-${table}-${column}`}
                  className={`px-2 py-2 ${column === "edox_id" ? "text-left" : "text-right"}`}
                >
                  <button
                    type="button"
                    className={`flex items-center gap-1 ${column === "edox_id" ? "" : "ml-auto justify-end"} ${isColumnFiltered(table, column) || sortDirForColumn(table, column) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      openFilterPopup(table, column, event.currentTarget);
                    }}
                  >
                    <span>{mergePopupTotalsColumnLabelByKey[column]}</span>
                    <FilterHeaderIcon active={isColumnFiltered(table, column)} sortDir={sortDirForColumn(table, column)} />
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`merge-total-${table}-${row.edox_id}`} className="border-t border-slate-100">
                {visibleColumns.map((column) => (
                  <td
                    key={`merge-total-${table}-${row.edox_id}-${column}`}
                    className={`px-2 py-1 ${column === "edox_id" ? "text-left font-semibold text-slate-800" : "text-right text-slate-700"} ${
                      column === "difference" && Math.abs(row.difference) >= 0.00001 ? "text-rose-700" : ""
                    }`}
                  >
                    {column === "edox_id"
                      ? row.edox_id
                      : formatInr(Number((row as any)?.[column] || 0))}
                  </td>
                ))}
              </tr>
            ))}
            {!rows.length ? (
              <tr>
                <td colSpan={visibleColumns.length} className="px-2 py-3 text-center text-slate-500">
                  No totals available.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    );
  };

  const clearCoaRowInlineState = (rowId: string, keepUndo = false) => {
    setCoaRowEditing((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setCoaRowDrafts((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setCoaRowBaselines((prev) => {
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    if (!keepUndo) {
      setCoaRowUndoSnapshots((prev) => {
        const next = { ...prev };
        delete next[rowId];
        return next;
      });
    }
  };

  const startCoaRowEdit = (rowId: string) => {
    const source = (previewRows as ChartOfAccountsPreviewRow[]).find((row) => row.__row_id === rowId);
    if (!source) return;
    const baseline = stripCoaUiRow(source);
    setCoaRowEditing((prev) => ({ ...prev, [rowId]: true }));
    setCoaRowBaselines((prev) => ({ ...prev, [rowId]: baseline }));
    setCoaRowDrafts((prev) => ({ ...prev, [rowId]: { ...baseline } }));
  };

  const updateCoaRowDraft = (rowId: string, key: string, value: string) => {
    if (!coaInlineEditableKeys.has(key)) return;
    const normalized = value.toUpperCase();
    setCoaRowDrafts((prev) => {
      const base = prev[rowId] || {};
      return {
        ...prev,
        [rowId]: {
          ...base,
          [key]: normalized,
        },
      };
    });
  };

  const cancelCoaRowEdit = (rowId: string) => {
    clearCoaRowInlineState(rowId, true);
  };

  const commitCoaRowEdit = (rowId: string) => {
    const source = (previewRows as ChartOfAccountsPreviewRow[]).find((row) => row.__row_id === rowId);
    const baseline = coaRowBaselines[rowId] || (source ? stripCoaUiRow(source) : {});
    const draft = normalizeChartOfAccountsRowShape({
      ...(source || {}),
      ...(coaRowDrafts[rowId] || baseline),
    });
    if (!hasCoaEditableChanges(baseline, draft)) {
      clearCoaRowInlineState(rowId, true);
      return;
    }
    setPreviewRows((prev) =>
      (prev as ChartOfAccountsPreviewRow[]).map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              pan: String(draft.pan || "").trim().toUpperCase(),
              gstin: String(draft.gstin || "").trim().toUpperCase(),
              tan: String(draft.tan || "").trim().toUpperCase(),
            } as ChartOfAccountsPreviewRow)
          : row,
      ),
    );
    setCoaRowUndoSnapshots((prev) => ({ ...prev, [rowId]: baseline }));
    clearCoaRowInlineState(rowId, true);
  };

  const undoCoaCommittedRowEdit = (rowId: string) => {
    const snapshot = coaRowUndoSnapshots[rowId];
    if (!snapshot) return;
    setPreviewRows((prev) =>
      (prev as ChartOfAccountsPreviewRow[]).map((row) =>
        row.__row_id === rowId
          ? ({
              ...row,
              pan: String(snapshot.pan || "").trim().toUpperCase(),
              gstin: String(snapshot.gstin || "").trim().toUpperCase(),
              tan: String(snapshot.tan || "").trim().toUpperCase(),
            } as ChartOfAccountsPreviewRow)
          : row,
      ),
    );
    clearCoaRowInlineState(rowId);
  };

  const confirmTransactionSaveSelected = async () => {
    const modeLabel = isLedgerMode ? "ledger" : transactionIngestionType === "tds_working" ? "TDS Working" : "transaction";
    const preserveLedgerTransactionsViewAfterSave = Boolean(isLedgerMode && ledgerViewTab === "transactions");
    if (txSummarySubmitting) return;
    if (txSummaryServerMode) {
      if (!window.confirm(`Confirm save for all validated ${modeLabel} row(s)?`)) return;
      startSaveProgressPopup(`Saving full validated ${modeLabel} dataset...`);
      updateSaveProgressPopup(18, "Preparing validated rows...");
      let saveSucceeded = false;
      try {
        setTxSummarySubmitting(true);
        setTxSummaryFailures({});
        if (isLedgerMode && hasUnsavedLedgerVoucherMappingChanges) {
          updateSaveProgressPopup(35, "Saving voucher mapping changes...");
          const mappingResponse = await saveLedgerVoucherMappings(ledgerVoucherMappingRows, { silent: true });
          if (!mappingResponse) {
            setMessage("Failed to save Voucher Mapping changes. Please try saving Voucher Mapping again.");
            return;
          }
        }
        updateSaveProgressPopup(62, "Saving all validated rows to server...");
        const response = await saveRows(txDuplicateSaveMode, [], { useServerValidatedRows: true });
        if (!response) return;
        const inserted = Number(response?.inserted || 0);
        const skipped = Number(response?.skipped || 0);
        const saveTimingSuffix = formatTimingSuffix(response, "save");
        updateSaveProgressPopup(90, preserveLedgerTransactionsViewAfterSave ? "Finalizing transaction save..." : "Refreshing saved preview...");
        setTxSummaryOpen(false);
        setTxSummarySelection({});
        setTxSummarySourceRows([]);
        setTxSummaryItems([]);
        setTxSummaryServerMode(false);
        setTxSummaryServerJobId("");
        setTxSummaryServerTotal(0);
        if (preserveLedgerTransactionsViewAfterSave) {
          setMessage(`Saved full validated dataset. Inserted ${inserted}, skipped ${skipped}.${saveTimingSuffix} Transaction view kept as-is (no reverse sync).`);
        } else {
          const skipLedgerReload = Boolean(isLedgerMode && shouldSkipLedgerAutoReloadAfterSave(response));
          if (skipLedgerReload) {
            const processedRows = resolveRowsProcessedForSave(response);
            setMessage(
              `Saved full validated dataset. Inserted ${inserted}, skipped ${skipped}.${saveTimingSuffix} ` +
              `Auto preview reload skipped for performance (${processedRows} rows). Use Load Saved Ledger when needed.`,
            );
          } else {
            const refreshed = isLedgerMode
              ? await loadSavedLedger({ silent: true, force: true })
              : await loadSavedTransactions({ silent: true });
            const refreshedRows = Number(refreshed?.count || 0);
            const reloadTimingSuffix = formatTimingSuffix(refreshed, "reload");
            setMessage(`Saved full validated dataset. Inserted ${inserted}, skipped ${skipped}.${saveTimingSuffix} Preview refreshed from latest saved data${refreshed ? ` (rows: ${refreshedRows})` : ""}${reloadTimingSuffix}.`);
          }
        }
        saveSucceeded = true;
      } catch (error: any) {
        setMessage(error?.response?.data?.detail || error?.message || "Save failed.");
      } finally {
        setTxSummarySubmitting(false);
        if (saveSucceeded) {
          completeSaveProgressPopup();
        } else {
          resetSaveProgressPopup();
        }
      }
      return;
    }

    const selected = txSummaryItems.filter((item) => txSummarySelection[item.local_id] && item.saveable);
    if (!selected.length) {
      setMessage("Select at least one saveable row in save summary.");
      return;
    }
    if (!window.confirm(`Confirm save for ${selected.length} selected valid ${modeLabel} row(s)?`)) return;

    const selectedKeys = new Set(selected.map((item) => item.local_id));
    const recordKeysToDelete = new Set<string>();
    const rowsToSave: Record<string, unknown>[] = [];
    txSummaryItems.forEach((item, index) => {
      if (!selectedKeys.has(item.local_id)) return;
      if (item.category === "deleted") {
        const key = String(item.record_key || "").trim();
        if (key) recordKeysToDelete.add(key);
        return;
      }
      const source = txSummarySourceRows[index] || (item.new_data as Record<string, unknown>) || {};
      if (source && Object.keys(source || {}).length) rowsToSave.push(source);
    });
    const hasDuplicateSelection = selected.some((item) => item.category === "modified" || item.category === "split" || item.category === "duplicate");
    const mode: "prompt" | "overwrite" | "append" = hasDuplicateSelection ? txDuplicateSaveMode : "prompt";
    startSaveProgressPopup(`Saving ${selected.length} selected ${modeLabel} row(s)...`);
    updateSaveProgressPopup(18, "Preparing selected rows...");
    let saveSucceeded = false;

    try {
      setTxSummarySubmitting(true);
      setTxSummaryFailures({});
      if (isLedgerMode && hasUnsavedLedgerVoucherMappingChanges) {
        updateSaveProgressPopup(35, "Saving voucher mapping changes...");
        const mappingResponse = await saveLedgerVoucherMappings(ledgerVoucherMappingRows, { silent: true });
        if (!mappingResponse) {
          setMessage("Failed to save Voucher Mapping changes. Please try saving Voucher Mapping again.");
          return;
        }
      }
      let inserted = 0;
      let skipped = 0;
      let deleted = 0;
      let lastSaveResponse: any = null;
      if (rowsToSave.length) {
        const rowsForCommit = (isLedgerMode && isSplitEntryView)
          ? addSplitEntryPersistenceMetadata(applySplitEntryDerivedDefaultsForSave(rowsToSave as LedgerPreviewRow[]))
          : rowsToSave;
        updateSaveProgressPopup(58, "Saving selected rows to server...");
        const response = await saveRows(mode, rowsForCommit, { useServerValidatedRows: false });
        if (!response) return;
        lastSaveResponse = response;
        inserted = Number(response?.inserted || 0);
        skipped = Number(response?.skipped || 0);
        const saveTimingSuffix = formatTimingSuffix(response, "save");
        if (saveTimingSuffix) {
          setMessage(`Save completed${saveTimingSuffix}. Refreshing preview...`);
        }
      }
      if (recordKeysToDelete.size) {
        updateSaveProgressPopup(76, "Applying selected deletions...");
        const deleteResponse = await tdsApi.deleteSavedTransactions(
          saveSummaryIngestionType,
          Array.from(recordKeysToDelete),
          { company_id: getSelectedEntityContext() || entityId || undefined },
        );
        deleted = Number(deleteResponse?.deleted || 0);
      }
      if (rowsToSave.length || recordKeysToDelete.size) {
        const preserveSplitViewAfterSave = Boolean(isLedgerMode && isSplitEntryView);
        updateSaveProgressPopup(
          90,
          preserveSplitViewAfterSave
            ? `Finalizing ${activeSplitEntryLabel.toLowerCase()} save...`
            : preserveLedgerTransactionsViewAfterSave
              ? "Finalizing transaction save..."
              : "Refreshing saved preview...",
        );
        setTxSummaryOpen(false);
        setTxSummarySelection({});
        setTxSummarySourceRows([]);
        setTxSummaryItems([]);
        if (preserveSplitViewAfterSave) {
          if (isMergeEntryView) {
            setMergeEntryDirty(true);
            setMessage(`Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}. Merge Entry view is kept as-is, including source rows (Selected for Merge) and merged rows.`);
          } else if (isFinalFlowView) {
            setFinalFlowDirty(true);
            setMessage(`Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}. Final Flow view is kept as-is and remains independent from Merge Entry and Split Entry.`);
          } else {
            setSplitEntryRows((prev) => (prev || []).map((row) => {
              if (!Boolean((row as any)?.__row_deleted) || !Boolean((row as any)?.__split_excluded_by_action)) {
                return row;
              }
              return {
                ...(row as any),
                __split_excluded_saved_locked: true,
              } as LedgerPreviewRow;
            }));
            setSplitEntryDirty(true);
            setMessage(`Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}. Excluded split rows are now locked in Split Entry view.`);
          }
        } else if (preserveLedgerTransactionsViewAfterSave) {
          setMessage(`Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}. Transaction view kept as-is (no reverse sync).`);
        } else {
          const skipLedgerReload = Boolean(
            isLedgerMode
            && lastSaveResponse
            && shouldSkipLedgerAutoReloadAfterSave(lastSaveResponse),
          );
          if (skipLedgerReload) {
            const processedRows = resolveRowsProcessedForSave(lastSaveResponse);
            setMessage(
              `Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}. ` +
              `Auto preview reload skipped for performance (${processedRows} rows). Use Load Saved Ledger when needed.`,
            );
          } else {
            const refreshed = isLedgerMode
              ? await loadSavedLedger({ silent: true, force: true })
              : await loadSavedTransactions({ silent: true });
            const refreshedRows = Number(refreshed?.count || 0);
            const reloadTimingSuffix = formatTimingSuffix(refreshed, "reload");
            setMessage(`Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}. Preview refreshed from latest saved data${refreshed ? ` (rows: ${refreshedRows})` : ""}${reloadTimingSuffix}.`);
          }
        }
      } else {
        setMessage(`Saved. Inserted ${inserted}, skipped ${skipped}, deleted ${deleted}.`);
      }
      saveSucceeded = true;
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || error?.message || "Save failed.");
    } finally {
      setTxSummarySubmitting(false);
      if (saveSucceeded) {
        completeSaveProgressPopup();
      } else {
        resetSaveProgressPopup();
      }
    }
  };

  const loadSavedTransactions = async (options?: { silent?: boolean }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to load saved data.");
      return null;
    }
    setTxRefreshingSaved(true);
    try {
      const modeLabel = transactionIngestionType === "tds_working" ? "TDS Working" : "transaction";
      const data = await tdsApi.loadSavedTransactions(transactionIngestionType, {
        fy: txFy || undefined,
        basis: txBasis,
        company_id: scopedEntityId,
      });
      const loadedRows = withTxUiRows(data?.rows || []);
      setTxFyOptions(FIXED_DROPDOWN_FY_OPTIONS);
      setPreviewRows(loadedRows);
      if (loadedRows.length) {
        const invalidRows = loadedRows.filter((row: any) => String(row?.status || "").trim().toLowerCase() === "invalid").length;
        const totalRows = loadedRows.length;
        const validRows = totalRows - invalidRows;
        const syntheticUploadId = `saved-${transactionIngestionType}-${Date.now()}`;
        setValidation({
          upload_id: syntheticUploadId,
          total_rows: totalRows,
          valid_rows: validRows,
          invalid_rows: invalidRows,
          error_count: invalidRows,
          preview_rows: [],
          errors: [],
        });
      } else {
        setValidation(null);
      }
      setTxRowEditing({});
      setTxRowDrafts({});
      setTxRowBaselines({});
      setTxRowUndoSnapshots({});
      setTxLoadedKeys((data?.rows || []).map((x: any) => String(x?.record_key || x?.voucher_no || "")).filter(Boolean));
      setLedgerLoadedKeys([]);
      if (!options?.silent) {
        if (data?.found) {
          setMessage(`Loaded saved ${modeLabel} data (FY/Tax Year=${txFy || "ALL"}, basis=${txBasis}). Rows: ${data?.count || 0}.`);
        } else {
          setMessage(txFy ? "Data not found for selected FY/Tax Year and basis." : `No saved ${modeLabel} data found.`);
        }
      }
      return { found: Boolean(data?.found), count: Number(data?.count || loadedRows.length) };
    } catch (error: any) {
      if (!options?.silent) {
        setMessage(error?.response?.data?.detail || "Failed to load saved data.");
      }
      return null;
    } finally {
      setTxRefreshingSaved(false);
    }
  };

  const loadSavedLedger = async (options?: { silent?: boolean; force?: boolean }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to load saved ledger data.");
      return null;
    }
    const requestKey = `${scopedEntityId}|${ledgerFy || "ALL"}`;
    const allowAutoloadCache = Boolean(options?.silent) && !options?.force;

    const applyLedgerLoadResult = (result: LedgerSavedLoadResult) => {
      const loadedRows = result.loadedRows;
      setPreviewRows(loadedRows);
      setSplitEntryDirty(false);
      setMergeEntryRows([]);
      setMergeEntryDirty(false);
      setFinalFlowRows([]);
      setFinalFlowDirty(false);
      setMergeEntrySelectedFirstLevelEdoxIds([]);
      if (loadedRows.length) {
        const invalidRows = loadedRows.filter((row: any) => String(row?.status || "").trim().toLowerCase() === "invalid").length;
        const totalRows = loadedRows.length;
        const validRows = totalRows - invalidRows;
        setValidation({
          upload_id: `saved-ledger-${Date.now()}`,
          total_rows: totalRows,
          valid_rows: validRows,
          invalid_rows: invalidRows,
          error_count: invalidRows,
          preview_rows: [],
          errors: [],
        });
      } else {
        setValidation(null);
      }
      setTxRowEditing({});
      setTxRowDrafts({});
      setTxRowBaselines({});
      setTxRowUndoSnapshots({});
      setLedgerTransactionSourceOverrides({});
      setSplitTxRowEditing({});
      setSplitTxRowDrafts({});
      setSplitTxRowBaselines({});
      setSplitTxRowUndoSnapshots({});
      setMergeTxRowEditing({});
      setMergeTxRowDrafts({});
      setMergeTxRowBaselines({});
      setMergeTxRowUndoSnapshots({});
      setSplitEntryActiveSession(null);
      setSplitEntryExpandedParents({});
      setMergeEntryActiveSession(null);
      setMergeEntryExpandedParents({});
      setTxLoadedKeys([]);
      setLedgerLoadedKeys(result.loadedKeys);
    };

    if (allowAutoloadCache) {
      const cached = ledgerSavedAutoloadCacheRef.current;
      if (cached && cached.key === requestKey && (Date.now() - cached.cachedAt) <= SAVED_LEDGER_AUTOLOAD_CACHE_TTL_MS) {
        applyLedgerLoadResult(cached.result);
        return { found: cached.result.found, count: cached.result.count, timings_ms: cached.result.timings_ms };
      }
    }

    const inFlightRequest = !options?.force ? ledgerSavedInFlightRef.current.get(requestKey) : null;
    if (inFlightRequest) {
      setLedgerRefreshingSaved(true);
      try {
        const sharedResult = await inFlightRequest;
        if (!sharedResult) return null;
        applyLedgerLoadResult(sharedResult);
        const loadTimingSuffix = formatTimingSuffix(sharedResult, "load");
        if (!options?.silent) {
          if (sharedResult.found) {
            setMessage(`Loaded saved ledger data (FY/Tax Year=${ledgerFy || "ALL"}). Rows: ${sharedResult.count || 0}.${loadTimingSuffix}`);
          } else {
            setMessage(`${ledgerFy ? "Data not found for selected FY/Tax Year." : "No saved ledger data found."}${loadTimingSuffix}`);
          }
        }
        return { found: sharedResult.found, count: sharedResult.count, timings_ms: sharedResult.timings_ms };
      } catch (error: any) {
        if (!options?.silent) {
          setMessage(error?.response?.data?.detail || "Failed to load saved ledger data.");
        }
        return null;
      } finally {
        setLedgerRefreshingSaved(false);
      }
    }

    setLedgerRefreshingSaved(true);
    const requestPromise: Promise<LedgerSavedLoadResult | null> = (async () => {
      const data = await tdsApi.loadSavedTransactions("ledger", {
        fy: ledgerFy || undefined,
        company_id: scopedEntityId || undefined,
      });
      const loadedRows = withLedgerUiRows(data?.rows || [], uploadBranchFallback);
      const loadedKeys = (data?.rows || [])
        .map((x: any) => String(x?.record_key || x?.voucher_no || x?.ref_no || "").trim())
        .filter(Boolean);
      return {
        loadedRows,
        loadedKeys,
        found: Boolean(data?.found),
        count: Number(data?.count || loadedRows.length),
        timings_ms: (data as any)?.timings_ms || undefined,
      };
    })();
    ledgerSavedInFlightRef.current.set(requestKey, requestPromise);

    try {
      const result = await requestPromise;
      if (!result) return null;
      applyLedgerLoadResult(result);
      if (allowAutoloadCache) {
        ledgerSavedAutoloadCacheRef.current = {
          key: requestKey,
          cachedAt: Date.now(),
          result,
        };
      } else {
        ledgerSavedAutoloadCacheRef.current = null;
      }
      const loadTimingSuffix = formatTimingSuffix(result, "load");
      if (!options?.silent) {
        if (result.found) {
          setMessage(`Loaded saved ledger data (FY/Tax Year=${ledgerFy || "ALL"}). Rows: ${result.count || 0}.${loadTimingSuffix}`);
        } else {
          setMessage(`${ledgerFy ? "Data not found for selected FY/Tax Year." : "No saved ledger data found."}${loadTimingSuffix}`);
        }
      }
      return { found: result.found, count: result.count, timings_ms: result.timings_ms };
    } catch (error: any) {
      if (!options?.silent) {
        setMessage(error?.response?.data?.detail || "Failed to load saved ledger data.");
      }
      return null;
    } finally {
      ledgerSavedInFlightRef.current.delete(requestKey);
      setLedgerRefreshingSaved(false);
    }
  };

  const markAllLedgerPreviewRowsDeleted = async () => {
    if (!isLedgerMode) return;
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first.");
      return;
    }
    const sourceRows = (isSplitEntryView ? activeSplitEntryRows : (previewRows || [])) as LedgerPreviewRow[];
    const activeRows = sourceRows.filter((row: any) => !row?.__row_deleted);
    const activeSavedRecordKeys = new Set(
      activeRows
        .map((row: any) => String(row?.record_key || "").trim())
        .filter(Boolean),
    );
    const unsavedCount = Math.max(0, activeRows.length - activeSavedRecordKeys.size);

    const fyScope = normalizeFinancialYearLabel(ledgerFy);
    const scopeLabel = fyScope ? `FY ${fyScope}` : "ALL FY";
    let savedScopeRecordKeys: string[] = [];
    try {
      savedScopeRecordKeys = await loadSavedLedgerRecordKeysForScope({
        fy: fyScope || undefined,
        companyId: scopedEntityId,
      });
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Failed to load saved ledger rows for deletion.");
      return;
    }

    if (!activeRows.length && !savedScopeRecordKeys.length) {
      setMessage("No ledger rows found in preview or saved database for selected scope.");
      return;
    }

    const confirmMessage = [
      `Clear ledger rows for ${scopeLabel}?`,
      activeRows.length
        ? `Preview rows affected: ${activeRows.length}${unsavedCount > 0 ? ` (unsaved: ${unsavedCount})` : ""}.`
        : "Preview rows affected: 0.",
      `Saved DB rows to delete: ${savedScopeRecordKeys.length}.`,
      !fyScope
        ? "FY filter is blank, so this will clear all saved ledger rows for this entity across FY."
        : "",
    ].filter(Boolean).join(" ");
    if (!window.confirm(confirmMessage)) return;

    setTxRowEditing({});
    setTxRowDrafts({});
    setTxRowBaselines({});
    setTxRowUndoSnapshots({});
    setSplitTxRowEditing({});
    setSplitTxRowDrafts({});
    setSplitTxRowBaselines({});
    setSplitTxRowUndoSnapshots({});
    setMergeTxRowEditing({});
    setMergeTxRowDrafts({});
    setMergeTxRowBaselines({});
    setMergeTxRowUndoSnapshots({});

    if (!savedScopeRecordKeys.length) {
      const nextRows = sourceRows.map((row) => ({
        ...row,
        __row_deleted: true,
      }));
      if (isSplitEntryView) {
        if (isMergeEntryView) {
          setMergeEntryRows(nextRows);
          setMergeEntryDirty(true);
        } else if (isFinalFlowView) {
          setFinalFlowRows(nextRows);
          setFinalFlowDirty(true);
        } else {
          setSplitEntryRows(nextRows);
          setSplitEntryDirty(true);
        }
      } else {
        setPreviewRows(nextRows);
      }
      setMessage(`Marked ${activeRows.length} unsaved ledger preview row(s) as deleted.`);
      return;
    }

    try {
      let deleted = 0;
      for (let index = 0; index < savedScopeRecordKeys.length; index += COA_DELETE_CHUNK_SIZE) {
        const chunk = savedScopeRecordKeys.slice(index, index + COA_DELETE_CHUNK_SIZE);
        if (!chunk.length) continue;
        const response = await tdsApi.deleteSavedTransactions("ledger", chunk, {
          company_id: scopedEntityId,
        });
        deleted += Number(response?.deleted || 0);
      }
      ledgerSavedAutoloadCacheRef.current = null;
      ledgerVoucherMappingAutoloadCacheRef.current = null;
      ledgerVoucherLoadedKeyRef.current = "";
      const refreshed = await loadSavedLedger({ silent: true, force: true });
      if (!refreshed) {
        const nextRows = sourceRows.map((row) => ({
          ...row,
          __row_deleted: true,
        }));
        if (isSplitEntryView) {
          if (isMergeEntryView) {
            setMergeEntryRows(nextRows);
            setMergeEntryDirty(true);
          } else if (isFinalFlowView) {
            setFinalFlowRows(nextRows);
            setFinalFlowDirty(true);
          } else {
            setSplitEntryRows(nextRows);
            setSplitEntryDirty(true);
          }
        } else {
          setPreviewRows(nextRows);
        }
        setMessage(`Deleted ${deleted} saved ledger row(s) from database. Preview refresh failed; please click Load Saved.`);
        return;
      }
      const refreshedRows = Number(refreshed?.count || 0);
      const reloadTimingSuffix = formatTimingSuffix(refreshed, "reload");
      const unsavedLabel = unsavedCount > 0 ? ` Unsaved preview rows affected: ${unsavedCount}.` : "";
      setMessage(`Deleted ${deleted} saved ledger row(s) from database for ${scopeLabel}.${unsavedLabel} Preview refreshed (rows: ${refreshedRows})${reloadTimingSuffix}.`);
    } catch (error: any) {
      const status = Number(error?.response?.status || 0);
      if (status === 401) {
        setMessage("Session expired. Please login again, then retry deleting preview rows.");
      } else {
        setMessage(error?.response?.data?.detail || "Failed to delete saved ledger rows.");
      }
    }
  };

  const deleteLoadedTransactions = async () => {
    if (!txLoadedKeys.length) {
      setMessage("Load saved data first, then delete viewed data.");
      return;
    }
    try {
      const modeLabel = transactionIngestionType === "tds_working" ? "TDS Working" : "transaction";
      const resp = await tdsApi.deleteSavedTransactions(transactionIngestionType, txLoadedKeys, {
        company_id: getSelectedEntityContext() || entityId || undefined,
      });
      setMessage(`Deleted viewed ${modeLabel} rows: ${resp?.deleted || 0}.`);
      setPreviewRows([]);
      setTxRowEditing({});
      setTxRowDrafts({});
      setTxRowBaselines({});
      setTxRowUndoSnapshots({});
      setTxLoadedKeys([]);
    } catch (error: any) {
      const status = Number(error?.response?.status || 0);
      if (status === 401) {
        setMessage("Session expired. Please login again, then retry deleting viewed data.");
      } else {
        setMessage(error?.response?.data?.detail || "Failed to delete viewed data.");
      }
    }
  };

  const exportTransactionPreviewXlsx = () => {
    const rowsToExport = txRows.filter((row: any) => !row?.__row_deleted);
    if (!rowsToExport.length) {
      setMessage("No transaction rows are available to export.");
      return;
    }
    try {
      setTxExporting(true);
      const exportRows = rowsToExport.map((row: any) => {
        const normalizedPayload = stripTxUiRow(row || {});
        const normalized = {
          ...normalizedPayload,
          data_source: row?.data_source ?? "",
          uploaded_by: row?.uploaded_by ?? "",
          last_updated_at: row?.last_updated_at ?? "",
        };
        const out: Record<string, unknown> = {};
        txColumns.forEach((key) => {
          out[activeColumnLabels[key] || key] = normalized?.[key] ?? "";
        });
        return out;
      });
      const worksheet = XLSX.utils.json_to_sheet(exportRows);
      const workbook = XLSX.utils.book_new();
      const sheetName = active === "tds_working" ? "TDS Working" : "Transactions";
      XLSX.utils.book_append_sheet(workbook, worksheet, sheetName);
      const binary = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const prefix = active === "tds_working" ? "tds_working_preview" : "transactions_preview";
      const blob = new Blob([binary], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      downloadBlob(blob, `${prefix}_${stamp}.xlsx`);
      setMessage(`Exported ${exportRows.length} rows to Excel.`);
    } catch (error: any) {
      setMessage(error?.message || "Excel export failed.");
    } finally {
      setTxExporting(false);
    }
  };

  const exportActiveLedgerViewXlsx = () => {
    if (!isLedgerMode) return;
    const workbook = XLSX.utils.book_new();
    const appendSheet = (rows: Array<Record<string, unknown>>, sheetName: string) => {
      if (!rows.length) return 0;
      const worksheet = XLSX.utils.json_to_sheet(rows);
      XLSX.utils.book_append_sheet(workbook, worksheet, sheetName.slice(0, 31));
      return rows.length;
    };
    const formatReportTypeLabel = (type: LedgerReportType) => (type === "changed_invalid"
      ? "Changed + Invalid"
      : type === "invalid"
        ? "Invalid"
        : type === "changed"
          ? "Changed"
          : "Deleted");
    const toFlatText = (value: unknown): string => {
      if (value === undefined || value === null) return "";
      if (typeof value === "string") return value;
      if (typeof value === "number" || typeof value === "boolean") return String(value);
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    };

    try {
      setLedgerExporting(true);
      let exportedRows = 0;
      let exportedSheets = 0;
      let filenamePrefix = "ledger";
      let viewLabel = "Ledger";

      if (isLedgerPreviewLikeTab) {
        const rowsToExport = ledgerRows.filter((row: any) => !row?.__row_deleted);
        if (!rowsToExport.length) {
          setMessage("No ledger preview rows are available to export.");
          return;
        }
        const exportColumns = isSplitEntryView ? splitEntryPreviewColumns : ledgerPreviewColumns;
        const exportRows = rowsToExport.map((row, index) => {
          const exportRow: Record<string, unknown> = {};
          exportColumns.forEach((column) => {
            if (column.key === "edox_id") {
              const rowId = String((row as any)?.__row_id || `split-entry-export-${index + 1}`);
              exportRow[column.label] = splitEntryEdoxIdByRowId.get(rowId) || "-";
              return;
            }
            exportRow[column.label] = getLedgerValue(row as Record<string, unknown>, column.key as LedgerPreviewColumnKey);
          });
          return exportRow;
        });
        const splitLikeSheetLabel = isMergeEntryView ? "Merge Entry" : isFinalFlowView ? "Final Flow" : "Split Entry";
        exportedRows += appendSheet(exportRows, isSplitEntryView ? splitLikeSheetLabel : "Ledger Preview");
        exportedSheets += 1;
        filenamePrefix = isSplitEntryView ? (isMergeEntryView ? "ledger_merge_entry" : isFinalFlowView ? "ledger_final_flow" : "ledger_split_entry") : "ledger_preview";
        viewLabel = isSplitEntryView ? splitLikeSheetLabel : "Ledger Preview";
      } else if (ledgerViewTab === "balance") {
        if (!filteredLedgerBalanceRows.length) {
          setMessage("No ledger balance rows are available to export.");
          return;
        }
        const exportRows = filteredLedgerBalanceRows.map((row) => ({
          Branch: row.branch || "",
          "Ledger name": row.ledger_name || "",
          "Opening date": row.opening_date || "",
          "Opening balance": row.opening_balance,
          "Total debit": row.total_debit,
          "Total credit": row.total_credit,
          "Closing date": row.closing_date || "",
          "Closing balance": row.closing_balance,
          "Calculated closing balance": row.calculated_closing_balance,
          "Difference (Closing - Calculated)": row.difference,
          Source: formatCellValue("data_source", row.data_source),
          User: formatCellValue("uploaded_by", row.uploaded_by),
          "Last Update": formatCellValue("last_updated_at", row.last_updated_at),
        }));
        exportedRows += appendSheet(exportRows, "Ledger Balance");
        exportedSheets += 1;
        filenamePrefix = "ledger_balance";
        viewLabel = "Ledger Balance";
      } else if (ledgerViewTab === "voucher_mapping") {
        if (!ledgerVoucherRows.length) {
          setMessage("No voucher mapping rows are available to export.");
          return;
        }
        const exportRows = ledgerVoucherRows.map((row) => ({
          "FY / Tax Year": normalizeFinancialYearLabel(row.financial_year || ledgerFy),
          [ledgerVoucherMappingColumnLabels.branch]: row.branch || "",
          [ledgerVoucherMappingColumnLabels.voucher_type]: row.voucher_type || "",
          [ledgerVoucherMappingColumnLabels.tds_computation_status]: row.tds_computation_status === "include" ? "Include" : "Exclude",
        }));
        exportedRows += appendSheet(exportRows, "Voucher Mapping");
        exportedSheets += 1;
        filenamePrefix = "ledger_voucher_mapping";
        viewLabel = "Voucher Mapping";
      } else if (ledgerViewTab === "transactions") {
        if (!ledgerTransactionRows.length) {
          setMessage("No ledger transaction rows are available to export.");
          return;
        }
        const exportRows = ledgerTransactionRows.map((row, index) => {
          const rowRecord = row as Record<string, unknown>;
          const rowId = String((row as any)?.__row_id || `ledger-transaction-${index + 1}`);
          const meta = ledgerTransactionMapMetaByRowId.get(rowId);
          const scopeLabel = meta?.scopeLabel || buildLedgerTransactionScopeLabel(rowRecord);
          const currentTransactionMap = String((row as any)?.transaction_map || "").trim();
          const resolvedTransactionMap = currentTransactionMap || meta?.suggestedTag || "";
          const currentTransactionEffect = normalizeLedgerTransactionEffect((row as any)?.transaction_effect);
          const resolvedTransactionEffect = currentTransactionEffect
            || ledgerTransactionEffectByRowId.get(rowId)
            || DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL;
          const resolvedRemarks = String((row as any)?.transaction_map_remarks || "").trim()
            || (resolvedTransactionMap ? `Mapped ${resolvedTransactionMap} for ${scopeLabel}` : "");
          const exportRow: Record<string, unknown> = {};
          ledgerTransactionColumns.forEach((column) => {
            if (column.key === "transaction_map") {
              exportRow[column.label] = resolvedTransactionMap;
              return;
            }
            if (column.key === "transaction_effect") {
              exportRow[column.label] = resolvedTransactionEffect;
              return;
            }
            if (column.key === "transaction_map_remarks") {
              exportRow[column.label] = resolvedRemarks;
              return;
            }
            exportRow[column.label] = getLedgerValue(rowRecord, column.key);
          });
          return exportRow;
        });
        exportedRows += appendSheet(exportRows, "Transactions");
        exportedSheets += 1;
        filenamePrefix = "ledger_transactions";
        viewLabel = "Ledger Transactions";
      } else if (ledgerViewTab === "keyword") {
        if (!keywordEditableRows.length) {
          setMessage("No keyword rows are available to export.");
          return;
        }
        const exportRows = keywordEditableRows.map((row) => ({
          "Nature of Transaction": row.nature || "",
          Keywords: keywordCsvToList(row.keywords).join(", "),
          "Financial Year": row.financial_year || "",
          Status: row.status || "",
        }));
        exportedRows += appendSheet(exportRows, "Keyword");
        exportedSheets += 1;
        filenamePrefix = "ledger_keyword";
        viewLabel = "Keyword";
      } else {
        const buildReportDetailExportRow = (
          row: LedgerReportRow,
          mode: "default" | "exclusion" = "default",
        ): Record<string, unknown> => {
          const current = normalizeLedgerRowShape(row.current_data || {});
          const baseline = normalizeLedgerRowShape(row.baseline_data || {});
          const changedDetails = row.changed_fields.map((field) => {
            const oldValue = toFlatText((baseline as any)?.[field]);
            const newValue = toFlatText((current as any)?.[field]);
            return `${field}: ${oldValue || "-"} -> ${newValue || "-"}`;
          });
          const validationDetails = row.validation_errors.map((message) => String(message || "").trim()).filter(Boolean);
          const details = [...changedDetails, ...validationDetails].filter(Boolean);
          const defaultDetailText = mode === "exclusion" ? "Marked as excluded/deleted in preview." : "No additional issues.";
          const detailText = details.length ? details.join(" | ") : defaultDetailText;
          return {
            "Report Type": mode === "exclusion" ? "Deleted / Excluded" : formatReportTypeLabel(row.report_type),
            Row: row.source_row_number,
            Branch: String(getLedgerValue(current, "branch") || "-"),
            "Accounting date": getLedgerValue(current, "accounting_date"),
            "vch type": String(getLedgerValue(current, "voucher_type") || "-"),
            "vch no": String(getLedgerValue(current, "voucher_no") || "-"),
            "Ref data": String(getLedgerValue(current, "ref_data") || "-"),
            "Ref no": String(getLedgerValue(current, "ref_no") || "-"),
            "Ledger name": String(getLedgerValue(current, "books_ledger_name") || "-"),
            "Debit amount": toNumber(getLedgerValue(current, "debit_amount")),
            "Credit amount": toNumber(getLedgerValue(current, "credit_amount")),
            Status: row.status || "",
            [mode === "exclusion" ? "Exclusion Details" : "Change / Error Details"]: detailText,
            Source: formatCellValue("data_source", getLedgerValue(current, "data_source" as LedgerTransactionColumnKey)),
            User: formatCellValue("uploaded_by", getLedgerValue(current, "uploaded_by" as LedgerTransactionColumnKey)),
            "Last Update": formatCellValue("last_updated_at", getLedgerValue(current, "last_updated_at" as LedgerTransactionColumnKey)),
          };
        };
        const summaryRows = ledgerReportSummaryFilteredRows.map((row) => {
          const exportRow: Record<string, unknown> = {};
          ledgerReportSummaryColumns.forEach((column) => {
            const value = row[column.key];
            exportRow[column.label] = txUiOnlyKeys.has(column.key) ? formatCellValue(column.key, value) : value;
          });
          return exportRow;
        });
        const changedInvalidDetailRows = ledgerChangedInvalidReportRows.map((row) => buildReportDetailExportRow(row));
        const exclusionRows = ledgerExclusionFilteredRows.map((row) => buildReportDetailExportRow(row, "exclusion"));
        const blankVoucherRows = ledgerBlankVoucherReportRows.map((row) => {
          const current = normalizeLedgerRowShape(row.current_data || {});
          return {
            Row: row.source_row_number,
            Branch: String(getLedgerValue(current, "branch") || "-"),
            "Accounting date": getLedgerValue(current, "accounting_date"),
            "vch type": String(getLedgerValue(current, "voucher_type") || "-"),
            "vch no": String(getLedgerValue(current, "voucher_no") || "-"),
            "Ref data": String(getLedgerValue(current, "ref_data") || "-"),
            "Ref no": String(getLedgerValue(current, "ref_no") || "-"),
            "Ledger name": String(getLedgerValue(current, "books_ledger_name") || "-"),
            "Debit amount": toNumber(getLedgerValue(current, "debit_amount")),
            "Credit amount": toNumber(getLedgerValue(current, "credit_amount")),
            Status: row.deleted ? "Deleted / Excluded" : row.status || "",
            Source: formatCellValue("data_source", getLedgerValue(current, "data_source" as LedgerTransactionColumnKey)),
            User: formatCellValue("uploaded_by", getLedgerValue(current, "uploaded_by" as LedgerTransactionColumnKey)),
            "Last Update": formatCellValue("last_updated_at", getLedgerValue(current, "last_updated_at" as LedgerTransactionColumnKey)),
          };
        });
        const balanceDifferenceRows = ledgerBalanceDifferenceRows.map((row) => ({
          Branch: row.branch || "",
          "Ledger name": row.ledger_name || "",
          "Opening balance": row.opening_balance,
          "Total debit": row.total_debit,
          "Total credit": row.total_credit,
          "Closing balance": row.closing_balance,
          "Calculated closing balance": row.calculated_closing_balance,
          "Difference (Closing - Calculated)": row.difference,
          Source: formatCellValue("data_source", row.data_source),
          User: formatCellValue("uploaded_by", row.uploaded_by),
          "Last Update": formatCellValue("last_updated_at", row.last_updated_at),
        }));
        if (ledgerReportViewType === "debit_credit_diff") {
          if (!summaryRows.length) {
            setMessage("No debit/credit difference rows are available to export.");
            return;
          }
          exportedRows += appendSheet(summaryRows, "Report Summary");
          exportedSheets += 1;
          filenamePrefix = "ledger_report_debit_credit_diff";
          viewLabel = "Debit/Credit Difference Report";
        } else if (ledgerReportViewType === "ledger_balance_difference") {
          if (!balanceDifferenceRows.length) {
            setMessage("No ledger balance difference rows are available to export.");
            return;
          }
          exportedRows += appendSheet(balanceDifferenceRows, "Balance Differences");
          exportedSheets += 1;
          filenamePrefix = "ledger_report_balance_difference";
          viewLabel = "Ledger Balance Difference Report";
        } else if (ledgerReportViewType === "row_level_changed_invalid") {
          if (!changedInvalidDetailRows.length) {
            setMessage("No changed/invalid rows are available to export.");
            return;
          }
          exportedRows += appendSheet(changedInvalidDetailRows, "Changed Invalid Details");
          exportedSheets += 1;
          filenamePrefix = "ledger_report_changed_invalid";
          viewLabel = "Row-level Changed/Invalid Details";
        } else if (ledgerReportViewType === "blank_vch_no") {
          if (!blankVoucherRows.length) {
            setMessage("No blank voucher number rows are available to export.");
            return;
          }
          exportedRows += appendSheet(blankVoucherRows, "Blank Vch No Report");
          exportedSheets += 1;
          filenamePrefix = "ledger_report_blank_vch_no";
          viewLabel = "Blank Vch No Report";
        } else {
          if (!exclusionRows.length) {
            setMessage("No exclusion rows are available to export.");
            return;
          }
          exportedRows += appendSheet(exclusionRows, "Exclusion Report");
          exportedSheets += 1;
          filenamePrefix = "ledger_report_exclusion";
          viewLabel = "Exclusion Report";
        }
      }

      const binary = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const blob = new Blob([binary], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      downloadBlob(blob, `${filenamePrefix}_${stamp}.xlsx`);
      setMessage(`Exported ${exportedRows} row(s) from ${viewLabel}${exportedSheets > 1 ? ` (${exportedSheets} sheets)` : ""}.`);
    } catch (error: any) {
      setMessage(error?.message || "Ledger export failed.");
    } finally {
      setLedgerExporting(false);
    }
  };

  const buildCoaRowsForSave = (): ChartOfAccountsPreviewRow[] => {
    const sourceRows = (previewRows || []) as ChartOfAccountsPreviewRow[];
    const mappedRows = applyMappingsToCoaRows(sourceRows, coaMappingRows);
    return mappedRows.map((row) => stripCoaUiRow(row) as ChartOfAccountsPreviewRow);
  };

  const normalizeCoaMappingsFromServer = (rows: Array<Record<string, unknown>> = []): CoaMappingRow[] =>
    rows
      .map((row) => {
        const primary_group = String(row?.primary_group || "").trim();
        if (!primary_group) return null;
        const secondary_group = String(row?.secondary_group || "").trim();
        const category = normalizeCoaCategory(row?.category) || inferCoaCategory({ primary_group, secondary_group });
        const mapping_update: CoaMappingUpdate = String(row?.mapping_update || "auto").toLowerCase() === "manual" ? "manual" : "auto";
        return { primary_group, secondary_group, category: (category || "Expense") as CoaCategory, mapping_update, row_count: 0 };
      })
      .filter(Boolean) as CoaMappingRow[];

  const loadSavedLedgerCoaReferences = async (options?: { silent?: boolean; force?: boolean }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setCoaSavedMappings([]);
      setLedgerCoaPreviewRows([]);
      setTdsLedgerSavedMappings([]);
      return null;
    }
    const requestKey = String(scopedEntityId);
    const allowAutoloadCache = Boolean(options?.silent) && !options?.force;
    const applyCoaReferenceResult = (result: LedgerCoaReferenceLoadResult) => {
      setCoaSavedMappings(result.coaMappings);
      setLedgerCoaPreviewRows(result.coaPreviewRows || []);
      setTdsLedgerSavedMappings(result.ledgerMappings);
    };
    if (allowAutoloadCache) {
      const cached = ledgerCoaReferenceAutoloadCacheRef.current;
      if (cached && cached.key === requestKey && (Date.now() - cached.cachedAt) <= SAVED_LEDGER_SUPPORTING_DATA_CACHE_TTL_MS) {
        applyCoaReferenceResult(cached.result);
        ledgerCoaReferenceLoadedKeyRef.current = requestKey;
        return cached.result;
      }
    }
    const inFlightRequest = !options?.force ? ledgerCoaReferenceInFlightRef.current.get(requestKey) : null;
    if (inFlightRequest) {
      try {
        const shared = await inFlightRequest;
        if (!shared) return null;
        applyCoaReferenceResult(shared);
        ledgerCoaReferenceLoadedKeyRef.current = requestKey;
        if (!options?.silent) {
          setMessage(
            `Loaded COA references for entity ${scopedEntityId}. COA rows: ${shared.coaPreviewRows.length}, primary groups: ${shared.coaMappings.length}, ledger mappings: ${shared.ledgerMappings.length}.`,
          );
        }
        return shared;
      } catch (error: any) {
        if (!options?.silent) setMessage(error?.response?.data?.detail || "Failed to load COA references.");
        return null;
      }
    }
    const requestPromise: Promise<LedgerCoaReferenceLoadResult | null> = (async () => {
      const [coaMappingsResponse, savedCoaResponse, tdsLedgerMappingsResponse] = await Promise.all([
        tdsApi.listChartOfAccountsMappings({ company_id: scopedEntityId }),
        tdsApi.loadSavedChartOfAccounts({ company_id: scopedEntityId, view: "preview" }),
        tdsApi.listTdsPayableLedgerMappings({ company_id: scopedEntityId }),
      ]);
      const coaMappings = normalizeCoaMappingsFromServer(coaMappingsResponse?.rows || []);
      const coaPreviewRows = withChartOfAccountsUiRows(savedCoaResponse?.rows || [], uploadBranchFallback);
      const ledgerMappings = normalizeTdsLedgerMappingsFromServer(tdsLedgerMappingsResponse?.rows || []);
      return { coaMappings, coaPreviewRows, ledgerMappings };
    })();
    ledgerCoaReferenceInFlightRef.current.set(requestKey, requestPromise);
    try {
      const result = await requestPromise;
      if (!result) return null;
      applyCoaReferenceResult(result);
      ledgerCoaReferenceLoadedKeyRef.current = requestKey;
      if (allowAutoloadCache) {
        ledgerCoaReferenceAutoloadCacheRef.current = {
          key: requestKey,
          cachedAt: Date.now(),
          result,
        };
      } else {
        ledgerCoaReferenceAutoloadCacheRef.current = null;
      }
      if (!options?.silent) {
        setMessage(
          `Loaded COA references for entity ${scopedEntityId}. COA rows: ${result.coaPreviewRows.length}, primary groups: ${result.coaMappings.length}, ledger mappings: ${result.ledgerMappings.length}.`,
        );
      }
      return result;
    } catch (error: any) {
      if (!options?.silent) setMessage(error?.response?.data?.detail || "Failed to load COA references.");
      return null;
    } finally {
      ledgerCoaReferenceInFlightRef.current.delete(requestKey);
    }
  };

  const loadSavedLedgerVoucherMappings = async (options?: { silent?: boolean; force?: boolean; fy?: string }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to load Voucher Mapping.");
      return null;
    }
    const selectedVoucherMappingFy =
      normalizeFinancialYearLabel(options?.fy || ledgerFy)
      || inferSingleLedgerPreviewFinancialYear((previewRows || []) as LedgerPreviewRow[])
      || inferSingleLedgerVoucherMappingFinancialYear(ledgerVoucherMappingRows)
      || inferSingleLedgerVoucherMappingFinancialYear(ledgerVoucherSavedMappings);
    if (!selectedVoucherMappingFy) {
      setLedgerVoucherSavedMappings([]);
      setLedgerVoucherMappingRows(
        mergeLedgerVoucherMappings((previewRows || []) as LedgerPreviewRow[], [], [], ""),
      );
      if (!options?.silent) setMessage("Select FY/Tax Year first to load Voucher Mapping.");
      return null;
    }
    if (!normalizeFinancialYearLabel(ledgerFy)) {
      setLedgerFy(selectedVoucherMappingFy);
    }
    const requestKey = `${scopedEntityId}|${selectedVoucherMappingFy}`;
    const requestVersion = ledgerVoucherMappingRequestVersionRef.current;
    const allowAutoloadCache = Boolean(options?.silent) && !options?.force;
    const applyVoucherMappingRows = (rows: LedgerVoucherMappingRow[]) => {
      if (ledgerVoucherMappingRequestVersionRef.current !== requestVersion) return false;
      setLedgerVoucherSavedMappings(rows);
      setLedgerVoucherMappingRows(
        mergeLedgerVoucherMappings((previewRows || []) as LedgerPreviewRow[], rows, rows, selectedVoucherMappingFy),
      );
      return true;
    };
    if (allowAutoloadCache) {
      const cached = ledgerVoucherMappingAutoloadCacheRef.current;
      if (cached && cached.key === requestKey && (Date.now() - cached.cachedAt) <= SAVED_LEDGER_SUPPORTING_DATA_CACHE_TTL_MS) {
        if (!applyVoucherMappingRows(cached.result)) return null;
        ledgerVoucherLoadedKeyRef.current = requestKey;
        return cached.result;
      }
    }
    const inFlightRequest = !options?.force ? ledgerVoucherMappingInFlightRef.current.get(requestKey) : null;
    if (inFlightRequest) {
      try {
        const sharedRows = await inFlightRequest;
        if (!sharedRows) return null;
        if (!applyVoucherMappingRows(sharedRows)) return null;
        ledgerVoucherLoadedKeyRef.current = requestKey;
        if (!options?.silent) {
          setMessage(
            sharedRows.length
              ? `Loaded Voucher Mapping rows for entity ${scopedEntityId}, FY/Tax Year=${selectedVoucherMappingFy}: ${sharedRows.length}.`
              : `No saved Voucher Mapping rows found for selected entity in FY/Tax Year=${selectedVoucherMappingFy}.`,
          );
        }
        return sharedRows;
      } catch (error: any) {
        if (!options?.silent) setMessage(error?.response?.data?.detail || "Failed to load Voucher Mapping.");
        return null;
      }
    }
    const requestPromise: Promise<LedgerVoucherMappingRow[] | null> = (async () => {
      const response = await tdsApi.listLedgerVoucherMappings({ company_id: scopedEntityId, fy: selectedVoucherMappingFy });
      return normalizeLedgerVoucherMappingsFromServer(response?.rows || []);
    })();
    ledgerVoucherMappingInFlightRef.current.set(requestKey, requestPromise);
    try {
      const rows = await requestPromise;
      if (!rows) return null;
      if (!applyVoucherMappingRows(rows)) return null;
      ledgerVoucherLoadedKeyRef.current = requestKey;
      if (allowAutoloadCache) {
        ledgerVoucherMappingAutoloadCacheRef.current = {
          key: requestKey,
          cachedAt: Date.now(),
          result: rows,
        };
      } else {
        ledgerVoucherMappingAutoloadCacheRef.current = null;
      }
      if (!options?.silent) {
        setMessage(
          rows.length
            ? `Loaded Voucher Mapping rows for entity ${scopedEntityId}, FY/Tax Year=${selectedVoucherMappingFy}: ${rows.length}.`
            : `No saved Voucher Mapping rows found for selected entity in FY/Tax Year=${selectedVoucherMappingFy}.`,
        );
      }
      return rows;
    } catch (error: any) {
      if (!options?.silent) setMessage(error?.response?.data?.detail || "Failed to load Voucher Mapping.");
      return null;
    } finally {
      ledgerVoucherMappingInFlightRef.current.delete(requestKey);
    }
  };

  const loadSavedTdsLedgerMappings = async (options?: { silent?: boolean }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to load ledger mappings.");
      return null;
    }
    try {
      const response = await tdsApi.listTdsPayableLedgerMappings({ company_id: scopedEntityId });
      const rows = normalizeTdsLedgerMappingsFromServer(response?.rows || []);
      setTdsLedgerSavedMappings(rows);
      setTdsLedgerMappingRows(mergeTdsLedgerMappings((previewRows || []) as ChartOfAccountsPreviewRow[], rows, rows));
      if (!options?.silent) {
        setMessage(rows.length ? `Loaded ledger mappings for entity ${scopedEntityId}: ${rows.length}.` : "No saved ledger mappings found for selected entity.");
      }
      return rows;
    } catch (error: any) {
      if (!options?.silent) setMessage(error?.response?.data?.detail || "Failed to load ledger mappings.");
      return null;
    }
  };

  const loadSavedChartOfAccounts = async (options?: { silent?: boolean; search?: string; view?: "all" | "preview" | "mapping" }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to load saved COA data.");
      return null;
    }
    const requestedView = options?.view || (coaViewTab === "mapping" ? "mapping" : "preview");
    const shouldLoadPreview = requestedView !== "mapping";
    const shouldLoadMappings = requestedView !== "preview";
    setCoaLoadingSaved(true);
    try {
      const data = await tdsApi.loadSavedChartOfAccounts({
        search: options?.search,
        company_id: scopedEntityId,
        view: requestedView,
      });
      const loadedRows = withChartOfAccountsUiRows(data?.rows || [], uploadBranchFallback);
      const serverMappings = normalizeCoaMappingsFromServer(data?.mappings || []);
      if (shouldLoadMappings) {
        setCoaSavedMappings(serverMappings);
      }
      if (requestedView === "all") {
        setPreviewRows(loadedRows);
        setCoaMappingRows(mergeCoaMappings(loadedRows, serverMappings, serverMappings));
      } else if (requestedView === "preview") {
        setPreviewRows(loadedRows);
        setCoaMappingRows((prev) => mergeCoaMappings(loadedRows, prev, coaSavedMappings));
      } else {
        setCoaMappingRows((prev) => mergeCoaMappings((previewRows || []) as ChartOfAccountsPreviewRow[], prev, serverMappings));
      }
      if (shouldLoadPreview) {
        if (loadedRows.length) {
          const invalidRows = loadedRows.filter((row: any) => String(row?.status || "").trim().toLowerCase() === "invalid").length;
          const totalRows = loadedRows.length;
          const validRows = totalRows - invalidRows;
          setValidation({
            upload_id: `saved-coa-${Date.now()}`,
            total_rows: totalRows,
            valid_rows: validRows,
            invalid_rows: invalidRows,
            error_count: invalidRows,
            preview_rows: [],
            errors: [],
          } as ValidateResponse);
        } else {
          setValidation(null);
        }
      }
      if (!options?.silent) {
        const rowCount = Number(data?.count || loadedRows.length || 0);
        const mappingCount = Number(data?.mapping_count || serverMappings.length || 0);
        if (requestedView === "preview") {
          if (rowCount > 0) {
            setMessage(`Loaded saved Chart of Accounts preview rows for selected entity: ${rowCount}.`);
          } else {
            setMessage("No saved Chart of Accounts preview rows found for selected entity.");
          }
        } else if (requestedView === "mapping") {
          if (mappingCount > 0) {
            setMessage(`Loaded saved COA mappings for selected entity: ${mappingCount}.`);
          } else {
            setMessage("No saved COA mappings found for selected entity.");
          }
        } else if (data?.found) {
          if (rowCount > 0 && mappingCount > 0) {
            setMessage(`Loaded saved Chart of Accounts rows: ${rowCount}. Mappings: ${mappingCount}.`);
          } else if (rowCount > 0) {
            setMessage(`Loaded saved Chart of Accounts rows: ${rowCount}.`);
          } else if (mappingCount > 0) {
            setCoaViewTab("mapping");
            setMessage(`Loaded saved COA mappings: ${mappingCount}. No preview rows saved yet.`);
          } else {
            setMessage("No saved Chart of Accounts data found.");
          }
        } else {
          setMessage("No saved Chart of Accounts data found.");
        }
      }
      const returnCount = shouldLoadPreview ? Number(data?.count || loadedRows.length) : Number(data?.mapping_count || serverMappings.length);
      return { found: Boolean(data?.found), count: returnCount };
    } catch (error: any) {
      if (!options?.silent) {
        setMessage(error?.response?.data?.detail || "Failed to load saved Chart of Accounts data.");
      }
      return null;
    } finally {
      setCoaLoadingSaved(false);
    }
  };

  useEffect(() => {
    if (!isChartOfAccountsMode) return;
    if (!entityId) {
      setPreviewRows([]);
      setValidation(null);
      setCoaSavedMappings([]);
      setLedgerCoaPreviewRows([]);
      setCoaMappingRows([]);
      setTdsLedgerSavedMappings([]);
      setTdsLedgerMappingRows([]);
      setTdsLedgerSelection({});
      setTdsKeywordSelection({});
      setTdsKeywordOptions([]);
      setTdsKeywordFy(normalizeFinancialYearLabel(getCurrentFinancialYearLabel()));
      setTdsKeywordBulkAction("");
      return;
    }
    (async () => {
      await loadSavedChartOfAccounts({ silent: true, search: "", view: "all" });
      await loadSavedTdsLedgerMappings({ silent: true });
    })();
  }, [isChartOfAccountsMode, entityId]);
  useEffect(() => {
    if (!isLedgerMode || !shouldAutoLoadLedgerSavedData) return;
    if (previewRows.length > 0) return;
    if (validation?.upload_id) return;
    void loadSavedLedger({ silent: true });
  }, [isLedgerMode, entityId, shouldAutoLoadLedgerSavedData, previewRows.length, validation?.upload_id]);

  const saveCoaMappings = async (rows: CoaMappingRow[] = coaMappingRows, options?: { silent?: boolean }) => {
    if (!entityId) {
      if (!options?.silent) setMessage("Select an entity/company first to save COA mappings.");
      return null;
    }
    const payload = rows
      .filter((row) => String(row.primary_group || "").trim())
      .map((row) => ({
        primary_group: String(row.primary_group || "").trim(),
        secondary_group: String(row.secondary_group || "").trim(),
        category: row.category,
        mapping_update: row.mapping_update,
      }));
    if (!payload.length) {
      if (!options?.silent) setMessage("No COA mapping rows available to save.");
      return null;
    }
    setCoaSavingMappings(true);
    try {
      const response = await tdsApi.saveChartOfAccountsMappings(payload, { company_id: entityId });
      setCoaSavedMappings(payload.map((row) => ({ ...row, row_count: 0 })));
      ledgerCoaReferenceAutoloadCacheRef.current = null;
      ledgerCoaReferenceLoadedKeyRef.current = "";
      if (!options?.silent) {
        setMessage(`COA mappings saved. Inserted ${response?.inserted || 0}, updated ${response?.updated || 0}, skipped ${response?.skipped || 0}. Use Save COA to save preview rows.`);
      }
      return response;
    } catch (error: any) {
      if (!options?.silent) {
        if (isMissingComplianceConfigurePermission(error)) {
          setMessage("Cannot save COA mappings. This action needs permission 'compliance.configure'. Preview row save is separate: use 'Save COA (Entity-wise)' in Preview.");
        } else {
          setMessage(getApiErrorDetail(error) || "Failed to save COA mappings.");
        }
      }
      return null;
    } finally {
      setCoaSavingMappings(false);
    }
  };

  const saveLedgerVoucherMappings = async (rows: LedgerVoucherMappingRow[] = ledgerVoucherMappingRows, options?: { silent?: boolean }) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to save Voucher Mapping.");
      return null;
    }
    const selectedVoucherMappingFy = normalizeFinancialYearLabel(ledgerFy);
    const inferredVoucherMappingFy = !selectedVoucherMappingFy
      ? inferSingleLedgerVoucherMappingFinancialYear(rows)
      : "";
    const effectiveVoucherMappingFy = selectedVoucherMappingFy || inferredVoucherMappingFy;
    if (!effectiveVoucherMappingFy) {
      if (!options?.silent) setMessage("Select FY/Tax Year first to save Voucher Mapping. If 'All' includes multiple years, choose a single FY.");
      return null;
    }
    const payload = buildLedgerVoucherMappingSavePayload(rows, effectiveVoucherMappingFy);
    if (!payload.length) {
      if (!options?.silent) setMessage("No Voucher Mapping rows available to save.");
      return null;
    }
    setLedgerVoucherSavingMappings(true);
    try {
      const requestKey = `${scopedEntityId}|${effectiveVoucherMappingFy}`;
      ledgerVoucherMappingRequestVersionRef.current += 1;
      ledgerVoucherMappingAutoloadCacheRef.current = null;
      ledgerVoucherMappingInFlightRef.current.delete(requestKey);
      ledgerVoucherLoadedKeyRef.current = "";
      const response = await tdsApi.saveLedgerVoucherMappings(payload, { company_id: scopedEntityId, fy: effectiveVoucherMappingFy });
      if (!selectedVoucherMappingFy && inferredVoucherMappingFy && inferredVoucherMappingFy !== ledgerFy) {
        setLedgerFy(inferredVoucherMappingFy);
      }
      const persistedRows = normalizeLedgerVoucherMappingsFromServer(
        Array.isArray(response?.rows) && response.rows.length ? response.rows : payload,
      );
      const nextSavedMappings = mergeSavedLedgerVoucherMappingRows(ledgerVoucherSavedMappings, persistedRows, effectiveVoucherMappingFy)
        .filter((row) => normalizeFinancialYearLabel(row.financial_year) === effectiveVoucherMappingFy);
      setLedgerVoucherSavedMappings(nextSavedMappings);
      setLedgerVoucherMappingRows((prev) =>
        mergeLedgerVoucherMappings((previewRows || []) as LedgerPreviewRow[], prev, nextSavedMappings, effectiveVoucherMappingFy),
      );
      ledgerVoucherMappingAutoloadCacheRef.current = {
        key: requestKey,
        cachedAt: Date.now(),
        result: nextSavedMappings,
      };
      ledgerVoucherLoadedKeyRef.current = requestKey;
      notifyTdsComputeDataChanged("ledger", scopedEntityId);
      if (!options?.silent) {
        const inserted = Number(response?.inserted || 0);
        const updated = Number(response?.updated || 0);
        const skipped = Number(response?.skipped || 0);
        const unchanged = Number(response?.skipped_unchanged || 0);
        const duplicateInRequest = Number(response?.skipped_duplicate_in_request || 0);
        const locked = Number(response?.skipped_locked || 0);
        const missingKey = Number(response?.skipped_missing_key || 0);
        const effectiveEntityId = Number(response?.company_id || scopedEntityId);
        const effectiveFy = normalizeFinancialYearLabel(response?.financial_year || effectiveVoucherMappingFy) || effectiveVoucherMappingFy;
        const savedChanges = inserted + updated;
        const skippedIssues = duplicateInRequest + locked + missingKey;
        if (!inserted && !updated && skipped > 0 && unchanged === skipped) {
          setMessage(
            `No Voucher Mapping changes to save for entity ${effectiveEntityId}, FY/Tax Year=${effectiveFy}. All ${unchanged} rows are already up to date.`,
          );
        } else {
          const alreadySavedSuffix = unchanged ? ` Already up to date: ${unchanged}.` : "";
          const skippedIssueSuffix = skippedIssues
            ? ` Skipped ${skippedIssues} rows needing attention (duplicates: ${duplicateInRequest}, locked: ${locked}, missing key: ${missingKey}).`
            : "";
          setMessage(
            `Voucher Mapping saved for entity ${effectiveEntityId}, FY/Tax Year=${effectiveFy}. Saved status changes: ${savedChanges}.` +
            alreadySavedSuffix +
            skippedIssueSuffix,
          );
        }
      }
      return response;
    } catch (error: any) {
      if (!options?.silent) {
        if (isMissingComplianceConfigurePermission(error)) {
          setMessage("Cannot save Voucher Mapping. This action needs permission 'compliance.configure'.");
        } else {
          setMessage(getApiErrorDetail(error) || "Failed to save Voucher Mapping.");
        }
      }
      return null;
    } finally {
      setLedgerVoucherSavingMappings(false);
    }
  };

  const saveTdsLedgerMappings = async (
    rows: TdsPayableLedgerMappingRow[] = tdsLedgerMappingRows,
    options?: { silent?: boolean; fy?: string },
  ) => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      if (!options?.silent) setMessage("Select an entity/company first to save ledger mappings.");
      return null;
    }
    const payload = rows
      .filter((row) => String(row.ledger_name || "").trim())
      .map((row) => {
        const ledger_mapping_category = normalizeLedgerMappingCategory(row.ledger_mapping_category)
          || (row.treat_as_tds_payable ? "tds_payable" : "unmapped");
        return {
          ledger_name: String(row.ledger_name || "").trim(),
          hierarchy: String(row.hierarchy || "").trim(),
          primary_group: String(row.primary_group || "").trim(),
          secondary_group: String(row.secondary_group || "").trim(),
          immediate_group: String(row.immediate_group || "").trim(),
          branch: String(row.branch || "").trim(),
          ledger_mapping_category,
          main_keyword: normalizeMainKeywordValue(row.main_keyword),
          treat_as_tds_payable: isTdsPayableLedgerCategory(ledger_mapping_category),
          mapping_update: row.mapping_update,
        };
      });
    if (!payload.length) {
      if (!options?.silent) setMessage("No ledger mapping rows available to save.");
      return null;
    }
    setTdsLedgerSavingMappings(true);
    try {
      const selectedKeywordFy = normalizeFinancialYearLabel(options?.fy || "");
      const response = await tdsApi.saveTdsPayableLedgerMappings(payload, {
        company_id: scopedEntityId,
        fy: selectedKeywordFy || undefined,
      });
      await loadSavedTdsLedgerMappings({ silent: true });
      ledgerCoaReferenceAutoloadCacheRef.current = null;
      ledgerCoaReferenceLoadedKeyRef.current = "";
      if (!options?.silent) {
        const inserted = Number(response?.inserted || 0);
        const updated = Number(response?.updated || 0);
        const skipped = Number(response?.skipped || 0);
        const unchanged = Number(response?.skipped_unchanged || 0);
        const duplicateInRequest = Number(response?.skipped_duplicate_in_request || 0);
        const locked = Number(response?.skipped_locked || 0);
        const missingKey = Number(response?.skipped_missing_key || 0);
        const effectiveEntityId = Number(response?.company_id || scopedEntityId);
        const keywordSync = response?.keyword_sync || {};
        const keywordSyncNatures = Number(keywordSync?.natures || 0);
        const keywordSyncInserted = Number(keywordSync?.inserted || 0);
        const keywordSyncUpdated = Number(keywordSync?.updated || 0);
        const keywordSyncAdded = Number(keywordSync?.keywords_added || 0);
        const keywordSyncFy = normalizeFinancialYearLabel(keywordSync?.financial_year || selectedKeywordFy || "");
        const keywordSyncSuffix = keywordSyncNatures > 0
          ? ` Keyword sync (${keywordSyncFy || "current FY"}): natures ${keywordSyncNatures}, rows inserted ${keywordSyncInserted}, rows updated ${keywordSyncUpdated}, keywords added ${keywordSyncAdded}.`
          : "";
        if (!inserted && !updated && skipped > 0 && unchanged === skipped) {
          setMessage(`No changes to save for entity ${effectiveEntityId}. All ${unchanged} mappings are already up to date.${keywordSyncSuffix}`);
        } else {
          setMessage(
            `Ledger mappings saved for entity ${effectiveEntityId}. Inserted ${inserted}, updated ${updated}, skipped ${skipped}` +
            ` (unchanged: ${unchanged}, duplicates: ${duplicateInRequest}, locked: ${locked}, missing key: ${missingKey}).${keywordSyncSuffix}`,
          );
        }
      }
      return response;
    } catch (error: any) {
      if (!options?.silent) {
        if (isMissingComplianceConfigurePermission(error)) {
          setMessage("Cannot save Ledger Mapping. This action needs permission 'compliance.configure'. Preview row save is separate: use 'Save COA (Entity-wise)' in Preview.");
        } else {
          setMessage(getApiErrorDetail(error) || "Failed to save ledger mappings.");
        }
      }
      return null;
    } finally {
      setTdsLedgerSavingMappings(false);
    }
  };

  const saveCoaPreviewRows = async () => {
    if (!entityId) {
      setMessage("Select an entity/company first to save COA preview rows.");
      return;
    }
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then save COA preview rows.");
      return;
    }
    const effectiveRows = buildCoaRowsForSave();
    if (!effectiveRows.length) {
      setMessage("No preview rows available to save.");
      return;
    }
    const validRows = effectiveRows.filter((row: any) => String(row?.status || "valid").trim().toLowerCase() === "valid");
    if (!validRows.length) {
      setMessage("No valid COA preview rows available to save.");
      return;
    }
    if (!window.confirm(`Save ${validRows.length} valid Chart of Accounts row(s) for this entity? Existing matching rows will be overwritten.`)) return;
    try {
      const response = await saveRows("overwrite", effectiveRows);
      if (!response) return;
      const refreshed = await loadSavedChartOfAccounts({ silent: true });
      const refreshedRows = Number(refreshed?.count || 0);
      setMessage(`COA preview saved for selected entity. Inserted ${response?.inserted || 0}, skipped ${response?.skipped || 0}. Preview refreshed${refreshed ? ` (rows: ${refreshedRows})` : ""}.`);
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || error?.message || "COA preview save failed.");
    }
  };

  const requestDeleteSavedCoaRows = () => {
    if (!entityId) {
      setMessage("Select an entity/company first to delete saved COA data.");
      return;
    }
    const sourceRows = buildCoaRowsForSave();
    if (!sourceRows.length) {
      setMessage("Load saved COA preview rows first, then delete.");
      return;
    }
    const recordKeys = Array.from(
      new Set(
        sourceRows
          .map((row: any) => String(row?.record_key || "").trim())
          .filter(Boolean),
      ),
    );
    if (!recordKeys.length) {
      setMessage("No saved COA record keys found in current preview. Load saved COA rows first.");
      return;
    }
    setCoaDeleteConfirm({
      open: true,
      record_keys: recordKeys,
      total_rows: sourceRows.length,
    });
  };

  const cancelDeleteSavedCoaRows = () => {
    if (coaDeleting) return;
    setCoaDeleteConfirm({
      open: false,
      record_keys: [],
      total_rows: 0,
    });
  };

  const confirmDeleteSavedCoaRows = async () => {
    if (coaDeleting) return;
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first to delete saved COA data.");
      setCoaDeleteConfirm({ open: false, record_keys: [], total_rows: 0 });
      return;
    }
    const recordKeys = Array.from(new Set((coaDeleteConfirm.record_keys || []).map((key) => String(key || "").trim()).filter(Boolean)));
    if (!recordKeys.length) {
      setMessage("No COA record keys found for delete.");
      setCoaDeleteConfirm({ open: false, record_keys: [], total_rows: 0 });
      return;
    }

    setCoaDeleteConfirm({ open: false, record_keys: [], total_rows: 0 });
    setCoaDeleting(true);
    startDeleteProgressPopup(`Deleting ${recordKeys.length} Chart of Accounts row(s)...`);
    updateDeleteProgressPopup(10, "Preparing delete request...");
    try {
      let deleted = 0;
      let processed = 0;
      for (let index = 0; index < recordKeys.length; index += COA_DELETE_CHUNK_SIZE) {
        const chunk = recordKeys.slice(index, index + COA_DELETE_CHUNK_SIZE);
        const chunkStart = processed + 1;
        const chunkEnd = processed + chunk.length;
        updateDeleteProgressPopup(
          10 + Math.round((processed / recordKeys.length) * 80),
          `Deleting saved rows ${chunkStart}-${chunkEnd} of ${recordKeys.length}...`,
        );
        const response = await tdsApi.deleteSavedTransactions("chart_of_accounts", chunk, {
          company_id: scopedEntityId,
        });
        deleted += Number(response?.deleted || 0);
        processed += chunk.length;
        updateDeleteProgressPopup(
          10 + Math.round((processed / recordKeys.length) * 80),
          `Deleted ${processed} of ${recordKeys.length} rows...`,
        );
      }
      updateDeleteProgressPopup(92, "Refreshing Chart of Accounts preview...");
      const refreshed = await loadSavedChartOfAccounts({ silent: true, search: "", view: "all" });
      await loadSavedTdsLedgerMappings({ silent: true });
      completeDeleteProgressPopup();
      const refreshedRows = Number(refreshed?.count || 0);
      setMessage(`Deleted ${deleted} saved Chart of Accounts row(s) for selected entity/company. Preview refreshed (rows: ${refreshedRows}).`);
    } catch (error: any) {
      resetDeleteProgressPopup();
      const status = Number(error?.response?.status || 0);
      if (status === 401) {
        setMessage("Session expired. Please login again, then retry deleting saved COA rows.");
      } else {
        setMessage(error?.response?.data?.detail || error?.message || "Failed to delete saved Chart of Accounts data.");
      }
    } finally {
      setCoaDeleting(false);
    }
  };

  const updateCoaMappingRow = (primaryGroup: string, patch: Partial<CoaMappingRow>) => {
    setCoaMappingRows((prev) =>
      prev.map((row) =>
        canonicalText(row.primary_group) === canonicalText(primaryGroup)
          ? ({ ...row, ...patch } as CoaMappingRow)
          : row,
      ),
    );
  };

  const setCoaMappingCategory = (primaryGroup: string, category: CoaCategory) => {
    updateCoaMappingRow(primaryGroup, { category, mapping_update: "manual" });
  };

  const resetCoaMappingAuto = (primaryGroup: string) => {
    const sourceRows = buildCoaRowsForSave();
    const sample = sourceRows.find((row) => canonicalText(row.primary_group) === canonicalText(primaryGroup));
    const autoCategory = inferCoaCategory(sample || { primary_group: primaryGroup });
    updateCoaMappingRow(primaryGroup, { category: autoCategory, mapping_update: "auto" });
  };

  const updateLedgerVoucherMappingRow = (rowKey: string, patch: Partial<LedgerVoucherMappingRow>) => {
    ledgerVoucherMappingRequestVersionRef.current += 1;
    ledgerVoucherMappingAutoloadCacheRef.current = null;
    ledgerVoucherMappingInFlightRef.current.clear();
    ledgerVoucherLoadedKeyRef.current = "";
    setLedgerVoucherMappingRows((prev) =>
      prev.map((row) =>
        row.row_key === rowKey
          ? ({
              ...row,
              ...patch,
              mapping_update: patch.mapping_update || "manual",
            } as LedgerVoucherMappingRow)
          : row,
      ),
    );
  };

  const toggleLedgerVoucherMappingStatus = (rowKey: string) => {
    const current = ledgerVoucherMappingRows.find((row) => row.row_key === rowKey);
    if (!current) return;
    updateLedgerVoucherMappingRow(rowKey, {
      tds_computation_status: current.tds_computation_status === "include" ? "exclude" : "include",
      mapping_update: "manual",
    });
  };

  const updateTdsLedgerMappingRow = (rowKey: string, patch: Partial<TdsPayableLedgerMappingRow>) => {
    const lastUpdatedAt = normalizeDateTimeValue(patch.last_updated_at || new Date().toISOString());
    setTdsLedgerMappingRows((prev) =>
      prev.map((row) =>
        row.row_key === rowKey
          ? ({
              ...row,
              ...patch,
              mapping_update: patch.mapping_update || "manual",
              last_updated_at: lastUpdatedAt,
            } as TdsPayableLedgerMappingRow)
          : row,
      ),
    );
  };

  const setTdsLedgerMappingCategory = (rowKey: string, ledgerMappingCategory: LedgerMappingCategory) => {
    updateTdsLedgerMappingRow(rowKey, {
      ledger_mapping_category: ledgerMappingCategory,
      treat_as_tds_payable: isTdsPayableLedgerCategory(ledgerMappingCategory),
      mapping_update: "manual",
      last_updated_at: new Date().toISOString(),
    });
  };

  const resetTdsLedgerMappingAuto = (rowKey: string) => {
    updateTdsLedgerMappingRow(rowKey, {
      ledger_mapping_category: "unmapped",
      treat_as_tds_payable: false,
      mapping_update: "auto",
      last_updated_at: new Date().toISOString(),
    });
  };

  const buildTdsLedgerAiInput = (row: TdsPayableLedgerMappingRow): Record<string, unknown> => ({
    row_key: row.row_key,
    ledger_name: row.ledger_name,
    hierarchy: row.hierarchy,
    primary_group: row.primary_group,
    secondary_group: row.secondary_group,
    immediate_group: row.immediate_group,
    category: row.category,
    branch: row.branch,
    main_keyword: row.main_keyword,
    ledger_mapping_category: row.ledger_mapping_category,
    treat_as_tds_payable: row.treat_as_tds_payable,
    mapping_update: row.mapping_update,
  });

  const applyTdsLedgerAiSuggestion = async (rowKey: string) => {
    const row = tdsLedgerMappingRows.find((item) => item.row_key === rowKey);
    if (!row) return;
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first to run AI auto mapping.");
      return;
    }
    setTdsLedgerAiBusy((prev) => ({ ...prev, [rowKey]: true }));
    try {
      const response = await tdsApi.suggestTdsLedgerMappings(
        [buildTdsLedgerAiInput(row)],
        { company_id: scopedEntityId },
      );
      const suggestion = (Array.isArray(response?.rows) ? response.rows[0] : response?.suggestion) as TdsLedgerAiSuggestion | undefined;
      const suggestedCategory = normalizeLedgerMappingCategory(
        suggestion?.ledger_mapping_category || suggestion?.suggested_category || "other",
      ) || "other";
      updateTdsLedgerMappingRow(rowKey, {
        ledger_mapping_category: suggestedCategory,
        treat_as_tds_payable: isTdsPayableLedgerCategory(suggestedCategory),
        mapping_update: "auto",
        last_updated_at: new Date().toISOString(),
      });
      setTdsLedgerAiSuggestions((prev) => ({
        ...prev,
        [rowKey]: {
          ...(suggestion || {}),
          row_key: rowKey,
          ledger_mapping_category: suggestedCategory,
          suggested_category: suggestedCategory,
          treat_as_tds_payable: isTdsPayableLedgerCategory(suggestedCategory),
        },
      }));
      const confidence = Number(suggestion?.confidence || 0);
      const confidenceText = confidence > 0 ? ` (${Math.round(confidence * 100)}% confidence)` : "";
      const label = getLedgerMappingCategoryLabel(suggestedCategory);
      setMessage(`AI auto mapped '${row.ledger_name}' to ${label}${confidenceText}.`);
    } catch (error: any) {
      resetTdsLedgerMappingAuto(rowKey);
      setMessage(getApiErrorDetail(error) || "AI auto mapping failed. Row kept as Auto / Unmapped.");
    } finally {
      setTdsLedgerAiBusy((prev) => {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      });
    }
  };

  const applyTdsLedgerAiBulkAutoMap = async () => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first to run AI auto mapping.");
      return;
    }
    const autoRows = tdsLedgerMappingRows.filter((row) => row.mapping_update !== "manual");
    const manualCount = tdsLedgerMappingRows.length - autoRows.length;
    if (!autoRows.length) {
      setMessage("No auto-taggable ledger rows found. Manual tagged rows are skipped.");
      return;
    }
    const targetKeys = new Set(autoRows.map((row) => row.row_key));
    setTdsLedgerAiBulkRunning(true);
    setTdsLedgerAiBusy((prev) => {
      const next = { ...prev };
      autoRows.forEach((row) => {
        next[row.row_key] = true;
      });
      return next;
    });
    try {
      const response = await tdsApi.suggestTdsLedgerMappings(
        autoRows.map((row) => buildTdsLedgerAiInput(row)),
        { company_id: scopedEntityId },
      );
      const suggestions = Array.isArray(response?.rows) ? response.rows as TdsLedgerAiSuggestion[] : [];
      const suggestionsByKey = new Map<string, TdsLedgerAiSuggestion>();
      suggestions.forEach((suggestion) => {
        const key = String(suggestion?.row_key || "").trim();
        if (key) suggestionsByKey.set(key, suggestion);
      });
      const lastUpdatedAt = normalizeDateTimeValue(new Date().toISOString());
      const categoryByRowKey = new Map<string, LedgerMappingCategory>();
      autoRows.forEach((row) => {
        const suggestion = suggestionsByKey.get(row.row_key);
        const suggestedCategory = normalizeLedgerMappingCategory(
          suggestion?.ledger_mapping_category || suggestion?.suggested_category || "other",
        ) || "other";
        categoryByRowKey.set(row.row_key, suggestedCategory);
      });
      const mappedCount = Array.from(categoryByRowKey.values()).filter((category) => category !== "unmapped").length;
      setTdsLedgerMappingRows((prev) =>
        prev.map((row) => {
          if (!targetKeys.has(row.row_key) || row.mapping_update === "manual") return row;
          const suggestedCategory = categoryByRowKey.get(row.row_key) || "other";
          return {
            ...row,
            ledger_mapping_category: suggestedCategory,
            treat_as_tds_payable: isTdsPayableLedgerCategory(suggestedCategory),
            mapping_update: "auto",
            last_updated_at: lastUpdatedAt,
          };
        }),
      );
      setTdsLedgerAiSuggestions((prev) => {
        const next = { ...prev };
        suggestionsByKey.forEach((suggestion, rowKey) => {
          const suggestedCategory = normalizeLedgerMappingCategory(
            suggestion?.ledger_mapping_category || suggestion?.suggested_category || "other",
          ) || "other";
          next[rowKey] = {
            ...suggestion,
            row_key: rowKey,
            ledger_mapping_category: suggestedCategory,
            suggested_category: suggestedCategory,
            treat_as_tds_payable: isTdsPayableLedgerCategory(suggestedCategory),
          };
        });
        return next;
      });
      setMessage(
        `AI auto mapped ${mappedCount} ledger row(s).` +
        (manualCount ? ` Skipped ${manualCount} manual row(s).` : ""),
      );
    } catch (error: any) {
      setMessage(getApiErrorDetail(error) || "AI auto ledger mapping failed.");
    } finally {
      setTdsLedgerAiBulkRunning(false);
      setTdsLedgerAiBusy((prev) => {
        const next = { ...prev };
        autoRows.forEach((row) => {
          delete next[row.row_key];
        });
        return next;
      });
    }
  };

  const buildTdsKeywordAiInput = (row: TdsPayableLedgerMappingRow): Record<string, unknown> => ({
    ...buildTdsLedgerAiInput(row),
    main_keyword: row.main_keyword,
  });

  const applyTdsKeywordAiSuggestion = async (rowKey: string) => {
    const row = tdsLedgerMappingRows.find((item) => item.row_key === rowKey);
    if (!row) return;
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first to run AI keyword mapping.");
      return;
    }
    if (!tdsKeywordOptions.length) {
      setMessage("No Main Keyword dropdown options available. Add/load Applicability Rules first.");
      return;
    }
    setTdsKeywordAiBusy((prev) => ({ ...prev, [rowKey]: true }));
    try {
      const response = await tdsApi.suggestTdsKeywordMappings(
        [buildTdsKeywordAiInput(row)],
        { company_id: scopedEntityId, fy: tdsKeywordFy },
        { allowed_keywords: tdsKeywordOptions, restrict_to_allowed_keywords: true },
      );
      const suggestion = (Array.isArray(response?.rows) ? response.rows[0] : response?.suggestion) as TdsKeywordAiSuggestion | undefined;
      const suggestedKeyword = normalizeMainKeywordValue(
        suggestion?.main_keyword || suggestion?.suggested_keyword || "",
      );
      updateTdsLedgerMappingRow(rowKey, {
        main_keyword: suggestedKeyword,
        mapping_update: "auto",
        last_updated_at: new Date().toISOString(),
      });
      setTdsKeywordAiSuggestions((prev) => ({
        ...prev,
        [rowKey]: {
          ...(suggestion || {}),
          row_key: rowKey,
          main_keyword: suggestedKeyword,
          suggested_keyword: suggestedKeyword,
          keyword_label: suggestedKeyword,
        },
      }));
      const confidence = Number(suggestion?.confidence || 0);
      const confidenceText = confidence > 0 ? ` (${Math.round(confidence * 100)}% confidence)` : "";
      setMessage(suggestedKeyword
        ? `AI auto mapped '${row.ledger_name}' to ${suggestedKeyword}${confidenceText}.`
        : `AI did not find a keyword for '${row.ledger_name}'. Row kept as Auto / Unmapped.`);
    } catch (error: any) {
      setMessage(getApiErrorDetail(error) || "AI keyword mapping failed. Existing keyword mapping was kept.");
    } finally {
      setTdsKeywordAiBusy((prev) => {
        const next = { ...prev };
        delete next[rowKey];
        return next;
      });
    }
  };

  const applyTdsKeywordAiBulkAutoMap = async () => {
    const scopedEntityId = getSelectedEntityContext() || entityId;
    if (!scopedEntityId) {
      setMessage("Select an entity/company first to run AI keyword mapping.");
      return;
    }
    const autoRows = tdsLedgerMappingRows.filter((row) => row.mapping_update !== "manual");
    const manualCount = tdsLedgerMappingRows.length - autoRows.length;
    if (!autoRows.length) {
      setMessage("No auto-taggable keyword rows found. Manual tagged rows are skipped.");
      return;
    }
    if (!tdsKeywordOptions.length) {
      setMessage("No Main Keyword dropdown options available. Add/load Applicability Rules first.");
      return;
    }
    const targetKeys = new Set(autoRows.map((row) => row.row_key));
    setTdsKeywordAiBulkRunning(true);
    setTdsKeywordAiBusy((prev) => {
      const next = { ...prev };
      autoRows.forEach((row) => {
        next[row.row_key] = true;
      });
      return next;
    });
    try {
      const response = await tdsApi.suggestTdsKeywordMappings(
        autoRows.map((row) => buildTdsKeywordAiInput(row)),
        { company_id: scopedEntityId, fy: tdsKeywordFy },
        { allowed_keywords: tdsKeywordOptions, restrict_to_allowed_keywords: true },
      );
      const suggestions = Array.isArray(response?.rows) ? response.rows as TdsKeywordAiSuggestion[] : [];
      const suggestionsByKey = new Map<string, TdsKeywordAiSuggestion>();
      suggestions.forEach((suggestion) => {
        const key = String(suggestion?.row_key || "").trim();
        if (key) suggestionsByKey.set(key, suggestion);
      });
      const lastUpdatedAt = normalizeDateTimeValue(new Date().toISOString());
      const keywordByRowKey = new Map<string, string>();
      autoRows.forEach((row) => {
        const suggestion = suggestionsByKey.get(row.row_key);
        const suggestedKeyword = normalizeMainKeywordValue(
          suggestion?.main_keyword || suggestion?.suggested_keyword || "",
        );
        keywordByRowKey.set(row.row_key, suggestedKeyword);
      });
      const mappedCount = Array.from(keywordByRowKey.values()).filter((keyword) => keyword.length > 0).length;
      const unmappedCount = autoRows.length - mappedCount;
      setTdsLedgerMappingRows((prev) =>
        prev.map((row) => {
          if (!targetKeys.has(row.row_key) || row.mapping_update === "manual") return row;
          return {
            ...row,
            main_keyword: keywordByRowKey.get(row.row_key) || "",
            mapping_update: "auto",
            last_updated_at: lastUpdatedAt,
          };
        }),
      );
      setTdsKeywordAiSuggestions((prev) => {
        const next = { ...prev };
        suggestionsByKey.forEach((suggestion, rowKey) => {
          const suggestedKeyword = normalizeMainKeywordValue(
            suggestion?.main_keyword || suggestion?.suggested_keyword || "",
          );
          next[rowKey] = {
            ...suggestion,
            row_key: rowKey,
            main_keyword: suggestedKeyword,
            suggested_keyword: suggestedKeyword,
            keyword_label: suggestedKeyword,
          };
        });
        return next;
      });
      setMessage(
        `AI auto mapped ${mappedCount} keyword row(s).` +
        (unmappedCount ? ` ${unmappedCount} row(s) kept unmapped.` : "") +
        (manualCount ? ` Skipped ${manualCount} manual row(s).` : ""),
      );
    } catch (error: any) {
      setMessage(getApiErrorDetail(error) || "AI auto keyword mapping failed.");
    } finally {
      setTdsKeywordAiBulkRunning(false);
      setTdsKeywordAiBusy((prev) => {
        const next = { ...prev };
        autoRows.forEach((row) => {
          delete next[row.row_key];
        });
        return next;
      });
    }
  };

  const setTdsLedgerMainKeyword = (rowKey: string, mainKeyword: string) => {
    updateTdsLedgerMappingRow(rowKey, {
      main_keyword: normalizeMainKeywordValue(mainKeyword),
      mapping_update: "manual",
      last_updated_at: new Date().toISOString(),
    });
  };

  const startLedgerTransactionMapEdit = (row: LedgerPreviewRow) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    const meta = ledgerTransactionMapMetaByRowId.get(rowId);
    const current = String((row as any)?.transaction_map || "").trim();
    const currentEffect = normalizeLedgerTransactionEffect((row as any)?.transaction_effect);
    const suggestedEffect = ledgerTransactionEffectByRowId.get(rowId) || "";
    setLedgerTransactionMapEditing((prev) => ({ ...prev, [rowId]: true }));
    setLedgerTransactionMapDrafts((prev) => ({ ...prev, [rowId]: current || meta?.suggestedTag || "" }));
    setLedgerTransactionEffectDrafts((prev) => ({ ...prev, [rowId]: currentEffect || suggestedEffect }));
  };

  const cancelLedgerTransactionMapEdit = (rowId: string) => {
    setLedgerTransactionMapEditing((prev) => {
      if (!prev[rowId]) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setLedgerTransactionMapDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, rowId)) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setLedgerTransactionEffectDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, rowId)) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  };

  const commitLedgerTransactionMapEdit = (row: LedgerPreviewRow) => {
    const rowId = String((row as any)?.__row_id || "").trim();
    if (!rowId) return;
    const sourceRowIds = Array.isArray((row as any)?.__transaction_source_row_ids)
      ? ((row as any).__transaction_source_row_ids as unknown[])
        .map((value) => String(value || "").trim())
        .filter(Boolean)
      : [];
    const targetRowIds = new Set<string>(sourceRowIds.length ? sourceRowIds : [rowId]);
    const mapValue = String(ledgerTransactionMapDrafts[rowId] || "").trim();
    const effectValue = normalizeLedgerTransactionEffect(ledgerTransactionEffectDrafts[rowId])
      || normalizeLedgerTransactionEffect((row as any)?.transaction_effect)
      || ledgerTransactionEffectByRowId.get(rowId)
      || "";
    const scopeLabel = buildLedgerTransactionScopeLabel(row as Record<string, unknown>);
    const remarksValue = mapValue
      ? `Mapped ${mapValue} for ${scopeLabel}`
      : "";
    setLedgerTransactionSourceOverrides((prev) => {
      const next = { ...prev };
      targetRowIds.forEach((targetRowId) => {
        if (!targetRowId) return;
        next[targetRowId] = {
          transaction_map: mapValue,
          transaction_effect: effectValue,
          transaction_map_remarks: remarksValue,
        };
      });
      return next;
    });
    setLedgerTransactionMapEditing((prev) => {
      if (!prev[rowId]) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setLedgerTransactionMapDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, rowId)) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
    setLedgerTransactionEffectDrafts((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, rowId)) return prev;
      const next = { ...prev };
      delete next[rowId];
      return next;
    });
  };

  const applyTdsLedgerBulkAction = () => {
    const visibleSelectedKeys = filteredTdsLedgerRows
      .map((row) => row.row_key)
      .filter((key) => tdsLedgerSelection[key]);
    if (!visibleSelectedKeys.length) {
      setMessage("Select at least one ledger row first.");
      return;
    }
    const selectedCategory = tdsLedgerBulkAction;
    const markAsPayable = isTdsPayableLedgerCategory(selectedCategory);
    const selectedSet = new Set(visibleSelectedKeys);
    const lastUpdatedAt = normalizeDateTimeValue(new Date().toISOString());
    setTdsLedgerMappingRows((prev) =>
      prev.map((row) =>
        selectedSet.has(row.row_key)
          ? {
              ...row,
              ledger_mapping_category: selectedCategory,
              treat_as_tds_payable: markAsPayable,
              mapping_update: "manual",
              last_updated_at: lastUpdatedAt,
            }
          : row,
      ),
    );
    setTdsLedgerSelection({});
    const selectedLabel = getLedgerMappingCategoryLabel(selectedCategory);
    setMessage(selectedCategory === "unmapped"
      ? `Cleared mapping for ${visibleSelectedKeys.length} selected ledger row(s).`
      : `Mapped ${visibleSelectedKeys.length} selected ledger row(s) to ${selectedLabel}.`);
  };

  const applyTdsKeywordBulkAction = () => {
    const visibleSelectedKeys = filteredTdsKeywordRows
      .map((row) => row.row_key)
      .filter((key) => tdsKeywordSelection[key]);
    if (!visibleSelectedKeys.length) {
      setMessage("Select at least one keyword mapping row first.");
      return;
    }
    const selectedKeyword = normalizeMainKeywordValue(tdsKeywordBulkAction);
    if (!selectedKeyword) {
      setMessage("Select Main Keyword first, then apply.");
      return;
    }
    const selectedSet = new Set(visibleSelectedKeys);
    const lastUpdatedAt = normalizeDateTimeValue(new Date().toISOString());
    setTdsLedgerMappingRows((prev) =>
      prev.map((row) =>
        selectedSet.has(row.row_key)
          ? {
              ...row,
              main_keyword: selectedKeyword,
              mapping_update: "manual",
              last_updated_at: lastUpdatedAt,
            }
          : row,
      ),
    );
    setTdsKeywordSelection({});
    setMessage(`Applied Main Keyword '${selectedKeyword}' to ${visibleSelectedKeys.length} selected row(s).`);
  };

  const clearTdsKeywordBulkAction = () => {
    const visibleSelectedKeys = filteredTdsKeywordRows
      .map((row) => row.row_key)
      .filter((key) => tdsKeywordSelection[key]);
    if (!visibleSelectedKeys.length) {
      setMessage("Select at least one keyword mapping row first.");
      return;
    }
    const selectedSet = new Set(visibleSelectedKeys);
    const lastUpdatedAt = normalizeDateTimeValue(new Date().toISOString());
    setTdsLedgerMappingRows((prev) =>
      prev.map((row) =>
        selectedSet.has(row.row_key)
          ? {
              ...row,
              main_keyword: "",
              mapping_update: "manual",
              last_updated_at: lastUpdatedAt,
            }
          : row,
      ),
    );
    setTdsKeywordSelection({});
    setMessage(`Removed keyword mapping for ${visibleSelectedKeys.length} selected row(s).`);
  };

  const openCoaSaveSummary = async () => {
    if (!validation || !validation.upload_id) {
      setMessage("Please validate an upload first, then open save summary.");
      return;
    }
    const validationJobId = String((validation as any)?.validation_job_id || "").trim();
    const useServerSummaryRows = Boolean((validation as any)?.preview_truncated && validationJobId);
    const summaryPreviewLimit = useServerSummaryRows ? 2500 : 0;
    const effectiveRows = buildCoaRowsForSave();
    if (!useServerSummaryRows && !effectiveRows.length) {
      setMessage("No preview rows available to summarize.");
      return;
    }
    try {
      setCoaSummarySubmitting(true);
      const response = await tdsApi.getChartOfAccountsSaveSummary(
        useServerSummaryRows ? [] : effectiveRows,
        { company_id: entityId || undefined },
        useServerSummaryRows ? { validation_job_id: validationJobId, preview_limit: summaryPreviewLimit } : undefined,
      );
      const items = ((response?.items || []) as CoaSaveSummaryItem[]).map((item) => ({
        ...item,
        immediate_group: String((item as any).immediate_group || ""),
        category: (normalizeCoaCategory(item.category) || "Expense") as CoaCategory,
        mapping_update: (String(item.mapping_update || "auto").toLowerCase() === "manual" ? "manual" : "auto") as CoaMappingUpdate,
      }));
      const scannedRows = Number((response as any)?.source_scanned_rows || items.length);
      const totalRows = Number((response as any)?.source_total_rows || scannedRows);
      const isSummaryPreviewTruncated = Boolean((response as any)?.preview_truncated);
      const sourceRows = useServerSummaryRows
        ? withChartOfAccountsUiRows(items.map((item) => (item.new_data || {}) as Record<string, unknown>), {
            fallbackBranchName: uploadBranchFallback,
            defaultDataSource: resolveTransactionDataSource(active),
            defaultUploadedBy: resolveUploadActor(),
            defaultLastUpdatedAt: new Date().toISOString(),
          })
        : effectiveRows;
      setCoaSummaryItems(items);
      setCoaSummarySourceRows(sourceRows);
      setCoaSummarySelection({});
      setCoaSummarySearch("");
      setCoaSummaryCategoryFilter("all");
      setCoaSummaryPage(1);
      setCoaDuplicateSaveMode("overwrite");
      setCoaSummaryOpen(true);
      if (useServerSummaryRows) {
        setMessage(
          isSummaryPreviewTruncated
            ? `Loaded COA save summary preview rows ${items.length} (scanned ${scannedRows} of ${totalRows}). Confirm Save will commit full validated dataset.`
            : `Loaded server COA save summary for full validated dataset. Rows: ${items.length}.`,
        );
      }
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || "Could not prepare COA save summary.");
    } finally {
      setCoaSummarySubmitting(false);
    }
  };

  const toggleCoaSummaryRow = (localId: string, checked: boolean) => {
    setCoaSummarySelection((prev) => ({ ...prev, [localId]: checked }));
  };

  const applyCoaSummaryCategorySelection = (category: CoaSaveSummaryCategory, checked: boolean) => {
    setCoaSummarySelection((prev) => {
      const next = { ...prev };
      coaSummaryItems
        .filter((item) => item.summary_category === category)
        .forEach((item) => {
          next[item.local_id] = checked;
        });
      return next;
    });
  };

  const applyCoaSummaryGlobalSelection = (checked: boolean) => {
    setCoaSummarySelection((prev) => {
      const next = { ...prev };
      coaSummaryItems.forEach((item) => {
        next[item.local_id] = checked;
      });
      return next;
    });
  };

  const exportCoaSaveSummaryXlsx = () => {
    const rowsToExport = coaSummaryFiltered;
    if (!rowsToExport.length) {
      setMessage("No COA summary rows available to export.");
      return;
    }
    try {
      setCoaExportingSummary(true);
      const exportRows = rowsToExport.map((row) => ({
        Row: row.row_no,
        "Record Key": row.record_key,
        "Ledger Name": row.ledger_name,
        Hierarchy: row.hierarchy,
        "Primary Group": row.primary_group,
        "Secondary Group": row.secondary_group,
        "Immediate Group": row.immediate_group,
        Category: row.category,
        Update: row.mapping_update,
        Status: row.status,
        "Summary Status": row.summary_status,
        "Changed Fields": row.changed_fields.join(", "),
        "Validation Errors": row.validation_errors.join("; "),
      }));
      const worksheet = XLSX.utils.json_to_sheet(exportRows);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "COA Save Summary");
      const binary = XLSX.write(workbook, { bookType: "xlsx", type: "array" });
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const blob = new Blob([binary], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
      downloadBlob(blob, `coa_save_summary_${stamp}.xlsx`);
      setMessage(`Exported ${exportRows.length} COA summary rows to Excel.`);
    } catch (error: any) {
      setMessage(error?.message || "COA summary export failed.");
    } finally {
      setCoaExportingSummary(false);
    }
  };

  const confirmCoaSaveSelected = async () => {
    if (coaSummarySubmitting) return;
    const selected = coaSummaryItems.filter((item) => coaSummarySelection[item.local_id] && item.saveable);
    if (!selected.length) {
      setMessage("Select at least one valid COA row to save.");
      return;
    }
    if (!window.confirm(`Confirm save for ${selected.length} selected Chart of Accounts row(s)?`)) return;
    const selectedIds = new Set(selected.map((item) => item.local_id));
    const rowsToSave = coaSummaryItems
      .map((item, index) => ({ item, row: coaSummarySourceRows[index] }))
      .filter((entry) => selectedIds.has(entry.item.local_id))
      .map((entry) => entry.row)
      .filter(Boolean)
      .map((row) => normalizeChartOfAccountsRowShape(row || {}));
    if (!rowsToSave.length) {
      setMessage("No selected rows available to save.");
      return;
    }
    const hasDuplicate = selected.some((item) => item.summary_category === "duplicate" || item.summary_category === "modified");
    const mode: "prompt" | "overwrite" | "append" = hasDuplicate ? coaDuplicateSaveMode : "prompt";
    startSaveProgressPopup(`Saving ${selected.length} selected Chart of Accounts row(s)...`);
    updateSaveProgressPopup(18, "Preparing selected COA rows...");
    let saveSucceeded = false;
    try {
      setCoaSummarySubmitting(true);
      updateSaveProgressPopup(58, "Saving selected COA rows to server...");
      const response = await saveRows(mode, rowsToSave);
      if (!response) return;
      setCoaSummaryOpen(false);
      setCoaSummaryItems([]);
      setCoaSummarySourceRows([]);
      setCoaSummarySelection({});
      updateSaveProgressPopup(90, "Refreshing saved preview...");
      const refreshed = await loadSavedChartOfAccounts({ silent: true });
      const refreshedRows = Number(refreshed?.count || 0);
      setMessage(`COA saved. Inserted ${response?.inserted || 0}, skipped ${response?.skipped || 0}. Preview refreshed${refreshed ? ` (rows: ${refreshedRows})` : ""}.`);
      saveSucceeded = true;
    } catch (error: any) {
      setMessage(error?.response?.data?.detail || error?.message || "COA save failed.");
    } finally {
      setCoaSummarySubmitting(false);
      if (saveSucceeded) {
        completeSaveProgressPopup();
      } else {
        resetSaveProgressPopup();
      }
    }
  };

  const addKeywordRow = () => {
    setKeywordError("");
    setKeywordMessage("");
    setKeywordEditableRows((prev) => {
      if (!keywordNatureOptions.length) {
        setKeywordError(`No Nature of Transaction found in Applicability Rules for ${keywordSelectedYear}.`);
        return prev;
      }
      const selectedNatures = new Set(
        prev
          .filter((row) => isSameFinancialYear(row.financial_year, keywordSelectedYear) && row.status !== "deleted")
          .map((row) => row.nature.trim().toLowerCase())
          .filter(Boolean),
      );
      const availableOptions = keywordNatureOptions.filter((option) => !selectedNatures.has(option.trim().toLowerCase()));
      if (!availableOptions.length) {
        setKeywordError(`All Nature of Transaction options are already used for ${keywordSelectedYear}.`);
        return prev;
      }
      const nextNature = availableOptions[0] || "";
      return [
        {
          local_id: `kw-ledger-new-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
          record_key: "",
          nature: nextNature,
          keywords: "",
          financial_year: keywordSelectedYear,
          status: "active",
          is_new: true,
          is_editing: true,
        },
        ...prev,
      ];
    });
  };

  const updateKeywordRow = (localId: string, patch: Partial<KeywordEditableRow>) => {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        const next = { ...row, ...patch };
        if (patch.status && patch.status !== "deleted") next.pre_delete_status = undefined;
        return next;
      }),
    );
  };

  const setKeywordInputDraft = (localId: string, value: string) => {
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: value }));
  };

  const addKeywordTokens = (localId: string, rawValue: string) => {
    const incoming = normalizeKeywordCsv(rawValue);
    if (!incoming) return;
    setKeywordEditableRows((prev) =>
      prev.map((row) =>
        row.local_id === localId
          ? { ...row, keywords: mergeKeywordCsv(row.keywords, incoming) }
          : row),
    );
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: "" }));
  };

  const removeKeywordToken = (localId: string, tokenIndex: number) => {
    setKeywordEditableRows((prev) =>
      prev.map((row) => {
        if (row.local_id !== localId) return row;
        const tokens = keywordCsvToList(row.keywords);
        if (tokenIndex < 0 || tokenIndex >= tokens.length) return row;
        tokens.splice(tokenIndex, 1);
        return { ...row, keywords: tokens.join(", ") };
      }),
    );
  };

  const startKeywordRowEdit = (localId: string) => {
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
  };

  const cancelKeywordRowEdit = (localId: string) => {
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
  };

  const commitKeywordRowEdit = (localId: string) => {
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
          : row),
    );
    setKeywordInputDrafts((prev) => ({ ...prev, [localId]: "" }));
  };

  const toggleKeywordRowDelete = (localId: string) => {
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
  };

  const saveKeywordMappings = async () => {
    setKeywordError("");
    setKeywordMessage("");
    const rowsToSave = keywordEditableRows.filter((row) => isSameFinancialYear(row.financial_year, keywordSelectedYear));
    if (!rowsToSave.length) {
      setKeywordError("No keyword rows available for selected year.");
      return;
    }
    const invalid = rowsToSave.find((row) => row.status === "active" && (!row.nature.trim() || !keywordCsvToList(row.keywords).length));
    if (invalid) {
      setKeywordError("Nature of Transaction and Keywords are required for active rows.");
      return;
    }
    const invalidNature = rowsToSave.find(
      (row) =>
        row.status !== "deleted"
        && row.nature.trim()
        && !keywordNatureOptions.some((option) => option.trim().toLowerCase() === row.nature.trim().toLowerCase()),
    );
    if (invalidNature) {
      setKeywordError("Nature of Transaction must be selected from Applicability Rules.");
      return;
    }
    const activeNatureSet = new Set<string>();
    for (const row of rowsToSave) {
      if (row.status === "deleted") continue;
      const key = row.nature.trim().toLowerCase();
      if (!key) continue;
      if (activeNatureSet.has(key)) {
        setKeywordError(`Nature of Transaction "${row.nature}" is already selected. Select each nature only once.`);
        return;
      }
      activeNatureSet.add(key);
    }
    const queue = rowsToSave.filter((row) => !(row.status === "deleted" && !row.record_key.trim()));
    if (!queue.length) {
      setKeywordMessage("No database rows to save for selected year.");
      return;
    }
    const scopedEntityId = getSelectedEntityContext() || entityId || undefined;
    setKeywordSaving(true);
    try {
      const usedKeys = new Set<string>();
      for (let idx = 0; idx < queue.length; idx += 1) {
        const row = queue[idx];
        const fallbackNature = row.nature.trim() || row.record_key.trim() || `row-${idx + 1}`;
        const slug = slugifyKey(fallbackNature) || `row_${idx + 1}`;
        const baseKey = row.record_key.trim() || `keyword-${keywordSelectedYear}-${slug}`;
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
            financial_year: row.financial_year.trim() || keywordSelectedYear,
            keywords: keywordCsvToList(row.keywords),
          },
          row.status,
          scopedEntityId,
        );
      }
      await loadLedgerKeywordMasters({ silent: true });
      setKeywordMessage("Keyword mappings saved entity-wise and synced with Master Configuration.");
    } catch (error: any) {
      setKeywordError(error?.response?.data?.detail || error?.message || "Unable to save keyword mappings.");
    } finally {
      setKeywordSaving(false);
    }
  };

  const selectIngestionTab = (nextTab: IngestionType) => {
    if (nextTab === active) return;
    setTracesConsoFetchOpen(false);
    setActive(nextTab);
    setShouldAutoLoadLedgerSavedData(true);
    setValidation(null);
    setPreviewRows([]);
    setTxLoadedKeys([]);
    setLedgerLoadedKeys([]);
    setSplitEntryRows([]);
    setSplitEntryDirty(false);
    setMergeEntryRows([]);
    setMergeEntryDirty(false);
    setFinalFlowRows([]);
    setFinalFlowDirty(false);
    setCoaSearch("");
    setCoaFilters({});
    setTdsLedgerFilters({});
    setTdsKeywordFilters({});
    setCoaViewTab("preview");
    setCoaMappingRows([]);
    setLedgerCoaPreviewRows([]);
    setTdsLedgerMappingRows([]);
    setTdsLedgerSavedMappings([]);
    setTdsLedgerSelection({});
    setTdsKeywordSelection({});
    setTdsKeywordOptions([]);
    setTdsKeywordFy(normalizeFinancialYearLabel(getCurrentFinancialYearLabel()));
    setTdsKeywordBulkAction("");
    setTdsLedgerBulkAction("tds_payable");
    setLedgerVoucherMappingRows([]);
    setLedgerVoucherSavedMappings([]);
    setLedgerViewTab("preview");
    setLedgerTransactionMapEditing({});
    setLedgerTransactionMapDrafts({});
    setLedgerNarrationExpanded({});
    setSplitLedgerNarrationExpanded({});
    setMergeLedgerNarrationExpanded({});
    setFinalFlowLedgerNarrationExpanded({});
    setKeywordMessage("");
    setKeywordError("");
    setKeywordInputDrafts({});
    setCoaEditingPrimary("");
    setCoaSummaryOpen(false);
    setCoaSummaryItems([]);
    setCoaSummarySourceRows([]);
    setCoaSummarySelection({});
    setCoaSummarySearch("");
    setCoaSummaryCategoryFilter("all");
    setCoaSummaryPage(1);
    setTxRowEditing({});
    setTxRowDrafts({});
    setTxRowBaselines({});
    setTxRowUndoSnapshots({});
    setSplitTxRowEditing({});
    setSplitTxRowDrafts({});
    setSplitTxRowBaselines({});
    setSplitTxRowUndoSnapshots({});
    setMergeTxRowEditing({});
    setMergeTxRowDrafts({});
    setMergeTxRowBaselines({});
    setMergeTxRowUndoSnapshots({});
    setFinalFlowTxRowEditing({});
    setFinalFlowTxRowDrafts({});
    setFinalFlowTxRowBaselines({});
    setFinalFlowTxRowUndoSnapshots({});
    setSplitEntryActiveSession(null);
    setSplitEntryExpandedParents({});
    setMergeEntryActiveSession(null);
    setMergeEntryExpandedParents({});
    setFinalFlowActiveSession(null);
    setFinalFlowExpandedParents({});
    setMergeEntryPopupOpen(false);
    setMergeEntryPopupRightRowIds({});
    setMergeEntryPopupMergedRows([]);
    setMergeEntryPopupMergedSourceRowIds([]);
    setMergeEntrySelectedFirstLevelEdoxIds([]);
    setLedgerBalanceFilters({});
    setLedgerReportFilters({});
    setTxFilters({});
    setTxSearch("");
    setMergeLeftRowFilters({});
    setMergeRightRowFilters({});
    setMergeLeftTotalsFilters({});
    setMergeRightTotalsFilters({});
    setMergeLeftHiddenRowColumns({});
    setMergeRightHiddenRowColumns({});
    setMergeLeftHiddenTotalsColumns({});
    setMergeRightHiddenTotalsColumns({});
    setStructuredData(null);
    setMessage("");
    setCoaDeleteConfirm({ open: false, record_keys: [], total_rows: 0 });
    if (!coaDeleting) {
      resetDeleteProgressPopup();
    }
    setProgress(0);
    setValidationProgressText("");
    setValidationEtaText("");
    setValidationEtaSeconds(null);
    setServerPagedPreviewRows([]);
    setServerPagedPreviewTotal(0);
    setServerPagedPreviewLoading(false);
    setServerPagedPreviewError("");
    setTxSummaryOpen(false);
    setTxSummaryItems([]);
    setTxSummarySelection({});
    setTxSummarySourceRows([]);
  };

  const hasPreviewData = isTracesMode
    ? Boolean((structuredData?.challans || []).length || (structuredData?.deductees || []).length || previewRows.length)
    : isLedgerMode
      ? ledgerRows.length > 0 || ledgerBalanceRows.length > 0 || ledgerVoucherRows.length > 0 || ledgerReportRows.length > 0
      : isChartOfAccountsMode
        ? chartOfAccountsRows.length > 0 || coaMappingRows.length > 0 || filteredTdsLedgerRows.length > 0
        : txRows.length > 0;
  const canExportActiveLedgerView = useMemo(() => {
    if (!isLedgerMode) return false;
    if (isLedgerPreviewLikeTab) return ledgerRows.length > 0;
    if (ledgerViewTab === "balance") return filteredLedgerBalanceRows.length > 0;
    if (ledgerViewTab === "voucher_mapping") return ledgerVoucherRows.length > 0;
    if (ledgerViewTab === "transactions") return ledgerTransactionRows.length > 0;
    if (ledgerViewTab === "keyword") return keywordEditableRows.length > 0;
    if (ledgerViewTab === "report") {
      if (ledgerReportViewType === "debit_credit_diff") return ledgerReportSummaryFilteredRows.length > 0;
      if (ledgerReportViewType === "ledger_balance_difference") return ledgerBalanceDifferenceRows.length > 0;
      if (ledgerReportViewType === "row_level_changed_invalid") return ledgerChangedInvalidReportRows.length > 0;
      if (ledgerReportViewType === "blank_vch_no") return ledgerBlankVoucherReportRows.length > 0;
      return ledgerExclusionFilteredRows.length > 0;
    }
    return false;
  }, [
    isLedgerMode,
    ledgerViewTab,
    ledgerRows.length,
    filteredLedgerBalanceRows.length,
    ledgerVoucherRows.length,
    ledgerTransactionRows.length,
    keywordEditableRows.length,
    ledgerReportViewType,
    ledgerReportSummaryFilteredRows.length,
    ledgerBalanceDifferenceRows.length,
    ledgerChangedInvalidReportRows.length,
    ledgerBlankVoucherReportRows.length,
    ledgerExclusionFilteredRows.length,
  ]);
  const hasValidationStage = Boolean(validation);
  const hasUploadStage = Boolean(file || hasValidationStage || hasPreviewData || uploading || saving);
  const ingestionStepIndex = hasPreviewData ? 2 : hasValidationStage ? 1 : hasUploadStage ? 0 : -1;
  const ingestionWorkflowSteps = ["Upload", "Validate", "Preview"] as const;
  const canDownloadTdl = isChartOfAccountsMode && booksDataSource === "tally";

  return (
    <div className="space-y-4 tds-data-ingest-page">
      <PageCard
        showAmountToggle={false}
        unstyled
        className="bg-transparent"
        headerClassName="px-0 pt-0 pb-3 [&_h2]:text-2xl"
        contentClassName="p-0"
        title="Data Ingestion"
        subtitle={entityDisplayName}
        actions={tracesConsoFetchOpen ? null : (
          <div className="hidden items-center gap-4 md:flex">
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-50 text-cyan-700">
              <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 16.5a3.5 3.5 0 0 0-1.5-6.66A5.5 5.5 0 0 0 8 9.5" />
                <path d="M7.5 19.5A3.5 3.5 0 0 1 7 12.56" />
                <path d="M12 9v10" />
                <path d="m8.5 12.5 3.5-3.5 3.5 3.5" />
              </svg>
            </div>
            <div className="flex items-center gap-2">
              {ingestionWorkflowSteps.map((label, index) => {
                const done = ingestionStepIndex > index;
                const activeStep = ingestionStepIndex === index;
                const dotClasses = done
                  ? "border-cyan-600 bg-cyan-600 text-white"
                  : activeStep
                    ? "border-cyan-600 bg-cyan-50 text-cyan-700"
                    : "border-slate-300 bg-white text-slate-400";
                const textClasses = done || activeStep ? "text-slate-700" : "text-slate-400";
                const connectorClasses = done ? "border-cyan-500" : "border-slate-300";
                return (
                  <div key={`ingestion-step-${label}`} className="flex items-center gap-2">
                    <span className={`inline-flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-semibold ${dotClasses}`}>
                      {done ? (
                        <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <path d="m3.5 8 2.7 2.8 6.3-6.3" />
                        </svg>
                      ) : (
                        index + 1
                      )}
                    </span>
                    <span className={`text-xs font-semibold ${textClasses}`}>{label}</span>
                    {index < ingestionWorkflowSteps.length - 1 ? <span className={`w-7 border-t border-dashed ${connectorClasses}`} /> : null}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      >
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {ingestionGroupTabs.map((tab) => {
              const isConsoFetchTab = tab.key === "traces_conso_fetch";
              const isActiveTab = isConsoFetchTab
                ? tracesConsoFetchOpen
                : !tracesConsoFetchOpen && (tab.key === "books_data"
                  ? activeGroup === "books_data"
                  : active === tab.key);
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    if (isConsoFetchTab) {
                      setTracesConsoFetchOpen((prev) => !prev);
                      return;
                    }
                    setTracesConsoFetchOpen(false);
                    if (tab.key === "books_data") {
                      selectIngestionTab(activeGroup === "books_data" ? active : "transactions");
                      return;
                    }
                    if (tab.key === "traces" || tab.key === "tds_working") {
                      selectIngestionTab(tab.key);
                    }
                  }}
                  className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-semibold transition-all duration-200 ${
                    isActiveTab
                      ? "border-cyan-200 bg-gradient-to-r from-cyan-100 via-sky-100 to-indigo-100 text-cyan-900 shadow-sm ring-1 ring-cyan-200"
                      : "border-slate-300 bg-white text-slate-700 hover:border-cyan-300 hover:bg-cyan-50 hover:text-cyan-800"
                  }`}
                  title={tab.hint}
                >
                  <TdsIcon name={tab.icon} className="h-4 w-4" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          {!tracesConsoFetchOpen && (
            <button
              type="button"
              onClick={() => setBooksDataWrapperExpanded((prev) => !prev)}
              className="ml-auto inline-flex items-center gap-1 bg-transparent px-1 py-1 text-xs font-semibold text-slate-700 transition hover:text-cyan-800"
              title={booksDataWrapperExpanded ? "Collapse current ingestion section" : "Expand current ingestion section"}
            >
              <span>{booksDataWrapperExpanded ? "Collapse" : "Expand"}</span>
              <svg
                viewBox="0 0 16 16"
                className="h-3.5 w-3.5"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                {booksDataWrapperExpanded ? <path d="m4 10 4-4 4 4" /> : <path d="m4 6 4 4 4-4" />}
              </svg>
            </button>
          )}
        </div>

        {tracesConsoFetchOpen && (
          <TracesConsoFetchSection entityId={entityId} entityDisplayName={entityDisplayName} />
        )}

        {!tracesConsoFetchOpen && (
          <>
        {activeGroup === "books_data" && (
          <div className={`mt-3 rounded-2xl border border-slate-200 bg-gradient-to-b from-white to-slate-50/80 p-3 transition-all ${booksDataWrapperExpanded ? "" : "pb-2"}`}>
            <p className="text-xs font-semibold uppercase tracking-[0.15em] text-violet-700">Books Data</p>
            <p className="mt-2 text-sm font-semibold text-slate-700">{entityDisplayName}</p>
            {booksDataWrapperExpanded ? (
              <div className="mt-3 space-y-3">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                  <label className="flex w-full max-w-sm flex-col gap-1">
                    <span className="text-xs font-semibold text-slate-600">Data Source</span>
                    <select
                      value={booksDataSource}
                      onChange={(e) => {
                        const nextSource = e.target.value as BooksDataSource;
                        setBooksDataSource(nextSource);
                        const nextTab = supportsBooksTabForSource(active, nextSource) ? active : "transactions";
                        selectIngestionTab(nextTab);
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
                    >
                      {booksDataSourceOptions.map((source) => (
                        <option key={source.key} value={source.key}>{source.label}</option>
                      ))}
                    </select>
                  </label>
                  {showUploadTypeSwitch && (
                    <div className="flex flex-col gap-1">
                      <span className="text-xs font-semibold text-slate-600">Upload Type</span>
                      <div className="inline-flex rounded-xl border border-cyan-200 bg-white p-1 shadow-sm">
                        {edoxUploadSwitchTabs.map((tab) => {
                          const isActiveTab = active === tab.key;
                          return (
                            <button
                              key={`edox-upload-switch-${tab.key}`}
                              type="button"
                              onClick={() => selectIngestionTab(tab.key)}
                              aria-pressed={isActiveTab}
                              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-all ${
                                isActiveTab
                                  ? "bg-gradient-to-r from-cyan-500 to-indigo-500 text-white shadow-sm"
                                  : "text-slate-600 hover:bg-cyan-50 hover:text-cyan-800"
                              }`}
                            >
                              <TdsIcon name={tab.icon} className="h-3.5 w-3.5" />
                              <span>{tab.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
                {showBooksUploadTabs ? (
                  <div className="grid gap-2 md:grid-cols-3">
                    {booksTabs.map((tab) => (
                      <button
                        key={tab.key}
                        disabled={!supportsBooksTabForSource(tab.key, booksDataSource)}
                        onClick={() => selectIngestionTab(tab.key)}
                        className={`group rounded-xl border p-3 text-left transition-all duration-200 ${
                          !supportsBooksTabForSource(tab.key, booksDataSource)
                            ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                            : active === tab.key
                              ? "border-sky-200 bg-gradient-to-r from-cyan-50 via-sky-50 to-indigo-50 shadow-sm ring-1 ring-sky-200"
                              : "border-slate-200 bg-white hover:border-cyan-200 hover:bg-cyan-50/40"
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <span
                            className={`mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                              !supportsBooksTabForSource(tab.key, booksDataSource)
                                ? "bg-slate-200 text-slate-500"
                                : active === tab.key
                                  ? "bg-gradient-to-br from-cyan-500 to-indigo-500 text-white shadow-sm"
                                  : "bg-cyan-100 text-cyan-700 group-hover:bg-cyan-200"
                            }`}
                          >
                            <TdsIcon name={tab.icon} className="h-4 w-4" />
                          </span>
                          <div>
                            <p className="text-sm font-semibold text-slate-800">{tab.label}</p>
                            <p className="mt-1 text-xs text-slate-500">{tab.hint}</p>
                            {!supportsBooksTabForSource(tab.key, booksDataSource) && (
                              <p className="mt-1 text-[11px] text-slate-500">Available only for Tally.</p>
                            )}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                ) : !showUploadTypeSwitch ? (
                  <p className="rounded-lg border border-dashed border-slate-300 bg-white px-3 py-2 text-xs text-slate-600">
                    Transaction and Ledger Upload are available for Edox Connector, Edox Books, Tally, and Zoho. Chart of Accounts Upload is available only for Tally.
                  </p>
                ) : null}
                <p className="text-xs text-slate-500">
                  Transactions Preview is common across Edox Connector, Edox Books, Tally, and Zoho.
                </p>
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-500">Books Data controls are collapsed. Expand when you need to change upload settings.</p>
            )}
          </div>
        )}

        {!booksDataWrapperExpanded && activeGroup !== "books_data" && (
          <div className="mt-3 rounded-2xl border border-slate-200 bg-gradient-to-b from-white to-slate-50/80 p-3 transition-all pb-2">
            <p className="text-xs font-semibold uppercase tracking-[0.15em] text-violet-700">{activeGroupLabel}</p>
            <p className="mt-2 text-sm font-semibold text-slate-700">{entityDisplayName}</p>
            <p className="mt-2 text-xs text-slate-500">
              {activeGroupLabel} controls are collapsed. Expand when you need to view or upload data.
            </p>
          </div>
        )}

        {showBooksDataWrapperContent && !hideBooksDataUploadActions && (
          <div className="mt-4 space-y-3">
            {shouldShowBranchSelector && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                <label className="flex w-full max-w-sm flex-col gap-1">
                  <span className="text-xs font-semibold text-slate-600">Branch Name</span>
                  <select
                    value={selectedUploadBranch}
                    onChange={(e) => {
                      const nextBranch = e.target.value;
                      setSelectedUploadBranch(nextBranch);
                      if (nextBranch === ALL_UPLOAD_BRANCHES_VALUE) {
                        clearBranchColumnFilters();
                      }
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700"
                    disabled={uploadConfigLoading || !uploadConfigBranchOptions.length}
                  >
                    <option value="">{uploadConfigLoading ? "Loading branches..." : "Select Branch Name"}</option>
                    <option value={ALL_UPLOAD_BRANCHES_VALUE}>{ALL_UPLOAD_BRANCHES_LABEL}</option>
                    {uploadConfigBranchOptions.map((branchName) => (
                      <option key={branchName} value={branchName}>{branchName}</option>
                    ))}
                  </select>
                </label>
                <p className="mt-1 text-xs text-slate-500">
                  Expected tally name: <span className="font-semibold text-slate-700">{isAllUploadBranchesSelected ? "All mapped branches" : selectedBranchExpectedTallyName || "-"}</span>
                </p>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <label
                className={`w-full cursor-pointer rounded-xl border border-dashed px-4 py-3 text-sm transition ${dragActive ? "border-violet-500 bg-violet-50 text-violet-900" : "border-violet-300 bg-white text-slate-700 hover:border-violet-400 hover:bg-violet-50/40"}`}
                onDragOver={(e) => { e.preventDefault(); setDragActive(true); }}
                onDragLeave={() => setDragActive(false)}
                onDrop={onDropFile}
              >
                <input
                  type="file"
                  className="hidden"
                  accept={isTracesMode ? ".tds,text/plain" : ".csv,.xlsx,.xls"}
                  onChange={(e) => {
                    const picked = e.target.files?.[0] || null;
                    if (picked) {
                      const name = picked.name.toLowerCase();
                      const validForTraces = name.endsWith(".tds");
                      const validForNonTraces = name.endsWith(".csv") || name.endsWith(".xlsx") || name.endsWith(".xls");
                      if ((isTracesMode && !validForTraces) || (!isTracesMode && !validForNonTraces)) {
                        setMessage(isTracesMode ? "Only .tds files are allowed." : "Only .csv/.xlsx/.xls files are allowed.");
                        return;
                      }
                    }
                    setFile(picked);
                  }}
                />
                <span>{file ? file.name : "Choose file"}</span>
                <p className="mt-1 text-xs text-slate-500">
                  {isTracesMode ? "Drag and drop .tds file here" : "Drag and drop .csv/.xlsx/.xls file here"}
                </p>
              </label>
              <button
                onClick={runValidation}
                disabled={uploading || !file}
                className={getActionButtonClass("primary", "disabled:opacity-100")}
                style={{
                  background: uploading || !file ? "#e2e8f0" : "linear-gradient(90deg, #0d9488, #0f766e)",
                  borderColor: uploading || !file ? "#cbd5e1" : "#0d9488",
                  color: uploading || !file ? "#475569" : "#ffffff",
                }}
              >
                <TdsIcon name="validate" className="h-4 w-4" />
                {uploading ? "Validating..." : "Validate Upload"}
              </button>
              <button
                onClick={() => void downloadTemplateFile()}
                className={getActionButtonClass("secondary")}
              >
                <TdsIcon name="template" className="h-4 w-4" />
                Download Template
              </button>
              {canDownloadTdl && (
                <button
                  onClick={() => void downloadCoaTdlFile()}
                  className={getActionButtonClass("secondary")}
                >
                  <TdsIcon name="template" className="h-4 w-4" />
                  Download TDL
                </button>
              )}
              {isTracesMode && (
                <>
                  <button onClick={parseTraces} disabled={uploading || !file} className={getActionButtonClass("warning")}>
                    <TdsIcon name="traces" className="h-4 w-4" />
                    Parse TRACES
                  </button>
                  <button onClick={() => saveParsedTraces("prompt")} disabled={saving || !structuredData} className={getActionButtonClass("success")}>
                    <TdsIcon name="save" className="h-4 w-4" />
                    {saving ? "Saving..." : "Save Parsed"}
                  </button>
                  <button onClick={() => exportFromSaved("xlsx")} disabled={!structuredData && !savedView?.found} className={getActionButtonClass("secondary")}>
                    <TdsIcon name="export" className="h-4 w-4" />
                    Export XLSX
                  </button>
                  <button onClick={() => exportFromSaved("pdf")} disabled={!structuredData && !savedView?.found} className={getActionButtonClass("secondary")}>
                    <TdsIcon name="export" className="h-4 w-4" />
                    Export PDF
                  </button>
                </>
              )}
              {!isTransactionMode && !isLedgerMode && !isChartOfAccountsMode && (
                <button onClick={() => void saveRows()} disabled={saving || !validation?.upload_id} className={getActionButtonClass("success")}>
                  <TdsIcon name="save" className="h-4 w-4" />
                  Commit Valid Rows
                </button>
              )}
              {isLedgerMode && <StatusPill tone="amber" label={`Ignored entries: ${ignoredCount}`} />}
            </div>
          </div>
        )}

        {showBooksDataWrapperContent && hideBooksDataUploadActions && (
          <p className="mt-4 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Upload controls are hidden for this source and upload type combination. Chart of Accounts Upload is available only for Tally.
          </p>
        )}

        {showBooksDataWrapperContent && isTracesMode && (
          <div className="mt-3 grid gap-2 md:grid-cols-4">
            <select
              value={meta.fy}
              onChange={(e) =>
                setMeta((p) => {
                  const fy = e.target.value;
                  if (!fy) {
                    return { ...p, fy: "", ay: "" };
                  }
                  return { ...p, fy, ay: fyToAy(fy) || p.ay };
                })
              }
              className="rounded border border-slate-300 px-2 py-1 text-sm"
            >
              <option value="">FY / Tax Year (All)</option>
              {fyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.quarter} onChange={(e) => setMeta((p) => ({ ...p, quarter: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Quarter (All)</option>
              {quarterOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={meta.return_type} onChange={(e) => setMeta((p) => ({ ...p, return_type: e.target.value }))} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">Return Type (All)</option>
              {returnTypeOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <button onClick={loadSaved} className={getActionButtonClass("secondary")}>
              <TdsIcon name="refresh" className="h-4 w-4" />
              Load Latest Saved
            </button>
            <button onClick={deleteSaved} className={getActionButtonClass("danger")}>
              <TdsIcon name="delete" className="h-4 w-4" />
              Delete Loaded Data
            </button>
          </div>
        )}
        {showBooksDataWrapperContent && isTransactionMode && (
          <div className="mt-3 grid gap-2 md:grid-cols-3">
            <select value={txFy} onChange={(e) => setTxFy(e.target.value)} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="">FY / Tax Year (All)</option>
              {txFyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
            <select value={txBasis} onChange={(e) => setTxBasis(e.target.value as "accounting" | "invoice")} className="rounded border border-slate-300 px-2 py-1 text-sm">
              <option value="accounting">Accounting Date</option>
              <option value="invoice">Invoice Date</option>
            </select>
            <button onClick={deleteLoadedTransactions} className={getActionButtonClass("danger")}>
              <TdsIcon name="delete" className="h-4 w-4" />
              Delete Viewed Data
            </button>
          </div>
        )}
        {showBooksDataWrapperContent && isChartOfAccountsMode && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              value={coaSearch}
              onChange={(e) => setCoaSearch(e.target.value)}
              placeholder={coaViewTab === "tds_ledger"
                ? "Search in ledger mapping"
                : coaViewTab === "keyword_mapping"
                  ? "Search in keyword mapping"
                  : "Search in preview"}
              className="min-w-[220px] rounded border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              onClick={() => void (async () => {
                await loadSavedChartOfAccounts({ view: coaViewTab === "mapping" ? "mapping" : "preview" });
                if (coaViewTab === "tds_ledger" || coaViewTab === "keyword_mapping") {
                  await loadSavedTdsLedgerMappings({ silent: true });
                  if (coaViewTab === "keyword_mapping") await loadCoaKeywordOptions({ silent: true, fy: tdsKeywordFy });
                }
              })()}
              disabled={coaLoadingSaved}
              className={getActionButtonClass("secondary", "disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-600 disabled:opacity-100")}
            >
              <TdsIcon name="refresh" className={`h-4 w-4 ${coaLoadingSaved ? "animate-spin" : ""}`} />
              {coaLoadingSaved
                ? "Loading..."
                : coaViewTab === "mapping"
                  ? "Load Saved Mapping"
                  : coaViewTab === "tds_ledger"
                    ? "Load Saved Ledger Mapping"
                    : coaViewTab === "keyword_mapping"
                      ? "Load Saved Keyword Mapping"
                    : "Load Saved COA"}
            </button>
            <button
              onClick={requestDeleteSavedCoaRows}
              disabled={coaDeleting || coaLoadingSaved || !previewRows.length}
              className={getActionButtonClass("danger", "disabled:border-rose-200 disabled:bg-rose-50 disabled:text-rose-400 disabled:opacity-100")}
              title="Delete saved COA preview rows for selected entity/company"
            >
              <TdsIcon name="delete" className="h-4 w-4" />
              {coaDeleting ? "Deleting..." : "Delete Saved COA"}
            </button>
            <button
              onClick={() => void saveCoaMappings()}
              disabled={coaSavingMappings || coaViewTab !== "mapping" || !coaMappingRows.length}
              className={getActionButtonClass("secondary", "disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-600 disabled:opacity-100")}
            >
              <TdsIcon name="mapping" className="h-4 w-4" />
              {coaSavingMappings ? "Saving Mapping..." : "Save COA Mapping"}
            </button>
            <button
              onClick={() => void saveTdsLedgerMappings(
                tdsLedgerMappingRows,
                coaViewTab === "keyword_mapping" ? { fy: tdsKeywordFy } : undefined,
              )}
              disabled={tdsLedgerSavingMappings || (coaViewTab !== "tds_ledger" && coaViewTab !== "keyword_mapping") || !tdsLedgerMappingRows.length}
              className={getActionButtonClass("secondary", "disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-600 disabled:opacity-100")}
            >
              <TdsIcon name={coaViewTab === "keyword_mapping" ? "keyword" : "ledger"} className="h-4 w-4" />
              {tdsLedgerSavingMappings
                ? (coaViewTab === "keyword_mapping" ? "Saving Keyword Mapping..." : "Saving Ledger Mapping...")
                : (coaViewTab === "keyword_mapping" ? "Save Keyword Mapping" : "Save Ledger Mapping")}
            </button>
            <button
              onClick={() => void saveCoaPreviewRows()}
              disabled={saving || !previewRows.length}
              className={getActionButtonClass("success")}
              title="Saves current COA preview rows to the selected entity/company."
            >
              <TdsIcon name="save" className="h-4 w-4" />
              {saving ? "Saving..." : "Save COA (Entity-wise)"}
            </button>
          </div>
        )}

        {showBooksDataWrapperContent && (uploading || progress > 0) && (
          <div className="mt-3">
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-cyan-500 transition-all duration-500" style={{ width: `${progress}%` }} />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
              <span>{validationProgressText || (uploading ? "Validating..." : "Validation status")}</span>
              <span>{Math.round(progress)}%</span>
            </div>
            {validationEtaText && (
              <div
                className="mt-1 text-[11px] text-slate-500"
                title={validationEtaSeconds !== null ? `ETA (hh:mm:ss): ${formatDurationClock(validationEtaSeconds)}` : undefined}
              >
                {validationEtaText}
              </div>
            )}
          </div>
        )}
        {message && <p className="mt-3 text-sm text-slate-700">{typeof message === "string" ? message : JSON.stringify(message)}</p>}
          </>
        )}
      </PageCard>

      {!tracesConsoFetchOpen && isTracesMode && (
        <PageCard title="TRACES Summary" subtitle="Live parsed summary and structured preview">
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="emerald" label={`Challans: ${tracesSummary.challans}`} />
            <StatusPill tone="emerald" label={`Deductions: ${tracesSummary.deductees}`} />
            <StatusPill tone="amber" label={`Total Tax: ${formatInr(tracesSummary.tax)}`} />
            <StatusPill tone="slate" label={`Warnings: ${validation?.warnings?.length || 0}`} />
          </div>
          <div className="mb-3 flex gap-2 text-xs">
            {["deductor", "challans", "deductees"].map((x) => (
              <button
                key={x}
                onClick={() => setSelectedTab(x as any)}
                className={`rounded-md border px-3 py-1 font-semibold transition ${
                  selectedTab === x
                    ? "border-cyan-300 bg-gradient-to-r from-cyan-100 via-sky-100 to-indigo-100 text-cyan-900 shadow-sm ring-1 ring-cyan-200"
                    : "border-slate-300 bg-white text-slate-700 hover:border-cyan-300 hover:bg-cyan-50 hover:text-cyan-800"
                }`}
              >
                {x === "deductor" ? "Deductor Info" : x === "deductees" ? "Deductions" : x.charAt(0).toUpperCase() + x.slice(1)}
              </button>
            ))}
          </div>
          {selectedTab === "deductor" && (
            <div className="max-h-64 overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200">
              <table className="min-w-full text-xs tds-sticky-table">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>{deductorColumns.map((c) => <th key={c.key} className="px-2 py-2 text-left">{c.label}</th>)}</tr>
                </thead>
                <tbody>
                  <tr>
                    {deductorColumns.map((c) => (
                      <td key={c.key} className="border-t border-slate-100 px-2 py-1">{String(structuredData?.batch_header?.[c.key] ?? "-")}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            </div>
          )}
          {selectedTab === "challans" && (
            <div className="max-h-64 overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200">
              <table className="min-w-full text-xs tds-sticky-table">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {challanColumns.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-left">
                        <button
                          type="button"
                          className={`flex items-center gap-1 ${isColumnFiltered("challan", c.key) || sortDirForColumn("challan", c.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                          onClick={(e) => openFilterPopup("challan", c.key, e.currentTarget)}
                        >
                          <span>{c.label}</span>
                          <FilterHeaderIcon active={isColumnFiltered("challan", c.key)} sortDir={sortDirForColumn("challan", c.key)} />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedChallanRows.length ? sortedChallanRows.map((r: any, i: number) => (
                    <tr key={`ch-${i}`}>
                      {challanColumns.map((c) => {
                        const value =
                          c.key === "deductee_count"
                            ? (r?.deductee_count ?? r?.deductees?.length ?? 0)
                            : r?.[c.key];
                        return (
                          <td key={c.key} className="border-t border-slate-100 px-2 py-1">
                            {formatCellValue(c.key, value)}
                          </td>
                        );
                      })}
                    </tr>
                  )) : <tr><td className="px-2 py-2 text-slate-500" colSpan={challanColumns.length}>No challans found for selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {selectedTab === "deductees" && (
            <div className="max-h-64 overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200">
              <table className="min-w-full text-xs tds-sticky-table">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {deducteeColumns.map((c) => (
                      <th key={c.key} className="px-2 py-2 text-left">
                        <button
                          type="button"
                          className={`flex items-center gap-1 ${isColumnFiltered("deductee", c.key) || sortDirForColumn("deductee", c.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                          onClick={(e) => openFilterPopup("deductee", c.key, e.currentTarget)}
                        >
                          <span>{c.label}</span>
                          <FilterHeaderIcon active={isColumnFiltered("deductee", c.key)} sortDir={sortDirForColumn("deductee", c.key)} />
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedDeducteeRows.length ? sortedDeducteeRows.map((r: any, i: number) => (
                    <tr key={`dd-${i}`}>
                      {deducteeColumns.map((c) => (
                        <td key={c.key} className="border-t border-slate-100 px-2 py-1">{formatCellValue(c.key, r?.[c.key])}</td>
                      ))}
                    </tr>
                  )) : <tr><td className="px-2 py-2 text-slate-500" colSpan={deducteeColumns.length}>No deductions found for selected filters.</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {!tracesConsoFetchOpen && isLedgerMode && (
        <PageCard
          showAmountToggle={false}
          title="Ledger Preview"
          subtitle="Ledger upload preview table"
          actions={(
            <div className="flex flex-wrap justify-end gap-2 text-xs">
              <StatusPill tone="slate" label={`Total Rows: ${validation?.total_rows || ledgerPreviewedRows}`} />
              <StatusPill tone="slate" label={`Previewed Rows: ${ledgerPreviewedRows}`} />
              <StatusPill tone="emerald" label={`Valid Rows: ${validation?.valid_rows || 0}`} />
              <StatusPill tone="rose" label={`Invalid Rows: ${validation?.invalid_rows || 0}`} />
              <StatusPill tone="amber" label={`Errors: ${validation?.error_count || 0}`} />
              <StatusPill tone="amber" label={`Debit: ${formatInr(ledgerTotals.debit)}`} />
              <StatusPill tone="amber" label={`Credit: ${formatInr(ledgerTotals.credit)}`} />
              <StatusPill tone="slate" label={`Difference (Debit - Credit): ${formatInr(ledgerTotals.difference)}`} />
            </div>
          )}
        >
          <div className="mb-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setLedgerViewTab("preview")}
              className={getLedgerViewToggleClass(ledgerViewTab === "preview")}
            >
              <TdsIcon name="preview" className="h-3.5 w-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("split_entry")}
              className={getLedgerViewToggleClass(ledgerViewTab === "split_entry")}
            >
              <TdsIcon name="preview" className="h-3.5 w-3.5" />
              Split Entry
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("merge_entry")}
              className={getLedgerViewToggleClass(ledgerViewTab === "merge_entry")}
            >
              <TdsIcon name="preview" className="h-3.5 w-3.5" />
              Merge Entry
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("final_flow")}
              className={getLedgerViewToggleClass(ledgerViewTab === "final_flow")}
            >
              <TdsIcon name="preview" className="h-3.5 w-3.5" />
              Final Flow
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("balance")}
              className={getLedgerViewToggleClass(ledgerViewTab === "balance")}
            >
              <TdsIcon name="balance" className="h-3.5 w-3.5" />
              Balance
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("voucher_mapping")}
              className={getLedgerViewToggleClass(ledgerViewTab === "voucher_mapping")}
            >
              <TdsIcon name="voucher_mapping" className="h-3.5 w-3.5" />
              Voucher Mapping
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("report")}
              className={getLedgerViewToggleClass(ledgerViewTab === "report")}
            >
              <TdsIcon name="report" className="h-3.5 w-3.5" />
              Report
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("transactions")}
              className={getLedgerViewToggleClass(ledgerViewTab === "transactions")}
            >
              <TdsIcon name="transactions" className="h-3.5 w-3.5" />
              Transactions
            </button>
            <button
              type="button"
              onClick={() => setLedgerViewTab("keyword")}
              className={getLedgerViewToggleClass(ledgerViewTab === "keyword")}
            >
              <TdsIcon name="keyword" className="h-3.5 w-3.5" />
              Keyword
            </button>
            <label className="ml-auto inline-flex items-center gap-2 text-xs text-slate-600">
              <input
                type="checkbox"
                checked={getShowAmountDecimals()}
                onChange={(event) => setShowAmountDecimals(event.target.checked)}
              />
              Show decimals
            </label>
          </div>
          <div className="mb-3 flex flex-wrap items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="tds-ledger-fy-field" aria-label="Ledger financial year selector">
                <span className="tds-ledger-fy-icon" aria-hidden="true">
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    <rect x="2.5" y="3" width="11" height="10.5" rx="2" />
                    <path d="M5 1.8v2.4M11 1.8v2.4M2.5 6.2h11" />
                    <path d="M5.3 8.6h2.4M8.9 8.6h1.8M5.3 11.1h1.8M8.2 11.1h2.5" />
                  </svg>
                </span>
                <select
                  value={ledgerFy}
                  onChange={(e) => setLedgerFy(e.target.value)}
                  className="tds-ledger-fy-select"
                >
                  <option value="">FY / Tax Year (All)</option>
                  {ledgerFyOptions.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
                <span className="tds-ledger-fy-caret" aria-hidden="true">
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                    <path d="m4 6 4 4 4-4" />
                  </svg>
                </span>
              </div>
              {ledgerViewTab === "report" ? (
                <div className="tds-ledger-fy-field" aria-label="Ledger report type selector">
                  <span className="tds-ledger-fy-icon" aria-hidden="true">
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                      <path d="M2.8 3.2h10.4v9.6H2.8z" />
                      <path d="M5 6.2h6M5 8.4h6M5 10.6h4" />
                    </svg>
                  </span>
                  <select
                    value={ledgerReportViewType}
                    onChange={(event) => setLedgerReportViewType(event.target.value as LedgerReportViewType)}
                    className="tds-ledger-fy-select"
                  >
                    {LEDGER_REPORT_VIEW_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                  <span className="tds-ledger-fy-caret" aria-hidden="true">
                    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
                      <path d="m4 6 4 4 4-4" />
                    </svg>
                  </span>
                </div>
              ) : null}
              <button
                onClick={() => void loadSavedLedger()}
                disabled={ledgerRefreshingSaved}
                title="Load latest saved ledger data"
                aria-label="Load latest saved ledger data"
                className="tds-ledger-load-btn"
              >
                <TdsIcon name="refresh" className={`h-4 w-4 ${ledgerRefreshingSaved ? "animate-spin" : ""}`} />
                {ledgerRefreshingSaved ? "Loading..." : "Load"}
              </button>
              <button
                onClick={markAllLedgerPreviewRowsDeleted}
                disabled={ledgerPreviewedRows < 1 && ledgerLoadedKeys.length < 1}
                className="tds-ledger-clear-btn"
              >
                <TdsIcon name="delete" className="h-4 w-4" />
                Clear Preview Rows
              </button>
              <button
                onClick={() => void (ledgerViewTab === "transactions" ? saveLedgerTransactionsDirectly() : openTransactionSaveSummary())}
                disabled={saving || txSummarySubmitting}
                className="tds-ledger-save-btn"
              >
                <TdsIcon name="save" className="h-4 w-4" />
                {txSummarySubmitting ? (ledgerViewTab === "transactions" ? "Saving..." : "Preparing...") : saving ? "Saving..." : "Save Records"}
              </button>
              <button
                type="button"
                onClick={exportActiveLedgerViewXlsx}
                disabled={ledgerExporting || !canExportActiveLedgerView}
                className="tds-ledger-export-btn"
              >
                <TdsIcon name="export" className="h-4 w-4" />
                {ledgerExporting ? "Exporting..." : "Export Excel"}
              </button>
              {isMergeEntryView && mergeEntrySelectedFirstLevelEdoxIds.length > 0 ? (
                <button
                  type="button"
                  onClick={openMergeEntryPopup}
                  className={getActionButtonClass("primary")}
                >
                  Merge ({mergeEntrySelectedFirstLevelEdoxIds.length})
                </button>
              ) : null}
              {isMergeEntryView ? (
                <>
                  <button
                    type="button"
                    onClick={undoMergeEntryTableUpdate}
                    disabled={!mergeEntryHistoryUndo.length}
                    className={getActionButtonClass("secondary")}
                  >
                    Undo Merge
                  </button>
                  <button
                    type="button"
                    onClick={redoMergeEntryTableUpdate}
                    disabled={!mergeEntryHistoryRedo.length}
                    className={getActionButtonClass("secondary")}
                  >
                    Redo Merge
                  </button>
                </>
              ) : null}
              {ledgerLoadedKeys.length > 0 ? (
                <span className="inline-flex h-10 items-center px-1 text-sm font-semibold text-slate-700">
                  Loaded saved rows: {ledgerLoadedKeys.length}
                </span>
              ) : null}
            </div>
            {isLedgerPreviewLikeTab ? (
              <div className="ml-auto flex flex-wrap justify-end gap-2">
                <button
                  onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                  disabled={ledgerSafePage <= 1}
                  className={getActionButtonClass("secondary")}
                >
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m10.5 3.5-4 4 4 4" />
                  </svg>
                  Prev
                </button>
                <button
                  onClick={() => setLedgerPage((p) => Math.min(ledgerTotalPages, p + 1))}
                  disabled={ledgerSafePage >= ledgerTotalPages}
                  className={getActionButtonClass("secondary")}
                >
                  Next
                  <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m5.5 3.5 4 4-4 4" />
                  </svg>
                </button>
                <div className="flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600">
                  Page {ledgerSafePage} / {ledgerTotalPages}
                  <span className="ml-2 text-slate-500">Rows {ledgerPageStart}-{ledgerPageEnd || 0} of {ledgerTotalRowCount}</span>
                </div>
              </div>
            ) : null}
          </div>
          {isServerPagedLedgerPreview && (
            <div className="mb-2 text-xs text-slate-600">
              {serverPagedPreviewLoading ? "Loading full ledger preview from server..." : "Server-paged preview is active for full-row browsing."}
              {serverPagedPreviewError ? ` ${serverPagedPreviewError}` : ""}
            </div>
          )}
          {isSplitEntryView && splitEntryActiveGroupSummary ? (
            <div className={`mb-2 rounded-lg border px-3 py-2 text-xs ${splitEntryActiveTone.panel_class}`}>
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded border px-2 py-1 text-[11px] font-semibold ${splitEntryActiveTone.pill_class}`}>
                  Active {activeSplitEntryLabel} Group: {splitEntryActiveGroupSummary.firstLevelEdoxId}
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">
                  Rows: {splitEntryActiveGroupSummary.activeRows} ({activeSplitEntryLabel} rows: {splitEntryActiveGroupSummary.splitRows})
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">
                  Debit: {formatInr(splitEntryActiveGroupSummary.totalDebit)}
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">
                  Credit: {formatInr(splitEntryActiveGroupSummary.totalCredit)}
                </span>
                <span
                  className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                    splitEntryActiveGroupSummary.isBalanced
                      ? "border-emerald-300 bg-emerald-100 text-emerald-700"
                      : "border-rose-300 bg-rose-100 text-rose-700"
                  }`}
                >
                  Difference: {formatInr(splitEntryActiveGroupSummary.difference)}
                </span>
                {splitEntryActiveGroupSummary.hasOpenEdits ? (
                  <span className="text-[11px] font-semibold text-amber-700">Click Done on {activeSplitEntryLabel.toLowerCase()} rows before Save.</span>
                ) : null}
              </div>
            </div>
          ) : null}
          {isLedgerPreviewLikeTab ? (
            ledgerRows.length > 0 ? (
              <div className="overflow-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                {isSplitEntryView ? (
                  <>
                    <datalist id="split-entry-voucher-type-options">
                      {splitEntryVoucherTypeOptions.map((option) => <option key={`split-voucher-${option}`} value={option} />)}
                    </datalist>
                    <datalist id="split-entry-ledger-name-options">
                      {splitEntryLedgerNameOptions.map((option) => <option key={`split-ledger-${option}`} value={option} />)}
                    </datalist>
                  </>
                ) : null}
                <table className="min-w-full border-separate border-spacing-0 text-xs tds-sticky-table">
                  <thead className="bg-slate-100">
                    <tr>
                      {activeLedgerPreviewColumnKeys.map((c) => {
                        const isNarrationColumn = c === "narration";
                        const isBranchColumn = c === "branch";
                        const isEdoxColumn = c === "edox_id";
                        return (
                          <th
                            key={c}
                            className={`px-2 py-2 text-left ${
                              isNarrationColumn ? "min-w-[220px] max-w-[220px]" : isBranchColumn ? "min-w-[140px]" : isEdoxColumn ? "min-w-[130px]" : ""
                            } sticky top-0 z-10 bg-slate-100`}
                          >
                            <button
                              type="button"
                              className={`flex items-center gap-1 ${isColumnFiltered("tx", c) || sortDirForColumn("tx", c) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                              onClick={(e) => openFilterPopup("tx", c, e.currentTarget)}
                            >
                              <span>{activeLedgerPreviewColumns.find((col) => col.key === c)?.label || c}</span>
                              <FilterHeaderIcon active={isColumnFiltered("tx", c)} sortDir={sortDirForColumn("tx", c)} />
                            </button>
                          </th>
                        );
                      })}
                      {isSplitEntryView ? (
                        <th className="sticky top-0 z-10 min-w-[150px] bg-slate-100 px-2 py-2 text-left">
                          <button
                            type="button"
                            className={`flex items-center gap-1 ${isColumnFiltered("tx", LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY) || sortDirForColumn("tx", LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                            onClick={(e) => openFilterPopup("tx", LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY, e.currentTarget)}
                          >
                            <span>Status</span>
                            <FilterHeaderIcon active={isColumnFiltered("tx", LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY)} sortDir={sortDirForColumn("tx", LEDGER_SPLIT_MERGE_STATUS_COLUMN_KEY)} />
                          </button>
                        </th>
                      ) : null}
                      {isSplitEntryView ? (
                        <th className="sticky top-0 z-10 bg-slate-100 px-2 py-2 text-left">Action</th>
                      ) : null}
                      {isSplitEntryView ? (isMergeEntryView ? mergeEntryPostActionColumns : isFinalFlowView ? finalFlowPostActionColumns : splitEntryPostActionColumns).map((column) => (
                        <th
                          key={`split-entry-post-action-${column.key}`}
                          className="sticky top-0 z-10 min-w-[150px] bg-slate-100 px-2 py-2 text-left"
                        >
                          {splitMergeFilterablePostActionColumnKeySet.has(column.key) ? (
                            <button
                              type="button"
                              className={`flex items-center gap-1 ${isColumnFiltered("tx", column.key) || sortDirForColumn("tx", column.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                              onClick={(e) => openFilterPopup("tx", column.key, e.currentTarget)}
                            >
                              <span>{column.label}</span>
                              <FilterHeaderIcon active={isColumnFiltered("tx", column.key)} sortDir={sortDirForColumn("tx", column.key)} />
                            </button>
                          ) : (
                            column.label
                          )}
                        </th>
                      )) : null}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleLedgerPagedRows.map((r: any, i) => {
                      const rowId = String(r?.__row_id || `ledger-${i}`);
                      const splitEntryDerivedValues = splitEntryDerivedValuesByRowId.get(rowId);
                      const rowEdoxId = splitEntryEdoxIdByRowId.get(rowId) || "-";
                      const rowFirstLevelEdoxId = extractSplitEntryFirstLevelEdoxId(String(rowEdoxId || ""));
                      const rowTone = getSplitEntryToneForLevel(rowFirstLevelEdoxId || splitEntryActiveFirstLevelEdoxId || "EDOX#1");
                      const isInActiveSplitGroup = !isSplitEntryView
                        || !splitEntryActiveFirstLevelEdoxId
                        || rowFirstLevelEdoxId === splitEntryActiveFirstLevelEdoxId;
                      const splitGroupLocked = isSplitEntryView && Boolean(splitEntryActiveFirstLevelEdoxId) && !isInActiveSplitGroup;
                      const isDeleted = Boolean(r?.__row_deleted);
                      const isSplitChildRow = Boolean(String(r?.__split_parent_row_id || "").trim());
                      const rowSplitMergeStatus = splitMergeStatusByRowId.get(rowId) || "Original";
                      const isMergedEntryRow = Boolean(isMergeEntryView && (r as any)?.__merged_entry);
                      const isMergedSourceLockedRow = Boolean(isMergeEntryView && (r as any)?.__merged_source_locked);
                      const isMergeViewOnlyRow = Boolean(isMergeEntryView && (isMergedEntryRow || isMergedSourceLockedRow));
                      const rowMergeGroupSelected = Boolean(
                        isMergeEntryView
                        && rowFirstLevelEdoxId
                        && mergeEntrySelectedFirstLevelEdoxIdSet.has(rowFirstLevelEdoxId),
                      );
                      const hasSplitChildren = Boolean(
                        isSplitEntryView
                        && (activeSplitEntryRows || []).some((row) => (
                          !Boolean((row as any)?.__row_deleted)
                          && String((row as any)?.__split_parent_row_id || "").trim() === rowId
                        )),
                      );
                      const canRemoveSplitChildRow = Boolean(
                        !isMergeEntryView
                        && hasSplitChildren
                        && findRemovableSplitChildRowId(rowId),
                      );
                      const isParentExpanded = hasSplitChildren ? isSplitEntryParentExpanded(rowId) : false;
                      const isEditing = Boolean(activeLedgerTxRowEditing[rowId]) && !isDeleted;
                      const isActiveSplitParentRow = Boolean(activeSplitEntryActiveSession && activeSplitEntryActiveSession.parent_row_id === rowId);
                      const showSaveSplitAction = Boolean(
                        isSplitEntryView
                        && isActiveSplitParentRow
                        && splitEntryActiveGroupSummary
                        && splitEntryActiveGroupSummary.isBalanced,
                      );
                      const disableSaveSplitAction = Boolean(
                        splitEntryActiveGroupSummary && splitEntryActiveGroupSummary.hasOpenEdits,
                      );
                      const baseline = activeLedgerTxRowBaselines[rowId] || stripLedgerUiRow(r || {});
                      const draft = activeLedgerTxRowDrafts[rowId] || baseline;
                      const isDraftChanged = hasTxEditableChanges(baseline, draft);
                      const showUndoCommittedEdit = !isEditing && Boolean(activeLedgerTxRowUndoSnapshots[rowId]);
                      const showLedgerRowDeleteAction = Boolean(
                        !isMergeEntryView
                        && !isSplitEntryView
                        && !isMergeViewOnlyRow,
                      );
                      const isSplitEntryTabView = Boolean(isLedgerMode && ledgerViewTab === "split_entry");
                      const isSplitExcludedSavedLockedRow = Boolean((r as any)?.__split_excluded_saved_locked);
                      const isSplitExcludedRow = Boolean(isSplitEntryTabView && isDeleted);
                      const showSplitEntryParentEditAction = Boolean(
                        isSplitEntryTabView
                        && !isSplitChildRow
                        && !isDeleted
                        && !isEditing
                        && !isMergeViewOnlyRow,
                      );
                      const showSplitEntryExcludeAction = Boolean(
                        isSplitEntryTabView
                        && !isSplitExcludedSavedLockedRow
                        && !isMergeViewOnlyRow,
                      );
                      const shouldStackSplitEditExcludeActions = Boolean(
                        isSplitEntryTabView
                        && (showSaveSplitAction || hasSplitChildren)
                        && showSplitEntryParentEditAction
                        && showSplitEntryExcludeAction,
                      );
                      const hasMergeTdsWithoutPartyComment = Boolean(
                        isMergeEntryView
                        && splitEntryCommentByRowId.get(rowId) === MERGE_ENTRY_TDS_WITHOUT_PARTY_COMMENT,
                      );
                      const hasMergeTdsWithoutExpenseBookingComment = Boolean(
                        isMergeEntryView
                        && splitEntryCommentByRowId.get(rowId) === MERGE_ENTRY_TDS_WITHOUT_EXPENSE_BOOKING_COMMENT,
                      );
                      return (
                        <tr
                          key={rowId}
                          className={`${
                            String(r?.status || "") === "invalid"
                              ? "bg-rose-50"
                              : hasMergeTdsWithoutPartyComment
                                ? "bg-orange-100/80 text-orange-950 ring-1 ring-inset ring-orange-300"
                              : hasMergeTdsWithoutExpenseBookingComment
                                ? "bg-sky-100/80 text-sky-950 ring-1 ring-inset ring-sky-300"
                              : isSplitExcludedSavedLockedRow
                                ? "bg-blue-50/80 text-blue-900"
                              : isMergeViewOnlyRow
                                ? (isMergedEntryRow ? "bg-emerald-100/60" : "bg-violet-100/60")
                              : isSplitEntryView && isInActiveSplitGroup && splitEntryActiveFirstLevelEdoxId
                                ? rowTone.row_highlight_class
                                : splitGroupLocked
                                  ? `${rowTone.row_dim_class} select-none`
                                  : isSplitChildRow
                                    ? "bg-amber-50/30"
                                    : "bg-white"
                          } ${isDeleted && !isSplitExcludedSavedLockedRow ? "opacity-60" : ""} ${splitGroupLocked ? "pointer-events-none opacity-60" : ""} ${isMergedSourceLockedRow ? "text-slate-500" : ""}`}
                          style={isMergedSourceLockedRow ? { filter: "blur(0.45px)" } : isSplitExcludedRow ? { filter: "blur(0.35px)" } : undefined}
                          onCopyCapture={(event) => { if (splitGroupLocked || isMergeViewOnlyRow || isSplitExcludedRow) event.preventDefault(); }}
                          onPasteCapture={(event) => { if (splitGroupLocked || isMergeViewOnlyRow || isSplitExcludedRow) event.preventDefault(); }}
                        >
                          {activeLedgerPreviewColumnKeys.map((c) => {
                            const isNarrationColumn = c === "narration";
                            const isBranchColumn = c === "branch";
                            const isEdoxColumn = c === "edox_id";
                            const isDateColumn = c === "accounting_date" || c === "ref_data";
                            const isUploadMetaColumn = txUiOnlyKeys.has(c);
                            const isSplitLockedColumn = isSplitEntryView && (c === "accounting_date" || c === "voucher_type" || c === "voucher_no");
                            const isSplitEntryReferenceOnlyMode = Boolean(isLedgerMode && ledgerViewTab === "split_entry");
                            const isSplitEntryReferenceEditableColumn = splitEntryEditableColumnKeys.has(c as LedgerPreviewColumnKey);
                            const isSplitEntryReadOnlyWhileEditing = Boolean(
                              isSplitEntryReferenceOnlyMode
                              && isSplitEntryView
                              && !isSplitEntryReferenceEditableColumn,
                            );
                            const rawValue = isEdoxColumn
                              ? rowEdoxId
                              : getLedgerValue(r || {}, c as LedgerPreviewColumnKey);
                            return (
                              <td
                                key={`${rowId}-${c}`}
                                className={`border-t border-slate-100 px-2 ${isSplitChildRow ? "py-0.5" : "py-1"} align-top ${isNarrationColumn ? "min-w-[220px] max-w-[220px]" : isBranchColumn ? "min-w-[140px] max-w-[140px] break-words" : ""}`}
                              >
                                {isEdoxColumn ? (
                                  <span
                                    className={`inline-flex rounded border px-2 py-1 text-[11px] font-semibold ${
                                      isSplitEntryView && isInActiveSplitGroup && splitEntryActiveFirstLevelEdoxId
                                        ? rowTone.badge_class
                                        : "border-slate-300 bg-slate-100 text-slate-700"
                                    }`}
                                  >
                                    {String(rawValue || "-")}
                                  </span>
                                ) : isEditing ? (
                                  isUploadMetaColumn ? (
                                    formatCellValue(c, rawValue)
                                  ) :
                                  isSplitEntryReadOnlyWhileEditing ? (
                                    formatCellValue(c, rawValue)
                                  ) : (
                                  isSplitEntryView && isDateColumn ? (
                                    <div className="flex items-center gap-1">
                                      <input
                                        value={toDdMmYyyyDateString(draft?.[c as LedgerPreviewColumnKey] ?? rawValue ?? "")}
                                        placeholder="dd/mm/yyyy"
                                        onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                        disabled={isSplitLockedColumn}
                                        className={`rounded border border-slate-300 px-2 py-1 text-xs ${isNarrationColumn ? "w-[200px]" : "w-full"}`}
                                      />
                                      <input
                                        type="date"
                                        value={toIsoDateString(draft?.[c as LedgerPreviewColumnKey] ?? rawValue ?? "")}
                                        onChange={(e) => updateTxRowDraft(rowId, c, toDdMmYyyyDateString(e.target.value))}
                                        disabled={isSplitLockedColumn}
                                        className="h-7 w-9 cursor-pointer rounded border border-slate-300 px-1 py-0 text-[10px] text-slate-500"
                                        title="Pick date"
                                      />
                                    </div>
                                  ) : isSplitEntryView && isSplitChildRow && c === "voucher_type" ? (
                                    <input
                                      list="split-entry-voucher-type-options"
                                      placeholder="Select vch type"
                                      value={String(draft?.[c as LedgerPreviewColumnKey] ?? rawValue ?? "")}
                                      onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                      disabled={isSplitLockedColumn}
                                      className={`rounded border border-slate-300 px-2 py-1 text-xs ${isNarrationColumn ? "w-[200px]" : "w-full"}`}
                                    />
                                  ) : isSplitEntryView && c === "books_ledger_name" ? (
                                    <input
                                      list="split-entry-ledger-name-options"
                                      placeholder="Search ledger name"
                                      value={String(draft?.[c as LedgerPreviewColumnKey] ?? rawValue ?? "")}
                                      onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                      className={`rounded border border-slate-300 px-2 py-1 text-xs ${isNarrationColumn ? "w-[200px]" : "w-full"}`}
                                    />
                                  ) : isSplitEntryView && c === "ref_type" ? (
                                    <select
                                      value={String(draft?.[c as LedgerPreviewColumnKey] ?? rawValue ?? "")}
                                      onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                      className={`rounded border border-slate-300 bg-white px-2 py-1 text-xs ${isNarrationColumn ? "w-[200px]" : "w-full min-w-[120px]"}`}
                                    >
                                      <option value="" disabled hidden>Select ref type</option>
                                      {ledgerRefTypeOptions.map((option) => (
                                        <option key={`split-ref-type-${option}`} value={option}>{option}</option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      value={String(draft?.[c as LedgerPreviewColumnKey] ?? rawValue ?? "")}
                                      onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                      disabled={(isSplitChildRow && c === "branch") || isSplitLockedColumn}
                                      className={`rounded border border-slate-300 px-2 py-1 text-xs ${isNarrationColumn ? "w-[200px]" : "w-full"}`}
                                    />
                                  )
                                  )
                                ) : isNarrationColumn ? (
                                  (() => {
                                    const narrationText = String(rawValue ?? "").trim();
                                    const shouldCollapse = narrationText.length > 90;
                                    const expanded = Boolean(activeLedgerNarrationExpanded[rowId]);
                                    const visibleText = shouldCollapse && !expanded ? `${narrationText.slice(0, 90)}...` : narrationText;
                                    return (
                                      <div className="max-w-[200px] whitespace-normal break-words leading-4">
                                        <span>{visibleText || "-"}</span>
                                        {shouldCollapse ? (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              if (isSplitEntryView) {
                                                if (isMergeEntryView) {
                                                  setMergeLedgerNarrationExpanded((prev) => ({
                                                    ...prev,
                                                    [rowId]: !Boolean(prev[rowId]),
                                                  }));
                                                } else if (isFinalFlowView) {
                                                  setFinalFlowLedgerNarrationExpanded((prev) => ({
                                                    ...prev,
                                                    [rowId]: !Boolean(prev[rowId]),
                                                  }));
                                                } else {
                                                  setSplitLedgerNarrationExpanded((prev) => ({
                                                    ...prev,
                                                    [rowId]: !Boolean(prev[rowId]),
                                                  }));
                                                }
                                                return;
                                              }
                                              setLedgerNarrationExpanded((prev) => ({
                                                ...prev,
                                                [rowId]: !Boolean(prev[rowId]),
                                              }));
                                            }}
                                            className="ml-1 text-[11px] font-semibold text-cyan-700 hover:underline"
                                          >
                                            {expanded ? "See less" : "See more"}
                                          </button>
                                        ) : null}
                                      </div>
                                    );
                                  })()
                                ) : (
                                  formatCellValue(c, rawValue)
                                )}
                              </td>
                            );
                          })}
                          {isSplitEntryView ? (
                            <td className="border-t border-slate-100 px-2 py-1 align-top">
                              <span
                                className={`inline-flex rounded border px-2 py-1 text-[11px] font-semibold ${
                                  rowSplitMergeStatus === "Split & Merged"
                                    ? "border-emerald-300 bg-emerald-100 text-emerald-800"
                                    : rowSplitMergeStatus === "Merged"
                                      ? "border-teal-300 bg-teal-100 text-teal-800"
                                      : rowSplitMergeStatus === "Selected for Merge"
                                        ? "border-violet-300 bg-violet-100 text-violet-800"
                                        : rowSplitMergeStatus === "Splitted"
                                          ? "border-amber-300 bg-amber-100 text-amber-800"
                                          : "border-slate-300 bg-slate-100 text-slate-700"
                                }`}
                              >
                                {rowSplitMergeStatus}
                              </span>
                            </td>
                          ) : null}
                          {isSplitEntryView ? (
                            <td className="border-t border-slate-100 px-2 py-1">
                              <div className="flex items-center gap-2">
                                {!isDeleted ? (
                                  isEditing ? (
                                    <button
                                      onClick={() => (isDraftChanged ? commitTxRowEdit(rowId) : cancelTxRowEdit(rowId))}
                                      className={`rounded border px-2 py-1 text-[11px] font-semibold ${isDraftChanged ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-white text-slate-700"}`}
                                    >
                                      {isDraftChanged ? "Done" : "Cancel"}
                                    </button>
                                  ) : showUndoCommittedEdit ? (
                                    isMergeViewOnlyRow ? (
                                      <span className="rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700">
                                        View only
                                      </span>
                                    ) : isLedgerMode && isSplitEntryView && !isMergeEntryView && isSplitChildRow ? (
                                      <>
                                        <button onClick={() => undoTxCommittedRowEdit(rowId)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">Undo</button>
                                        <button onClick={() => startTxRowEdit(rowId)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">Edit</button>
                                      </>
                                    ) : (
                                      <button onClick={() => undoTxCommittedRowEdit(rowId)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">Undo</button>
                                    )
                                  ) : isLedgerMode && isSplitEntryView ? (
                                    isMergeEntryView ? (
                                      isMergeViewOnlyRow ? (
                                        <span className="rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700">
                                          View only
                                        </span>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => toggleMergeEntryGroupSelection(rowId)}
                                          disabled={!rowFirstLevelEdoxId}
                                          className={`rounded border px-2 py-1 text-[11px] font-semibold ${
                                            rowMergeGroupSelected
                                              ? "border-violet-300 bg-violet-100 text-violet-800"
                                              : "border-orange-300 bg-orange-50 text-orange-700"
                                          } disabled:cursor-not-allowed disabled:opacity-45`}
                                        >
                                          {rowMergeGroupSelected ? "Selected" : "Select"}
                                        </button>
                                      )
                                    ) : isFinalFlowView ? (
                                      hasSplitChildren ? (
                                        <>
                                          <button
                                            onClick={() => toggleSplitEntryParentExpanded(rowId)}
                                            className="rounded border border-cyan-300 bg-cyan-50 px-2 py-1 text-[11px] font-semibold text-cyan-700"
                                          >
                                            {isParentExpanded ? "Hide split rows" : "See more rows"}
                                          </button>
                                          <button
                                            onClick={() => startTxRowEdit(rowId)}
                                            className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                          >
                                            Edit
                                          </button>
                                        </>
                                      ) : (
                                        <button
                                          onClick={() => startTxRowEdit(rowId)}
                                          className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                        >
                                          Edit
                                        </button>
                                      )
                                    ) : isSplitChildRow ? (
                                      <button
                                        onClick={() => startTxRowEdit(rowId)}
                                        className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                      >
                                        Edit
                                      </button>
                                    ) : showSaveSplitAction ? (
                                      <>
                                        <button
                                          onClick={() => saveSplitEntryGroup(rowId)}
                                          disabled={disableSaveSplitAction}
                                          className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                                        >
                                          Save Split
                                        </button>
                                        <div className="flex flex-col gap-1">
                                          <button
                                            onClick={() => splitLedgerRow(rowId, 1)}
                                            disabled={splitGroupLocked || (Boolean(splitEntryActiveFirstLevelEdoxId) && !isInActiveSplitGroup)}
                                            className="rounded border border-orange-300 bg-orange-50 px-2 py-1 text-[11px] font-semibold text-orange-700 disabled:cursor-not-allowed disabled:opacity-45"
                                          >
                                            +Row
                                          </button>
                                          <button
                                            onClick={() => removeSplitChildRow(rowId)}
                                            disabled={!canRemoveSplitChildRow || splitGroupLocked || (Boolean(splitEntryActiveFirstLevelEdoxId) && !isInActiveSplitGroup)}
                                            className="rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                                            title={canRemoveSplitChildRow ? "Remove one non-updated split row" : "-Row is enabled only when a split row has no updated data"}
                                          >
                                            -Row
                                          </button>
                                        </div>
                                      </>
                                    ) : hasSplitChildren ? (
                                      <>
                                        <button
                                          onClick={() => toggleSplitEntryParentExpanded(rowId)}
                                          className="rounded border border-cyan-300 bg-cyan-50 px-2 py-1 text-[11px] font-semibold text-cyan-700"
                                        >
                                          {isParentExpanded ? "Hide split rows" : "See more rows"}
                                        </button>
                                        <div className="flex flex-col gap-1">
                                          <button
                                            onClick={() => splitLedgerRow(rowId, 1)}
                                            disabled={splitGroupLocked || (Boolean(splitEntryActiveFirstLevelEdoxId) && !isInActiveSplitGroup)}
                                            className="rounded border border-orange-300 bg-orange-50 px-2 py-1 text-[11px] font-semibold text-orange-700 disabled:cursor-not-allowed disabled:opacity-45"
                                          >
                                            +Row
                                          </button>
                                          <button
                                            onClick={() => removeSplitChildRow(rowId)}
                                            disabled={!canRemoveSplitChildRow || splitGroupLocked || (Boolean(splitEntryActiveFirstLevelEdoxId) && !isInActiveSplitGroup)}
                                            className="rounded border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-semibold text-slate-700 disabled:cursor-not-allowed disabled:opacity-45"
                                            title={canRemoveSplitChildRow ? "Remove one non-updated split row" : "-Row is enabled only when a split row has no updated data"}
                                          >
                                            -Row
                                          </button>
                                        </div>
                                      </>
                                    ) : (
                                      <button
                                        onClick={() => splitLedgerRow(rowId, 1)}
                                        disabled={splitGroupLocked || (Boolean(splitEntryActiveFirstLevelEdoxId) && !isInActiveSplitGroup)}
                                        className="rounded border border-orange-300 bg-orange-50 px-2 py-1 text-[11px] font-semibold text-orange-700 disabled:cursor-not-allowed disabled:opacity-45"
                                      >
                                        Split
                                      </button>
                                    )
                                  ) : (
                                    <button onClick={() => startTxRowEdit(rowId)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">Edit</button>
                                  )
                                ) : (
                                  <span className={`text-[11px] ${isSplitExcludedSavedLockedRow ? "text-blue-700 font-semibold" : "text-slate-400"}`}>
                                    {isSplitEntryTabView ? (isSplitExcludedSavedLockedRow ? "Excluded (Saved)" : "Excluded") : "Deleted"}
                                  </span>
                                )}
                                {shouldStackSplitEditExcludeActions ? (
                                  <div className="flex flex-col gap-1">
                                    <button
                                      type="button"
                                      onClick={() => startTxRowEdit(rowId)}
                                      disabled={splitGroupLocked}
                                      className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleTxRowDelete(rowId)}
                                      disabled={splitGroupLocked}
                                      className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                      {isDeleted ? "Undo Exclude" : "Exclude"}
                                    </button>
                                  </div>
                                ) : null}
                                {showSplitEntryParentEditAction && !shouldStackSplitEditExcludeActions ? (
                                  <button
                                    type="button"
                                    onClick={() => startTxRowEdit(rowId)}
                                    disabled={splitGroupLocked}
                                    className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    Edit
                                  </button>
                                ) : null}
                                {showSplitEntryExcludeAction && !shouldStackSplitEditExcludeActions ? (
                                  <button
                                    type="button"
                                    onClick={() => toggleTxRowDelete(rowId)}
                                    disabled={splitGroupLocked}
                                    className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {isDeleted ? "Undo Exclude" : "Exclude"}
                                  </button>
                                ) : null}
                                {isMergeEntryView && isMergedEntryRow ? (
                                  <button
                                    type="button"
                                    onClick={() => undoSingleMergeEntryGroup(rowId)}
                                    className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                                    title="Undo this merged M_EDOX entry group"
                                  >
                                    Undo Entry
                                  </button>
                                ) : null}
                                {showLedgerRowDeleteAction ? (
                                  <button
                                    onClick={() => toggleTxRowDelete(rowId)}
                                    disabled={splitGroupLocked}
                                    className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700 disabled:cursor-not-allowed disabled:opacity-40"
                                  >
                                    {isDeleted ? "Undo Delete" : "Delete"}
                                  </button>
                                ) : null}
                              </div>
                            </td>
                          ) : null}
                          {isSplitEntryView ? (isMergeEntryView ? mergeEntryPostActionColumns : isFinalFlowView ? finalFlowPostActionColumns : splitEntryPostActionColumns).map((column) => {
                            const normalizedTransactionEffect = normalizeLedgerTransactionEffect(
                              splitEntryDerivedValues?.transaction_effect
                              ?? getLedgerValue(r as Record<string, unknown>, "transaction_effect"),
                            );
                            const mergeTransactionEffectLabel = normalizedTransactionEffect || DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL;
                            const textValue = String(
                              column.key === "comment"
                                ? (splitEntryCommentByRowId.get(rowId) || "")
                                : column.key === "primary_group"
                                ? (splitEntryDerivedValues?.primary_group ?? getLedgerValue(r as Record<string, unknown>, "primary_group"))
                                : column.key === "category"
                                  ? (splitEntryDerivedValues?.category ?? getLedgerValue(r as Record<string, unknown>, "category"))
                                  : column.key === "ledger_mapping_category"
                                    ? (splitEntryDerivedValues?.ledger_mapping_category ?? getLedgerValue(r as Record<string, unknown>, "ledger_mapping_category"))
                                    : column.key === "transaction_map"
                                      ? (splitEntryDerivedValues?.transaction_map ?? getLedgerValue(r as Record<string, unknown>, "transaction_map"))
                                      : column.key === "transaction_effect"
                                        ? mergeTransactionEffectLabel
                                        : String(splitEntryVoucherAnalysisByRowId.get(rowId) || "")
                            ).trim();
                            if (column.key === "transaction_map") {
                              return (
                                <td key={`${rowId}-post-action-${column.key}`} className="border-t border-slate-100 px-2 py-1 align-top">
                                  <span className="inline-flex rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                    {textValue || "-"}
                                  </span>
                                </td>
                              );
                            }
                            if (column.key === "transaction_effect") {
                              return (
                                <td key={`${rowId}-post-action-${column.key}`} className="border-t border-slate-100 px-2 py-1 align-top">
                                  <span className="inline-flex rounded-full border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                                    {textValue || DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL}
                                  </span>
                                </td>
                              );
                            }
                            if (column.key === "comment") {
                              return (
                                <td key={`${rowId}-post-action-${column.key}`} className="border-t border-slate-100 px-2 py-1 align-top">
                                  <span>{textValue || "-"}</span>
                                </td>
                              );
                            }
                            if (column.key === "voucher_analysis") {
                              return (
                                <td key={`${rowId}-post-action-${column.key}`} className="border-t border-slate-100 px-2 py-1 align-top">
                                  <span>{textValue || "-"}</span>
                                </td>
                              );
                            }
                            if (column.key === "ledger_mapping_category") {
                              const label = getLedgerMappingCategoryLabel(textValue || "unmapped");
                              return (
                                <td key={`${rowId}-post-action-${column.key}`} className="border-t border-slate-100 px-2 py-1 align-top">
                                  <span>{label || "-"}</span>
                                </td>
                              );
                            }
                            return (
                              <td key={`${rowId}-post-action-${column.key}`} className="border-t border-slate-100 px-2 py-1 align-top">
                                <span>{textValue || "-"}</span>
                              </td>
                            );
                          }) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                {Object.values(txFilters || {}).some((values) => Array.isArray(values) && values.length > 0)
                  ? "No rows match current filters. Clear column filters to see ledger rows."
                  : <>No rows to preview yet. Upload a populated file or use <strong>Download Template</strong> first.</>}
              </div>
            )
          ) : ledgerViewTab === "balance" ? (
            ledgerBalanceRows.length > 0 ? (
              <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                <table className="min-w-full text-xs tds-sticky-table">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr>
                      {ledgerBalanceColumns.map((column) => (
                        <th key={column.key} className={`px-2 py-2 ${column.numeric ? "text-right" : "text-left"}`}>
                          <button
                            type="button"
                            className={`flex items-center gap-1 ${column.numeric ? "ml-auto justify-end text-right" : ""} ${isColumnFiltered("ledger_balance", column.key) || sortDirForColumn("ledger_balance", column.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                            onClick={(e) => openFilterPopup("ledger_balance", column.key, e.currentTarget)}
                          >
                            <span>{column.label}</span>
                            <FilterHeaderIcon active={isColumnFiltered("ledger_balance", column.key)} sortDir={sortDirForColumn("ledger_balance", column.key)} />
                          </button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredLedgerBalanceRows.length ? (
                      filteredLedgerBalanceRows.map((row, idx) => (
                        <tr key={`${row.branch}-${row.ledger_name}-${idx}`} className="bg-white">
                          {ledgerBalanceColumns.map((column) => {
                            const value = row[column.key];
                            const isAmountColumn = column.key === "opening_balance"
                              || column.key === "total_debit"
                              || column.key === "total_credit"
                              || column.key === "closing_balance"
                              || column.key === "calculated_closing_balance"
                              || column.key === "difference";
                            const rendered = column.key === "opening_date" || column.key === "closing_date"
                              ? formatDateDisplay(String(value || ""))
                              : txUiOnlyKeys.has(column.key)
                                ? formatCellValue(column.key, value)
                              : column.key === "difference"
                                ? formatInrFixed2(Number(value || 0))
                              : isAmountColumn
                                ? formatInr(Number(value || 0))
                                : (String(value || "").trim() || "-");
                            return (
                              <td key={`${row.branch}-${row.ledger_name}-${idx}-${column.key}`} className={`border-t border-slate-100 px-2 py-1 ${column.numeric ? "text-right" : ""}`}>
                                {rendered}
                              </td>
                            );
                          })}
                        </tr>
                      ))
                    ) : (
                      <tr>
                        <td colSpan={ledgerBalanceColumns.length} className="px-2 py-4 text-center text-slate-500">
                          No balance rows match current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                No balance rows available yet. Validate a ledger upload to view balances.
              </div>
            )
          ) : ledgerViewTab === "voucher_mapping" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusPill tone="slate" label={`Rows: ${ledgerVoucherCounts.total}`} />
                <StatusPill tone="emerald" label={`Include: ${ledgerVoucherCounts.include}`} />
                <StatusPill tone="amber" label={`Exclude: ${ledgerVoucherCounts.exclude}`} />
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                <button
                  type="button"
                  onClick={() => void loadSavedLedgerVoucherMappings()}
                  className={getActionButtonClass("secondary")}
                >
                  <TdsIcon name="refresh" className="h-4 w-4" />
                  Load Saved Voucher Mapping
                </button>
                <button
                  type="button"
                  onClick={() => void saveLedgerVoucherMappings(ledgerVoucherRows)}
                  disabled={ledgerVoucherSavingMappings || !ledgerVoucherRows.length}
                  className={getActionButtonClass("success")}
                >
                  <TdsIcon name="save" className="h-4 w-4" />
                  {ledgerVoucherSavingMappings ? "Saving..." : "Save Voucher Mapping (Entity + FY-wise)"}
                </button>
                <span className="text-xs text-slate-600">FY + Branch + Unique vch type status controls TDS computation inclusion.</span>
              </div>
              {ledgerVoucherRows.length ? (
                <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                  <table className="min-w-full text-xs tds-sticky-table">
                    <thead className="sticky top-0 bg-slate-100">
                      <tr>
                        <th className="px-2 py-2 text-left">{ledgerVoucherMappingColumnLabels.branch}</th>
                        <th className="px-2 py-2 text-left">{ledgerVoucherMappingColumnLabels.voucher_type}</th>
                        <th className="px-2 py-2 text-left">{ledgerVoucherMappingColumnLabels.tds_computation_status}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerVoucherRows.map((row) => (
                        <tr key={row.row_key} className="border-t border-slate-100">
                          <td className="px-2 py-1">{row.branch || "-"}</td>
                          <td className="px-2 py-1">{row.voucher_type || "-"}</td>
                          <td className="px-2 py-1">
                            <span className={`rounded-full border px-2 py-0.5 ${row.tds_computation_status === "include" ? "border-emerald-300 bg-emerald-50 text-emerald-800" : "border-rose-300 bg-rose-50 text-rose-700"}`}>
                              {row.tds_computation_status === "include" ? "Include" : "Exclude"}
                            </span>
                          </td>
                          <td className="px-2 py-1">
                            <button
                              type="button"
                              onClick={() => toggleLedgerVoucherMappingStatus(row.row_key)}
                              className={`rounded border px-2 py-1 text-[11px] font-semibold ${row.tds_computation_status === "include" ? "border-rose-300 bg-rose-50 text-rose-700" : "border-emerald-300 bg-emerald-50 text-emerald-700"}`}
                            >
                              {row.tds_computation_status === "include" ? "Exclude" : "Include"}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                  Voucher Mapping will appear after ledger rows are loaded or saved mappings are available.
                </div>
              )}
            </div>
          ) : ledgerViewTab === "transactions" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-xs">
                <StatusPill tone="slate" label={`Rows: ${ledgerTransactionTotals.rows}`} />
                <StatusPill tone="slate" label={`Page Rows: ${ledgerTransactionPageRows.length}`} />
                <StatusPill tone="slate" label={`Branches: ${ledgerTransactionTotals.branches}`} />
                <StatusPill tone="slate" label={`vch types: ${ledgerTransactionTotals.voucherTypes}`} />
                <StatusPill tone="slate" label={`vch expenses: ${ledgerTransactionTotals.expenses}`} />
                <StatusPill tone="amber" label={`Debit: ${formatInr(ledgerTransactionTotals.debit)}`} />
                <StatusPill tone="amber" label={`Credit: ${formatInr(ledgerTransactionTotals.credit)}`} />
              </div>
              <p className="text-xs text-slate-600">
                Showing only voucher types marked <strong>Include</strong> in Voucher Mapping, arranged by Branch, vch type, and vch expenses (Ledger name).
              </p>
              {ledgerTransactionRows.length ? (
                <>
                  <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                    <table className="min-w-full text-xs table-fixed tds-sticky-table">
                    <thead className="sticky top-0 bg-slate-100">
                      <tr>
                        {ledgerTransactionColumnKeys.map((column) => {
                          const isNarrationColumn = column === "narration";
                          const isBranchColumn = column === "branch";
                          const isHeaderFiltered = Boolean(isColumnFiltered("ledger_transactions", column) || sortDirForColumn("ledger_transactions", column));
                          return (
                            <th
                              key={`ledger-transactions-${column}`}
                              className={`px-2 py-2 text-left ${isNarrationColumn ? "min-w-[280px] max-w-[280px]" : isBranchColumn ? "min-w-[180px]" : ""} ${ledgerTransactionHeaderCellClass(column)}`}
                            >
                              <button
                                type="button"
                                className={`flex items-center gap-1 rounded px-1 py-0.5 ${ledgerTransactionHeaderButtonClass(column, isHeaderFiltered)}`}
                                onClick={(e) => openFilterPopup("ledger_transactions", column, e.currentTarget)}
                              >
                                <span>{ledgerTransactionColumns.find((item) => item.key === column)?.label || column}</span>
                                <FilterHeaderIcon active={isColumnFiltered("ledger_transactions", column)} sortDir={sortDirForColumn("ledger_transactions", column)} />
                              </button>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerTransactionPageRows.map((row, index) => {
                        const rowId = String((row as any)?.__row_id || `ledger-transaction-${index + 1}`);
                        const meta = ledgerTransactionMapMetaByRowId.get(rowId);
                        const isEditingMap = Boolean(ledgerTransactionMapEditing[rowId]);
                        const scopeLabel = meta?.scopeLabel || buildLedgerTransactionScopeLabel(row as Record<string, unknown>);
                        const currentTransactionMap = String((row as any)?.transaction_map || "").trim();
                        const currentTransactionEffect = normalizeLedgerTransactionEffect((row as any)?.transaction_effect);
                        const suggestedTransactionEffect = ledgerTransactionEffectByRowId.get(rowId) || "";
                        const selectedTransactionMap = String(
                          ledgerTransactionMapDrafts[rowId]
                          || currentTransactionMap
                          || meta?.suggestedTag
                          || "",
                        ).trim();
                        const selectedTransactionEffect = normalizeLedgerTransactionEffect(ledgerTransactionEffectDrafts[rowId])
                          || currentTransactionEffect
                          || suggestedTransactionEffect;
                        const transactionMapOptions = meta?.options?.length
                          ? meta.options
                          : selectedTransactionMap
                            ? [selectedTransactionMap]
                            : [];
                        const remarksValue = String((row as any)?.transaction_map_remarks || "").trim()
                          || (currentTransactionMap ? `Mapped ${currentTransactionMap} for ${scopeLabel}` : "");
                        return (
                          <tr key={rowId} className={`${String((row as any)?.status || "") === "invalid" ? "bg-rose-50" : "bg-white"} border-t border-slate-100`}>
                            {ledgerTransactionColumnKeys.map((column) => {
                              const rawValue = getLedgerValue(row as Record<string, unknown>, column);
                              const isNarration = column === "narration";
                              const isTransactionMapColumn = column === "transaction_map";
                              const isTransactionEffectColumn = column === "transaction_effect";
                              const isRemarksColumn = column === "transaction_map_remarks";
                              return (
                                <td
                                  key={`${rowId}-${column}`}
                                  className={`px-2 py-1 align-top ${isNarration ? "min-w-[280px] max-w-[280px]" : ""} ${ledgerTransactionCellClass(column)}`}
                                >
                                  {isTransactionMapColumn ? (
                                    isEditingMap ? (
                                      <select
                                        value={selectedTransactionMap}
                                        onChange={(event) =>
                                          setLedgerTransactionMapDrafts((prev) => ({ ...prev, [rowId]: event.target.value }))
                                        }
                                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                                      >
                                        {!transactionMapOptions.length ? (
                                          <option value="">No transaction map options</option>
                                        ) : null}
                                        {transactionMapOptions.map((option) => (
                                          <option key={`${rowId}-map-option-${option}`} value={option}>{option}</option>
                                        ))}
                                      </select>
                                    ) : (
                                      <span className="inline-flex rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                        {currentTransactionMap || meta?.suggestedTag || "-"}
                                      </span>
                                    )
                                  ) : isTransactionEffectColumn ? (
                                    isEditingMap ? (
                                      <select
                                        value={selectedTransactionEffect}
                                        onChange={(event) =>
                                          setLedgerTransactionEffectDrafts((prev) => ({ ...prev, [rowId]: event.target.value }))
                                        }
                                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-700"
                                      >
                                        <option value="">{DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL}</option>
                                        {LEDGER_TRANSACTION_EFFECT_OPTIONS.map((option) => (
                                          <option key={`${rowId}-effect-option-${option}`} value={option}>{option}</option>
                                        ))}
                                      </select>
                                    ) : (
                                      <span className="inline-flex rounded-full border border-cyan-300 bg-cyan-50 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                                        {currentTransactionEffect || suggestedTransactionEffect || DEFAULT_LEDGER_TRANSACTION_EFFECT_LABEL}
                                      </span>
                                    )
                                  ) : isRemarksColumn ? (
                                    <span className="text-slate-700">{remarksValue || "-"}</span>
                                  ) : isNarration ? (
                                    (() => {
                                      const narrationText = String(rawValue ?? "").trim();
                                      const shouldCollapse = narrationText.length > 90;
                                      const expanded = Boolean(ledgerNarrationExpanded[rowId]);
                                      const visibleText = shouldCollapse && !expanded ? `${narrationText.slice(0, 90)}...` : narrationText;
                                      return (
                                        <div className="max-w-[260px] whitespace-normal break-words leading-4">
                                          <span>{visibleText || "-"}</span>
                                          {shouldCollapse ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setLedgerNarrationExpanded((prev) => ({
                                                  ...prev,
                                                  [rowId]: !Boolean(prev[rowId]),
                                                }))
                                              }
                                              className="ml-1 text-[11px] font-semibold text-cyan-700 hover:underline"
                                            >
                                              {expanded ? "See less" : "See more"}
                                            </button>
                                          ) : null}
                                        </div>
                                      );
                                    })()
                                  ) : (
                                    formatCellValue(column, rawValue)
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                    </table>
                  </div>
                  {ledgerTransactionRows.length > ledgerTransactionPageSize && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <div>
                        Showing {ledgerTransactionPageStart.toLocaleString()}-{ledgerTransactionPageEnd.toLocaleString()} of {ledgerTransactionRows.length.toLocaleString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setLedgerTransactionPage((page) => Math.max(1, page - 1))}
                          disabled={ledgerTransactionSafePage <= 1}
                          className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Prev
                        </button>
                        <span>Page {ledgerTransactionSafePage} / {ledgerTransactionTotalPages}</span>
                        <button
                          type="button"
                          onClick={() => setLedgerTransactionPage((page) => Math.min(ledgerTransactionTotalPages, page + 1))}
                          disabled={ledgerTransactionSafePage >= ledgerTransactionTotalPages}
                          className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                  No included voucher-type rows found. Check Voucher Mapping and mark required voucher types as Include.
                </div>
              )}
            </div>
          ) : ledgerViewTab === "keyword" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-xs">
                <StatusPill tone="slate" label={`Rows: ${keywordEditableRows.length}`} />
                <StatusPill tone="emerald" label={`Active: ${keywordEditableRows.filter((row) => row.status === "active").length}`} />
                <StatusPill tone="amber" label={`Inactive: ${keywordEditableRows.filter((row) => row.status === "inactive").length}`} />
                <StatusPill tone="rose" label={`Deleted: ${keywordEditableRows.filter((row) => row.status === "deleted").length}`} />
              </div>
              <div className="rounded-xl border border-slate-200 bg-white p-3">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  <p className="text-xs font-semibold text-slate-700">Nature of Transaction Keywords</p>
                  <div className="ml-auto flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-600">Financial Year</span>
                    <select
                      value={keywordSelectedYear}
                      onChange={(event) => setKeywordSelectedYear(event.target.value)}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      {keywordYearOptions.map((year) => (
                        <option key={`ledger-keyword-year-${year}`} value={year}>{year}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => void loadLedgerKeywordMasters()}
                      disabled={keywordLoading}
                      className={getActionButtonClass("secondary")}
                    >
                      <TdsIcon name="refresh" className={`h-4 w-4 ${keywordLoading ? "animate-spin" : ""}`} />
                      {keywordLoading ? "Loading..." : "Load Saved"}
                    </button>
                    <button
                      type="button"
                      onClick={addKeywordRow}
                      className={getActionButtonClass("primary")}
                    >
                      Add Row
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveKeywordMappings()}
                      disabled={keywordSaving}
                      className={getActionButtonClass("success")}
                    >
                      <TdsIcon name="save" className="h-4 w-4" />
                      {keywordSaving ? "Saving..." : "Save"}
                    </button>
                  </div>
                </div>
                <p className="mb-2 text-[11px] text-slate-600">
                  Nature options are sourced from Applicability Rules for {keywordSelectedYear}. Changes here use the same master data as Master &amp; Configuration.
                </p>
                {keywordMessage ? (
                  <p className="mb-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-xs text-emerald-800">
                    {keywordMessage}
                  </p>
                ) : null}
                {keywordError ? (
                  <p className="mb-2 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-xs text-rose-700">
                    {keywordError}
                  </p>
                ) : null}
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
                                && isSameFinancialYear(other.financial_year, keywordSelectedYear)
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
                                onChange={(event) => updateKeywordRow(row.local_id, { nature: event.target.value })}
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
                                className={`flex min-h-[72px] flex-wrap items-start gap-1.5 rounded-2xl border border-slate-300 px-2 py-2 text-xs shadow-sm ${disabledRow ? "bg-slate-100 text-slate-600" : "bg-white"}`}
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
                                    onChange={(event) => setKeywordInputDraft(row.local_id, event.target.value)}
                                    onBlur={() => addKeywordTokens(row.local_id, keywordDraft)}
                                    onKeyDown={(event) => {
                                      if (event.key === "Enter" || event.key === ",") {
                                        event.preventDefault();
                                        addKeywordTokens(row.local_id, keywordDraft);
                                        return;
                                      }
                                      if (event.key === "Backspace" && !keywordDraft.trim() && keywordTags.length) {
                                        event.preventDefault();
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
                                onChange={(event) => updateKeywordRow(row.local_id, { financial_year: event.target.value })}
                                placeholder="FY 2025-26"
                                disabled={disabledRow}
                                className="w-full rounded border border-slate-300 bg-white px-2 py-2 text-xs disabled:bg-slate-100 disabled:text-slate-600"
                              />
                            </td>
                            <td className="px-2 py-2">
                              <select
                                value={row.status === "deleted" ? "inactive" : row.status}
                                onChange={(event) => updateKeywordRow(row.local_id, { status: event.target.value as "active" | "inactive" })}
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
                                      type="button"
                                      onClick={() => toggleKeywordRowDelete(row.local_id)}
                                      className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                                    >
                                      Undo Delete
                                    </button>
                                  </>
                                ) : row.is_editing ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => commitKeywordRowEdit(row.local_id)}
                                      className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700"
                                    >
                                      Done
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => cancelKeywordRowEdit(row.local_id)}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => startKeywordRowEdit(row.local_id)}
                                      className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                    >
                                      Edit
                                    </button>
                                    <button
                                      type="button"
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
                          <td colSpan={5} className="px-2 py-4 text-center text-slate-500">
                            {keywordLoading ? "Loading keyword mappings..." : `No keyword rows for ${keywordSelectedYear}. Add one and save.`}
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          ) : ledgerViewTab === "report" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2 text-xs">
                <StatusPill tone="slate" label={`Report Rows: ${ledgerReportCounts.total}`} />
                <StatusPill tone="rose" label={`Changed + Invalid: ${ledgerReportCounts.changed_invalid}`} />
                <StatusPill tone="rose" label={`Invalid: ${ledgerReportCounts.invalid}`} />
                <StatusPill tone="amber" label={`Changed: ${ledgerReportCounts.changed}`} />
                <StatusPill tone="slate" label={`Deleted: ${ledgerReportCounts.deleted}`} />
                {ledgerReportViewType === "debit_credit_diff" ? (
                  <>
                    <StatusPill tone="slate" label={`Unique IDs: ${ledgerReportSummaryRows.length}`} />
                    <StatusPill tone="emerald" label={`Diff != 0 IDs: ${ledgerReportSummaryDifferenceRowsCount}`} />
                    <StatusPill tone="amber" label={`Total Debit: ${formatInr(ledgerReportSummaryTotals.total_debit)}`} />
                    <StatusPill tone="amber" label={`Total Credit: ${formatInr(ledgerReportSummaryTotals.total_credit)}`} />
                    <StatusPill tone="slate" label={`Difference: ${formatInr(ledgerReportSummaryTotals.difference)}`} />
                    <button
                      type="button"
                      onClick={() => setLedgerReportDifferenceOnly((prev) => !prev)}
                      className={`rounded border px-2 py-1 text-xs font-semibold ${
                        ledgerReportDifferenceOnly
                          ? "border-emerald-400 bg-emerald-50 text-emerald-800"
                          : "border-slate-300 bg-white text-slate-700 hover:border-slate-400 hover:text-slate-900"
                      }`}
                    >
                      {ledgerReportDifferenceOnly ? "Showing Difference Only" : "Show Difference Only"}
                    </button>
                  </>
                ) : null}
                {ledgerReportViewType === "ledger_balance_difference" ? (
                  <>
                    <StatusPill tone="rose" label={`Balance Mismatch Ledgers: ${ledgerBalanceDifferenceRows.length}`} />
                    <StatusPill tone="rose" label={`Balance Difference Total: ${formatInrFixed2(ledgerBalanceDifferenceTotals.difference)}`} />
                  </>
                ) : null}
                {ledgerReportViewType === "row_level_changed_invalid" ? (
                  <StatusPill tone="slate" label={`Row-level Changed/Invalid: ${ledgerChangedInvalidReportRows.length}`} />
                ) : null}
                {ledgerReportViewType === "blank_vch_no" ? (
                  <StatusPill tone="slate" label={`Blank Vch No Rows: ${ledgerBlankVoucherReportRows.length}`} />
                ) : null}
                {ledgerReportViewType === "exclusion" ? (
                  <StatusPill tone="slate" label={`Exclusion Rows: ${ledgerExclusionReportRows.length}`} />
                ) : null}
              </div>
              {ledgerReportViewType === "debit_credit_diff" ? (
                ledgerReportSummaryRows.length ? (
                  <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                    <table className="text-xs table-fixed tds-sticky-table" style={{ minWidth: `${ledgerReportSummaryColumns.reduce((sum, column) => sum + ledgerReportSummaryColumnWidths[column.key], 0)}px` }}>
                      <colgroup>
                        {ledgerReportSummaryColumns.map((column) => (
                          <col key={`ledger-report-col-${column.key}`} style={{ width: `${ledgerReportSummaryColumnWidths[column.key]}px` }} />
                        ))}
                      </colgroup>
                      <thead className="sticky top-0 bg-slate-100">
                        <tr>
                          {ledgerReportSummaryColumns.map((column) => (
                            <th key={column.key} className={`px-2 py-2 ${column.numeric ? "text-center" : "text-left"}`}>
                              <button
                                type="button"
                                className={`flex w-full items-center gap-1 ${column.numeric ? "justify-center text-center" : "justify-start text-left"} ${isColumnFiltered("ledger_report", column.key) || sortDirForColumn("ledger_report", column.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                                onClick={(e) => openFilterPopup("ledger_report", column.key, e.currentTarget)}
                              >
                                <span>{column.label}</span>
                                <FilterHeaderIcon active={isColumnFiltered("ledger_report", column.key)} sortDir={sortDirForColumn("ledger_report", column.key)} />
                              </button>
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {ledgerReportSummaryFilteredRows.length ? (
                          ledgerReportSummaryFilteredRows.map((row) => (
                            <tr key={row.row_key} className="border-t border-slate-100 bg-white">
                              {ledgerReportSummaryColumns.map((column) => {
                                const value = row[column.key];
                                const rendered = txUiOnlyKeys.has(column.key)
                                  ? formatCellValue(column.key, value)
                                  : column.key === "difference"
                                    ? formatInr(row.difference)
                                    : column.key === "row_count"
                                      ? String(row.row_count || 0)
                                    : column.numeric
                                      ? formatInr(Number(value || 0))
                                      : String(value || "-");
                                const tone = column.key === "difference"
                                  ? row.difference < 0
                                    ? "text-rose-700"
                                    : row.difference > 0
                                      ? "text-emerald-700"
                                      : "text-slate-700"
                                  : "text-slate-700";
                                return (
                                  <td key={`${row.row_key}-${column.key}`} className={`px-2 py-2 ${column.numeric ? "text-center tabular-nums" : ""} ${tone}`}>
                                    {rendered}
                                  </td>
                                );
                              })}
                            </tr>
                          ))
                        ) : (
                          <tr>
                            <td colSpan={ledgerReportSummaryColumns.length} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                    No ledger rows available for summary.
                  </div>
                )
              ) : null}
              {ledgerReportViewType === "ledger_balance_difference" ? (
                <>
                  <p className="text-xs font-semibold text-slate-600">Ledger Balance Difference Report (Closing vs Calculated Closing)</p>
                  {ledgerBalanceDifferenceRows.length ? (
                    <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                      <table className="min-w-[1950px] text-xs tds-sticky-table">
                        <thead className="sticky top-0 bg-slate-100">
                          <tr>
                            <th className="px-2 py-2 text-left">Branch</th>
                            <th className="px-2 py-2 text-left">Ledger name</th>
                            <th className="px-2 py-2 text-left">Opening balance</th>
                            <th className="px-2 py-2 text-left">Total debit</th>
                            <th className="px-2 py-2 text-left">Total credit</th>
                            <th className="px-2 py-2 text-left">Closing balance</th>
                            <th className="px-2 py-2 text-left">Calculated closing balance</th>
                            <th className="px-2 py-2 text-left">Difference (Closing - Calculated)</th>
                            <th className="px-2 py-2 text-left">Source</th>
                            <th className="px-2 py-2 text-left">User</th>
                            <th className="px-2 py-2 text-left">Last Update</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ledgerBalanceDifferenceRows.map((row, index) => (
                            <tr key={`ledger-balance-diff-${row.branch}-${row.ledger_name}-${index}`} className="border-t border-slate-100 bg-white">
                              <td className="px-2 py-2 text-slate-700">{row.branch || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{row.ledger_name || "-"}</td>
                              <td className="px-2 py-2 text-slate-700">{formatInr(row.opening_balance || 0)}</td>
                              <td className="px-2 py-2 text-slate-700">{formatInr(row.total_debit || 0)}</td>
                              <td className="px-2 py-2 text-slate-700">{formatInr(row.total_credit || 0)}</td>
                              <td className="px-2 py-2 text-slate-700">{formatInr(row.closing_balance || 0)}</td>
                              <td className="px-2 py-2 text-slate-700">{formatInr(row.calculated_closing_balance || 0)}</td>
                              <td className={`px-2 py-2 ${Math.abs(Number(row.difference || 0)) > 0.0001 ? "font-semibold text-rose-700" : "text-slate-700"}`}>
                                {formatInrFixed2(row.difference || 0)}
                              </td>
                              <td className="px-2 py-2 text-slate-700">{formatCellValue("data_source", row.data_source)}</td>
                              <td className="px-2 py-2 text-slate-700">{formatCellValue("uploaded_by", row.uploaded_by)}</td>
                              <td className="px-2 py-2 text-slate-700">{formatCellValue("last_updated_at", row.last_updated_at)}</td>
                            </tr>
                          ))}
                          <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                            <td className="px-2 py-2 text-slate-900" colSpan={2}>Total</td>
                            <td className="px-2 py-2 text-slate-900">{formatInr(ledgerBalanceDifferenceTotals.opening_balance)}</td>
                            <td className="px-2 py-2 text-slate-900">{formatInr(ledgerBalanceDifferenceTotals.total_debit)}</td>
                            <td className="px-2 py-2 text-slate-900">{formatInr(ledgerBalanceDifferenceTotals.total_credit)}</td>
                            <td className="px-2 py-2 text-slate-900">{formatInr(ledgerBalanceDifferenceTotals.closing_balance)}</td>
                            <td className="px-2 py-2 text-slate-900">{formatInr(ledgerBalanceDifferenceTotals.calculated_closing_balance)}</td>
                            <td className={`px-2 py-2 ${Math.abs(Number(ledgerBalanceDifferenceTotals.difference || 0)) > 0.0001 ? "text-rose-700" : "text-slate-900"}`}>
                              {formatInrFixed2(ledgerBalanceDifferenceTotals.difference)}
                            </td>
                            <td className="px-2 py-2 text-slate-500" colSpan={3}>-</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                      No ledger-level balance differences found.
                    </div>
                  )}
                </>
              ) : null}
              {ledgerReportViewType === "row_level_changed_invalid" ? (
                <>
                  <p className="text-xs font-semibold text-slate-600">Row-level changed/invalid details</p>
                  {ledgerChangedInvalidReportRows.length ? (
                    <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                      <table className="min-w-[2350px] text-xs tds-sticky-table">
                        <thead className="sticky top-0 bg-slate-100">
                          <tr>
                            <th className="px-2 py-2 text-left">Report Type</th>
                            <th className="px-2 py-2 text-left">Row</th>
                            <th className="px-2 py-2 text-left">Branch</th>
                            <th className="px-2 py-2 text-left">Accounting date</th>
                            <th className="px-2 py-2 text-left">vch type</th>
                            <th className="px-2 py-2 text-left">vch no</th>
                            <th className="px-2 py-2 text-left">Ref data</th>
                            <th className="px-2 py-2 text-left">Ref no</th>
                            <th className="px-2 py-2 text-left">Ledger name</th>
                            <th className="px-2 py-2 text-left">Debit amount</th>
                            <th className="px-2 py-2 text-left">Credit amount</th>
                            <th className="px-2 py-2 text-left">Status</th>
                            <th className="px-2 py-2 text-left">Change / Error Details</th>
                            <th className="px-2 py-2 text-left">Source</th>
                            <th className="px-2 py-2 text-left">User</th>
                            <th className="px-2 py-2 text-left">Last Update</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ledgerChangedInvalidReportRows.map((row) => {
                            const current = normalizeLedgerRowShape(row.current_data || {});
                            const baseline = normalizeLedgerRowShape(row.baseline_data || {});
                            const reportLabel =
                              row.report_type === "changed_invalid"
                                ? "Changed + Invalid"
                                : row.report_type === "invalid"
                                  ? "Invalid"
                                  : "Changed";
                            const reportTone =
                              row.report_type === "changed_invalid"
                                ? "border-rose-300 bg-rose-50 text-rose-800"
                                : row.report_type === "invalid"
                                  ? "border-orange-300 bg-orange-50 text-orange-800"
                                  : "border-amber-300 bg-amber-50 text-amber-800";
                            return (
                              <tr key={`ledger-report-${row.row_id}`} className="border-t border-slate-100 align-top">
                                <td className="px-2 py-2">
                                  <span className={`rounded-full border px-2 py-0.5 ${reportTone}`}>{reportLabel}</span>
                                </td>
                                <td className="px-2 py-2 text-slate-700">{row.source_row_number}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "branch") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("accounting_date", getLedgerValue(current, "accounting_date"))}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "voucher_type") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "voucher_no") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("ref_data", getLedgerValue(current, "ref_data"))}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "ref_no") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "books_ledger_name") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("debit_amount", getLedgerValue(current, "debit_amount"))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("credit_amount", getLedgerValue(current, "credit_amount"))}</td>
                                <td className="px-2 py-2 text-slate-700">{row.status || "-"}</td>
                                <td className="px-2 py-2">
                                  {row.changed_fields.length ? (
                                    <div className="mb-2 overflow-auto rounded border border-amber-200 bg-amber-50">
                                      <table className="min-w-[420px] text-[11px]">
                                        <thead>
                                          <tr className="text-left text-amber-900">
                                            <th className="px-2 py-1">Field</th>
                                            <th className="px-2 py-1">Old Value</th>
                                            <th className="px-2 py-1">New Value</th>
                                          </tr>
                                        </thead>
                                        <tbody>
                                          {row.changed_fields.map((field) => (
                                            <tr key={`${row.row_id}-${field}`} className="border-t border-amber-200">
                                              <td className="px-2 py-1 font-semibold text-amber-900">{field}</td>
                                              <td className="px-2 py-1 text-rose-700">{String(baseline?.[field] ?? "-")}</td>
                                              <td className="px-2 py-1 font-semibold text-emerald-800">{String(current?.[field] ?? "-")}</td>
                                            </tr>
                                          ))}
                                        </tbody>
                                      </table>
                                    </div>
                                  ) : null}
                                  {row.validation_errors.length ? (
                                    <div className="space-y-1">
                                      {row.validation_errors.map((msg, idx) => (
                                        <p key={`${row.row_id}-issue-${idx}`} className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-rose-700">{msg}</p>
                                      ))}
                                    </div>
                                  ) : !row.changed_fields.length ? (
                                    <p className="text-slate-600">No additional issues.</p>
                                  ) : null}
                                </td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("data_source", getLedgerValue(current, "data_source" as LedgerTransactionColumnKey))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("uploaded_by", getLedgerValue(current, "uploaded_by" as LedgerTransactionColumnKey))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("last_updated_at", getLedgerValue(current, "last_updated_at" as LedgerTransactionColumnKey))}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                      No changed/invalid rows to report.
                    </div>
                  )}
                </>
              ) : null}
              {ledgerReportViewType === "blank_vch_no" ? (
                <>
                  <p className="text-xs font-semibold text-slate-600">Blank voucher number transactions (for auto-generated `Blank#...` vouchers)</p>
                  {ledgerBlankVoucherReportRows.length ? (
                    <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                      <table className="min-w-[2150px] text-xs tds-sticky-table">
                        <thead className="sticky top-0 bg-slate-100">
                          <tr>
                            <th className="px-2 py-2 text-left">Row</th>
                            <th className="px-2 py-2 text-left">Branch</th>
                            <th className="px-2 py-2 text-left">Accounting date</th>
                            <th className="px-2 py-2 text-left">vch type</th>
                            <th className="px-2 py-2 text-left">vch no</th>
                            <th className="px-2 py-2 text-left">Ref data</th>
                            <th className="px-2 py-2 text-left">Ref no</th>
                            <th className="px-2 py-2 text-left">Ledger name</th>
                            <th className="px-2 py-2 text-left">Debit amount</th>
                            <th className="px-2 py-2 text-left">Credit amount</th>
                            <th className="px-2 py-2 text-left">Status</th>
                            <th className="px-2 py-2 text-left">Source</th>
                            <th className="px-2 py-2 text-left">User</th>
                            <th className="px-2 py-2 text-left">Last Update</th>
                          </tr>
                        </thead>
                        <tbody>
                          {ledgerBlankVoucherReportRows.map((row) => {
                            const current = normalizeLedgerRowShape(row.current_data || {});
                            const statusLabel = row.deleted ? "Deleted / Excluded" : row.status || "-";
                            return (
                              <tr key={`ledger-blank-vch-${row.row_id}`} className="border-t border-slate-100 align-top">
                                <td className="px-2 py-2 text-slate-700">{row.source_row_number}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "branch") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("accounting_date", getLedgerValue(current, "accounting_date"))}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "voucher_type") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "voucher_no") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("ref_data", getLedgerValue(current, "ref_data"))}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "ref_no") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "books_ledger_name") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("debit_amount", getLedgerValue(current, "debit_amount"))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("credit_amount", getLedgerValue(current, "credit_amount"))}</td>
                                <td className="px-2 py-2 text-slate-700">{statusLabel}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("data_source", getLedgerValue(current, "data_source" as LedgerTransactionColumnKey))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("uploaded_by", getLedgerValue(current, "uploaded_by" as LedgerTransactionColumnKey))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("last_updated_at", getLedgerValue(current, "last_updated_at" as LedgerTransactionColumnKey))}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                      No blank voucher number rows to report.
                    </div>
                  )}
                </>
              ) : null}
              {ledgerReportViewType === "exclusion" ? (
                <>
                  <p className="text-xs font-semibold text-slate-600">Exclusion report</p>
                  {ledgerExclusionFilteredRows.length ? (
                    <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                      <table className="min-w-[2200px] text-xs tds-sticky-table">
                        <thead className="sticky top-0 bg-slate-100">
                          <tr>
                            {[
                              { key: "report_type", label: "Report Type" },
                              { key: "row", label: "Row" },
                              { key: "branch", label: "Branch" },
                              { key: "accounting_date", label: "Accounting date" },
                              { key: "voucher_type", label: "vch type" },
                              { key: "voucher_no", label: "vch no" },
                              { key: "ref_data", label: "Ref data" },
                              { key: "ref_no", label: "Ref no" },
                              { key: "books_ledger_name", label: "Ledger name" },
                              { key: "debit_amount", label: "Debit amount" },
                              { key: "credit_amount", label: "Credit amount" },
                              { key: "status", label: "Status" },
                              { key: "exclusion_details", label: "Exclusion Details" },
                              { key: "data_source", label: "Source" },
                              { key: "uploaded_by", label: "User" },
                              { key: "last_updated_at", label: "Last Update" },
                            ].map((column) => (
                              <th key={`ledger-exclusion-col-${column.key}`} className="px-2 py-2 text-left">
                                <button
                                  type="button"
                                  className={`flex items-center gap-1 ${isColumnFiltered("ledger_report", column.key) || sortDirForColumn("ledger_report", column.key) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                                  onClick={(event) => openFilterPopup("ledger_report", column.key, event.currentTarget)}
                                >
                                  <span>{column.label}</span>
                                  <FilterHeaderIcon active={isColumnFiltered("ledger_report", column.key)} sortDir={sortDirForColumn("ledger_report", column.key)} />
                                </button>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {ledgerExclusionFilteredRows.map((row) => {
                            const current = normalizeLedgerRowShape(row.current_data || {});
                            const details = row.validation_errors.length
                              ? row.validation_errors.join(" | ")
                              : "Marked as excluded/deleted in preview.";
                            return (
                              <tr key={`ledger-exclusion-${row.row_id}`} className="border-t border-slate-100 align-top">
                                <td className="px-2 py-2">
                                  <span className="rounded-full border border-slate-300 bg-slate-50 px-2 py-0.5 text-slate-700">Deleted / Excluded</span>
                                </td>
                                <td className="px-2 py-2 text-slate-700">{row.source_row_number}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "branch") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("accounting_date", getLedgerValue(current, "accounting_date"))}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "voucher_type") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "voucher_no") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("ref_data", getLedgerValue(current, "ref_data"))}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "ref_no") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{String(getLedgerValue(current, "books_ledger_name") || "-")}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("debit_amount", getLedgerValue(current, "debit_amount"))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("credit_amount", getLedgerValue(current, "credit_amount"))}</td>
                                <td className="px-2 py-2 text-slate-700">{row.status || "-"}</td>
                                <td className="px-2 py-2 text-slate-700">{details}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("data_source", getLedgerValue(current, "data_source" as LedgerTransactionColumnKey))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("uploaded_by", getLedgerValue(current, "uploaded_by" as LedgerTransactionColumnKey))}</td>
                                <td className="px-2 py-2 text-slate-700">{formatCellValue("last_updated_at", getLedgerValue(current, "last_updated_at" as LedgerTransactionColumnKey))}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                      {ledgerExclusionReportRows.length ? "No excluded rows match current filters." : "No excluded rows to report."}
                    </div>
                  )}
                </>
              ) : null}
            </div>
          ) : null}
          {Boolean(validation?.errors?.length) && (
            <div className="mt-3 max-h-48 overflow-auto rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
              <p className="mb-1 font-semibold">Validation Errors</p>
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="px-2 py-1 text-left">Row</th>
                    <th className="px-2 py-1 text-left">Code</th>
                    <th className="px-2 py-1 text-left">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {(validation?.errors || []).slice(0, 100).map((err, idx) => (
                    <tr key={`lge-${idx}`} className={String(err.error_code || "").toUpperCase() === "DUPLICATE" ? "bg-rose-100/60" : ""}>
                      <td className="px-2 py-1">{err.row_number}</td>
                      <td className="px-2 py-1">{err.error_code}</td>
                      <td className="px-2 py-1 whitespace-normal break-words">{normalizeValidationIssueMessage(err as any)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {!tracesConsoFetchOpen && isChartOfAccountsMode && (
        <PageCard showAmountToggle={false} title="Chart of Accounts Preview" subtitle="Ledger name and hierarchy preview for Tally upload">
          {validation && (
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <StatusPill tone="slate" label={`Total Rows: ${validation.total_rows || 0}`} />
              <StatusPill tone="emerald" label={`Valid Rows: ${validation.valid_rows || 0}`} />
              <StatusPill tone="rose" label={`Invalid Rows: ${validation.invalid_rows || 0}`} />
              <StatusPill tone="amber" label={`Errors: ${validation.error_count || 0}`} />
              {isServerPagedTransactionPreview && (
                <StatusPill tone="slate" label={serverPagedPreviewLoading ? "Loading full preview..." : "Server-paged preview"} />
              )}
            </div>
          )}
          {isServerPagedTransactionPreview && serverPagedPreviewError && (
            <p className="mb-2 text-xs text-rose-700">{serverPagedPreviewError}</p>
          )}
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill tone="slate" label={`Rows: ${chartOfAccountsRows.length}`} />
            <StatusPill tone="slate" label={`Page Rows: ${chartOfAccountsPageRows.length}`} />
            <StatusPill tone="emerald" label={`Valid: ${chartOfAccountsTotals.valid}`} />
            <StatusPill tone="rose" label={`Invalid: ${chartOfAccountsTotals.invalid}`} />
          </div>
          <div className="mb-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setCoaViewTab("preview")}
              className={getViewToggleClass(coaViewTab === "preview")}
            >
              <TdsIcon name="preview" className="h-3.5 w-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setCoaViewTab("mapping")}
              className={getViewToggleClass(coaViewTab === "mapping")}
            >
              <TdsIcon name="mapping" className="h-3.5 w-3.5" />
              COA Mapping
            </button>
            <button
              type="button"
              onClick={() => setCoaViewTab("tds_ledger")}
              className={getViewToggleClass(coaViewTab === "tds_ledger")}
            >
              <TdsIcon name="ledger" className="h-3.5 w-3.5" />
              Ledger Mapping
            </button>
            <button
              type="button"
              onClick={() => setCoaViewTab("keyword_mapping")}
              className={getViewToggleClass(coaViewTab === "keyword_mapping")}
            >
              <TdsIcon name="keyword" className="h-3.5 w-3.5" />
              Keyword Mapping
            </button>
          </div>
          {coaViewTab === "preview" ? (
            chartOfAccountsRows.length > 0 ? (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan-200 bg-cyan-50 p-2">
                  <button
                    type="button"
                    onClick={() => void saveCoaPreviewRows()}
                    disabled={saving || chartOfAccountsRows.length === 0}
                    className={getActionButtonClass("success", "disabled:border disabled:border-emerald-600 disabled:bg-emerald-600 disabled:text-white disabled:opacity-100")}
                  >
                    <TdsIcon name="save" className="h-4 w-4" />
                    {saving ? "Saving..." : "Save COA (Entity-wise)"}
                  </button>
                  <button
                    type="button"
                    onClick={requestDeleteSavedCoaRows}
                    disabled={coaDeleting || chartOfAccountsRows.length === 0}
                    className={getActionButtonClass("danger", "disabled:border-rose-300 disabled:bg-rose-50 disabled:text-rose-500 disabled:opacity-100")}
                  >
                    <TdsIcon name="delete" className="h-4 w-4" />
                    {coaDeleting ? "Deleting..." : "Delete Saved COA"}
                  </button>
                  <span className="text-xs text-slate-600">Saves current validated preview rows to selected entity/company.</span>
                </div>
                <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                  <table className="min-w-full text-xs tds-sticky-table">
                    <thead className="sticky top-0 bg-slate-100">
                      <tr>
                        {chartOfAccountsColumns.map((c) => (
                          <th key={c} className="px-2 py-2 text-left">
                            <button
                              type="button"
                              className={`flex items-center gap-1 ${isColumnFiltered("coa", c) || sortDirForColumn("coa", c) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                              onClick={(e) => openFilterPopup("coa", c, e.currentTarget)}
                            >
                              <span>{chartOfAccountsColumnLabels[c] || c}</span>
                              <FilterHeaderIcon active={isColumnFiltered("coa", c)} sortDir={sortDirForColumn("coa", c)} />
                            </button>
                          </th>
                        ))}
                        <th className="px-2 py-2 text-left">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {chartOfAccountsPageRows.map((r, i) => {
                        const rowId = String(r.__row_id || `coa-${i}`);
                        const isEditing = Boolean(coaRowEditing[rowId]);
                        const baseline = coaRowBaselines[rowId] || stripCoaUiRow(r || {});
                        const draft = coaRowDrafts[rowId] || baseline;
                        const isDraftChanged = hasCoaEditableChanges(baseline, draft);
                        const showUndoCommittedEdit = !isEditing && Boolean(coaRowUndoSnapshots[rowId]);
                        return (
                          <tr key={rowId} className={String(r?.status || "") === "invalid" ? "bg-rose-50" : "bg-white"}>
                            {chartOfAccountsColumns.map((c) => {
                              const isEditable = coaInlineEditableKeys.has(c);
                              return (
                                <td key={`${rowId}-${c}`} className="border-t border-slate-100 px-2 py-1">
                                  {isEditing && isEditable ? (
                                    <input
                                      value={String(draft?.[c] ?? "")}
                                      onChange={(event) => updateCoaRowDraft(rowId, c, event.target.value)}
                                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                                    />
                                  ) : (
                                    txUiOnlyKeys.has(c) ? formatCellValue(c, r?.[c]) : String(r?.[c] ?? "-")
                                  )}
                                </td>
                              );
                            })}
                            <td className="border-t border-slate-100 px-2 py-1">
                              <div className="flex items-center gap-2">
                                {isEditing ? (
                                  <button
                                    type="button"
                                    onClick={() => (isDraftChanged ? commitCoaRowEdit(rowId) : cancelCoaRowEdit(rowId))}
                                    className={`rounded border px-2 py-1 text-[11px] font-semibold ${isDraftChanged ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-white text-slate-700"}`}
                                  >
                                    {isDraftChanged ? "Done" : "Cancel"}
                                  </button>
                                ) : showUndoCommittedEdit ? (
                                  <button
                                    type="button"
                                    onClick={() => undoCoaCommittedRowEdit(rowId)}
                                    className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                                  >
                                    Undo
                                  </button>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startCoaRowEdit(rowId)}
                                    className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                  >
                                    Edit
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {chartOfAccountsRows.length > coaPageSize && (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                    <div>
                      Showing {chartOfAccountsPageStart.toLocaleString()}-{chartOfAccountsPageEnd.toLocaleString()} of {chartOfAccountsRows.length.toLocaleString()}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setCoaPage((page) => Math.max(1, page - 1))}
                        disabled={chartOfAccountsSafePage <= 1}
                        className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Prev
                      </button>
                      <span>Page {chartOfAccountsSafePage} / {chartOfAccountsTotalPages}</span>
                      <button
                        type="button"
                        onClick={() => setCoaPage((page) => Math.min(chartOfAccountsTotalPages, page + 1))}
                        disabled={chartOfAccountsSafePage >= chartOfAccountsTotalPages}
                        className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                No rows to preview yet. Upload a populated file or use <strong>Download Template</strong> first.
              </div>
            )
          ) : coaViewTab === "mapping" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusPill tone="slate" label={`Primary groups: ${coaMappingRows.length}`} />
                <StatusPill tone="emerald" label={`Manual: ${coaMappingRows.filter((row) => row.mapping_update === "manual").length}`} />
                <StatusPill tone="amber" label={`Auto: ${coaMappingRows.filter((row) => row.mapping_update === "auto").length}`} />
              </div>
              {coaMappingRows.length ? (
                <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                  <table className="min-w-full text-xs tds-sticky-table">
                    <thead className="sticky top-0 bg-slate-100">
                      <tr>
                        <th className="px-2 py-2 text-left">Primary Group</th>
                        <th className="px-2 py-2 text-left">Category</th>
                        <th className="px-2 py-2 text-left">Update</th>
                        <th className="px-2 py-2 text-left">Rows</th>
                        <th className="px-2 py-2 text-left">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {coaMappingRows.map((row) => {
                        const isEditing = canonicalText(coaEditingPrimary) === canonicalText(row.primary_group);
                        return (
                          <tr key={`coa-map-${row.primary_group}`} className="border-t border-slate-100">
                            <td className="px-2 py-1 font-medium text-slate-800">{row.primary_group}</td>
                            <td className="px-2 py-1">
                              {isEditing ? (
                                <select
                                  value={row.category}
                                  onChange={(e) => setCoaMappingCategory(row.primary_group, e.target.value as CoaCategory)}
                                  className="rounded border border-slate-300 px-2 py-1 text-xs"
                                >
                                  {COA_CATEGORY_OPTIONS.map((option) => <option key={`coa-cat-${row.primary_group}-${option}`} value={option}>{option}</option>)}
                                </select>
                              ) : (
                                row.category
                              )}
                            </td>
                            <td className="px-2 py-1">{row.mapping_update}</td>
                            <td className="px-2 py-1">{row.row_count}</td>
                            <td className="px-2 py-1">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setCoaEditingPrimary(isEditing ? "" : row.primary_group)}
                                  className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700"
                                >
                                  {isEditing ? "Done" : "Edit"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => resetCoaMappingAuto(row.primary_group)}
                                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700"
                                >
                                  Auto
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
                <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                  COA mapping will appear after upload preview is available.
                </div>
              )}
            </div>
          ) : coaViewTab === "tds_ledger" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusPill tone="slate" label={`Ledgers: ${tdsLedgerCounts.total}`} />
                <StatusPill tone="emerald" label={`Mapped: ${tdsLedgerCounts.mapped}`} />
                <StatusPill tone="emerald" label={`TDS Payable: ${tdsLedgerCounts.payable}`} />
                <StatusPill tone="amber" label={`GST Input: ${tdsLedgerCounts.gst_input}`} />
                <StatusPill tone="amber" label={`GST Output: ${tdsLedgerCounts.gst_output}`} />
                <StatusPill tone="amber" label={`GST Input-RCM: ${tdsLedgerCounts.gst_input_rcm}`} />
                <StatusPill tone="amber" label={`GST Output-RCM: ${tdsLedgerCounts.gst_output_rcm}`} />
                <StatusPill tone="rose" label={`TDS Recievable: ${tdsLedgerCounts.tds_receivable}`} />
                <StatusPill tone="slate" label={`Cash & Bank: ${tdsLedgerCounts.cash_bank}`} />
                <StatusPill tone="slate" label={`Selected: ${tdsLedgerCounts.selected}`} />
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                <select
                  value={tdsLedgerBulkAction}
                  onChange={(e) => setTdsLedgerBulkAction((normalizeLedgerMappingCategory(e.target.value) || "unmapped") as LedgerMappingCategory)}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {LEDGER_MAPPING_CATEGORY_OPTIONS.map((option) => (
                    <option key={`tds-ledger-bulk-${option.value}`} value={option.value}>{option.label}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={applyTdsLedgerBulkAction}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Apply Action
                </button>
                <button
                  type="button"
                  onClick={() => void applyTdsLedgerAiBulkAutoMap()}
                  disabled={tdsLedgerAiBulkRunning || !tdsLedgerMappingRows.some((row) => row.mapping_update !== "manual")}
                  className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {tdsLedgerAiBulkRunning ? "AI Mapping..." : "Auto Ledger Map"}
                </button>
                <button
                  type="button"
                  onClick={() => void saveTdsLedgerMappings()}
                  disabled={tdsLedgerSavingMappings || !tdsLedgerMappingRows.length}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {tdsLedgerSavingMappings ? "Saving..." : "Save Ledger Mapping"}
                </button>
                <span className="text-xs text-slate-600">Select rows and apply action (same bulk workflow style as Deductee Master).</span>
                <span className="text-xs text-slate-600">Cash &amp; Bank Ledgers includes all type of bank accounts.</span>
              </div>
              {filteredTdsLedgerRows.length ? (
                <>
                  <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                    <table className="min-w-[1320px] text-xs tds-sticky-table">
                    <thead className="sticky top-0 bg-slate-100">
                      <tr>
                        <th className="px-2 py-2 text-left">
                          <input
                            type="checkbox"
                            aria-label="Select all visible ledger rows"
                            checked={tdsLedgerPageRows.length > 0 && tdsLedgerPageRows.every((row) => tdsLedgerSelection[row.row_key])}
                            onChange={(event) => {
                              const checked = event.target.checked;
                              setTdsLedgerSelection((prev) => {
                                const next = { ...prev };
                                tdsLedgerPageRows.forEach((row) => {
                                  next[row.row_key] = checked;
                                });
                                return next;
                              });
                            }}
                          />
                        </th>
                        {["ledger_name", "hierarchy", "primary_group", "secondary_group", "immediate_group", "category", "branch", "ledger_mapping_category", "mapping_update", "row_count"].map((column) => (
                          <th key={column} className={`px-2 py-2 text-left ${column === "ledger_mapping_category" ? "min-w-[160px]" : column === "mapping_update" ? "min-w-[92px]" : ""}`}>
                            <button
                              type="button"
                              className={`flex items-center gap-1 ${isColumnFiltered("tds_ledger", column) || sortDirForColumn("tds_ledger", column) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                              onClick={(e) => openFilterPopup("tds_ledger", column, e.currentTarget)}
                            >
                              <span>{tdsLedgerMappingColumnLabels[column] || column}</span>
                              <FilterHeaderIcon active={isColumnFiltered("tds_ledger", column)} sortDir={sortDirForColumn("tds_ledger", column)} />
                            </button>
                          </th>
                        ))}
                        <th className="px-2 py-2 text-left">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {tdsLedgerPageRows.map((row) => {
                        const isAiBusy = Boolean(tdsLedgerAiBusy[row.row_key]);
                        const aiSuggestion = tdsLedgerAiSuggestions[row.row_key];
                        return (
                        <tr key={row.row_key} className="border-t border-slate-100 align-top">
                          <td className="px-2 py-1">
                            <input
                              type="checkbox"
                              aria-label={`Select ${row.ledger_name}`}
                              checked={Boolean(tdsLedgerSelection[row.row_key])}
                              onChange={(event) =>
                                setTdsLedgerSelection((prev) => ({ ...prev, [row.row_key]: event.target.checked }))
                              }
                            />
                          </td>
                          <td className="px-2 py-1">{row.ledger_name || "-"}</td>
                          <td className="px-2 py-1">{row.hierarchy || "-"}</td>
                          <td className="px-2 py-1">{row.primary_group || "-"}</td>
                          <td className="px-2 py-1">{row.secondary_group || "-"}</td>
                          <td className="px-2 py-1">{row.immediate_group || "-"}</td>
                          <td className="px-2 py-1">{row.category || "-"}</td>
                          <td className="px-2 py-1">{row.branch || "-"}</td>
                          <td className="min-w-[160px] px-2 py-1 align-top">
                            <span className={`inline-flex min-w-[8.5rem] max-w-[10rem] items-center justify-center rounded-md border px-2 py-1 text-center text-[11px] font-semibold leading-tight whitespace-normal break-words ${row.ledger_mapping_category === "unmapped" ? "border-slate-300 bg-slate-50 text-slate-700" : "border-emerald-300 bg-emerald-50 text-emerald-800"}`}>
                              {getLedgerMappingCategoryLabel(row.ledger_mapping_category)}
                            </span>
                          </td>
                          <td className="min-w-[92px] px-2 py-1 align-top">
                            <span className={`inline-flex min-w-[4.25rem] justify-center rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight ${row.mapping_update === "manual" ? "border-blue-300 bg-blue-50 text-blue-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
                              {getTdsLedgerTaggingStatusDisplay(row)}
                            </span>
                          </td>
                          <td className="px-2 py-1">{row.row_count}</td>
                          <td className="px-2 py-1">
                            <div className="flex items-center gap-2">
                              <select
                                value={row.ledger_mapping_category}
                                onChange={(event) => {
                                  const nextCategory = normalizeLedgerMappingCategory(event.target.value) || "unmapped";
                                  setTdsLedgerMappingCategory(row.row_key, nextCategory);
                                }}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                              >
                                {LEDGER_MAPPING_CATEGORY_OPTIONS.map((option) => (
                                  <option key={`tds-ledger-row-${row.row_key}-${option.value}`} value={option.value}>{option.label}</option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() => void applyTdsLedgerAiSuggestion(row.row_key)}
                                disabled={isAiBusy}
                                title={aiSuggestion?.reason || "Run AI auto mapping"}
                                className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                              >
                                {isAiBusy ? "AI..." : "Auto"}
                              </button>
                            </div>
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                    </table>
                  </div>
                  {filteredTdsLedgerRows.length > tdsLedgerPageSize && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <div>
                        Showing {tdsLedgerPageStart.toLocaleString()}-{tdsLedgerPageEnd.toLocaleString()} of {filteredTdsLedgerRows.length.toLocaleString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTdsLedgerPage((page) => Math.max(1, page - 1))}
                          disabled={tdsLedgerSafePage <= 1}
                          className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Prev
                        </button>
                        <span>Page {tdsLedgerSafePage} / {tdsLedgerTotalPages}</span>
                        <button
                          type="button"
                          onClick={() => setTdsLedgerPage((page) => Math.min(tdsLedgerTotalPages, page + 1))}
                          disabled={tdsLedgerSafePage >= tdsLedgerTotalPages}
                          className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                  Ledger mapping will appear after COA rows are loaded.
                </div>
              )}
            </div>
          ) : coaViewTab === "keyword_mapping" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <StatusPill tone="slate" label={`Rows: ${tdsKeywordCounts.total}`} />
                <StatusPill tone="emerald" label={`Mapped: ${tdsKeywordCounts.mapped}`} />
                <StatusPill tone="amber" label={`Unmapped: ${tdsKeywordCounts.unmapped}`} />
                <StatusPill tone="slate" label={`Selected: ${tdsKeywordCounts.selected}`} />
              </div>
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
                <span className="text-xs font-semibold text-slate-600">FY / Tax Year</span>
                <select
                  value={tdsKeywordFy}
                  onChange={(e) => setTdsKeywordFy(normalizeFinancialYearLabel(e.target.value))}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  {tdsKeywordFyOptions.map((year) => (
                    <option key={`tds-keyword-fy-${year}`} value={year}>{toDisplayFinancialYearLabel(year)}</option>
                  ))}
                </select>
                <select
                  value={tdsKeywordBulkAction}
                  onChange={(e) => setTdsKeywordBulkAction(e.target.value)}
                  className="min-w-[220px] rounded border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="">Select Main Keyword</option>
                  {tdsKeywordOptions.map((option) => (
                    <option key={`tds-keyword-bulk-${option}`} value={option}>{option}</option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={applyTdsKeywordBulkAction}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700"
                >
                  Apply Keyword
                </button>
                <button
                  type="button"
                  onClick={() => void applyTdsKeywordAiBulkAutoMap()}
                  disabled={tdsKeywordAiBulkRunning || !tdsKeywordOptions.length || !tdsLedgerMappingRows.some((row) => row.mapping_update !== "manual")}
                  className="rounded border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {tdsKeywordAiBulkRunning ? "AI Mapping..." : "Auto Keyword Map"}
                </button>
                <button
                  type="button"
                  onClick={clearTdsKeywordBulkAction}
                  className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
                >
                  Remove Keyword Mapping
                </button>
                <button
                  type="button"
                  onClick={() => void saveTdsLedgerMappings(undefined, { fy: tdsKeywordFy })}
                  disabled={tdsLedgerSavingMappings || !tdsLedgerMappingRows.length}
                  className="rounded border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                >
                  {tdsLedgerSavingMappings ? "Saving..." : "Save Keyword Mapping"}
                </button>
                <span className="text-xs text-slate-600">Select rows and apply Main Keyword in bulk.</span>
                <span className="text-xs text-slate-600">Main Keyword options are sourced from Applicability Rules.</span>
              </div>
              {filteredTdsKeywordRows.length ? (
                <>
                  <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
                    <table className="min-w-[1260px] text-xs tds-sticky-table">
                      <thead className="sticky top-0 bg-slate-100">
                        <tr>
                          <th className="px-2 py-2 text-left">
                            <input
                              type="checkbox"
                              aria-label="Select all visible keyword rows"
                              checked={tdsKeywordPageRows.length > 0 && tdsKeywordPageRows.every((row) => tdsKeywordSelection[row.row_key])}
                              onChange={(event) => {
                                const checked = event.target.checked;
                                setTdsKeywordSelection((prev) => {
                                  const next = { ...prev };
                                  tdsKeywordPageRows.forEach((row) => {
                                    next[row.row_key] = checked;
                                  });
                                  return next;
                                });
                              }}
                            />
                          </th>
                          {["ledger_name", "hierarchy", "primary_group", "secondary_group", "immediate_group", "category", "branch", "main_keyword", "mapping_update", "row_count"].map((column) => (
                            <th key={column} className={`px-2 py-2 text-left ${column === "main_keyword" ? "min-w-[190px]" : column === "mapping_update" ? "min-w-[92px]" : ""}`}>
                              <button
                                type="button"
                                className={`flex items-center gap-1 ${isColumnFiltered("tds_keyword", column) || sortDirForColumn("tds_keyword", column) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                                onClick={(e) => openFilterPopup("tds_keyword", column, e.currentTarget)}
                              >
                                <span>{tdsKeywordMappingColumnLabels[column] || column}</span>
                                <FilterHeaderIcon active={isColumnFiltered("tds_keyword", column)} sortDir={sortDirForColumn("tds_keyword", column)} />
                              </button>
                            </th>
                          ))}
                          <th className="px-2 py-2 text-left">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {tdsKeywordPageRows.map((row) => {
                          const rowMainKeyword = normalizeMainKeywordValue(row.main_keyword);
                          const rowHighlightClass = getKeywordRowHighlightClass(rowMainKeyword);
                          const rowMainKeywordOptions = rowMainKeyword
                            && !tdsKeywordOptions.some((option) => option.trim().toLowerCase() === rowMainKeyword.toLowerCase())
                            ? [rowMainKeyword, ...tdsKeywordOptions]
                            : tdsKeywordOptions;
                          const isKeywordAiBusy = Boolean(tdsKeywordAiBusy[row.row_key]);
                          const keywordAiSuggestion = tdsKeywordAiSuggestions[row.row_key];
                          return (
                            <tr key={row.row_key} className={`border-t border-slate-100 ${rowHighlightClass}`}>
                              <td className="px-2 py-1">
                                <input
                                  type="checkbox"
                                  aria-label={`Select keyword row ${row.ledger_name}`}
                                  checked={Boolean(tdsKeywordSelection[row.row_key])}
                                  onChange={(event) =>
                                    setTdsKeywordSelection((prev) => ({ ...prev, [row.row_key]: event.target.checked }))
                                  }
                                />
                              </td>
                              <td className="px-2 py-1">{row.ledger_name || "-"}</td>
                              <td className="px-2 py-1">{row.hierarchy || "-"}</td>
                              <td className="px-2 py-1">{row.primary_group || "-"}</td>
                              <td className="px-2 py-1">{row.secondary_group || "-"}</td>
                              <td className="px-2 py-1">{row.immediate_group || "-"}</td>
                              <td className="px-2 py-1">{row.category || "-"}</td>
                              <td className="px-2 py-1">{row.branch || "-"}</td>
                              <td className="px-2 py-1">
                                <select
                                  value={rowMainKeyword}
                                  onChange={(event) => setTdsLedgerMainKeyword(row.row_key, event.target.value)}
                                  className="min-w-[180px] rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                                >
                                  <option value="">Select Main Keyword</option>
                                  {rowMainKeywordOptions.map((option) => (
                                    <option key={`tds-keyword-row-${row.row_key}-${option}`} value={option}>{option}</option>
                                  ))}
                                </select>
                              </td>
                              <td className="min-w-[92px] px-2 py-1 align-top">
                                <span className={`inline-flex min-w-[4.25rem] justify-center rounded-full border px-2 py-0.5 text-[11px] font-semibold leading-tight ${row.mapping_update === "manual" ? "border-blue-300 bg-blue-50 text-blue-800" : "border-amber-300 bg-amber-50 text-amber-800"}`}>
                                  {getTdsLedgerTaggingStatusDisplay(row)}
                                </span>
                              </td>
                              <td className="px-2 py-1">{row.row_count}</td>
                              <td className="px-2 py-1">
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setTdsLedgerMainKeyword(row.row_key, "")}
                                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                                  >
                                    Clear
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void applyTdsKeywordAiSuggestion(row.row_key)}
                                    disabled={isKeywordAiBusy || !tdsKeywordOptions.length}
                                    title={keywordAiSuggestion?.reason || "Run AI keyword mapping"}
                                    className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                  >
                                    {isKeywordAiBusy ? "AI..." : "Auto"}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {filteredTdsKeywordRows.length > tdsLedgerPageSize && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                      <div>
                        Showing {tdsKeywordPageStart.toLocaleString()}-{tdsKeywordPageEnd.toLocaleString()} of {filteredTdsKeywordRows.length.toLocaleString()}
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTdsKeywordPage((page) => Math.max(1, page - 1))}
                          disabled={tdsKeywordSafePage <= 1}
                          className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Prev
                        </button>
                        <span>Page {tdsKeywordSafePage} / {tdsKeywordTotalPages}</span>
                        <button
                          type="button"
                          onClick={() => setTdsKeywordPage((page) => Math.min(tdsKeywordTotalPages, page + 1))}
                          disabled={tdsKeywordSafePage >= tdsKeywordTotalPages}
                          className="rounded border border-slate-300 bg-white px-2 py-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          Next
                        </button>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
                  Keyword mapping will appear after COA rows are loaded.
                </div>
              )}
            </div>
          ) : null}
          {Boolean(validation?.errors?.length) && (
            <div className="mt-3 max-h-48 overflow-auto rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
              <p className="mb-1 font-semibold">Validation Errors</p>
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="px-2 py-1 text-left">Row</th>
                    <th className="px-2 py-1 text-left">Code</th>
                    <th className="px-2 py-1 text-left">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {(validation?.errors || []).slice(0, 100).map((err, idx) => (
                    <tr key={`coae-${idx}`} className={String(err.error_code || "").toUpperCase() === "DUPLICATE" ? "bg-rose-100/60" : ""}>
                      <td className="px-2 py-1">{err.row_number}</td>
                      <td className="px-2 py-1">{err.error_code}</td>
                      <td className="px-2 py-1 whitespace-normal break-words">{normalizeValidationIssueMessage(err as any)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {!tracesConsoFetchOpen && isTransactionMode && (
        <PageCard title={active === "tds_working" ? "TDS Working Preview" : "Transactions Preview"} subtitle="Books-style upload preview table">
          {validation && (
            <div className="mb-3 flex flex-wrap gap-2 text-xs">
              <StatusPill tone="slate" label={`Total Rows: ${validation.total_rows || 0}`} />
              <StatusPill tone="emerald" label={`Valid Rows: ${validation.valid_rows || 0}`} />
              <StatusPill tone="rose" label={`Invalid Rows: ${validation.invalid_rows || 0}`} />
              <StatusPill tone="amber" label={`Errors: ${validation.error_count || 0}`} />
            </div>
          )}
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <StatusPill
              tone="slate"
              label={`Rows: ${isServerPagedTransactionPreview ? txTotalRowCount : txRows.filter((r: any) => !r?.__row_deleted).length}`}
            />
            <StatusPill tone="emerald" label={`Valid: ${txTotals.valid}`} />
            <StatusPill tone="rose" label={`Invalid: ${txTotals.invalid}`} />
            <StatusPill tone="amber" label={`Amount: ${formatInr(txTotals.amount)}`} />
            <StatusPill tone="amber" label={`Books TDS: ${formatInr(txTotals.booksTds)}`} />
          </div>
          <div className="mb-3 flex flex-wrap gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2">
            <button
              onClick={() => setTxPage((p) => Math.max(1, p - 1))}
              disabled={txSafePage <= 1}
              className={getActionButtonClass("secondary")}
            >
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m10.5 3.5-4 4 4 4" />
              </svg>
              Prev
            </button>
            <button
              onClick={() => setTxPage((p) => Math.min(txTotalPages, p + 1))}
              disabled={txSafePage >= txTotalPages}
              className={getActionButtonClass("secondary")}
            >
              Next
              <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m5.5 3.5 4 4-4 4" />
              </svg>
            </button>
            <div className="flex items-center rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600">
              Page {txSafePage} / {txTotalPages}
              <span className="ml-2 text-slate-500">Rows {txPageStart}-{txPageEnd || 0} of {txTotalRowCount}</span>
            </div>
            <button
              onClick={() => void loadSavedTransactions()}
              disabled={txRefreshingSaved}
              title="Refresh latest saved data"
              aria-label="Refresh latest saved data"
              className={getActionButtonClass("secondary")}
            >
              <TdsIcon name="refresh" className={`h-4 w-4 ${txRefreshingSaved ? "animate-spin" : ""}`} />
              {txRefreshingSaved ? "Refreshing..." : "Load Saved"}
            </button>
            <button
              onClick={exportTransactionPreviewXlsx}
              disabled={txExporting || txRows.filter((r: any) => !r?.__row_deleted).length === 0}
              className={getActionButtonClass("secondary")}
            >
              <TdsIcon name="export" className="h-4 w-4" />
              {txExporting ? "Exporting..." : "Export Excel"}
            </button>
            <button
              onClick={openTransactionSaveSummary}
              disabled={saving}
              className={getActionButtonClass("success")}
            >
              <TdsIcon name="save" className="h-4 w-4" />
              {saving ? "Saving..." : "Save Records"}
            </button>
          </div>
          {txRows.length > 0 ? (
            <div className="overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200" style={previewTableHeightStyle}>
              <table className="min-w-full text-xs tds-sticky-table">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    {txColumns.map((c) => (
                      <th key={c} className="px-2 py-2 text-left">
                        <button
                          type="button"
                          className={`flex items-center gap-1 ${isColumnFiltered("tx", c) || sortDirForColumn("tx", c) ? "text-cyan-700" : "text-slate-700 hover:text-slate-900"}`}
                          onClick={(e) => openFilterPopup("tx", c, e.currentTarget)}
                        >
                          <span>{activeColumnLabels[c] || c}</span>
                          <FilterHeaderIcon active={isColumnFiltered("tx", c)} sortDir={sortDirForColumn("tx", c)} />
                        </button>
                      </th>
                    ))}
                    <th className="px-2 py-2 text-left">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {txPagedRows.map((r: any, i) => {
                    const rowId = String(r?.__row_id || `tx-${i}`);
                    const isDeleted = Boolean(r?.__row_deleted);
                    const isEditing = Boolean(txRowEditing[rowId]) && !isDeleted;
                    const baseline = txRowBaselines[rowId] || stripTxUiRow(r || {});
                    const draft = txRowDrafts[rowId] || baseline;
                    const isDraftChanged = hasTxEditableChanges(baseline, draft);
                    const showUndoCommittedEdit = !isEditing && Boolean(txRowUndoSnapshots[rowId]);
                    return (
                      <tr key={rowId} className={`${String(r?.status || "") === "invalid" ? "bg-rose-50" : "bg-white"} ${isDeleted ? "opacity-60" : ""}`}>
                        {txColumns.map((c) => (
                          <td key={`${rowId}-${c}`} className="border-t border-slate-100 px-2 py-1">
                            {isEditing && !txUiOnlyKeys.has(c) ? (
                              <input
                                value={String(draft?.[c] ?? r?.[c] ?? "")}
                                onChange={(e) => updateTxRowDraft(rowId, c, e.target.value)}
                                className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                              />
                            ) : (
                              formatCellValue(c, r?.[c] ?? "")
                            )}
                          </td>
                        ))}
                        <td className="border-t border-slate-100 px-2 py-1">
                          <div className="flex items-center gap-2">
                            {!isDeleted ? (
                              isEditing ? (
                                <button
                                  onClick={() => (isDraftChanged ? commitTxRowEdit(rowId) : cancelTxRowEdit(rowId))}
                                  className={`rounded border px-2 py-1 text-[11px] font-semibold ${isDraftChanged ? "border-emerald-300 bg-emerald-50 text-emerald-700" : "border-slate-300 bg-white text-slate-700"}`}
                                >
                                  {isDraftChanged ? "Done" : "Cancel"}
                                </button>
                              ) : showUndoCommittedEdit ? (
                                <button onClick={() => undoTxCommittedRowEdit(rowId)} className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700">Undo</button>
                              ) : (
                                <button onClick={() => startTxRowEdit(rowId)} className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700">Edit</button>
                              )
                            ) : (
                              <span className="text-[11px] text-slate-400">Deleted</span>
                            )}
                            <button onClick={() => toggleTxRowDelete(rowId)} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-[11px] font-semibold text-rose-700">
                              {isDeleted ? "Undo Delete" : "Delete"}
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
            <div className="rounded border border-dashed border-slate-300 bg-slate-50 px-3 py-4 text-sm text-slate-600">
              No rows to preview yet. Upload a populated file or use <strong>Download Template</strong> first.
            </div>
          )}
          {Boolean(validation?.errors?.length) && (
            <div className="mt-3 max-h-48 overflow-auto rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-800">
              <p className="mb-1 font-semibold">Validation Errors</p>
              <table className="min-w-full">
                <thead>
                  <tr>
                    <th className="px-2 py-1 text-left">Row</th>
                    <th className="px-2 py-1 text-left">Code</th>
                    <th className="px-2 py-1 text-left">Message</th>
                  </tr>
                </thead>
                <tbody>
                  {(validation?.errors || []).slice(0, 100).map((err, idx) => (
                    <tr key={`txe-${idx}`} className={String(err.error_code || "").toUpperCase() === "DUPLICATE" ? "bg-rose-100/60" : ""}>
                      <td className="px-2 py-1">{err.row_number}</td>
                      <td className="px-2 py-1">{err.error_code}</td>
                      <td className="px-2 py-1 whitespace-normal break-words">{normalizeValidationIssueMessage(err as any)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </PageCard>
      )}
      {filterPopup.open && typeof document !== "undefined"
        ? createPortal(
          <div className="fixed inset-0 z-[2147483000] bg-black/10" onClick={closeFilterPopup}>
            <div
              className="absolute flex max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white p-3 shadow-2xl"
              style={{ top: filterPopup.top, left: filterPopup.left, width: filterPopup.width, maxHeight: filterPopup.maxHeight }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900">
                  {activeColumnLabels[filterPopup.col]
                    || mergePopupRowColumnLabelByKey.get(filterPopup.col)
                    || (mergePopupTotalsColumnLabelByKey as any)?.[filterPopup.col]
                    || filterPopup.col}
                </p>
                <button className="rounded border border-slate-300 px-2 py-0.5 text-xs text-slate-600 hover:bg-slate-100" onClick={closeFilterPopup}>Close</button>
              </div>
              <div className="mt-2 flex gap-2 text-sm">
                <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setSortState({ table: filterPopup.table, col: filterPopup.col, dir: "asc" })}>Sort A to Z</button>
                <button className="rounded border border-slate-300 px-2 py-1" onClick={() => setSortState({ table: filterPopup.table, col: filterPopup.col, dir: "desc" })}>Sort Z to A</button>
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
              <div className="mt-2 min-h-0 flex-1 overflow-x-auto overflow-y-auto overscroll-contain rounded border border-slate-200 p-2 text-sm">
                <label className="mb-1 flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={popupOptions.length > 0 && popupOptions.every((v) => filterTempSelection.includes(v))}
                    onChange={(e) => {
                      if (e.target.checked) setFilterTempSelection(Array.from(new Set([...filterTempSelection, ...popupOptions])));
                      else setFilterTempSelection((prev) => prev.filter((x) => !popupOptions.includes(x)));
                    }}
                  />
                  <span>(Select All)</span>
                </label>
                {popupOptions.length === 0 && <p className="py-2 text-xs text-slate-500">No values found.</p>}
                {popupOptions.map((v) => (
                  <label key={v} className="flex w-full items-start gap-2 py-0.5">
                    <input
                      type="checkbox"
                      checked={filterTempSelection.includes(v)}
                      onChange={(e) =>
                        setFilterTempSelection((prev) =>
                          e.target.checked ? Array.from(new Set([...prev, v])) : prev.filter((x) => x !== v),
                        )
                      }
                    />
                    <span className="min-w-0 break-all whitespace-normal" title={v}>{v}</span>
                  </label>
                ))}
              </div>
              <div className="mt-2 text-xs text-slate-500">
                {isColumnFiltered(filterPopup.table, filterPopup.col)
                  ? `Active filter values: ${getSelectedFiltersForColumn(filterPopup.table, filterPopup.col).length}`
                  : "No active filter on this column."}
              </div>
              <div className="mt-3 flex justify-between gap-2">
                <button
                  className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-700"
                  onClick={() => {
                    applyFilterSelection(filterPopup.table, filterPopup.col, []);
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
                    applyFilterSelection(filterPopup.table, filterPopup.col, filterTempSelection);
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
      {saveConflict.show && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
          <div className="w-[420px] rounded-lg bg-white p-4 shadow-xl">
            <h3 className="text-base font-semibold text-slate-900">Data Already Exists</h3>
            <p className="mt-2 text-sm text-slate-700">Found {saveConflict.existingCount} saved dataset(s) for this Entity/FY/Tax Year/Quarter/Return Type.</p>
            <p className="mt-1 text-sm text-slate-700">Choose how to save this parsed file:</p>
            <div className="mt-4 flex justify-end gap-2">
              <button className="rounded border border-slate-300 px-3 py-1 text-sm" onClick={() => setSaveConflict({ show: false, existingCount: 0 })}>Cancel</button>
              <button className="rounded border border-amber-300 bg-amber-50 px-3 py-1 text-sm text-amber-800" onClick={() => saveParsedTraces("append")}>Append</button>
              <button className="rounded border border-rose-300 bg-rose-50 px-3 py-1 text-sm text-rose-800" onClick={() => saveParsedTraces("overwrite")}>Overwrite All</button>
            </div>
          </div>
        </div>
      )}
      {mergeEntryPopupOpen && isMergeEntryView && (
        <div className="fixed inset-0 z-[140] overflow-y-auto bg-black/45 p-2">
          <div className="isolate mx-auto flex min-h-[calc(100vh-16px)] w-[calc(100vw-16px)] max-w-none flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl">
            <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-4">
              <h4 className="text-lg font-semibold text-slate-900">Merge Entry Options</h4>
              <p className="mt-1 text-xs text-slate-500">
                Selected first-level EDOX groups: {mergeEntrySelectedFirstLevelEdoxIds.length}. Move rows from left to right using arrow actions.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={mergeRightSectionRowsInPopup}
                  disabled={!mergeEntryPopupCanMergeRightRows || !mergeEntryPopupRightRows.length}
                  className="rounded-full border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Combine
                </button>
                <span className={`rounded-full border px-2 py-1 text-[11px] font-semibold ${
                  mergeEntryPopupCanMergeRightRows
                    ? "border-emerald-300 bg-emerald-100 text-emerald-700"
                    : "border-rose-300 bg-rose-100 text-rose-700"
                }`}>
                  {mergeEntryPopupCanMergeRightRows
                    ? "Balanced on both sides"
                    : "Difference must be 0 for each EDOX on both sides"}
                </span>
              </div>
            </div>
            <div className="p-4">
              <div className="grid gap-4 xl:grid-cols-2">
                <div className="space-y-3 rounded-xl border border-cyan-200 bg-cyan-50/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="text-sm font-semibold text-slate-900">Left Section</h5>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={moveAllMergeEntryPopupRowsRight}
                        disabled={!filteredMergeEntryPopupLeftRows.length}
                        className="rounded border border-cyan-300 bg-cyan-50 px-2 py-1 text-[11px] font-semibold text-cyan-700 disabled:cursor-not-allowed disabled:opacity-50"
                        title="Move all visible rows to right section"
                      >
                        All -&gt;
                      </button>
                      <span className="rounded-full border border-cyan-300 bg-cyan-100 px-2 py-0.5 text-[11px] font-semibold text-cyan-800">
                        Rows: {filteredMergeEntryPopupLeftRows.length} / {mergeEntryPopupLeftRows.length}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <details className="relative">
                      <summary className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700">
                        Hide Row Columns
                      </summary>
                      <div className="absolute left-0 top-7 z-20 w-56 rounded border border-slate-200 bg-white p-2 shadow-lg">
                        {mergePopupRowColumnKeys.map((column) => (
                          <label key={`merge-left-row-col-${column}`} className="flex items-center gap-2 py-0.5 text-slate-700">
                            <input
                              type="checkbox"
                              checked={!Boolean(mergeLeftHiddenRowColumns[column])}
                              onChange={() => toggleMergePopupHiddenColumn(column, setMergeLeftHiddenRowColumns)}
                            />
                            <span>{mergePopupRowColumnLabelByKey.get(column) || column}</span>
                          </label>
                        ))}
                      </div>
                    </details>
                    <details className="relative">
                      <summary className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700">
                        Hide Totals Columns
                      </summary>
                      <div className="absolute left-0 top-7 z-20 w-56 rounded border border-slate-200 bg-white p-2 shadow-lg">
                        {mergePopupTotalsColumnKeys.map((column) => (
                          <label key={`merge-left-total-col-${column}`} className="flex items-center gap-2 py-0.5 text-slate-700">
                            <input
                              type="checkbox"
                              checked={!Boolean(mergeLeftHiddenTotalsColumns[column])}
                              onChange={() => toggleMergePopupHiddenColumn(column, setMergeLeftHiddenTotalsColumns)}
                            />
                            <span>{mergePopupTotalsColumnLabelByKey[column]}</span>
                          </label>
                        ))}
                      </div>
                    </details>
                  </div>
                  {renderMergeEntryPopupTotalsTable(filteredMergeEntryPopupLeftTotals, "merge_left_totals", mergeLeftHiddenTotalsColumns)}
                  {renderMergeEntryPopupRowsTable(filteredMergeEntryPopupLeftRows as LedgerPreviewRow[], "to_right", "merge_left_rows", mergeLeftHiddenRowColumns)}
                </div>
                <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <h5 className="text-sm font-semibold text-slate-900">Right Section</h5>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={moveAllMergeEntryPopupRowsLeft}
                        disabled={!filteredMergeEntryPopupRightRows.length}
                        className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
                        title="Move all visible rows back to left section"
                      >
                        &lt;- All
                      </button>
                      <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                        Rows: {filteredMergeEntryPopupRightRows.length} / {mergeEntryPopupRightRows.length}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    <details className="relative">
                      <summary className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700">
                        Hide Row Columns
                      </summary>
                      <div className="absolute left-0 top-7 z-20 w-56 rounded border border-slate-200 bg-white p-2 shadow-lg">
                        {mergePopupRowColumnKeys.map((column) => (
                          <label key={`merge-right-row-col-${column}`} className="flex items-center gap-2 py-0.5 text-slate-700">
                            <input
                              type="checkbox"
                              checked={!Boolean(mergeRightHiddenRowColumns[column])}
                              onChange={() => toggleMergePopupHiddenColumn(column, setMergeRightHiddenRowColumns)}
                            />
                            <span>{mergePopupRowColumnLabelByKey.get(column) || column}</span>
                          </label>
                        ))}
                      </div>
                    </details>
                    <details className="relative">
                      <summary className="cursor-pointer rounded border border-slate-300 bg-white px-2 py-1 font-semibold text-slate-700">
                        Hide Totals Columns
                      </summary>
                      <div className="absolute left-0 top-7 z-20 w-56 rounded border border-slate-200 bg-white p-2 shadow-lg">
                        {mergePopupTotalsColumnKeys.map((column) => (
                          <label key={`merge-right-total-col-${column}`} className="flex items-center gap-2 py-0.5 text-slate-700">
                            <input
                              type="checkbox"
                              checked={!Boolean(mergeRightHiddenTotalsColumns[column])}
                              onChange={() => toggleMergePopupHiddenColumn(column, setMergeRightHiddenTotalsColumns)}
                            />
                            <span>{mergePopupTotalsColumnLabelByKey[column]}</span>
                          </label>
                        ))}
                      </div>
                    </details>
                  </div>
                  {renderMergeEntryPopupTotalsTable(filteredMergeEntryPopupRightTotals, "merge_right_totals", mergeRightHiddenTotalsColumns)}
                  {renderMergeEntryPopupRowsTable(filteredMergeEntryPopupRightRows as LedgerPreviewRow[], "to_left", "merge_right_rows", mergeRightHiddenRowColumns)}
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-xs text-slate-600">
                  Click Combine to prepare merged rows. Prepared rows will appear in the table below.
                </span>
                <button
                  type="button"
                  onClick={mergeRightSectionRowsInPopup}
                  disabled={!mergeEntryPopupCanMergeRightRows || !mergeEntryPopupRightRows.length}
                  className="rounded-full border border-indigo-300 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Combine
                </button>
              </div>
              {mergeEntryPopupMergedRows.length ? (
                <div className="mt-4 space-y-2 rounded-xl border border-emerald-200 bg-emerald-50/40 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h5 className="text-sm font-semibold text-slate-900">Merged Entries Preview</h5>
                    <span className="rounded-full border border-emerald-300 bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                      Rows: {mergeEntryPopupMergedRows.length}
                    </span>
                  </div>
                  <div className="max-h-[28vh] overflow-auto rounded-lg border border-slate-200 bg-white">
                    <table className="min-w-full text-xs tds-nonsticky-table">
                      <thead className="bg-slate-100">
                        <tr>
                          <th className="px-2 py-2 text-left">edox ID</th>
                          <th className="px-2 py-2 text-left">Branch</th>
                          <th className="px-2 py-2 text-left">Accounting date</th>
                          <th className="px-2 py-2 text-left">vch type</th>
                          <th className="px-2 py-2 text-left">vch no</th>
                          <th className="px-2 py-2 text-left">Ledger name</th>
                          <th className="px-2 py-2 text-right">Debit amount</th>
                          <th className="px-2 py-2 text-right">Credit amount</th>
                          <th className="px-2 py-2 text-left">Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {mergeEntryPopupMergedRows.map((row, index) => (
                          <tr key={`merged-preview-${row.__row_id}-${index}`} className="border-t border-slate-100">
                            <td className="px-2 py-1">{String((row as any)?.edox_id || "-")}</td>
                            <td className="px-2 py-1">{formatCellValue("branch", getLedgerValue(row as Record<string, unknown>, "branch"))}</td>
                            <td className="px-2 py-1">{formatCellValue("accounting_date", getLedgerValue(row as Record<string, unknown>, "accounting_date"))}</td>
                            <td className="px-2 py-1">{formatCellValue("voucher_type", getLedgerValue(row as Record<string, unknown>, "voucher_type"))}</td>
                            <td className="px-2 py-1">{formatCellValue("voucher_no", getLedgerValue(row as Record<string, unknown>, "voucher_no"))}</td>
                            <td className="px-2 py-1">{formatCellValue("books_ledger_name", getLedgerValue(row as Record<string, unknown>, "books_ledger_name"))}</td>
                            <td className="px-2 py-1 text-right">{formatCellValue("debit_amount", getLedgerValue(row as Record<string, unknown>, "debit_amount"))}</td>
                            <td className="px-2 py-1 text-right">{formatCellValue("credit_amount", getLedgerValue(row as Record<string, unknown>, "credit_amount"))}</td>
                            <td className="px-2 py-1">
                              <span className="inline-flex rounded border border-emerald-300 bg-emerald-100 px-2 py-1 text-[11px] font-semibold text-emerald-700">
                                {Boolean((row as any)?.__merge_source_is_split) ? "Split & Merged" : "Merged"}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={saveMergedRowsToMergeEntryTable}
                      className="rounded-full border border-emerald-300 bg-emerald-100 px-3 py-1.5 text-xs font-semibold text-emerald-700"
                    >
                      Save Merged Entries
                    </button>
                    <span className="text-xs text-slate-600">
                      Saving updates Merge Entry table with merged rows and keeps source rows visible in view-only mode.
                    </span>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="shrink-0 border-t border-slate-200 bg-white p-4">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={closeMergeEntryPopup}
                  className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Close
                </button>
                <span className="text-xs text-slate-500">
                  Left rows stay pending. Right rows are ready for next merge command.
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
      {txSummaryOpen && (
        <div className="fixed inset-0 z-[90] bg-black/45 p-1 sm:p-2">
          <div className="mx-auto flex h-[calc(100vh-8px)] w-[calc(100vw-8px)] max-w-none flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:h-[calc(100vh-16px)] sm:w-[calc(100vw-16px)]">
            <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-4">
              <h4 className="text-lg font-semibold text-slate-900">
                {active === "ledger"
                  ? (isMergeEntryView ? "Ledger Save Summary - Merge Entry" : isFinalFlowView ? "Ledger Save Summary - Final Flow" : isSplitEntryView ? "Ledger Save Summary - Split Entry" : "Ledger Save Summary")
                  : active === "tds_working"
                    ? "TDS Working Save Summary"
                    : "Transaction Save Summary"}
              </h4>
              <p className="mt-1 text-xs text-slate-500">
                {txSummaryServerMode
                  ? "Server-paged mode is active for full dataset browsing. Confirm Save will commit all validated rows from server."
                  : "Confirm Save will process only selected valid items."}
              </p>
            </div>
            <div className="flex-1 overflow-auto p-4 md:p-5">
              <div className="grid gap-2 text-xs md:grid-cols-4">
                {(["new", "split", "modified", "deleted", "duplicate", "invalid"] as TxSaveSummaryCategory[]).map((category) => (
                  <div key={category} className={`rounded-lg border p-2 ${TX_SAVE_SUMMARY_CATEGORY_META[category].card}`}>
                    <p className="font-semibold">{category === "deleted" && isLedgerMode && isSplitEntryView ? "Excluded / Deleted" : TX_SAVE_SUMMARY_CATEGORY_META[category].label}: {txSummaryCounts[category]}</p>
                    {txSummaryServerMode ? (
                      <p className="mt-1 text-[11px] opacity-80">Current page count</p>
                    ) : (
                      <>
                        <p className="mt-1 text-[11px] opacity-80">
                          Selected: {txSummaryCategorySelectionStats[category].selected}/{txSummaryCategorySelectionStats[category].total}
                          {" · "}
                          Saveable Selected: {txSummaryCategorySelectionStats[category].selectedSaveable}/{txSummaryCategorySelectionStats[category].saveable}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyTxSummaryCategorySelection(category, true)}>Select Saveable</button>
                          <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyTxSummaryCategorySelection(category, false)}>Unselect</button>
                        </div>
                      </>
                    )}
                  </div>
                ))}
              </div>
              {isLedgerMode && isMergeEntryView && !txSummaryServerMode ? (
                <div className="mt-3 space-y-2 rounded-lg border border-violet-200 bg-violet-50/40 p-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-violet-900">Merge Entry Section</p>
                    <span className="rounded-full border border-violet-300 bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-800">
                      Source + Merged rows are preserved after save
                    </span>
                  </div>
                  <p className="text-[11px] text-violet-900/90">
                    Source rows remain as <strong>Selected for Merge</strong>. New rows remain <strong>Merged</strong>. Use quick selection below for easy save.
                  </p>
                  <div className="grid gap-2 md:grid-cols-3">
                    <div className="rounded border border-violet-200 bg-white p-2">
                      <p className="font-semibold text-violet-900">Source Rows</p>
                      <p className="mt-1 text-[11px] text-slate-700">
                        Selected: {mergeEntrySaveSummaryStats.source_selected}/{mergeEntrySaveSummaryStats.source_total}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Saveable Selected: {mergeEntrySaveSummaryStats.source_selected_saveable}/{mergeEntrySaveSummaryStats.source_saveable}
                      </p>
                    </div>
                    <div className="rounded border border-emerald-200 bg-white p-2">
                      <p className="font-semibold text-emerald-900">Merged Rows</p>
                      <p className="mt-1 text-[11px] text-slate-700">
                        Selected: {mergeEntrySaveSummaryStats.merged_selected}/{mergeEntrySaveSummaryStats.merged_total}
                      </p>
                      <p className="text-[11px] text-slate-600">
                        Saveable Selected: {mergeEntrySaveSummaryStats.merged_selected_saveable}/{mergeEntrySaveSummaryStats.merged_saveable}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button className="rounded border border-violet-300 bg-violet-100 px-2 py-1 text-[11px] font-semibold text-violet-800" onClick={() => applyTxSummaryMergeSelection("both")}>Select Both (Recommended)</button>
                    <button className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700" onClick={() => applyTxSummaryMergeSelection("source_locked")}>Select Source</button>
                    <button className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700" onClick={() => applyTxSummaryMergeSelection("merged")}>Select Merged</button>
                    <button className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700" onClick={() => applyTxSummaryMergeSelection("clear")}>Clear Merge Selection</button>
                  </div>
                </div>
              ) : null}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {!txSummaryServerMode && (
                  <>
                    <button onClick={() => applyTxSummaryGlobalSelection(true)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Select All Saveable</button>
                    <button onClick={() => applyTxSummaryGlobalSelection(false)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Clear Selection</button>
                    <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">Selected: {txSummarySelectedCount}</span>
                    <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs text-emerald-800">Valid Selected: {txSummarySelectedValidCount}</span>
                  </>
                )}
                <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-800">Non-saveable: {txSummaryItems.length - txSummaryItems.filter((item) => item.saveable).length}</span>
                <select value={txDuplicateSaveMode} onChange={(e) => setTxDuplicateSaveMode(e.target.value as "overwrite" | "append")} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="overwrite">Duplicates: Overwrite</option>
                  <option value="append">Duplicates: Append</option>
                </select>
                <input value={txSummarySearch} onChange={(e) => { setTxSummarySearch(e.target.value); setTxSummaryPage(1); }} placeholder="Search in summary" className="ml-auto min-w-[220px] rounded border border-slate-300 px-3 py-1 text-xs" />
                {!txSummaryServerMode && (
                  <select value={txSummaryCategoryFilter} onChange={(e) => { setTxSummaryCategoryFilter(e.target.value as "all" | TxSaveSummaryCategory); setTxSummaryPage(1); }} className="rounded border border-slate-300 px-2 py-1 text-xs">
                    <option value="all">All Categories</option>
                    <option value="new">New</option>
                    <option value="split">Split</option>
                    <option value="modified">Modified</option>
                    <option value="deleted">Deleted / Excluded</option>
                    <option value="duplicate">Duplicate</option>
                    <option value="invalid">Invalid</option>
                  </select>
                )}
                <select value={txSummarySortBy} onChange={(e) => setTxSummarySortBy(e.target.value as TxSaveSummarySortBy)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  {!txSummaryServerMode && <option value="category">Sort by Category</option>}
                  <option value="voucher_no">Sort by Voucher</option>
                  <option value="party_name">Sort by Party</option>
                  <option value="status">Sort by Status</option>
                </select>
                <select value={txSummarySortDir} onChange={(e) => setTxSummarySortDir(e.target.value as TxSaveSummarySortDir)} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="asc">Asc</option>
                  <option value="desc">Desc</option>
                </select>
              </div>
              {txSummaryServerMode ? (
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                  <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-slate-700">Rows: {txSummaryServerTotal}</span>
                  <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-slate-700">{txSummaryServerLoading ? "Loading page..." : "Server-paged summary"}</span>
                  {txSummaryServerError ? <span className="text-rose-700">{txSummaryServerError}</span> : null}
                </div>
              ) : null}
              {Object.keys(txSummaryFailures).length ? (
                <div className="mt-3 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">
                  {Object.values(txSummaryFailures).slice(0, 5).join(" | ")}
                </div>
              ) : null}
              <div className="mt-3 max-h-[calc(100vh-310px)] overflow-auto rounded-xl border border-slate-200">
                {isLedgerMode ? (
                  <table className="min-w-[1920px] text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="text-left text-slate-600">
                        <th className="px-2 py-2">Select</th>
                        <th className="px-2 py-2">Category</th>
                        <th className="px-2 py-2">Branch</th>
                        <th className="px-2 py-2">Row</th>
                        <th className="px-2 py-2">Accounting date</th>
                        <th className="px-2 py-2">vch type</th>
                        <th className="px-2 py-2">vch no</th>
                        <th className="px-2 py-2">Ref type</th>
                        <th className="px-2 py-2">Ref data</th>
                        <th className="px-2 py-2">Ref no</th>
                        <th className="px-2 py-2 min-w-[280px]">Narration</th>
                        <th className="px-2 py-2">Ledger name</th>
                        <th className="px-2 py-2">Debit amount</th>
                        <th className="px-2 py-2">Credit amount</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2">Change / Error Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {txSummaryPageRows.map((item) => {
                        const sourceIndex = txSummaryIndexByLocalId[item.local_id] ?? -1;
                        const sourcePreviewRow = sourceIndex >= 0 ? (txSummarySourceRows[sourceIndex] as LedgerPreviewRow | undefined) : undefined;
                        const sourceRowNumber = Number((sourcePreviewRow as any)?.__source_row_number || 0);
                        const payloadSource =
                          sourcePreviewRow
                            ? stripLedgerUiRow(sourcePreviewRow as Record<string, unknown>)
                            : Object.keys(item.new_data || {}).length > 0
                              ? (item.new_data as Record<string, unknown>)
                              : (item.existing_data as Record<string, unknown>);
                        const summaryRow = normalizeLedgerRowShape(payloadSource || {});
                        const isEditing = Boolean(txSummaryRowEditing[item.local_id]);
                        const draftRow = normalizeLedgerRowShape({ ...summaryRow, ...(txSummaryRowDrafts[item.local_id] || {}) });
                        const rowView = isEditing ? draftRow : summaryRow;
                        const displayRow = !isEditing && sourcePreviewRow
                          ? (sourcePreviewRow as Record<string, unknown>)
                          : rowView;
                        const duplicateDataLabel = buildLedgerDuplicateDataLabel(summaryRow);
                        return (
                          <tr
                            key={item.local_id}
                            className={`border-t border-slate-100 align-top ${TX_SAVE_SUMMARY_CATEGORY_META[item.category].row} ${item.category === "invalid" ? "ring-1 ring-inset ring-rose-300" : ""}`}
                          >
                            <td className="px-2 py-2">
                              <input
                                type="checkbox"
                                checked={!!txSummarySelection[item.local_id]}
                                disabled={txSummaryServerMode || !item.saveable}
                                onChange={(e) => toggleTxSummaryRow(item.local_id, e.target.checked)}
                                aria-label={`Select summary row ${item.record_key}`}
                                title={txSummaryServerMode ? "Selection is disabled in server-paged mode. Save will commit all validated rows." : item.saveable ? "Select row for save" : "This row is not saveable"}
                              />
                            </td>
                            <td className="px-2 py-2">
                              <span className={`rounded-full border px-2 py-0.5 ${TX_SAVE_SUMMARY_CATEGORY_META[item.category].chip}`}>
                                {item.category === "deleted" && (item.row_status === "Excluded" || item.row_status === "Exclude Skipped")
                                  ? "Excluded"
                                  : TX_SAVE_SUMMARY_CATEGORY_META[item.category].label}
                              </span>
                            </td>
                            {(() => {
                              const renderLedgerSummaryCell = (column: LedgerPreviewColumnKey) => {
                                const baseCellClass = column === "narration"
                                  ? "px-2 py-2 text-slate-700 min-w-[280px] whitespace-normal break-words"
                                  : "px-2 py-2 text-slate-700";
                                const displayValue = getLedgerValue(displayRow as Record<string, unknown>, column);
                                const editValue = String(
                                  txSummaryRowDrafts[item.local_id]?.[column]
                                  ?? summaryRow?.[column]
                                  ?? displayValue
                                  ?? "",
                                );
                                if (!isEditing) {
                                  const rendered =
                                    column === "accounting_date"
                                      ? formatCellValue("accounting_date", displayValue)
                                      : column === "debit_amount"
                                        ? formatCellValue("debit_amount", displayValue)
                                        : column === "credit_amount"
                                          ? formatCellValue("credit_amount", displayValue)
                                          : String(displayValue || "-");
                                  return <td key={`${item.local_id}-${column}`} className={baseCellClass}>{rendered}</td>;
                                }
                                return (
                                  <td key={`${item.local_id}-${column}`} className={baseCellClass}>
                                    <input
                                      value={editValue}
                                      onChange={(e) => updateLedgerSummaryRowDraft(item.local_id, column, e.target.value)}
                                      className={`rounded border border-slate-300 px-2 py-1 text-xs ${column === "narration" ? "w-[260px]" : "w-full min-w-[120px]"}`}
                                    />
                                  </td>
                                );
                              };
                              return (
                                <>
                                  {renderLedgerSummaryCell("branch")}
                                  <td className="px-2 py-2 text-slate-700">{sourceRowNumber || "-"}</td>
                                  {LEDGER_SUMMARY_EDITABLE_COLUMNS
                                    .filter((column) => column !== "branch")
                                    .map((column) => renderLedgerSummaryCell(column))}
                                </>
                              );
                            })()}
                            <td className="px-2 py-2 text-slate-700">{item.row_status}</td>
                            <td className="px-2 py-2">
                              <div className="mb-2 flex flex-wrap items-center gap-2">
                                {isEditing ? (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => applyLedgerSummaryRowEdit(item.local_id)}
                                      className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-semibold text-emerald-700"
                                    >
                                      Apply
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => cancelLedgerSummaryRowEdit(item.local_id)}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => startLedgerSummaryRowEdit(item.local_id)}
                                    disabled={txSummaryServerMode || item.category === "deleted"}
                                    className="rounded border border-blue-300 bg-blue-50 px-2 py-1 text-[11px] font-semibold text-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                                  >
                                    Edit Row
                                  </button>
                                )}
                              </div>
                              {(item.category === "modified" || item.category === "split") && item.changed_fields.length ? (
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
                                      {item.changed_fields.map((field) => (
                                        <tr key={`${item.local_id}-${field}`} className="border-t border-amber-200">
                                          <td className="px-2 py-1 font-semibold text-amber-900">{field}</td>
                                          <td className="px-2 py-1 text-rose-700">{String(item.existing_data?.[field] ?? "-")}</td>
                                          <td className="px-2 py-1 font-semibold text-emerald-800">{String(item.new_data?.[field] ?? "-")}</td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              ) : item.category === "split" ? (
                                <p className="text-sky-700">Split entry row ready to save.</p>
                              ) : item.row_status === "Selected for Merge" ? (
                                <p className="text-violet-700">Source row retained for merge traceability.</p>
                              ) : item.row_status === "Merged" || item.row_status === "Split & Merged" ? (
                                <p className="text-emerald-700">Merged entry row ready to save.</p>
                              ) : item.category === "deleted" ? (
                                <p className="text-rose-700">{item.row_status === "Excluded" || item.row_status === "Exclude Skipped" ? "Marked as excluded from split entry save flow." : "Marked for deletion from saved records."}</p>
                              ) : item.category === "duplicate" ? (
                                <div className="space-y-1">
                                  <p className="text-violet-700">Duplicate row with no field changes.</p>
                                  {duplicateDataLabel ? <p className="text-[11px] text-violet-700/90">{duplicateDataLabel}</p> : null}
                                </div>
                              ) : item.category === "invalid" ? (
                                <div className="space-y-1">
                                  {(item.validation_errors.length ? item.validation_errors : ["Validation failed."]).map((msg, idx) => (
                                    <p key={`${item.local_id}-err-${idx}`} className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-rose-700">{msg}</p>
                                  ))}
                                </div>
                              ) : (
                                <p className="text-slate-600">Ready to save</p>
                              )}
                              {txSummaryFailures[item.local_id] ? (
                                <p className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">Save failed: {txSummaryFailures[item.local_id]}</p>
                              ) : null}
                              {!item.saveable ? <p className="mt-1 text-[11px] text-slate-500">Not saveable</p> : null}
                            </td>
                          </tr>
                        );
                      })}
                      {!txSummaryPageRows.length ? (
                        <tr>
                          <td colSpan={16} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                ) : (
                  <table className="min-w-[1650px] text-xs">
                    <thead className="sticky top-0 z-10 bg-slate-50">
                      <tr className="text-left text-slate-600">
                        <th className="px-2 py-2">Select</th>
                        <th className="px-2 py-2">Category</th>
                        <th className="px-2 py-2">Voucher No</th>
                        <th className="px-2 py-2">Record Key</th>
                        <th className="px-2 py-2">Accounting Date</th>
                        <th className="px-2 py-2">Invoice Date</th>
                        <th className="px-2 py-2">TDS Deducted Date</th>
                        <th className="px-2 py-2">Party Name</th>
                        <th className="px-2 py-2">PAN</th>
                        <th className="px-2 py-2">Section</th>
                        <th className="px-2 py-2">Amount</th>
                        <th className="px-2 py-2">Status</th>
                        <th className="px-2 py-2">Change / Error Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {txSummaryPageRows.map((item) => (
                        <tr key={item.local_id} className={`border-t border-slate-100 align-top ${TX_SAVE_SUMMARY_CATEGORY_META[item.category].row}`}>
                          <td className="px-2 py-2">
                            <input
                              type="checkbox"
                              checked={!!txSummarySelection[item.local_id]}
                              disabled={txSummaryServerMode || !item.saveable}
                              onChange={(e) => toggleTxSummaryRow(item.local_id, e.target.checked)}
                              aria-label={`Select summary row ${item.record_key}`}
                              title={txSummaryServerMode ? "Selection is disabled in server-paged mode. Save will commit all validated rows." : item.saveable ? "Select row for save" : "This row is not saveable"}
                            />
                          </td>
                          <td className="px-2 py-2">
                            <span className={`rounded-full border px-2 py-0.5 ${TX_SAVE_SUMMARY_CATEGORY_META[item.category].chip}`}>
                              {item.category === "deleted" && (item.row_status === "Excluded" || item.row_status === "Exclude Skipped")
                                ? "Excluded"
                                : TX_SAVE_SUMMARY_CATEGORY_META[item.category].label}
                            </span>
                          </td>
                          <td className="px-2 py-2 font-medium text-slate-800">{item.voucher_no || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.record_key || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.accounting_date || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.invoice_date || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.tds_deducted_date || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.party_name || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.party_pan || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{item.section || "-"}</td>
                          <td className="px-2 py-2 text-slate-700">{formatInr(item.amount || 0)}</td>
                          <td className="px-2 py-2 text-slate-700">{item.row_status}</td>
                          <td className="px-2 py-2">
                            {(item.category === "modified" || item.category === "split") && item.changed_fields.length ? (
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
                                    {item.changed_fields.map((field) => (
                                      <tr key={`${item.local_id}-${field}`} className="border-t border-amber-200">
                                        <td className="px-2 py-1 font-semibold text-amber-900">{field}</td>
                                        <td className="px-2 py-1 text-rose-700">{String(item.existing_data?.[field] ?? "-")}</td>
                                        <td className="px-2 py-1 font-semibold text-emerald-800">{String(item.new_data?.[field] ?? "-")}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            ) : item.category === "split" ? (
                              <p className="text-sky-700">Split entry row ready to save.</p>
                            ) : item.row_status === "Selected for Merge" ? (
                              <p className="text-violet-700">Source row retained for merge traceability.</p>
                            ) : item.row_status === "Merged" || item.row_status === "Split & Merged" ? (
                              <p className="text-emerald-700">Merged entry row ready to save.</p>
                            ) : item.category === "deleted" ? (
                              <p className="text-rose-700">{item.row_status === "Excluded" || item.row_status === "Exclude Skipped" ? "Marked as excluded from split entry save flow." : "Marked for deletion from saved records."}</p>
                            ) : item.category === "duplicate" ? (
                              <p className="text-violet-700">Duplicate row with no field changes.</p>
                            ) : item.category === "invalid" ? (
                              <p className="text-rose-700">{item.validation_errors.join(" ") || "Validation failed."}</p>
                            ) : (
                              <p className="text-slate-600">Ready to save</p>
                            )}
                            {txSummaryFailures[item.local_id] ? (
                              <p className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-1 text-[11px] text-rose-700">Save failed: {txSummaryFailures[item.local_id]}</p>
                            ) : null}
                            {!item.saveable ? <p className="mt-1 text-[11px] text-slate-500">Not saveable</p> : null}
                          </td>
                        </tr>
                      ))}
                      {!txSummaryPageRows.length ? (
                        <tr>
                          <td colSpan={13} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                )}
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                <div>Page {txSummarySafePage}/{txSummaryTotalPages}</div>
                <div className="flex gap-2">
                  <button disabled={txSummaryServerMode && txSummaryServerLoading} onClick={() => setTxSummaryPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1 disabled:opacity-50">Prev</button>
                  <button disabled={txSummaryServerMode && txSummaryServerLoading} onClick={() => setTxSummaryPage((p) => Math.min(txSummaryTotalPages, p + 1))} className="rounded border px-2 py-1 disabled:opacity-50">Next</button>
                  <select value={txSummaryPageSize} onChange={(e) => { setTxSummaryPageSize(Number(e.target.value)); setTxSummaryPage(1); }} className="rounded border px-2 py-1">
                    {!txSummaryServerMode && <option value={10}>10</option>}
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="shrink-0 border-t border-slate-200 bg-white p-4">
              <div className="flex gap-2">
                <button
                  onClick={() => {
                    setTxSummaryOpen(false);
                    setTxSummaryServerMode(false);
                    setTxSummaryServerJobId("");
                    setTxSummaryServerLoading(false);
                    setTxSummaryServerError("");
                    setTxSummaryServerTotal(0);
                  }}
                  className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700"
                >
                  Cancel
                </button>
                <button
                  disabled={txSummarySubmitting || saving || (txSummaryServerMode ? txSummaryServerLoading : txSummarySelectedValidCount < 1)}
                  onClick={confirmTransactionSaveSelected}
                  className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {txSummarySubmitting ? "Saving..." : txSummaryServerMode ? "Save All Validated Rows" : "Confirm Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {coaSummaryOpen && (
        <div className="fixed inset-0 z-[90] bg-black/45 p-1 sm:p-2">
          <div className="mx-auto flex h-[calc(100vh-8px)] w-[calc(100vw-8px)] max-w-none flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl sm:h-[calc(100vh-16px)] sm:w-[calc(100vw-16px)]">
            <div className="shrink-0 border-b border-slate-200 bg-slate-50/70 p-4">
              <h4 className="text-lg font-semibold text-slate-900">Chart of Accounts Save Summary</h4>
              <p className="mt-1 text-xs text-slate-500">Confirm save will process only selected valid rows.</p>
            </div>
            <div className="flex-1 overflow-auto p-4 md:p-5">
              <div className="grid gap-2 text-xs md:grid-cols-4">
                {(Object.keys(COA_SAVE_SUMMARY_META) as CoaSaveSummaryCategory[]).map((category) => (
                  <div key={`coa-summary-${category}`} className={`rounded-lg border p-2 ${COA_SAVE_SUMMARY_META[category].card}`}>
                    <p className="font-semibold">{COA_SAVE_SUMMARY_META[category].label}: {coaSummaryCounts[category]}</p>
                    <div className="mt-2 flex gap-2">
                      <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyCoaSummaryCategorySelection(category, true)}>Select All</button>
                      <button className="rounded border border-current px-2 py-1 text-[11px]" onClick={() => applyCoaSummaryCategorySelection(category, false)}>Unselect</button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button onClick={() => applyCoaSummaryGlobalSelection(true)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Select All</button>
                <button onClick={() => applyCoaSummaryGlobalSelection(false)} className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700">Clear Selection</button>
                <span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1 text-xs text-slate-700">Selected: {coaSummarySelectedCount}</span>
                <span className="rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs text-emerald-800">Valid Selected: {coaSummarySelectedValidCount}</span>
                <select value={coaDuplicateSaveMode} onChange={(e) => setCoaDuplicateSaveMode(e.target.value as "overwrite" | "append")} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="overwrite">Duplicates: Overwrite</option>
                  <option value="append">Duplicates: Append</option>
                </select>
                <input value={coaSummarySearch} onChange={(e) => { setCoaSummarySearch(e.target.value); setCoaSummaryPage(1); }} placeholder="Search in summary" className="ml-auto min-w-[220px] rounded border border-slate-300 px-3 py-1 text-xs" />
                <select value={coaSummaryCategoryFilter} onChange={(e) => { setCoaSummaryCategoryFilter(e.target.value as "all" | CoaSaveSummaryCategory); setCoaSummaryPage(1); }} className="rounded border border-slate-300 px-2 py-1 text-xs">
                  <option value="all">All Categories</option>
                  <option value="new">New</option>
                  <option value="modified">Modified</option>
                  <option value="duplicate">Duplicate</option>
                  <option value="invalid">Invalid</option>
                </select>
                <button
                  onClick={exportCoaSaveSummaryXlsx}
                  disabled={coaExportingSummary || !coaSummaryFiltered.length}
                  className="rounded border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 disabled:opacity-50"
                >
                  {coaExportingSummary ? "Exporting..." : "Export Excel"}
                </button>
              </div>
              <div className="mt-3 max-h-[calc(100vh-320px)] overflow-auto rounded-xl border border-slate-200">
                <table className="min-w-[1520px] text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50">
                    <tr className="text-left text-slate-600">
                      <th className="px-2 py-2">Select</th>
                      <th className="px-2 py-2">Category</th>
                      <th className="px-2 py-2">Row</th>
                      <th className="px-2 py-2">Record Key</th>
                      <th className="px-2 py-2">Ledger Name</th>
                      <th className="px-2 py-2">Hierarchy</th>
                      <th className="px-2 py-2">Primary Group</th>
                      <th className="px-2 py-2">Secondary Group</th>
                      <th className="px-2 py-2">Immediate Group</th>
                      <th className="px-2 py-2">Mapped Category</th>
                      <th className="px-2 py-2">Update</th>
                      <th className="px-2 py-2">Status</th>
                      <th className="px-2 py-2">Change / Error Details</th>
                    </tr>
                  </thead>
                  <tbody>
                    {coaSummaryPageRows.map((item) => (
                      <tr key={item.local_id} className={`border-t border-slate-100 align-top ${COA_SAVE_SUMMARY_META[item.summary_category].row}`}>
                        <td className="px-2 py-2">
                          <input
                            type="checkbox"
                            checked={!!coaSummarySelection[item.local_id]}
                            onChange={(e) => toggleCoaSummaryRow(item.local_id, e.target.checked)}
                            aria-label={`Select COA summary row ${item.record_key}`}
                          />
                        </td>
                        <td className="px-2 py-2">
                          <span className={`rounded-full border px-2 py-0.5 ${COA_SAVE_SUMMARY_META[item.summary_category].chip}`}>{COA_SAVE_SUMMARY_META[item.summary_category].label}</span>
                        </td>
                        <td className="px-2 py-2 text-slate-700">{item.row_no}</td>
                        <td className="px-2 py-2 font-medium text-slate-800">{item.record_key || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.ledger_name || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.hierarchy || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.primary_group || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.secondary_group || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.immediate_group || "-"}</td>
                        <td className="px-2 py-2 text-slate-700">{item.category}</td>
                        <td className="px-2 py-2 text-slate-700">{item.mapping_update}</td>
                        <td className="px-2 py-2 text-slate-700">{item.summary_status}</td>
                        <td className="px-2 py-2 text-slate-700">
                          {item.changed_fields.length ? (
                            <p>Changed: {item.changed_fields.join(", ")}</p>
                          ) : item.validation_errors.length ? (
                            <p className="text-rose-700">{item.validation_errors.join(" ")}</p>
                          ) : item.summary_category === "duplicate" ? (
                            <p className="text-violet-700">Duplicate row with no changes.</p>
                          ) : (
                            <p className="text-slate-600">Ready to save</p>
                          )}
                          {!item.saveable ? <p className="mt-1 text-[11px] text-slate-500">Not saveable</p> : null}
                        </td>
                      </tr>
                    ))}
                    {!coaSummaryPageRows.length ? (
                      <tr>
                        <td colSpan={13} className="px-2 py-4 text-center text-slate-500">No summary rows match current filters.</td>
                      </tr>
                    ) : null}
                  </tbody>
                </table>
              </div>
              <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
                <div>Page {coaSummarySafePage}/{coaSummaryTotalPages}</div>
                <div className="flex gap-2">
                  <button onClick={() => setCoaSummaryPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button>
                  <button onClick={() => setCoaSummaryPage((p) => Math.min(coaSummaryTotalPages, p + 1))} className="rounded border px-2 py-1">Next</button>
                  <select value={coaSummaryPageSize} onChange={(e) => { setCoaSummaryPageSize(Number(e.target.value)); setCoaSummaryPage(1); }} className="rounded border px-2 py-1">
                    <option value={10}>10</option>
                    <option value={15}>15</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>
            </div>
            <div className="shrink-0 border-t border-slate-200 bg-white p-4">
              <div className="flex gap-2">
                <button onClick={() => setCoaSummaryOpen(false)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
                <button
                  disabled={coaSummarySubmitting || saving || coaSummarySelectedValidCount < 1}
                  onClick={confirmCoaSaveSelected}
                  className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:bg-emerald-600 disabled:text-white disabled:opacity-100"
                >
                  {coaSummarySubmitting ? "Saving..." : "Confirm Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {coaDeleteConfirm.open && (
        <div className="fixed inset-0 z-[118] flex items-center justify-center bg-slate-950/40 p-4">
          <div className="w-full max-w-md rounded-2xl border border-rose-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-rose-700">
                <TdsIcon name="delete" className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className="text-base font-semibold text-slate-900">Confirm COA Delete</h3>
                <p className="mt-1 text-sm text-slate-600">
                  Delete saved Chart of Accounts data for the selected entity/company?
                </p>
              </div>
            </div>
            <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
              <p>Saved rows in current preview: <span className="font-semibold">{coaDeleteConfirm.total_rows}</span></p>
              <p>Record keys to delete from database: <span className="font-semibold">{coaDeleteConfirm.record_keys.length}</span></p>
            </div>
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={cancelDeleteSavedCoaRows}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmDeleteSavedCoaRows()}
                className="rounded-lg border border-rose-600 bg-rose-600 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-700"
              >
                Yes, Delete
              </button>
            </div>
          </div>
        </div>
      )}
      {deleteProgressPopup.open && (
        <div className="fixed inset-0 z-[119] flex items-center justify-center bg-slate-950/45 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-rose-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center gap-3">
              {deleteProgressPopup.stage === "deleted" ? (
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-rose-100 text-rose-700">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6.8 12.6 3.5 3.5 6.9-7.2" />
                  </svg>
                </span>
              ) : (
                <span className="inline-flex h-10 w-10 animate-spin rounded-full border-4 border-rose-100 border-t-rose-600" />
              )}
              <div>
                <p className={`text-sm font-semibold ${deleteProgressPopup.stage === "deleted" ? "text-rose-700" : "text-slate-900"}`}>
                  {deleteProgressPopup.stage === "deleted" ? "Deleted" : "Deleting..."}
                </p>
                <p className="text-xs text-slate-500">
                  {deleteProgressPopup.stage === "deleted" ? "Deletion completed." : deleteProgressPopup.label}
                </p>
              </div>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-rose-100">
              <div
                className="h-full bg-rose-600 transition-all duration-300"
                style={{ width: `${deleteProgressPopup.percent}%` }}
              />
            </div>
            <p className="mt-2 text-right text-sm font-semibold text-rose-700">
              {deleteProgressPopup.percent}%
            </p>
          </div>
        </div>
      )}
      {saveProgressPopup.open && (
        <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/35 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center gap-3">
              {saveProgressPopup.stage === "saved" ? (
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2.3} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6.8 12.6 3.5 3.5 6.9-7.2" />
                  </svg>
                </span>
              ) : (
                <span className="inline-flex h-10 w-10 animate-spin rounded-full border-4 border-cyan-100 border-t-cyan-600" />
              )}
              <div>
                <p className={`text-sm font-semibold ${saveProgressPopup.stage === "saved" ? "text-emerald-700" : "text-slate-900"}`}>
                  {saveProgressPopup.stage === "saved" ? "Saved" : "Saving..."}
                </p>
                <p className="text-xs text-slate-500">
                  {saveProgressPopup.stage === "saved" ? "Saved successfully." : saveProgressPopup.label}
                </p>
              </div>
            </div>
            <div className="mt-4 h-2 overflow-hidden rounded-full bg-slate-200">
              <div
                className={`h-full transition-all duration-300 ${saveProgressPopup.stage === "saved" ? "bg-emerald-500" : "bg-cyan-500"}`}
                style={{ width: `${saveProgressPopup.percent}%` }}
              />
            </div>
            <p className={`mt-2 text-right text-sm font-semibold ${saveProgressPopup.stage === "saved" ? "text-emerald-700" : "text-cyan-700"}`}>
              {saveProgressPopup.percent}%
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
