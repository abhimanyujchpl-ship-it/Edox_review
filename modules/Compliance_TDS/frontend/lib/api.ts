import api from "../../../../platform/frontend/src/lib/api";
import type {
  TdsAccountedResponse,
  TdsAdjustmentRecordsResponse,
  TdsAdjustmentSummary,
  TdsApprovalResponse,
  TdsAuditLog,
  TdsBootstrap,
  TdsLanding,
  TdsLedgerSummary,
  TdsSystemAlert,
  TdsSystemValidationIssue,
} from "./types";

const TDS_INGESTION_API_TIMEOUTS_MS: Record<
  "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
  number
> = {
  transactions: 180_000,
  tds_working: 180_000,
  ledger: 300_000,
  chart_of_accounts: 300_000,
  traces: 240_000,
};
const TDS_ACCOUNTED_API_TIMEOUT_MS = 180_000;
const TDS_COMPUTE_API_TIMEOUT_MS = 180_000;
const TDS_COMPUTE_HEAVY_API_TIMEOUT_MS = 300_000;
const TDS_RECONCILIATION_API_TIMEOUT_MS = 300_000;
export const TDS_INGESTION_MUTATION_EVENT = "tds-ingestion-mutated";

const ACCOUNTED_MUTATION_INGESTION_TYPES = new Set(["transactions", "tds_working", "ledger", "chart_of_accounts"]);

function emitIngestionMutationEvent(ingestionType: string, action: string) {
  if (!ACCOUNTED_MUTATION_INGESTION_TYPES.has(String(ingestionType || "").trim())) return;
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent(TDS_INGESTION_MUTATION_EVENT, {
      detail: {
        ingestion_type: ingestionType,
        action,
        at: new Date().toISOString(),
      },
    }),
  );
}

export type IngestionValidationProgress = {
  phase: "upload" | "download";
  percent: number;
  loaded: number;
  total?: number;
};

export type IngestionValidationJobStatus = {
  job_id: string;
  company_id: number;
  ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts";
  file_name: string;
  status: "queued" | "processing" | "completed" | "failed";
  stage: string;
  progress_percent: number;
  message: string;
  processed_rows: number;
  total_rows: number;
  error?: string;
  created_at?: string;
  updated_at?: string;
  result?: Record<string, unknown>;
};

export type IngestionCommitJobStatus = {
  job_id: string;
  company_id: number;
  ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts";
  upload_id: string;
  mode: "prompt" | "overwrite" | "append";
  status: "queued" | "processing" | "completed" | "failed";
  stage: string;
  progress_percent: number;
  message: string;
  processed_rows: number;
  total_rows: number;
  error?: string;
  created_at?: string;
  updated_at?: string;
  result?: Record<string, unknown>;
};

export type IngestionValidationRowsResponse = {
  job_id: string;
  ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts";
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
  rows: Record<string, unknown>[];
};

export type IngestionSaveSummaryRowsResponse = {
  ingestion_type: "transactions" | "ledger" | "tds_working";
  total: number;
  page: number;
  page_size: number;
  has_more: boolean;
  items: Record<string, unknown>[];
  summary: Record<string, number>;
};

export type TracesConsoRequestCdRow = {
  pan: string;
  total_amount: number;
  deposits: number;
};

export type TracesConsoRequestDetailPayload = {
  id?: number;
  source_mode: "manual" | "edox";
  form_type: string;
  financial_year: string;
  quarter: string;
  token_number: string;
  bsr_code: string;
  tax_deposit_date: string;
  challan_serial_no: string;
  challan_amount: number;
  cd_record_number: string;
  cd_rows: TracesConsoRequestCdRow[];
};

export const tdsApi = {
  landing: async () => (await api.get<TdsLanding>("/compliance/tds/landing")).data,
  bootstrap: async () => (await api.get<TdsBootstrap>("/compliance/tds/bootstrap")).data,
  upload: async (upload_type: string, rows: Record<string, unknown>[]) =>
    (await api.post("/compliance/tds/consolidation/upload", { upload_type, rows })).data,
  upsert: async (record_type: string, record_key: string, payload: Record<string, unknown>) =>
    (await api.post("/compliance/tds/records/upsert", { record_type, record_key, payload })).data,
  compute: async (tolerance: number, round_off: number) =>
    (await api.post("/compliance/tds/compute/run", { tolerance, round_off })).data,
  recompute: async (
    tolerance: number,
    round_off: number,
    transaction_keys: string[] = [],
    source_mode: "transaction" | "ledger" = "transaction",
    return_rows = true,
  ) => (await api.post("/compliance/tds/compute/run", { tolerance, round_off, transaction_keys, source_mode, return_rows })).data,
  computedTransactions: async (
    params?: {
      source_mode?: "transaction" | "ledger";
      vendor?: string;
      pan?: string;
      section?: string;
      threshold_status?: string;
      computation_status?: string;
      financial_year?: string;
      nature_of_transaction?: string;
      person_type?: string;
      residential_status?: string;
      tds_applicable?: string;
      date_from?: string;
      date_to?: string;
      status?: string;
      deductee?: string;
      amount_min?: number;
      amount_max?: number;
      global_search?: string;
      ingestion_batch?: string;
      ingestion_book?: string;
      exceptions_only?: boolean;
      page?: number;
      page_size?: number;
      sort_by?: string;
      sort_dir?: "asc" | "desc";
      include_deleted?: boolean;
      include_audit?: boolean;
      paginate?: boolean;
      column_filters?: string;
      column_filter_exclude?: string;
      include_column_filter_options?: boolean;
      filter_options_only?: boolean;
    },
    config?: {
      onDownloadProgress?: (progress: { loaded: number; total?: number }) => void;
    },
  ) => {
    const heavyComputeRequest = Boolean(params?.filter_options_only || params?.paginate === false || params?.column_filters);
    return (
      await api.get("/compliance/tds/compute/transactions", {
        params,
        timeout:
          params?.source_mode === "ledger"
            ? heavyComputeRequest
              ? TDS_COMPUTE_HEAVY_API_TIMEOUT_MS
              : TDS_COMPUTE_API_TIMEOUT_MS
            : undefined,
        onDownloadProgress: config?.onDownloadProgress
          ? (event) => {
              config.onDownloadProgress?.({
                loaded: Number(event?.loaded || 0),
                total: Number(event?.total || 0) || undefined,
              });
            }
          : undefined,
      })
    ).data;
  },
  exportComputedTransactions: async (
    format: "xlsx" | "csv" | "pdf" | "json",
    params?: {
      source_mode?: "transaction" | "ledger";
      vendor?: string;
      pan?: string;
      section?: string;
      threshold_status?: string;
      computation_status?: string;
      financial_year?: string;
      nature_of_transaction?: string;
      person_type?: string;
      residential_status?: string;
      tds_applicable?: string;
      date_from?: string;
      date_to?: string;
      status?: string;
      deductee?: string;
      amount_min?: number;
      amount_max?: number;
      global_search?: string;
      ingestion_batch?: string;
      ingestion_book?: string;
      exceptions_only?: boolean;
      sort_by?: string;
      sort_dir?: "asc" | "desc";
      include_deleted?: boolean;
    },
  ) =>
    (
      await api.get("/compliance/tds/compute/transactions/export", {
        params: { format, ...(params || {}) },
        responseType: "blob",
      })
    ).data,
  computedTransactionDetail: async (transaction_key: string, source_mode: "transaction" | "ledger" = "transaction") =>
    (await api.get(`/compliance/tds/compute/transactions/${encodeURIComponent(transaction_key)}`, { params: { source_mode } })).data,
  computedTransactionAudit: async (transaction_key: string, source_mode: "transaction" | "ledger" = "transaction") =>
    (await api.get(`/compliance/tds/compute/transactions/${encodeURIComponent(transaction_key)}/audit`, { params: { source_mode } })).data,
  computedTransactionAction: async (payload: {
    action: "edit" | "override" | "recompute" | "approve" | "reject" | "delete" | "restore";
    transaction_keys: string[];
    source_mode?: "transaction" | "ledger";
    remarks?: string;
    override?: Record<string, unknown>;
    tolerance?: number;
    round_off?: number;
  }) => (await api.post("/compliance/tds/compute/transactions/action", payload)).data,
  sectionOverride: async (transaction_key: string, section: string) =>
    (await api.post("/compliance/tds/mapping/override-section", { transaction_key, section })).data,
  sectionMappingTransactions: async (params?: {
    unmapped_only?: boolean;
    multi_only?: boolean;
    overridden_only?: boolean;
    vendor?: string;
    pan?: string;
    section?: string;
  }) => (await api.get("/compliance/tds/mapping/transactions", { params })).data,
  autoApplySectionMapping: async () => (await api.post("/compliance/tds/mapping/auto-apply")).data,
  bulkAssignSection: async (transaction_keys: string[], section: string) =>
    (await api.post("/compliance/tds/mapping/assign-bulk", { transaction_keys, section })).data,
  reconciliation: async (params?: {
    pan?: string;
    vendor?: string;
    section?: string;
    challan?: string;
    reconciliation_status?: string;
    variance_type?: string;
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
  }) => (await api.get("/compliance/tds/reconciliation/summary", { params, timeout: TDS_RECONCILIATION_API_TIMEOUT_MS })).data,
  panAccountedVsTracesReconciliation: async (params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) => (await api.get("/compliance/tds/reconciliation/pan-accounted-vs-traces", { params, timeout: TDS_RECONCILIATION_API_TIMEOUT_MS })).data,
  panComputedVsTracesReconciliation: async (params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) => (await api.get("/compliance/tds/reconciliation/pan-computed-vs-traces", { params, timeout: TDS_RECONCILIATION_API_TIMEOUT_MS })).data,
  panAccountedVsComputedReconciliation: async (params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) => (await api.get("/compliance/tds/reconciliation/pan-accounted-vs-computed", { params, timeout: TDS_RECONCILIATION_API_TIMEOUT_MS })).data,
  panBooksVsTracesReconciliation: async (params?: {
    financial_year?: string;
    assessment_year?: string;
    quarter?: string;
    return_type?: string;
    pan?: string;
  }) => (await api.get("/compliance/tds/reconciliation/pan-books-vs-traces", { params, timeout: TDS_RECONCILIATION_API_TIMEOUT_MS })).data,
  reconciliationWorkflowAction: async (payload: {
    transaction_key: string;
    action: "mark_reviewed" | "resolve_variance" | "approve" | "close" | "status_update" | "assign" | "comment";
    workflow_status?: "Pending Review" | "In Progress" | "Resolved" | "Approved" | "Closed";
    assignee?: string;
    comment?: string;
    actor?: string;
  }) => (await api.post("/compliance/tds/reconciliation/workflow/action", payload)).data,
  variance: async () => (await api.get("/compliance/tds/variance/summary")).data,
  varianceAnalysis: async (params?: {
    comparison_type?: "books_vs_traces" | "traces_vs_applicable" | "books_vs_applicable" | "traces_vs_tds_working";
    financial_year?: string;
    tax_year?: string;
    pan?: string;
    vendor?: string;
    section?: string;
    challan?: string;
    variance_status?: string;
    tolerance_status?: string;
    amount_tolerance?: number;
    percentage_tolerance?: number;
    round_off_limit?: number;
  }) => (await api.get("/compliance/tds/variance/analysis", { params })).data,
  varianceTolerance: async () => (await api.get("/compliance/tds/variance/tolerance")).data,
  saveVarianceTolerance: async (amount_tolerance: number, percentage_tolerance: number, round_off_limit: number) =>
    (await api.post("/compliance/tds/variance/tolerance", { amount_tolerance, percentage_tolerance, round_off_limit })).data,
  applyVarianceRoundOff: async (payload: {
    comparison_type: "books_vs_traces" | "traces_vs_applicable" | "books_vs_applicable" | "traces_vs_tds_working";
    financial_year?: string;
    tax_year?: string;
    amount_tolerance?: number;
    percentage_tolerance?: number;
    round_off_limit?: number;
    pan?: string;
    vendor?: string;
    section?: string;
    challan?: string;
    variance_status?: string;
    tolerance_status?: string;
  }) => (await api.post("/compliance/tds/variance/round-off/apply", payload)).data,
  challan: async () => (await api.get("/compliance/tds/challan/summary")).data,
  challanManagement: async (params?: {
    utilized?: boolean;
    partially_utilized?: boolean;
    unutilized?: boolean;
    duplicate?: boolean;
    traces_created?: boolean;
    manual_created?: boolean;
  }) => (await api.get("/compliance/tds/challan/management", { params })).data,
  challanMappings: async (challanKey: string) => (await api.get(`/compliance/tds/challan/${encodeURIComponent(challanKey)}/mappings`)).data,
  challanAutoTag: async () => (await api.post("/compliance/tds/challan/auto-tag")).data,
  challanMap: async (challan_no: string, transaction_keys: string[], override: boolean = false) =>
    (await api.post("/compliance/tds/challan/map", { challan_no, transaction_keys, override })).data,
  challanMerge: async (primary_challan: string, duplicate_challan: string) =>
    (await api.post("/compliance/tds/challan/merge", { primary_challan, duplicate_challan })).data,
  challanManualUpload: async (payload: {
    challan_no: string;
    bsr_code?: string;
    deposit_date?: string;
    amount_paid?: number;
    remarks?: string;
  }) => (await api.post("/compliance/tds/challan/manual-upload", payload)).data,
  challanImportIncomeTaxPortal: async (payload?: {
    tax_year?: string;
    type_of_payment?: string;
    workflow_type?: "deductor" | "tax_payer";
    statuses?: string[];
  }) => (await api.post("/compliance/tds/challan/import-income-tax-portal", payload || {})).data,
  challanBooksPaymentAction: async (
    record_key: string,
    payload: {
      action: "manual_challan" | "mark_misclassified";
      challan_no?: string;
      bsr_code?: string;
      deposit_date?: string;
      amount_paid?: number;
      remarks?: string;
    },
  ) => (await api.post(`/compliance/tds/challan/books-payment/${encodeURIComponent(record_key)}/action`, payload)).data,
  ledger: async (params?: {
    classification?: string;
    from_date?: string;
    to_date?: string;
    voucher?: string;
    pan?: string;
    vendor?: string;
    section?: string;
    reconciliation_status?: string;
  }) => (await api.get<TdsLedgerSummary>("/compliance/tds/ledger/summary", { params })).data,
  accountedTransactions: async (params?: {
    financial_year?: string;
    tax_year?: string;
    month?: string;
    branch?: string;
    tds_ledger_name?: string;
    table?: "deducted" | "paid" | "reconciliation" | "all";
    deducted_subview?: "all" | "with_expense_party" | "with_expense_without_party" | "without_expense" | "final";
    fast?: boolean;
    include_rows?: boolean;
    signal?: AbortSignal;
  }) => {
    const { signal, ...queryParams } = params || {};
    return (
      await api.get<TdsAccountedResponse>("/compliance/tds/accounted/transactions", {
        params: queryParams,
        timeout: TDS_ACCOUNTED_API_TIMEOUT_MS,
        signal,
      })
    ).data;
  },
  accountedDeducted: async (params?: {
    financial_year?: string;
    tax_year?: string;
    month?: string;
    branch?: string;
    tds_ledger_name?: string;
  }) =>
    (await api.get<TdsAccountedResponse>("/compliance/tds/accounted/deducted", { params, timeout: TDS_ACCOUNTED_API_TIMEOUT_MS })).data,
  accountedPaid: async (params?: {
    financial_year?: string;
    tax_year?: string;
    month?: string;
    branch?: string;
    tds_ledger_name?: string;
  }) =>
    (await api.get<TdsAccountedResponse>("/compliance/tds/accounted/paid", { params, timeout: TDS_ACCOUNTED_API_TIMEOUT_MS })).data,
  accountedReconciliation: async (params?: {
    financial_year?: string;
    tax_year?: string;
    month?: string;
    branch?: string;
    tds_ledger_name?: string;
  }) =>
    (await api.get<TdsAccountedResponse>("/compliance/tds/accounted/reconciliation", { params, timeout: TDS_ACCOUNTED_API_TIMEOUT_MS })).data,
  saveAccountedWithoutExpenseTags: async (
    rows: Array<{
      record_key?: string;
      voucher_key: string;
      branch?: string;
      accounting_date?: string;
      voucher_type?: string;
      voucher_no?: string;
      ref_type?: string;
      ref_no?: string;
      party_name?: string;
      tds_ledger_name?: string;
      invoice_no?: string;
      expense_tag?: string;
      manual_voucher_type?: string;
      manual_voucher_no?: string;
      transaction_map?: string;
      mapped_nature_of_expense?: string;
      mapped_taxable_value?: number;
      mapped_gst_total?: number;
      mapped_invoice_value?: number;
      remarks?: string;
      financial_year?: string;
      month_bucket?: string;
      month_label?: string;
      without_expense_action?: string;
    }>,
  ) =>
    (
      await api.post(
        "/compliance/tds/accounted/without-expense-tags/save",
        { rows },
        { timeout: TDS_ACCOUNTED_API_TIMEOUT_MS },
      )
    ).data,
  exportAccounted: async (
    view: "deducted" | "paid" | "reconciliation",
    format: "xlsx" | "csv",
    params?: {
      financial_year?: string;
      tax_year?: string;
      month?: string;
      branch?: string;
      tds_ledger_name?: string;
    },
  ) => (
    await api.get("/compliance/tds/accounted/export", {
      params: { view, format, ...(params || {}) },
      responseType: "blob",
      timeout: TDS_ACCOUNTED_API_TIMEOUT_MS,
    })
  ).data,
  ledgerOverrideClassification: async (record_key: string, classification: "opening" | "deduction" | "payment" | "transfer" | "adjustment" | "others", reason: string) =>
    (await api.post("/compliance/tds/ledger/classification/override", { record_key, classification, reason })).data,
  finalize: async (mode: "books" | "calculated") =>
    (await api.post("/compliance/tds/approval/finalize", { mode, lock_values: true })).data,
  approvalRecords: async (params?: {
    transaction?: string;
    pan?: string;
    section?: string;
    vendor?: string;
    status?: "all" | "pending" | "approved" | "overridden" | "locked";
    override_only?: boolean;
  }) => (await api.get<TdsApprovalResponse>("/compliance/tds/approval/records", { params })).data,
  approvalOverride: async (transaction_key: string, selected_reportable_value: number, reason: string) =>
    (await api.post("/compliance/tds/approval/override", { transaction_key, selected_reportable_value, reason })).data,
  approvalApply: async (
    level: "transaction" | "pan" | "section",
    values: string[],
    lock_values: boolean = true,
  ) => (await api.post("/compliance/tds/approval/apply", { level, values, lock_values })).data,
  adjustmentsRecords: async (params?: {
    quarter?: string;
    pan?: string;
    vendor?: string;
    section?: string;
    status?: string;
    adjustment_type?: string;
  }) => (await api.get<TdsAdjustmentRecordsResponse>("/compliance/tds/adjustments/records", { params })).data,
  adjustmentsSummary: async (params?: { quarter?: string }) =>
    (await api.get<TdsAdjustmentSummary>("/compliance/tds/adjustments/summary", { params })).data,
  adjustmentsSave: async (
    entries: Array<{
      quarter: string;
      pan: string;
      vendor: string;
      section: string;
      adjustment_amount: number;
      reason: string;
      remarks?: string;
      adjustment_type?: "manual" | "system";
    }>,
  ) => (await api.post("/compliance/tds/adjustments/save", { entries })).data,
  adjustmentsApprove: async (quarter: string, remarks: string = "") =>
    (await api.post("/compliance/tds/adjustments/approve", { quarter, remarks })).data,
  adjustmentsFinalize: async (quarter: string, remarks: string = "") =>
    (await api.post("/compliance/tds/adjustments/finalize", { quarter, remarks })).data,
  reports: async (params?: { pan?: string; vendor?: string; section?: string; quarter?: string }) =>
    (await api.get("/compliance/tds/reports/summary", { params })).data,
  reportsDrilldown: async (params: {
    report_type: "vendor" | "pan" | "section" | "challan";
    value: string;
    pan?: string;
    vendor?: string;
    section?: string;
    quarter?: string;
  }) => (await api.get("/compliance/tds/reports/drilldown", { params })).data,
  // Transaction-like ingestion modes share UI behavior but can persist to separate record types.
  // `transactions` -> `transaction`, `tds_working` -> `tds_working`.
  // Keep unions explicit for safer call sites.
  validateIngestion: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    file: File,
    options?: Record<string, string | boolean>,
    onProgress?: (event: IngestionValidationProgress) => void,
    params?: { company_id?: number },
  ) => {
    const form = new FormData();
    form.append("file", file);
    if (options) {
      Object.entries(options).forEach(([key, value]) => form.append(key, String(value)));
    }
    const baseTimeout = TDS_INGESTION_API_TIMEOUTS_MS[ingestion_type];
    // Scale timeout for large files (keeps normal files fast, avoids premature timeout for huge ledgers).
    const sizeMb = file.size / (1024 * 1024);
    const extraTimeout = Math.min(900_000, Math.max(0, Math.ceil(sizeMb / 5) * 30_000));
    const timeout = baseTimeout + extraTimeout;
    const response = await api.post(`/compliance/tds/ingestion/${ingestion_type}/validate`, form, {
      headers: { "Content-Type": "multipart/form-data" },
      params,
      timeout,
      onUploadProgress: (event) => {
        if (!onProgress) {
          return;
        }
        const loaded = Number(event?.loaded || 0);
        const totalRaw = Number(event?.total || 0);
        const total = totalRaw > 0 ? totalRaw : undefined;
        const uploadPercent = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
        // Reserve the last 10% for server-side processing/response completion.
        const mappedPercent = Math.min(90, Math.max(1, Math.round(uploadPercent * 0.9)));
        onProgress({ phase: "upload", percent: mappedPercent, loaded, total });
      },
      onDownloadProgress: (event) => {
        if (!onProgress) {
          return;
        }
        const loaded = Number(event?.loaded || 0);
        const totalRaw = Number(event?.total || 0);
        const total = totalRaw > 0 ? totalRaw : undefined;
        if (!total) {
          onProgress({ phase: "download", percent: 95, loaded, total });
          return;
        }
        const downloadPercent = Math.min(100, Math.round((loaded / total) * 100));
        const mappedPercent = Math.max(91, Math.min(99, 90 + Math.round(downloadPercent * 0.09)));
        onProgress({ phase: "download", percent: mappedPercent, loaded, total });
      },
    });
    return response.data;
  },
  startValidateIngestion: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    file: File,
    options?: Record<string, string | boolean>,
    onUploadProgress?: (event: IngestionValidationProgress) => void,
    params?: { company_id?: number },
  ) => {
    const form = new FormData();
    form.append("file", file);
    if (options) {
      Object.entries(options).forEach(([key, value]) => form.append(key, String(value)));
    }
    const baseTimeout = TDS_INGESTION_API_TIMEOUTS_MS[ingestion_type];
    const sizeMb = file.size / (1024 * 1024);
    const extraTimeout = Math.min(900_000, Math.max(0, Math.ceil(sizeMb / 5) * 30_000));
    const timeout = baseTimeout + extraTimeout;
    const response = await api.post(`/compliance/tds/ingestion/${ingestion_type}/validate/start`, form, {
      headers: { "Content-Type": "multipart/form-data" },
      params,
      timeout,
      onUploadProgress: (event) => {
        if (!onUploadProgress) return;
        const loaded = Number(event?.loaded || 0);
        const totalRaw = Number(event?.total || 0);
        const total = totalRaw > 0 ? totalRaw : undefined;
        const uploadPercent = total ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
        const mappedPercent = Math.min(90, Math.max(1, Math.round(uploadPercent * 0.9)));
        onUploadProgress({ phase: "upload", percent: mappedPercent, loaded, total });
      },
    });
    return response.data as { job_id: string; status: string; progress_percent: number };
  },
  getValidateIngestionStatus: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    job_id: string,
    params?: { company_id?: number },
  ) =>
    (
      await api.get<IngestionValidationJobStatus>(`/compliance/tds/ingestion/${ingestion_type}/validate/status`, {
        params: { job_id, ...(params || {}) },
      })
    ).data,
  startCommitIngestion: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    payload: {
      upload_id: string;
      rows: Record<string, unknown>[];
      validation_job_id?: string;
      mode?: "prompt" | "overwrite" | "append";
      data_source?: string;
      uploaded_by?: string;
      last_updated_at?: string;
    },
    params?: { company_id?: number },
  ) =>
    (
      await api.post(
        `/compliance/tds/ingestion/${ingestion_type}/commit/start`,
        {
          upload_id: payload.upload_id,
          rows: payload.rows || [],
          validation_job_id: payload.validation_job_id || "",
          mode: payload.mode || "prompt",
          data_source: payload.data_source || "",
          uploaded_by: payload.uploaded_by || "",
          last_updated_at: payload.last_updated_at || "",
        },
        { params, timeout: TDS_INGESTION_API_TIMEOUTS_MS[ingestion_type] },
      )
    ).data as { job_id: string; status: string; progress_percent: number; total_rows?: number },
  getCommitIngestionStatus: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    job_id: string,
    params?: { company_id?: number },
  ) =>
    (
      await api.get<IngestionCommitJobStatus>(`/compliance/tds/ingestion/${ingestion_type}/commit/status`, {
        params: { job_id, ...(params || {}) },
      })
    ).data,
  getValidateIngestionRows: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    job_id: string,
    params?: {
      company_id?: number;
      page?: number;
      page_size?: number;
      q?: string;
      sort_by?: string;
      sort_dir?: "asc" | "desc";
      filters?: Record<string, string[]>;
    },
  ) =>
    (
      await api.get<IngestionValidationRowsResponse>(`/compliance/tds/ingestion/${ingestion_type}/validate/rows`, {
        params: {
          job_id,
          page: params?.page,
          page_size: params?.page_size,
          q: params?.q,
          sort_by: params?.sort_by,
          sort_dir: params?.sort_dir,
          filters: params?.filters ? JSON.stringify(params.filters) : "",
          ...(params?.company_id ? { company_id: params.company_id } : {}),
        },
      })
    ).data,
  parseTracesFile: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/compliance/tds/ingestion/traces/parse", form, {
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },
  exportTracesXlsx: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/compliance/tds/ingestion/traces/export/xlsx", form, {
        headers: { "Content-Type": "multipart/form-data" },
        responseType: "blob",
      })
    ).data;
  },
  exportTracesCsv: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/compliance/tds/ingestion/traces/export/csv", form, {
        headers: { "Content-Type": "multipart/form-data" },
        responseType: "blob",
      })
    ).data;
  },
  saveParsedTraces: async (payload: {
    upload_id?: string;
    structured_data: Record<string, unknown>;
    summary: Record<string, unknown>;
    meta: { fy?: string; ay?: string; quarter?: string; return_type?: string; tan?: string };
    mode?: "prompt" | "overwrite" | "append";
  }) => (await api.post("/compliance/tds/traces/save", payload)).data,
  listTracesConsoRequestDetails: async (params?: { company_id?: number }) =>
    (await api.get("/compliance/tds/traces/conso-request-details", { params })).data,
  saveTracesConsoRequestDetail: async (payload: TracesConsoRequestDetailPayload, params?: { company_id?: number }) =>
    (await api.post("/compliance/tds/traces/conso-request-details", payload, { params })).data,
  getLatestSavedTraces: async (params?: { fy?: string; ay?: string; quarter?: string; type?: string; company_id?: number }) =>
    (await api.get("/compliance/tds/traces/saved/latest", { params })).data,
  getSavedTracesOptions: async (params?: { company_id?: number }) => (await api.get("/compliance/tds/traces/saved/options", { params })).data,
  exportTracesFromSaved: async (payload: {
    structured_data?: Record<string, unknown>;
    format: "xlsx" | "csv" | "pdf";
    fy?: string;
    ay?: string;
    quarter?: string;
    return_type?: string;
  }) =>
    (
      await api.post("/compliance/tds/traces/export", payload, {
        responseType: "blob",
      })
    ).data,
  deleteSavedTraces: async (params: { fy?: string; ay?: string; quarter?: string; return_type?: string; company_id?: number }) =>
    (await api.delete("/compliance/tds/traces/saved", { params, timeout: 180_000 })).data,
  getSavedTransactionOptions: async (
    ingestion_type: "transactions" | "tds_working" | "ledger" = "transactions",
    params?: { company_id?: number },
  ) =>
    (await api.get(`/compliance/tds/ingestion/${ingestion_type}/saved/options`, { params, timeout: 120_000 })).data,
  loadSavedTransactions: async (
    ingestion_type: "transactions" | "tds_working" | "ledger" = "transactions",
    params?: {
      fy?: string;
      basis?: "accounting" | "invoice";
      company_id?: number;
      page?: number;
      page_size?: number;
      keys_only?: boolean;
    },
  ) => (await api.get(`/compliance/tds/ingestion/${ingestion_type}/saved`, { params, timeout: TDS_INGESTION_API_TIMEOUTS_MS[ingestion_type] })).data,
  loadSavedChartOfAccounts: async (params?: { search?: string; company_id?: number; view?: "all" | "preview" | "mapping" }) =>
    (await api.get("/compliance/tds/ingestion/chart_of_accounts/saved", { params, timeout: 300_000 })).data,
  getTransactionSaveSummary: async (
    ingestion_type: "transactions" | "tds_working" | "ledger" = "transactions",
    rows: Record<string, unknown>[],
    options?: { validation_job_id?: string; preview_limit?: number; company_id?: number },
  ) => {
    const timeout = options?.validation_job_id ? 600_000 : 180_000;
    return (
      await api.post(
        `/compliance/tds/ingestion/${ingestion_type}/save-summary`,
        {
          rows,
          validation_job_id: options?.validation_job_id || "",
          preview_limit: Number(options?.preview_limit || 0),
        },
        {
          timeout,
          params: options?.company_id ? { company_id: options.company_id } : undefined,
        },
      )
    ).data;
  },
  getTransactionSaveSummaryRows: async (
    ingestion_type: "transactions" | "tds_working" | "ledger" = "transactions",
    options: {
      validation_job_id: string;
      page?: number;
      page_size?: number;
      q?: string;
      sort_by?: string;
      sort_dir?: "asc" | "desc";
      company_id?: number;
    },
  ) =>
    (
      await api.get<IngestionSaveSummaryRowsResponse>(
        `/compliance/tds/ingestion/${ingestion_type}/save-summary/rows`,
        {
          params: {
            validation_job_id: options.validation_job_id,
            page: options.page,
            page_size: options.page_size,
            q: options.q,
            sort_by: options.sort_by,
            sort_dir: options.sort_dir,
            ...(options.company_id ? { company_id: options.company_id } : {}),
          },
          timeout: 600_000,
        },
      )
    ).data,
  getChartOfAccountsSaveSummary: async (
    rows: Record<string, unknown>[],
    params?: { company_id?: number },
    options?: { validation_job_id?: string; preview_limit?: number },
  ) => {
    const timeout = options?.validation_job_id ? 600_000 : 180_000;
    return (
      await api.post(
        "/compliance/tds/ingestion/chart_of_accounts/save-summary",
        {
          rows,
          validation_job_id: options?.validation_job_id || "",
          preview_limit: Number(options?.preview_limit || 0),
        },
        { params, timeout },
      )
    ).data;
  },
  listChartOfAccountsMappings: async (params?: { company_id?: number }) =>
    (await api.get("/compliance/tds/ingestion/chart_of_accounts/mappings", { params })).data,
  saveChartOfAccountsMappings: async (
    rows: Array<{
      primary_group: string;
      secondary_group?: string;
      category: "Capital" | "Liabilities" | "Asset" | "Income" | "Expense";
      mapping_update: "auto" | "manual";
    }>,
    params?: { company_id?: number },
  ) => (await api.post("/compliance/tds/ingestion/chart_of_accounts/mappings/save", { rows }, { params })).data,
  listTdsPayableLedgerMappings: async (params?: { company_id?: number }) =>
    (await api.get("/compliance/tds/ingestion/chart_of_accounts/tds-ledger-mappings", { params })).data,
  suggestTdsLedgerMappings: async (
    rows: Array<Record<string, unknown>>,
    params?: { company_id?: number },
  ) => (await api.post("/compliance/tds/ai/ledger-mapping/suggest", { rows }, { params })).data,
  suggestTdsKeywordMappings: async (
    rows: Array<Record<string, unknown>>,
    params?: { company_id?: number; fy?: string },
    options?: { allowed_keywords?: string[]; restrict_to_allowed_keywords?: boolean },
  ) => (
    await api.post(
      "/compliance/tds/ai/keyword-mapping/suggest",
      {
        rows,
        allowed_keywords: options?.allowed_keywords || [],
        restrict_to_allowed_keywords: Boolean(options?.restrict_to_allowed_keywords),
      },
      { params },
    )
  ).data,
  saveTdsPayableLedgerMappings: async (
    rows: Array<{
      ledger_name: string;
      hierarchy?: string;
      primary_group?: string;
      secondary_group?: string;
      immediate_group?: string;
      branch?: string;
      main_keyword?: string;
      ledger_mapping_category?:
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
      treat_as_tds_payable: boolean;
      mapping_update: "auto" | "manual";
    }>,
    params?: { company_id?: number; fy?: string },
  ) => {
    const response = (
      await api.post("/compliance/tds/ingestion/chart_of_accounts/tds-ledger-mappings/save", { rows }, { params })
    ).data;
    emitIngestionMutationEvent("chart_of_accounts", "tds_ledger_mapping_save");
    return response;
  },
  listLedgerVoucherMappings: async (params?: { company_id?: number; fy?: string }) =>
    (await api.get("/compliance/tds/ingestion/ledger/voucher-mappings", { params })).data,
  saveLedgerVoucherMappings: async (
    rows: Array<{
      financial_year?: string;
      branch?: string;
      voucher_type: string;
      tds_computation_status: "include" | "exclude";
      mapping_update: "auto" | "manual";
    }>,
    params?: { company_id?: number; fy?: string },
  ) => (await api.post(
    "/compliance/tds/ingestion/ledger/voucher-mappings/save",
    { rows },
    { params, timeout: 60_000 },
  )).data,
  deleteSavedTransactions: async (
    ingestion_type: "transactions" | "tds_working" | "ledger" | "chart_of_accounts" = "transactions",
    record_keys: string[],
    params?: { company_id?: number },
  ) => {
    const response = (
      await api.post(`/compliance/tds/ingestion/${ingestion_type}/saved/delete`, { record_keys }, { params, timeout: 180_000 })
    ).data;
    emitIngestionMutationEvent(ingestion_type, "saved_delete");
    return response;
  },
  commitIngestion: async (
    ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts",
    upload_id: string,
    rows: Record<string, unknown>[],
    mode: "prompt" | "overwrite" | "append" = "prompt",
    params?: { company_id?: number },
    options?: { validation_job_id?: string; data_source?: string; uploaded_by?: string; last_updated_at?: string },
  ) => {
    const response = (
      await api.post(
        `/compliance/tds/ingestion/${ingestion_type}/commit`,
        {
          upload_id,
          rows,
          mode,
          validation_job_id: options?.validation_job_id || "",
          data_source: options?.data_source || "",
          uploaded_by: options?.uploaded_by || "",
          last_updated_at: options?.last_updated_at || "",
        },
        { params, timeout: TDS_INGESTION_API_TIMEOUTS_MS[ingestion_type] },
      )
    ).data;
    if (!response?.conflict) {
      emitIngestionMutationEvent(ingestion_type, "ingestion_commit");
    }
    return response;
  },
  downloadTemplate: async (ingestion_type: "transactions" | "ledger" | "traces" | "tds_working" | "chart_of_accounts") =>
    (await api.get(`/compliance/tds/ingestion/${ingestion_type}/template`, { responseType: "blob" })).data,
  listIgnoredLedger: async (params?: { company_id?: number }) => (await api.get("/compliance/tds/ingestion/ledger/ignored", { params })).data,
  listMaster: async (
    area: "deductor" | "upload_config" | "vendor" | "customer" | "deductee" | "applicability" | "lower_deduction" | "exclusion" | "no_deduction" | "person" | "keyword",
    params?: { q?: string; status?: string; entity_id?: number },
  ) =>
    (await api.get(`/compliance/tds/masters/${area}`, { params })).data,
  saveMaster: async (
    area: "deductor" | "upload_config" | "vendor" | "customer" | "deductee" | "applicability" | "lower_deduction" | "exclusion" | "no_deduction" | "person" | "keyword",
    record_key: string,
    payload: Record<string, unknown>,
    status: string = "active",
    entity_id?: number,
  ) => (await api.post(`/compliance/tds/masters/${area}/save`, { record_key, payload, status, entity_id })).data,
  previewMasterUpload: async (
    area: "deductor" | "upload_config" | "vendor" | "customer" | "deductee" | "applicability" | "lower_deduction" | "exclusion" | "no_deduction" | "person" | "keyword",
    rows: Record<string, unknown>[],
  ) => (await api.post(`/compliance/tds/masters/${area}/upload-preview`, { rows })).data,
  commitMasterUpload: async (
    area: "deductor" | "upload_config" | "vendor" | "customer" | "deductee" | "applicability" | "lower_deduction" | "exclusion" | "no_deduction" | "person" | "keyword",
    rows: Record<string, unknown>[],
  ) => (await api.post(`/compliance/tds/masters/${area}/upload-commit`, { rows })).data,
  downloadVendorTemplate: async () =>
    (await api.get("/compliance/tds/masters/vendor/template", { responseType: "blob" })).data,
  downloadCustomerTemplate: async () =>
    (await api.get("/compliance/tds/masters/customer/template", { responseType: "blob" })).data,
  downloadDeducteeTemplate: async () =>
    (await api.get("/compliance/tds/masters/deductee/template", { responseType: "blob" })).data,
  uploadDeducteeFile: async (file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/compliance/tds/masters/deductee/upload-file", form, {
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },
  runSystemValidation: async (module: string, stage: string, records: Record<string, unknown>[] = []) =>
    (await api.post("/compliance/tds/system-controls/validate", { module, stage, records })).data,
  validationErrors: async (params?: {
    issue_type?: string;
    module?: string;
    pan?: string;
    vendor?: string;
    section?: string;
    status?: string;
    page?: number;
    page_size?: number;
  }) => (await api.get<{ total: number; rows: TdsSystemValidationIssue[] }>("/compliance/tds/system-controls/validation-errors", { params })).data,
  auditLogs: async (params?: {
    event_type?: string;
    module?: string;
    actor?: string;
    status?: string;
    page?: number;
    page_size?: number;
  }) => (await api.get<{ total: number; rows: TdsAuditLog[] }>("/compliance/tds/system-controls/audit-logs", { params })).data,
  systemAlerts: async (params?: {
    alert_type?: string;
    severity?: string;
    pan?: string;
    vendor?: string;
    section?: string;
    status?: string;
    page?: number;
    page_size?: number;
  }) => (await api.get<{ total: number; rows: TdsSystemAlert[] }>("/compliance/tds/system-controls/alerts", { params })).data,
  performanceStatus: async () => (await api.get("/compliance/tds/system-controls/performance-status")).data,
  batchCompute: async (chunk_size: number, tolerance: number, round_off: number) =>
    (await api.post("/compliance/tds/system-controls/processing/batch-compute", { chunk_size, tolerance, round_off })).data,
  exclusionRules: async (status?: string) =>
    (await api.get("/compliance/tds/system-controls/exclusions/rules", { params: status ? { status } : undefined })).data,
  saveExclusionRule: async (payload: {
    rule_key: string;
    ledger_keyword: string;
    default_excluded?: boolean;
    allow_override?: boolean;
    status?: string;
  }) => (await api.post("/compliance/tds/system-controls/exclusions/rules", payload)).data,
  applyExclusionOverride: async (record_key: string, include_record: boolean, reason: string) =>
    (await api.post("/compliance/tds/system-controls/exclusions/override", { record_key, include_record, reason })).data,
  listDeductees: async (entity_id: number) =>
    (await api.get("/compliance/tds/deductees", { params: { entity_id } })).data,
  validateDeductees: async (
    entity_id: number,
    rows: Array<{
      id?: number;
      name: string;
      pan: string;
      residential_status: string;
      person_status: string;
      employee?: string;
      pan_validity_status: string;
      last_pan_validation_date?: string;
    }>,
  ) => (await api.post("/compliance/tds/deductees/validate", { entity_id, rows })).data,
  previewDeducteeUpload: async (entity_id: number, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/compliance/tds/deductees/upload-preview", form, {
        params: { entity_id },
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },
  batchSaveDeductees: async (
    entity_id: number,
    payload: {
      create: Array<Record<string, unknown>>;
      update: Array<Record<string, unknown>>;
      delete: Array<Record<string, unknown>>;
      client_version?: string;
    },
  ) => (await api.post("/compliance/tds/deductees/batch-save", { entity_id, ...payload })).data,
  checkPanStatus: async (pan: string) =>
    (await api.post("/compliance/tds/deductees/check-pan-status", { pan })).data,
  captureCaptchaScreenshot: async (url: string) =>
    (await api.post("/compliance/tds/deductees/capture-captcha", { url })).data,
  startTracesSession: async (
    tan: string,
    password: string,
    showBrowser = false,
    options?: { skipCaptchaCapture?: boolean },
  ) =>
    (
      await api.post(
        "/traces/session/start",
        {
          tan,
          password,
          showBrowser,
          skipCaptchaCapture: Boolean(options?.skipCaptchaCapture),
        },
        { timeout: 240_000 },
      )
    ).data,
  warmupTracesBrowserDriver: async () =>
    (await api.post("/traces/session/warmup", {}, { timeout: 120_000 })).data,
  submitTracesSessionCaptcha: async (
    sessionId: string,
    captcha: string,
    options?: { password?: string; autoLogin?: boolean; navigationTarget?: string },
  ) =>
    (await api.post(
      "/traces/session/submit-captcha",
      {
        sessionId,
        captcha,
        password: options?.password || "",
        autoLogin: options?.autoLogin ?? true,
        navigationTarget: String(options?.navigationTarget || ""),
      },
      { timeout: 120_000 },
    )).data,
  refreshTracesSessionCaptcha: async (sessionId: string, options?: { skipCaptchaCapture?: boolean }) =>
    (
      await api.post(
        "/traces/session/refresh-captcha",
        { sessionId, skipCaptchaCapture: Boolean(options?.skipCaptchaCapture) },
        { timeout: 120_000 },
      )
    ).data,
  getTracesSessionStatus: async (sessionId: string) =>
    (await api.get("/traces/session/status", { params: { sessionId } })).data,
  stopTracesSession: async (sessionId: string) =>
    (await api.post("/traces/session/stop", { sessionId })).data,
  uploadAndSubmitPanVerificationCsv: async (
    sessionId: string,
    entityId: number,
    rows: Array<Record<string, unknown>>,
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/upload-submit",
        { sessionId, entityId, rows },
        { timeout: 180_000 },
      )
    ).data,
  fetchPanVerificationTokenDetails: async (
    sessionId: string,
    entityId: number,
    options?: { tokenNumber?: string; status?: string },
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/token-details",
        {
          sessionId,
          entityId,
          tokenNumber: String(options?.tokenNumber || ""),
          status: String(options?.status || ""),
        },
        { timeout: 120_000 },
      )
    ).data,
  listStoredPanVerificationTokenDetails: async (
    entityId: number,
    options?: { tokenNumber?: string; status?: string },
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/token-details/stored",
        {
          entityId,
          tokenNumber: String(options?.tokenNumber || ""),
          status: String(options?.status || ""),
        },
        { timeout: 120_000 },
      )
    ).data,
  listStoredPanVerificationConsolidatedRows: async (
    entityId: number,
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/consolidated/stored",
        { entityId },
        { timeout: 120_000 },
      )
    ).data,
  deletePanVerificationTokenDetail: async (
    entityId: number,
    tokenNumber: string,
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/token-delete",
        { entityId, tokenNumber: String(tokenNumber || "").trim().toUpperCase() },
        { timeout: 120_000 },
      )
    ).data,
  downloadPanVerificationFile: async (
    sessionId: string,
    entityId: number,
    tokenNumber = "",
    options?: { tokenAvailableAt?: string },
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/download-file",
        {
          sessionId,
          entityId,
          tokenNumber,
          tokenAvailableAt: String(options?.tokenAvailableAt || ""),
        },
        { timeout: 240_000 },
      )
    ).data,
  downloadStoredPanVerificationFile: async (
    entityId: number,
    tokenNumber: string,
  ) =>
    (
      await api.post(
        "/traces/session/pan-verification/download-file/stored",
        { entityId, tokenNumber: String(tokenNumber || "").trim().toUpperCase() },
        { timeout: 120_000 },
      )
    ).data,
  // Backward-compatible aliases used by existing UI flows.
  startTracesPlaywrightSession: async (_entity_id: number, user_id: string, password: string) =>
    (await api.post("/traces/session/start", { tan: user_id, password })).data,
  getTracesPlaywrightSessionStatus: async (session_id: string) =>
    (await api.get("/traces/session/status", { params: { sessionId: session_id } })).data,
  continueTracesPlaywrightSession: async (session_id: string, captcha = "") =>
    (await api.post("/traces/session/submit-captcha", { sessionId: session_id, captcha })).data,
  stopTracesPlaywrightSession: async (session_id: string) =>
    (await api.post("/traces/session/stop", { sessionId: session_id })).data,
  listLowerNoDeduction: async (
    entity_id: number,
    params?: {
      financial_year?: string;
      validation_status?: string;
      search?: string;
      page?: number;
      page_size?: number;
      sort_by?: string;
      sort_dir?: "asc" | "desc";
    },
  ) =>
    (await api.get("/compliance/tds/lower-no-deduction/list", { params: { entity_id, ...params } })).data,
  saveLowerNoDeduction: async (
    entity_id: number,
    payload: {
      rows?: Array<Record<string, unknown>>;
      certificates?: Array<Record<string, unknown>>;
      selected_financial_year?: string;
    },
  ) => (await api.post("/compliance/tds/lower-no-deduction/save", { entity_id, ...payload })).data,
  exportLowerNoDeductionTemplate: async (entity_id: number) =>
    (await api.get("/compliance/tds/lower-no-deduction/export-template", { params: { entity_id }, responseType: "blob" })).data,
  uploadLowerNoDeduction: async (entity_id: number, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return (
      await api.post("/compliance/tds/lower-no-deduction/upload", form, {
        params: { entity_id },
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },
  validateLowerNoDeduction: async (entity_id: number, row_ids: number[] = []) =>
    (await api.post("/compliance/tds/lower-no-deduction/validate", { entity_id, row_ids })).data,
  bulkValidateLowerNoDeduction: async (entity_id: number) =>
    (await api.post("/compliance/tds/lower-no-deduction/bulk-validate", null, { params: { entity_id } })).data,
  deleteLowerNoDeduction: async (entity_id: number, certificate_id: number) =>
    (await api.delete(`/compliance/tds/lower-no-deduction/delete/${certificate_id}`, { params: { entity_id } })).data,
};
