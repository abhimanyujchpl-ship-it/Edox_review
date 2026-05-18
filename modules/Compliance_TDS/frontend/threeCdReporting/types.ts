export type Form3cdClauseKey = "34" | "21B" | "26";
export type Form3cdSourceType = "AUTO" | "MANUAL";
export type Form3cdStatus = "Draft" | "Finalized" | "Locked";

export type Form3cdPermission = {
  can_edit: boolean;
  can_finalize: boolean;
  can_unlock: boolean;
  can_refresh: boolean;
  is_admin: boolean;
};

export type Form3cdManifest = {
  financial_year_options: string[];
  statuses: Form3cdStatus[];
  clauses: Array<{ clause_no: Form3cdClauseKey; label: string }>;
  permissions: Form3cdPermission;
};

export type Clause34TdsSummaryRow = {
  row_id: string;
  deductor_branch_division: string;
  tan: string;
  tds_section: string;
  nature_of_payment: string;
  total_payments_specified_nature: number;
  sum_liable_to_tds: number;
  specified_rate_sum_liable: number;
  specified_rate_tds: number;
  lower_rate_sum_liable: number;
  lower_rate_tds: number;
  tds_deducted_not_deposited: number;
  source_type?: Form3cdSourceType;
};

export type Clause34ReturnDetailRow = {
  row_id: string;
  deductor_branch_division_collector: string;
  tan: string;
  form_no: string;
  quarter: string;
  due_date: string;
  date_of_filing: string;
  inaccurate_details: string;
  return_accurate: boolean;
  source_type?: Form3cdSourceType;
};

export type Clause34Payload = {
  clause_no: "34";
  tds_summary_rows: Clause34TdsSummaryRow[];
  tcs_applicable: boolean;
  return_detail_rows: Clause34ReturnDetailRow[];
  interest_liability: boolean;
  totals: Record<string, unknown>;
};

export type Clause21bRow = {
  row_id: string;
  deductee_name: string;
  date_of_payment: string;
  expense_amount: number;
  tds_done_if_any: number;
  tds_deposited_if_any: number;
  tds_section: string;
  nature_of_payment: string;
  address: string;
  city: string;
  state: string;
  pin_zip_code: string;
  pan_aadhaar: string;
  exception_type?: string;
  source_type?: Form3cdSourceType;
};

export type Clause21bPayload = {
  clause_no: "21B";
  subsections: {
    "40(a)(ia)": Clause21bRow[];
    "40(a)(ib)": Clause21bRow[];
    "40(a)(i)": Clause21bRow[];
    "40(a)(iii)": Clause21bRow[];
    [key: string]: Clause21bRow[];
  };
  totals: Record<string, unknown>;
};

export type Clause26Row = {
  row_id: string;
  nature_of_liability: string;
  opening_balance: number;
  incurred_during_year: number;
  paid_on_or_before_due_date: number;
  paid_after_due_date: number;
  unpaid_as_on_year_end: number;
  allowable: number;
  disallowable: number;
  relevant_section: string;
  source_type?: Form3cdSourceType;
};

export type Clause26Payload = {
  clause_no: "26";
  rows: Clause26Row[];
  totals: Record<string, unknown>;
};

export type Form3cdBundleMeta = {
  entity_id: number;
  financial_year: string;
  assessment_year: string;
  status: Form3cdStatus;
  permissions: Form3cdPermission;
  clause_meta: Array<{
    clause_no: Form3cdClauseKey;
    report_id: number | null;
    source: "saved" | "auto";
    status: Form3cdStatus;
    updated_at: string | null;
  }>;
  generated_at: string;
};

export type Form3cdBundle = {
  meta: Form3cdBundleMeta;
  clause34: Clause34Payload;
  clause21b: Clause21bPayload;
  clause26: Clause26Payload;
};

export type Form3cdSaveRow = {
  subsection: string;
  row_order: number;
  source_type: Form3cdSourceType;
  row_data_json: Record<string, unknown>;
  totals_json: Record<string, unknown>;
};

export type Form3cdAuditRow = {
  id: number;
  report_id: number;
  clause_no: string;
  action: string;
  old_value_json: Record<string, unknown>;
  new_value_json: Record<string, unknown>;
  changed_by: string;
  changed_at: string;
};
