export type PayrollOperationFieldType =
  | "text"
  | "textarea"
  | "search-select"
  | "select"
  | "toggle"
  | "date"
  | "month"
  | "number"
  | "time"
  | "file";

export type PayrollOperationFieldOption = {
  value: string;
  label: string;
  secondary?: string;
  note?: string;
};

export type PayrollOperationFieldConfig = {
  name: string;
  label: string;
  type: PayrollOperationFieldType;
  required?: boolean;
  placeholder?: string;
  options?: PayrollOperationFieldOption[];
  dynamicSource?: "payroll_employees" | "payroll_leave_types" | "payroll_leave_approvers";
  defaultValue?: string | boolean;
  rows?: number;
  readOnly?: boolean;
  maxLength?: number;
};

export type PayrollOperationPageConfig = {
  id: string;
  title: string;
  subtitle: string;
  routePath: string;
  apiPath: string;
  groupLabel: string;
  addButtonLabel: string;
  emptyStateText: string;
  nameField: string;
  listFields: string[];
  fields: PayrollOperationFieldConfig[];
  showMonthFilter?: boolean;
  showDateFilter?: boolean;
  dateFilterMode?: "date" | "month";
  showStatusFilter?: boolean;
  statusOptions?: PayrollOperationFieldOption[];
  statusActions?: PayrollOperationFieldOption[];
  helperText?: string;
  importTemplateHeaders?: string[];
};

export type PayrollOperationRecord = {
  id: number;
  entity_id: number;
  employee_id?: number | null;
  employee_code?: string | null;
  employee_name?: string | null;
  attendance_date?: string | null;
  check_date?: string | null;
  check_in_time?: string | null;
  check_out_time?: string | null;
  in_time?: string | null;
  out_time?: string | null;
  work_hours?: string | null;
  ot_hours?: string | null;
  late_by?: string | null;
  early_exit?: string | null;
  department?: string | null;
  shift?: string | null;
  location_name?: string | null;
  activity_status?: string | null;
  final_attendance_status?: string | null;
  final_status?: string | null;
  operation_key?: string | null;
  payroll_month?: string | null;
  operation_date?: string | null;
  amount?: number | null;
  status: string;
  payload: Record<string, unknown>;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: number | null;
  updated_by?: number | null;
  deleted_at?: string | null;
};

export type PayrollAttendanceSummary = {
  date?: string;
  present_today: number;
  absent_today: number;
  on_leave: number;
  week_off?: number;
  holidays?: number;
  working_days?: number;
  checked_in: number;
  checked_out: number;
  late_arrivals: number;
  early_exit: number;
  total_work_minutes: number;
  total_work_hours: string;
  total_ot_minutes: number;
  total_ot_hours: string;
  active_employees: number;
  attendance_percentage: number;
};

export type PayrollOperationEnvelope = {
  success: boolean;
  data: PayrollOperationRecord | null;
  message?: string | null;
};

export type PayrollOperationListEnvelope = {
  success: boolean;
  data: PayrollOperationRecord[];
  summary?: PayrollAttendanceSummary | null;
  message?: string | null;
};

export type PayrollSalaryAdviceLine = {
  id: number;
  batch_id: number;
  entity_id: number;
  employee_id?: number | null;
  employee_code?: string | null;
  employee_name?: string | null;
  department?: string | null;
  designation?: string | null;
  pay_days: number;
  lop_days: number;
  earnings_placeholder: number;
  deductions_placeholder: number;
  reimbursements: number;
  loan_advance_recovery_placeholder: number;
  draft_net_payable_placeholder: number;
  status: string;
  payload: Record<string, unknown>;
};

export type PayrollSalaryAdviceBatch = {
  id: number;
  entity_id: number;
  payroll_month: string;
  department?: string | null;
  employee_group?: string | null;
  status: string;
  payload: Record<string, unknown>;
  lines: PayrollSalaryAdviceLine[];
  created_at?: string | null;
  updated_at?: string | null;
};

export type PayrollSalaryAdviceListEnvelope = {
  success: boolean;
  data: {
    batches: PayrollSalaryAdviceBatch[];
    active_batch: PayrollSalaryAdviceBatch | null;
  };
  message?: string | null;
};

export type PayrollSalaryAdviceEnvelope = {
  success: boolean;
  data: PayrollSalaryAdviceBatch | null;
  message?: string | null;
};

export type PayrollLeaveBalance = {
  id: number;
  entity_id: number;
  employee_id?: number | null;
  employee_code?: string | null;
  employee_name?: string | null;
  leave_type_id?: number | null;
  leave_type_code?: string | null;
  leave_type_name?: string | null;
  balance_year: number;
  opening_balance: number;
  accrued_leave: number;
  used_leave: number;
  pending_leave: number;
  available_balance: number;
  lop_days: number;
  payload: Record<string, unknown>;
};

export type PayrollLeaveDashboard = {
  role: "admin" | "user" | string;
  cards: {
    available_leave: number;
    pending_leave: number;
    used_leave: number;
    lop_days: number;
    total_leave_requests: number;
    pending_requests: number;
    approved_requests: number;
    rejected_requests: number;
    cancelled_requests: number;
  };
  balances: PayrollLeaveBalance[];
};

export type PayrollLeaveDashboardEnvelope = {
  success: boolean;
  data: PayrollLeaveDashboard;
  message?: string | null;
};

export type PayrollPaymentStatus = "pending" | "processed" | "failed" | "hold";

export type PayrollLopCalculationBasis = "calendar_days" | "working_days";
export type PayrollMissedPunchTreatment = "treat_as_lop" | "hold" | "present_until_approval";

export type PayrollMonthlyProcessingRow = {
  id: number;
  entity_id: number;
  payroll_month: string;
  employee_id: number;
  employee_code?: string | null;
  employee_name?: string | null;
  department_id?: number | null;
  department_name?: string | null;
  designation_id?: number | null;
  designation_name?: string | null;
  salary_structure_id?: number | null;
  salary_structure_name?: string | null;
  employee_category?: string | null;
  calendar_days: number;
  working_days: number;
  present_days: number;
  half_day_count: number;
  leave_days: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  lop_days: number;
  holiday_days: number;
  week_off_days: number;
  absent_days: number;
  missed_punch_days: number;
  not_recorded_days: number;
  payable_days: number;
  ot_hours: number;
  comp_off?: number;
  comp_off_claimed?: number;
  comp_off_claimed_total?: number;
  comp_off_earned_total?: number;
  comp_off_balance?: number;
  fixed_monthly_salary: number;
  gross_salary?: number;
  basic: number;
  basic_da?: number;
  hra: number;
  medical_allowance?: number;
  travel_allowance?: number;
  conveyance: number;
  special_allowance: number;
  bonus_incentive: number;
  ot_amount: number;
  gross_earnings: number;
  worked_days?: number;
  basic_da_earned?: number;
  basic_da_for_pf?: number;
  per_day_salary: number;
  gross_earned?: number;
  lop_deduction: number;
  pf_employee: number;
  pf_employer?: number;
  employee_pf?: number;
  employer_pf?: number;
  esi_employee: number;
  esi_employer?: number;
  professional_tax: number;
  tds: number;
  food_other_deduction?: number;
  advance_deduction: number;
  loan_recovery: number;
  other_deduction: number;
  total_deductions: number;
  payable_after_deduction?: number;
  total_earnings?: number;
  net_payable: number;
  payment_status: PayrollPaymentStatus;
  processing_status?: string | null;
  lop_calculation_basis?: PayrollLopCalculationBasis | string | null;
  remarks?: string | null;
  payload: Record<string, unknown>;
  created_by?: number | null;
  updated_by?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type PayrollProcessingSettings = {
  id?: number | null;
  lop_calculation_basis: PayrollLopCalculationBasis;
  missed_punch_payroll_treatment?: PayrollMissedPunchTreatment;
};

export type PayrollProcessingRowsEnvelope = {
  success: boolean;
  data: PayrollMonthlyProcessingRow[];
  settings?: PayrollProcessingSettings | null;
  message?: string | null;
};

export type PayrollProcessingRowEnvelope = {
  success: boolean;
  data: PayrollMonthlyProcessingRow | null;
  message?: string | null;
};

export type PayrollProcessingGenerateEnvelope = {
  success: boolean;
  data: {
    generated: PayrollMonthlyProcessingRow[];
    skipped_processed: number;
    total_assignments: number;
  };
  message?: string | null;
};

export type PayrollProcessingSettingsEnvelope = {
  success: boolean;
  data: PayrollProcessingSettings;
  message?: string | null;
};

export type PayrollProcessingExportPayload = {
  columns: string[];
  rows: Record<string, unknown>[];
};

export type PayrollProcessingExportEnvelope = {
  success: boolean;
  data: PayrollProcessingExportPayload;
  message?: string | null;
};

export type PayrollProcessingImportError = {
  row_number: number;
  employee_code: string;
  errors: string[];
};

export type PayrollProcessingImportResult = {
  total_rows: number;
  valid_rows: number;
  error_rows: number;
  row_errors: PayrollProcessingImportError[];
  imported: PayrollMonthlyProcessingRow[];
};

export type PayrollProcessingImportEnvelope = {
  success: boolean;
  data: PayrollProcessingImportResult;
  message?: string | null;
};

export type PayrollOperationApiError = {
  message: string;
  fieldErrors: Record<string, string>;
};
