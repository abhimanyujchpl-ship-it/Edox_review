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

export type PayrollOperationApiError = {
  message: string;
  fieldErrors: Record<string, string>;
};
