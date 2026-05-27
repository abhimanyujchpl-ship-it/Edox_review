export type FilingStatus =
  | "Draft"
  | "Data entered"
  | "Challan mapped"
  | "Validated"
  | "Return generated"
  | "FVU generated"
  | "Filed"
  | "Correction pending"
  | "Corrected";

export type FilingSetup = {
  id: number;
  company_id: number;
  filing_id: string;
  financial_year: string;
  quarter: string;
  form_type: "24Q" | "26Q" | "27Q" | "27EQ";
  return_type: "Original" | "Correction";
  filing_status: FilingStatus;
  token_number: string;
  previous_token_number: string;
  correction_sequence: number;
  payload: Record<string, unknown>;
};

export type FilingManifest = {
  forms: string[];
  return_types: string[];
  filing_statuses: FilingStatus[];
  excel_templates: string[];
  report_types: string[];
  validation_rules: string[];
  edge_cases: string[];
  workflow: Record<string, string[]>;
  entities: Record<
    string,
    {
      label: string;
      fields: string[];
      required: string[];
      unique: string[];
    }
  >;
};

export type EntityRecord = {
  id: number;
  company_id: number;
  filing_id: string;
  record_key: string;
  status: string;
  version_no: number;
  payload: Record<string, unknown>;
  created_by: string;
  updated_by: string;
  created_at: string | null;
  updated_at: string | null;
};

export type EntityListResponse = {
  total: number;
  page: number;
  page_size: number;
  rows: EntityRecord[];
};

export type ImportPreviewResponse = {
  import_id: number;
  summary: {
    total_rows: number;
    valid_rows: number;
    invalid_rows: number;
  };
  valid_rows: Array<{
    row_number: number;
    record_key: string;
    payload: Record<string, unknown>;
  }>;
  invalid_rows: Array<{
    row_number: number;
    row: Record<string, unknown>;
    errors: Array<{
      field: string;
      error_code: string;
      message: string;
    }>;
  }>;
};

export type ValidationErrorRow = {
  id: number;
  entity_name: string;
  row_key: string;
  field_name: string;
  error_code: string;
  severity: string;
  message: string;
  details: Record<string, unknown>;
  resolved: boolean;
  created_at: string | null;
};

export type ValidationListResponse = {
  total: number;
  page: number;
  page_size: number;
  rows: ValidationErrorRow[];
};

export type ReturnFileRow = {
  id: number;
  form_type: string;
  return_kind: string;
  version_no: number;
  file_name: string;
  generated_by: string;
  generated_at: string | null;
  payload: Record<string, unknown>;
};

export type FvuFileRow = {
  id: number;
  version_no: number;
  file_name: string;
  status: string;
  generated_by: string;
  generated_at: string | null;
  payload: Record<string, unknown>;
};

export type FvuErrorRow = {
  id: number;
  version_no: number;
  row_key: string;
  error_code: string;
  message: string;
  details: Record<string, unknown>;
  created_at: string | null;
};

export type CorrectionHistoryItem = {
  id: number;
  correction_id: string;
  correction_type: string;
  status: string;
  original_token_number: string;
  previous_token_number: string;
  correction_sequence: number;
  payload: Record<string, unknown>;
  created_by: string;
  updated_by: string;
  created_at: string | null;
  updated_at: string | null;
  versions: Array<{
    id: number;
    version_no: number;
    status: string;
    change_reason: string;
    snapshot: Record<string, unknown>;
    created_by: string;
    created_at: string | null;
  }>;
};

export type DashboardResponse = {
  setup: FilingSetup;
  entity_counts: Record<string, number>;
  validation_open_errors: number;
  latest_return: { id: number; file_name: string; version_no: number; generated_at: string | null } | null;
  latest_fvu: { id: number; file_name: string; version_no: number; status: string; generated_at: string | null } | null;
  status_history: Array<{
    id: number;
    from_status: string;
    to_status: string;
    notes: string;
    actor: string;
    created_at: string | null;
  }>;
  progress: {
    steps: string[];
    completed_steps: number;
    total_steps: number;
  };
  correction_timeline: {
    total: number;
    timeline: CorrectionHistoryItem[];
  };
};

export type ReportSnapshot = {
  id: number;
  report_type: string;
  filters: Record<string, unknown>;
  payload: Record<string, unknown>;
  version_no: number;
  created_by: string;
  created_at: string | null;
};
