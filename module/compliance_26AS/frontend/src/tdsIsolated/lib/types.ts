export type TdsLanding = {
  kpis: {
    books_total: number;
    calculated_total: number;
    approved_total: number;
    challan_remaining: number;
    transactions: number;
    flagged: number;
    adjustments: number;
  };
  submodule_status: Record<string, string>;
};

export type TdsBootstrap = {
  vendors: any[];
  deductees: any[];
  applicability: any[];
  lower_deductions: any[];
  exclusions: any[];
  no_deductions: any[];
  special_cases: any[];
  transactions: any[];
  challans: any[];
  ledger_entries: any[];
  adjustments: any[];
};

export type TdsApprovalRow = {
  transaction_key: string;
  pan: string;
  section: string;
  vendor: string;
  books_tds: number;
  applicable_tds: number;
  default_reportable_value: number;
  selected_reportable_value: number;
  approval_level: string;
  approval_status: string;
  override_reason: string;
  is_override: boolean;
  approved: boolean;
  locked: boolean;
  approved_by: string;
  approved_at: string;
};

export type TdsApprovalResponse = {
  count: number;
  rows: TdsApprovalRow[];
  summary: {
    pending_approvals: number;
    approved_values: number;
    manual_overrides: number;
    locked_records: number;
    total_reportable_tds: number;
  };
};

export type TdsAdjustmentRecord = {
  record_key: string;
  quarter: string;
  pan: string;
  vendor: string;
  section: string;
  adjustment_amount: number;
  reason: string;
  remarks: string;
  status: string;
  adjustment_type: string;
  created_by: string;
  updated_by: string;
  approved_by: string;
  approved_at: string;
  finalized_by: string;
  finalized_at: string;
  updated_at: string | null;
  audit: Array<Record<string, unknown>>;
};

export type TdsAdjustmentSummary = {
  total_debit_adjustment: number;
  total_credit_adjustment: number;
  net_adjustment: number;
  balanced: boolean;
  pending_adjustments: number;
  quarter_summaries: Array<{
    quarter: string;
    net_adjustment: number;
    balanced: boolean;
  }>;
};

export type TdsAdjustmentRecordsResponse = {
  count: number;
  rows: TdsAdjustmentRecord[];
  summary: TdsAdjustmentSummary;
};

export type TdsLedgerRecord = {
  record_key: string;
  sequence: number;
  voucher_no: string;
  voucher_date: string;
  narration: string;
  amount: number;
  auto_classification: string;
  classification: string;
  manual_override: boolean;
  override_reason: string;
  override_by: string;
  override_at: string;
  pan: string;
  vendor: string;
  section: string;
  matching_status: "matched" | "unmatched";
  adjustment_status: "adjusted" | "none";
  reconciliation_status: "reconciled" | "unreconciled";
  balance_effect: number;
};

export type TdsLedgerSummary = {
  count: number;
  classification: Record<string, number>;
  summary_cards: {
    opening_balance: number;
    total_deductions: number;
    total_payments: number;
    total_transfers: number;
    total_adjustments: number;
    closing_balance: number;
    unreconciled_amount: number;
  };
  balance_summary: {
    opening_balance: number;
    deductions: number;
    payments: number;
    transfers: number;
    adjustments: number;
    closing_balance: number;
    balance_mismatch: number;
  };
  unreconciled_entries: Array<{
    record_key: string;
    voucher_no: string;
    difference: number;
    amount: number;
    expected_match_amount: number;
  }>;
  records: TdsLedgerRecord[];
  adjustment_details: TdsLedgerRecord[];
  validation_errors: Array<{ code: string; message: string; difference?: number }>;
};

export type TdsAccountedDeductedRow = {
  voucher_key: string;
  edox_id?: string;
  transaction_section_edox_id?: string;
  branch: string;
  accounting_date: string;
  voucher_type: string;
  voucher_no: string;
  ref_type: string;
  ref_no: string;
  narration: string;
  party_name: string;
  party_pan?: string;
  party_tan?: string;
  nature_of_transaction_ledger_name: string;
  transaction_section_ledger_name?: string;
  taxable_value: number;
  transaction_section_taxable_value?: number | string;
  gst_total: number;
  invoice_value: number;
  tds_deducted: number;
  tds_ledger_name: string;
  party_amount_calculated: number;
  party_amount_actual: number;
  party_amount_difference: number;
  match_status: "Matched" | "Mismatch" | string;
  gst_rcm?: string;
  remarks: string;
  financial_year: string;
  month_bucket: string;
  month_label: string;
  tds_ledger_names?: string[];
  expense_tag?: string;
  invoice_no?: string;
  manual_voucher_type?: string;
  manual_voucher_no?: string;
  transaction_map?: string;
  mapped_nature_of_expense?: string;
  mapped_taxable_value?: number;
  mapped_gst_total?: number;
  mapped_invoice_value?: number;
  without_expense_candidates?: Array<{
    voucher_type: string;
    voucher_no: string;
    transaction_map: string;
    nature_of_expense: string;
    taxable_value: number;
    gst_total: number;
    invoice_value: number;
  }>;
  without_expense_record_key?: string;
  without_expense_action?: string;
  source?: string;
  transaction_section_source?: string;
  books_source?: string;
  data_source?: string;
};

export type TdsAccountedWithoutExpenseRow = TdsAccountedDeductedRow & {
  expense_tag: string;
  invoice_no: string;
  manual_voucher_type: string;
  manual_voucher_no: string;
  transaction_map: string;
  without_expense_record_key: string;
  without_expense_action: string;
};

export type TdsAccountedPaidRow = {
  voucher_key: string;
  branch: string;
  accounting_date: string;
  voucher_type: string;
  voucher_no: string;
  ref_type: string;
  ref_no: string;
  narration: string;
  tds_ledger_name: string;
  tds_ledger_names?: string[];
  amount_paid: number;
  tds_paid_amount: number;
  bank_cash_ledger_name: string;
  bank_cash_amount?: number;
  challan_no: string;
  remarks: string;
  financial_year: string;
  month_bucket: string;
  month_label: string;
  source?: string;
  books_source?: string;
};

export type TdsAccountedReconciliationRow = {
  branch: string;
  financial_year: string;
  month_bucket: string;
  month_label: string;
  tds_ledger_name: string;
  opening_balance: number;
  total_tds_deducted: number;
  total_tds_paid: number;
  calculated_closing_balance: number;
  uploaded_closing_balance: number;
  difference: number;
  reconciliation_status: "Matched" | "Mismatch" | string;
};

export type TdsAccountedSummary = {
  opening_balance: number;
  opening_balance_calculated: number;
  uploaded_opening_balance: number;
  total_tds_deducted: number;
  closing_balance_calculated: number;
  calculated_closing_balance: number;
  total_tds_paid: number;
  uploaded_closing_balance: number;
  difference: number;
  reconciliation_status: "Matched" | "Mismatch" | string;
  closing_difference_vs_uploaded: number;
  closing_balance_matches_uploaded: boolean;
  tds_deducted_total: number;
  tds_paid_total: number;
  deducted_count: number;
  deducted_with_expense_count?: number;
  deducted_with_expense_without_party_count?: number;
  deducted_without_expense_count?: number;
  deducted_final_count?: number;
  paid_count: number;
  active_count: number;
};

export type TdsAccountedResponse = {
  filters: {
    financial_year: string;
    tax_year: string;
    assessment_year?: string;
    month: string;
    branch?: string;
    tds_ledger_name?: string;
    books_source?: string;
    table: "deducted" | "paid" | "reconciliation" | "all";
  };
  options: {
    financial_years: string[];
    tax_years: string[];
    months: Array<{ value: string; label: string }>;
    branches?: string[];
    tds_ledger_names?: string[];
    books_sources?: string[];
  };
  summary: TdsAccountedSummary;
  deducted_rows: TdsAccountedDeductedRow[];
  deducted_with_expense_rows?: TdsAccountedDeductedRow[];
  deducted_with_expense_without_party_rows?: TdsAccountedDeductedRow[];
  deducted_without_expense_rows?: TdsAccountedWithoutExpenseRow[];
  deducted_final_rows?: TdsAccountedDeductedRow[];
  paid_rows: TdsAccountedPaidRow[];
  reconciliation_rows?: TdsAccountedReconciliationRow[];
  opening_balance_details?: Array<{
    branch: string;
    tds_ledger_name: string;
    financial_year: string;
    opening_balance: number;
  }>;
  uploaded_closing_balance_details?: Array<{
    branch: string;
    tds_ledger_name: string;
    financial_year: string;
    uploaded_closing_balance: number;
  }>;
  rows: Array<TdsAccountedDeductedRow | TdsAccountedPaidRow | TdsAccountedReconciliationRow>;
  count?: number;
  opening_closing_reconciliation?: Record<string, unknown>;
  meta?: {
    fast_mode?: boolean;
    deducted_subview?: "all" | "with_expense_party" | "with_expense_without_party" | "without_expense" | "final";
    tds_payable_mapping_required?: boolean;
    tds_payable_mapping_count?: number;
    tds_payable_mapping_missing?: boolean;
    tds_payable_mapping_message?: string;
    tds_receivable_mapping_required?: boolean;
    tds_receivable_mapping_count?: number;
    tds_receivable_mapping_missing?: boolean;
    tds_receivable_mapping_message?: string;
  };
};

export type TdsSystemValidationIssue = {
  id: number;
  validation_run_id: string;
  module: string;
  stage: string;
  issue_type: string;
  record_key: string;
  pan: string;
  vendor: string;
  section: string;
  status: string;
  message: string;
  details: Record<string, unknown>;
  created_at: string | null;
};

export type TdsAuditLog = {
  id: number;
  event_type: string;
  module: string;
  actor: string;
  entity_type: string;
  entity_key: string;
  status: string;
  details: Record<string, unknown>;
  before_values: Record<string, unknown>;
  after_values: Record<string, unknown>;
  created_at: string | null;
};

export type TdsSystemAlert = {
  id: number;
  alert_type: string;
  source_module: string;
  severity: string;
  pan: string;
  vendor: string;
  section: string;
  record_key: string;
  status: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string | null;
};
