import { pool } from "./db.js";

const CREATE_COMPANY_DETAILS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_company_details (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL UNIQUE,
  company_name VARCHAR(255),
  payroll_display_name VARCHAR(255),
  legal_name VARCHAR(255),
  company_code VARCHAR(80),
  company_type VARCHAR(80),
  date_of_incorporation DATE,
  payroll_start_month VARCHAR(7),
  address_line_1 VARCHAR(255),
  address_line_2 VARCHAR(255),
  city VARCHAR(120),
  state VARCHAR(120),
  country VARCHAR(120),
  pin_code VARCHAR(12),
  contact_person VARCHAR(255),
  contact_email VARCHAR(255),
  contact_mobile VARCHAR(20),
  alternate_email VARCHAR(255),
  website VARCHAR(255),
  pan VARCHAR(20),
  tan VARCHAR(20),
  gstin VARCHAR(20),
  cin_or_llpin VARCHAR(50),
  pf_establishment_code VARCHAR(80),
  esic_employer_code VARCHAR(80),
  professional_tax_registration_number VARCHAR(80),
  labour_welfare_fund_registration_number VARCHAR(80),
  logo_url VARCHAR(500),
  payslip_footer_text TEXT,
  authorized_signatory_name VARCHAR(255),
  authorized_signatory_designation VARCHAR(255),
  setup_status VARCHAR(20) NOT NULL DEFAULT 'draft',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_PAYOUT_SETTINGS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_payout_settings (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL UNIQUE,
  configuration_name VARCHAR(255),
  payroll_frequency VARCHAR(50),
  effective_from_month VARCHAR(7),
  effective_to_month VARCHAR(7),
  is_default BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  payroll_cycle_type VARCHAR(50),
  cycle_start_day INTEGER,
  cycle_end_day INTEGER,
  payout_month VARCHAR(50),
  payout_date_type VARCHAR(50),
  fixed_payout_day INTEGER,
  missing_day_handling VARCHAR(50),
  weekend_holiday_adjustment VARCHAR(50),
  holiday_calendar_source VARCHAR(50),
  attendance_cutoff_type VARCHAR(80),
  attendance_cutoff_day INTEGER,
  leave_approval_cutoff_type VARCHAR(80),
  leave_approval_cutoff_day INTEGER,
  reimbursement_cutoff_type VARCHAR(80),
  reimbursement_cutoff_day INTEGER,
  variable_pay_cutoff_type VARCHAR(80),
  variable_pay_cutoff_day INTEGER,
  payroll_approval_deadline_type VARCHAR(80),
  payroll_approval_deadline_day INTEGER,
  auto_release_payslip BOOLEAN NOT NULL DEFAULT FALSE,
  payslip_release_timing VARCHAR(80),
  release_days_after_payout INTEGER,
  send_payslip_email_notification BOOLEAN NOT NULL DEFAULT FALSE,
  send_employee_app_notification BOOLEAN NOT NULL DEFAULT FALSE,
  allow_salary_hold BOOLEAN NOT NULL DEFAULT TRUE,
  allow_payroll_reopen_after_lock BOOLEAN NOT NULL DEFAULT FALSE,
  auto_lock_payroll_after_payout BOOLEAN NOT NULL DEFAULT TRUE,
  lock_after_days INTEGER,
  require_approval_before_payout BOOLEAN NOT NULL DEFAULT TRUE,
  approval_levels INTEGER,
  enable_payroll_reminders BOOLEAN NOT NULL DEFAULT TRUE,
  reminder_days_before_payout TEXT,
  reminder_recipients TEXT,
  reminder_message TEXT,
  setup_status VARCHAR(20) NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_SALARY_STRUCTURES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_salary_structures (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  structure_name VARCHAR(255),
  structure_code VARCHAR(120),
  description TEXT,
  employee_category VARCHAR(80),
  salary_frequency VARCHAR(50),
  salary_input_basis VARCHAR(80),
  fixed_monthly_salary NUMERIC(14, 2),
  annual_ctc_reference NUMERIC(14, 2),
  payable_days_basis VARCHAR(80),
  default_monthly_days INTEGER,
  round_off_rule VARCHAR(80),
  decimal_precision INTEGER,
  effective_from_month VARCHAR(7),
  effective_to_month VARCHAR(7),
  is_default BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  show_ctc_in_payslip BOOLEAN NOT NULL DEFAULT FALSE,
  show_employer_contributions_in_payslip BOOLEAN NOT NULL DEFAULT FALSE,
  show_ytd_values_in_payslip BOOLEAN NOT NULL DEFAULT TRUE,
  show_leave_balance_in_payslip BOOLEAN NOT NULL DEFAULT TRUE,
  show_attendance_days_in_payslip BOOLEAN NOT NULL DEFAULT TRUE,
  payslip_component_grouping VARCHAR(80),
  setup_status VARCHAR(20) NOT NULL DEFAULT 'draft',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const CREATE_SALARY_COMPONENTS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_salary_components (
  id SERIAL PRIMARY KEY,
  salary_structure_id INTEGER NOT NULL REFERENCES payroll_salary_structures(id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL,
  component_name VARCHAR(255),
  component_code VARCHAR(120),
  component_type VARCHAR(50),
  calculation_method VARCHAR(80),
  calculation_value NUMERIC(14, 2),
  statutory_mapping VARCHAR(80),
  taxable BOOLEAN NOT NULL DEFAULT TRUE,
  included_in_gross BOOLEAN NOT NULL DEFAULT FALSE,
  included_in_ctc BOOLEAN NOT NULL DEFAULT TRUE,
  affect_pf_wages BOOLEAN NOT NULL DEFAULT FALSE,
  affect_esi_wages BOOLEAN NOT NULL DEFAULT FALSE,
  deduct_from_net_pay BOOLEAN NOT NULL DEFAULT FALSE,
  show_in_payslip BOOLEAN NOT NULL DEFAULT TRUE,
  display_order INTEGER NOT NULL DEFAULT 1,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`;

const CREATE_SALARY_STATUTORY_RULES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_salary_statutory_rules (
  id SERIAL PRIMARY KEY,
  salary_structure_id INTEGER NOT NULL REFERENCES payroll_salary_structures(id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL,
  pf_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  existing_pf_member BOOLEAN NOT NULL DEFAULT FALSE,
  pf_wage_limit NUMERIC(14, 2) NOT NULL DEFAULT 15000,
  pf_deduct_on VARCHAR(80) NOT NULL DEFAULT 'wage_ceiling',
  pf_employee_rate NUMERIC(8, 4) NOT NULL DEFAULT 12,
  pf_employer_rate NUMERIC(8, 4) NOT NULL DEFAULT 12,
  esi_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  esi_wage_limit NUMERIC(14, 2) NOT NULL DEFAULT 21000,
  esi_disabled_wage_limit NUMERIC(14, 2) NOT NULL DEFAULT 25000,
  esi_employee_rate NUMERIC(8, 4) NOT NULL DEFAULT 0.75,
  esi_employer_rate NUMERIC(8, 4) NOT NULL DEFAULT 3.25,
  esi_continue_until_period_end BOOLEAN NOT NULL DEFAULT TRUE,
  pt_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  pt_work_state VARCHAR(120),
  pt_salary_slab VARCHAR(255),
  pt_deduction_amount NUMERIC(14, 2) NOT NULL DEFAULT 200,
  tds_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  tds_pan_available BOOLEAN NOT NULL DEFAULT TRUE,
  tds_tax_regime VARCHAR(20) NOT NULL DEFAULT 'new',
  tds_annual_salary_estimate NUMERIC(14, 2),
  tds_previous_employer_income NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tds_previous_tax_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tds_monthly_override NUMERIC(14, 2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_SALARY_IMPORT_LOGS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_salary_import_logs (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  salary_structure_id INTEGER REFERENCES payroll_salary_structures(id) ON DELETE SET NULL,
  import_type VARCHAR(80) NOT NULL DEFAULT 'salary_structure',
  file_name VARCHAR(255),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(50) NOT NULL DEFAULT 'preview',
  errors JSONB NOT NULL DEFAULT '[]'::jsonb,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_EMPLOYEE_SALARY_ASSIGNMENTS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_employee_salary_assignments (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  department_id INTEGER,
  department_name VARCHAR(255),
  designation_id INTEGER,
  designation_name VARCHAR(255),
  salary_structure_id INTEGER REFERENCES payroll_salary_structures(id) ON DELETE SET NULL,
  salary_structure_name VARCHAR(255),
  fixed_monthly_salary NUMERIC(14, 2) NOT NULL DEFAULT 0,
  annual_ctc NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pf_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  existing_pf_member BOOLEAN NOT NULL DEFAULT FALSE,
  pf_deduct_on VARCHAR(80) NOT NULL DEFAULT 'wage_ceiling',
  esi_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  disabled_employee BOOLEAN NOT NULL DEFAULT FALSE,
  pt_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  work_state VARCHAR(120),
  tds_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  tax_regime VARCHAR(20) NOT NULL DEFAULT 'new',
  pan_available BOOLEAN NOT NULL DEFAULT TRUE,
  ot_applicable BOOLEAN NOT NULL DEFAULT FALSE,
  payroll_start_month VARCHAR(7) NOT NULL,
  effective_from VARCHAR(7) NOT NULL,
  effective_to VARCHAR(7),
  status VARCHAR(50) NOT NULL DEFAULT 'active',
  created_by INTEGER,
  updated_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
)
`;

const EMPLOYEE_SALARY_ASSIGNMENT_COLUMN_MIGRATIONS = [
  `ALTER TABLE IF EXISTS payroll_employee_salary_assignments ADD COLUMN IF NOT EXISTS department_name VARCHAR(255)`,
  `ALTER TABLE IF EXISTS payroll_employee_salary_assignments ADD COLUMN IF NOT EXISTS designation_name VARCHAR(255)`,
  `ALTER TABLE IF EXISTS payroll_employee_salary_assignments ADD COLUMN IF NOT EXISTS pf_deduct_on VARCHAR(80) NOT NULL DEFAULT 'wage_ceiling'`,
  `ALTER TABLE IF EXISTS payroll_employee_salary_assignments ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`
];

const SALARY_STRUCTURE_COLUMN_MIGRATIONS = [
  `ALTER TABLE IF EXISTS payroll_salary_structures ADD COLUMN IF NOT EXISTS fixed_monthly_salary NUMERIC(14, 2)`,
  `ALTER TABLE IF EXISTS payroll_salary_structures ADD COLUMN IF NOT EXISTS annual_ctc_reference NUMERIC(14, 2)`
];

const SALARY_SCHEMA_INDEXES = [
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_salary_structures_entity_code
   ON payroll_salary_structures (entity_id, lower(structure_code))
   WHERE deleted_at IS NULL AND structure_code IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_salary_structures_default_category
   ON payroll_salary_structures (entity_id, employee_category)
   WHERE is_default = TRUE AND is_active = TRUE AND deleted_at IS NULL AND employee_category IS NOT NULL`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_salary_components_structure_code
   ON payroll_salary_components (salary_structure_id, lower(component_code))
   WHERE component_code IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_salary_structures_entity
   ON payroll_salary_structures (entity_id)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_salary_components_structure
   ON payroll_salary_components (salary_structure_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_salary_statutory_rules_structure
   ON payroll_salary_statutory_rules (salary_structure_id)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_salary_statutory_rules_entity
   ON payroll_salary_statutory_rules (entity_id)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_salary_import_logs_entity
   ON payroll_salary_import_logs (entity_id, created_at DESC)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_employee_salary_assignments_active_month
   ON payroll_employee_salary_assignments (entity_id, employee_id, payroll_start_month)
   WHERE status = 'active' AND deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_employee_salary_assignments_entity
   ON payroll_employee_salary_assignments (entity_id, status)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_employee_salary_assignments_employee
   ON payroll_employee_salary_assignments (entity_id, employee_id)
   WHERE deleted_at IS NULL`
];

const CREATE_MASTER_RECORDS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_master_records (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  master_type VARCHAR(120) NOT NULL,
  record_code VARCHAR(160),
  display_name VARCHAR(255),
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  setup_status VARCHAR(20) NOT NULL DEFAULT 'draft',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const MASTER_RECORDS_INDEXES = [
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_master_records_entity_type_code
   ON payroll_master_records (entity_id, master_type, lower(record_code))
   WHERE deleted_at IS NULL AND record_code IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_master_records_entity_type
   ON payroll_master_records (entity_id, master_type)
   WHERE deleted_at IS NULL`
];

const OPERATION_TABLE_NAMES = [
  "payroll_attendance_records",
  "payroll_leave_applications",
  "payroll_approval_requests",
  "payroll_vouchers",
  "payroll_reimbursements",
  "payroll_missed_punch_requests",
  "payroll_comp_off_requests",
  "payroll_wfh_requests",
  "payroll_employee_loans_advances"
];

const CREATE_OPERATION_TABLES = OPERATION_TABLE_NAMES.map((tableName) => `
CREATE TABLE IF NOT EXISTS ${tableName} (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  operation_key VARCHAR(160),
  payroll_month VARCHAR(7),
  operation_date DATE,
  amount NUMERIC(14, 2),
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`);

const ATTENDANCE_RECORD_COLUMN_MIGRATIONS = [
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS department_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS shift_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS attendance_date DATE`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS check_in_time VARCHAR(40)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS check_out_time VARCHAR(40)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS work_hours VARCHAR(20)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS ot_hours VARCHAR(20)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS late_by_minutes INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS early_exit_minutes INTEGER NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS location_name TEXT`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS latitude NUMERIC(12, 8)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS longitude NUMERIC(12, 8)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS attendance_status VARCHAR(50)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS activity_status VARCHAR(50)`,
  `ALTER TABLE IF EXISTS payroll_attendance_records ADD COLUMN IF NOT EXISTS final_attendance_status VARCHAR(50)`
];

const CREATE_ATTENDANCE_IMPORT_BATCHES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_attendance_import_batches (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  batch_name VARCHAR(255),
  payroll_month VARCHAR(7),
  upload_file_name VARCHAR(255),
  total_rows INTEGER NOT NULL DEFAULT 0,
  valid_rows INTEGER NOT NULL DEFAULT 0,
  error_rows INTEGER NOT NULL DEFAULT 0,
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const CREATE_SALARY_ADVICE_BATCHES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_salary_advice_batches (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  payroll_month VARCHAR(7) NOT NULL,
  department VARCHAR(255),
  employee_group VARCHAR(255),
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const CREATE_SALARY_ADVICE_LINES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_salary_advice_lines (
  id SERIAL PRIMARY KEY,
  batch_id INTEGER NOT NULL REFERENCES payroll_salary_advice_batches(id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  department VARCHAR(255),
  designation VARCHAR(255),
  pay_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  lop_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  earnings_placeholder NUMERIC(14, 2) NOT NULL DEFAULT 0,
  deductions_placeholder NUMERIC(14, 2) NOT NULL DEFAULT 0,
  reimbursements NUMERIC(14, 2) NOT NULL DEFAULT 0,
  loan_advance_recovery_placeholder NUMERIC(14, 2) NOT NULL DEFAULT 0,
  draft_net_payable_placeholder NUMERIC(14, 2) NOT NULL DEFAULT 0,
  status VARCHAR(50) NOT NULL DEFAULT 'draft_advice',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`;

const CREATE_MONTHLY_PROCESSING_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_monthly_processing (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  payroll_month VARCHAR(7) NOT NULL,
  employee_id INTEGER NOT NULL,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  department_id INTEGER,
  department_name VARCHAR(255),
  designation_id INTEGER,
  designation_name VARCHAR(255),
  salary_structure_id INTEGER REFERENCES payroll_salary_structures(id) ON DELETE SET NULL,
  salary_structure_name VARCHAR(255),
  employee_category VARCHAR(120),
  calendar_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  working_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  present_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  half_day_count NUMERIC(8, 2) NOT NULL DEFAULT 0,
  leave_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  paid_leave_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  unpaid_leave_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  lop_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  holiday_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  week_off_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  absent_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  missed_punch_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  not_recorded_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  payable_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  ot_hours NUMERIC(10, 2) NOT NULL DEFAULT 0,
  fixed_monthly_salary NUMERIC(14, 2) NOT NULL DEFAULT 0,
  gross_salary NUMERIC(14, 2) NOT NULL DEFAULT 0,
  basic NUMERIC(14, 2) NOT NULL DEFAULT 0,
  basic_da NUMERIC(14, 2) NOT NULL DEFAULT 0,
  hra NUMERIC(14, 2) NOT NULL DEFAULT 0,
  medical_allowance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  travel_allowance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  conveyance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  special_allowance NUMERIC(14, 2) NOT NULL DEFAULT 0,
  bonus_incentive NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ot_amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  gross_earnings NUMERIC(14, 2) NOT NULL DEFAULT 0,
  worked_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  basic_da_earned NUMERIC(14, 2) NOT NULL DEFAULT 0,
  basic_da_for_pf NUMERIC(14, 2) NOT NULL DEFAULT 0,
  per_day_salary NUMERIC(14, 2) NOT NULL DEFAULT 0,
  gross_earned NUMERIC(14, 2) NOT NULL DEFAULT 0,
  lop_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pf_employee NUMERIC(14, 2) NOT NULL DEFAULT 0,
  pf_employer NUMERIC(14, 2) NOT NULL DEFAULT 0,
  employee_pf NUMERIC(14, 2) NOT NULL DEFAULT 0,
  employer_pf NUMERIC(14, 2) NOT NULL DEFAULT 0,
  esi_employee NUMERIC(14, 2) NOT NULL DEFAULT 0,
  esi_employer NUMERIC(14, 2) NOT NULL DEFAULT 0,
  professional_tax NUMERIC(14, 2) NOT NULL DEFAULT 0,
  tds NUMERIC(14, 2) NOT NULL DEFAULT 0,
  food_other_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0,
  advance_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0,
  loan_recovery NUMERIC(14, 2) NOT NULL DEFAULT 0,
  other_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_deductions NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payable_after_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0,
  total_earnings NUMERIC(14, 2) NOT NULL DEFAULT 0,
  net_payable NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_status VARCHAR(50) NOT NULL DEFAULT 'pending',
  processing_status VARCHAR(50) NOT NULL DEFAULT 'generated',
  lop_calculation_basis VARCHAR(50) NOT NULL DEFAULT 'calendar_days',
  remarks TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by INTEGER,
  updated_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`;

const CREATE_PROCESSING_AUDIT_LOGS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_processing_audit_logs (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  payroll_month VARCHAR(7),
  monthly_processing_id INTEGER REFERENCES payroll_monthly_processing(id) ON DELETE SET NULL,
  employee_id INTEGER,
  action VARCHAR(120) NOT NULL,
  previous_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  remarks TEXT,
  created_by INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
`;

const MONTHLY_PROCESSING_COLUMN_MIGRATIONS = [
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS entity_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS payroll_month VARCHAR(7)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS employee_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS employee_code VARCHAR(120)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS employee_name VARCHAR(255)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS department_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS department_name VARCHAR(255)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS designation_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS designation_name VARCHAR(255)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS salary_structure_id INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS salary_structure_name VARCHAR(255)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS employee_category VARCHAR(120)`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS calendar_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS working_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS present_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS half_day_count NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS leave_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS paid_leave_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS unpaid_leave_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS lop_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS holiday_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS week_off_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS absent_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS missed_punch_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS not_recorded_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS payable_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS ot_hours NUMERIC(10, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS fixed_monthly_salary NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS gross_salary NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS basic NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS basic_da NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS hra NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS medical_allowance NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS travel_allowance NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS conveyance NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS special_allowance NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS bonus_incentive NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS ot_amount NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS gross_earnings NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS worked_days NUMERIC(8, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS basic_da_earned NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS basic_da_for_pf NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS per_day_salary NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS gross_earned NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS lop_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS pf_employee NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS pf_employer NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS employee_pf NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS employer_pf NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS esi_employee NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS esi_employer NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS professional_tax NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS tds NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS food_other_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS advance_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS loan_recovery NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS other_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS total_deductions NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS payable_after_deduction NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS total_earnings NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS net_payable NUMERIC(14, 2) NOT NULL DEFAULT 0`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS payment_status VARCHAR(50) NOT NULL DEFAULT 'pending'`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS processing_status VARCHAR(50) NOT NULL DEFAULT 'generated'`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS lop_calculation_basis VARCHAR(50) NOT NULL DEFAULT 'calendar_days'`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS remarks TEXT`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS created_by INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS updated_by INTEGER`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`,
  `ALTER TABLE IF EXISTS payroll_monthly_processing ADD COLUMN IF NOT EXISTS payload JSONB NOT NULL DEFAULT '{}'::jsonb`
];

const OPERATION_SCHEMA_INDEXES = [
  ...OPERATION_TABLE_NAMES.flatMap((tableName) => [
    `CREATE INDEX IF NOT EXISTS ix_${tableName}_entity_status
     ON ${tableName} (entity_id, status)
     WHERE deleted_at IS NULL`,
    `CREATE INDEX IF NOT EXISTS ix_${tableName}_entity_month
     ON ${tableName} (entity_id, payroll_month)
     WHERE deleted_at IS NULL`
  ]),
  `CREATE INDEX IF NOT EXISTS ix_payroll_attendance_import_batches_entity_month
   ON payroll_attendance_import_batches (entity_id, payroll_month)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_attendance_records_entity_date
   ON payroll_attendance_records (entity_id, attendance_date)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_salary_advice_batches_entity_month
   ON payroll_salary_advice_batches (entity_id, payroll_month)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_salary_advice_lines_batch
   ON payroll_salary_advice_lines (batch_id)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_monthly_processing_entity_employee_month
   ON payroll_monthly_processing (entity_id, employee_id, payroll_month)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_monthly_processing_entity_month
   ON payroll_monthly_processing (entity_id, payroll_month)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_monthly_processing_payment_status
   ON payroll_monthly_processing (entity_id, payment_status, payroll_month)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_processing_audit_logs_entity_month
   ON payroll_processing_audit_logs (entity_id, payroll_month, created_at DESC)`
];

const CREATE_PAYOUT_BATCHES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_payout_batches (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  salary_advice_batch_id INTEGER REFERENCES payroll_salary_advice_batches(id) ON DELETE SET NULL,
  payroll_month VARCHAR(7) NOT NULL,
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  total_employees INTEGER NOT NULL DEFAULT 0,
  total_net_payable NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const CREATE_PAYOUT_LINES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_payout_lines (
  id SERIAL PRIMARY KEY,
  payout_batch_id INTEGER NOT NULL REFERENCES payroll_payout_batches(id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL,
  salary_advice_line_id INTEGER REFERENCES payroll_salary_advice_lines(id) ON DELETE SET NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  department VARCHAR(255),
  designation VARCHAR(255),
  net_payable NUMERIC(14, 2) NOT NULL DEFAULT 0,
  payment_mode VARCHAR(80),
  payment_date DATE,
  payment_reference VARCHAR(160),
  payment_remarks TEXT,
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_PAYMENT_RECORDS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_payment_records (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  payout_batch_id INTEGER REFERENCES payroll_payout_batches(id) ON DELETE SET NULL,
  payout_line_id INTEGER REFERENCES payroll_payout_lines(id) ON DELETE SET NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  payroll_month VARCHAR(7),
  payment_mode VARCHAR(80),
  payment_date DATE,
  payment_reference VARCHAR(160),
  amount NUMERIC(14, 2) NOT NULL DEFAULT 0,
  status VARCHAR(50) NOT NULL DEFAULT 'paid',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_REPORT_EXPORTS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_report_exports (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  report_key VARCHAR(160) NOT NULL,
  export_format VARCHAR(40) NOT NULL,
  filters JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(50) NOT NULL DEFAULT 'generated',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_NOTIFICATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_notifications (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  audience VARCHAR(80),
  notification_type VARCHAR(80),
  title VARCHAR(255) NOT NULL,
  message TEXT NOT NULL,
  scheduled_at TIMESTAMPTZ,
  status VARCHAR(50) NOT NULL DEFAULT 'draft',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const CREATE_TICKETS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_tickets (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  category VARCHAR(120) NOT NULL,
  priority VARCHAR(50) NOT NULL DEFAULT 'medium',
  description TEXT NOT NULL,
  assigned_to VARCHAR(255),
  status VARCHAR(50) NOT NULL DEFAULT 'open',
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER,
  deleted_at TIMESTAMPTZ
)
`;

const CREATE_TICKET_COMMENTS_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_ticket_comments (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  ticket_id INTEGER NOT NULL REFERENCES payroll_tickets(id) ON DELETE CASCADE,
  comment_text TEXT NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_LEAVE_BALANCES_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_leave_balances (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  leave_type_id INTEGER,
  leave_type_code VARCHAR(120),
  leave_type_name VARCHAR(255),
  balance_year INTEGER NOT NULL,
  opening_balance NUMERIC(8, 2) NOT NULL DEFAULT 0,
  accrued_leave NUMERIC(8, 2) NOT NULL DEFAULT 0,
  used_leave NUMERIC(8, 2) NOT NULL DEFAULT 0,
  pending_leave NUMERIC(8, 2) NOT NULL DEFAULT 0,
  available_balance NUMERIC(8, 2) NOT NULL DEFAULT 0,
  lop_days NUMERIC(8, 2) NOT NULL DEFAULT 0,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const CREATE_LEAVE_LEDGER_TABLE = `
CREATE TABLE IF NOT EXISTS payroll_leave_ledger (
  id SERIAL PRIMARY KEY,
  entity_id INTEGER NOT NULL,
  employee_id INTEGER,
  employee_code VARCHAR(120),
  employee_name VARCHAR(255),
  leave_type_id INTEGER,
  leave_type_code VARCHAR(120),
  leave_type_name VARCHAR(255),
  transaction_date DATE NOT NULL DEFAULT CURRENT_DATE,
  transaction_type VARCHAR(80) NOT NULL,
  credit NUMERIC(8, 2) NOT NULL DEFAULT 0,
  debit NUMERIC(8, 2) NOT NULL DEFAULT 0,
  balance NUMERIC(8, 2) NOT NULL DEFAULT 0,
  reference_type VARCHAR(80),
  reference_id INTEGER,
  remarks TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by INTEGER,
  updated_by INTEGER
)
`;

const PHASE3_SCHEMA_INDEXES = [
  `CREATE INDEX IF NOT EXISTS ix_payroll_payout_batches_entity_month
   ON payroll_payout_batches (entity_id, payroll_month)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_payout_lines_batch
   ON payroll_payout_lines (payout_batch_id)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_payment_records_entity_month
   ON payroll_payment_records (entity_id, payroll_month)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_notifications_entity_status
   ON payroll_notifications (entity_id, status)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_tickets_entity_status
   ON payroll_tickets (entity_id, status)
   WHERE deleted_at IS NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_ticket_comments_ticket
   ON payroll_ticket_comments (ticket_id)`
];

const LEAVE_SCHEMA_INDEXES = [
  `CREATE UNIQUE INDEX IF NOT EXISTS ux_payroll_leave_balances_entity_employee_type_year
   ON payroll_leave_balances (entity_id, employee_id, lower(leave_type_code), balance_year)
   WHERE leave_type_code IS NOT NULL`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_leave_balances_entity_employee
   ON payroll_leave_balances (entity_id, employee_id, balance_year)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_leave_ledger_entity_employee
   ON payroll_leave_ledger (entity_id, employee_id, transaction_date)`,
  `CREATE INDEX IF NOT EXISTS ix_payroll_leave_ledger_reference
   ON payroll_leave_ledger (reference_type, reference_id)`
];

export async function ensurePayrollSchema() {
  await pool.query(CREATE_COMPANY_DETAILS_TABLE);
  await pool.query(CREATE_PAYOUT_SETTINGS_TABLE);
  await pool.query(CREATE_SALARY_STRUCTURES_TABLE);
  for (const statement of SALARY_STRUCTURE_COLUMN_MIGRATIONS) {
    await pool.query(statement);
  }
  await pool.query(CREATE_SALARY_COMPONENTS_TABLE);
  await pool.query(CREATE_SALARY_STATUTORY_RULES_TABLE);
  await pool.query(CREATE_SALARY_IMPORT_LOGS_TABLE);
  await pool.query(CREATE_EMPLOYEE_SALARY_ASSIGNMENTS_TABLE);
  for (const statement of EMPLOYEE_SALARY_ASSIGNMENT_COLUMN_MIGRATIONS) {
    await pool.query(statement);
  }
  await pool.query(CREATE_MASTER_RECORDS_TABLE);
  for (const statement of CREATE_OPERATION_TABLES) {
    await pool.query(statement);
  }
  for (const statement of ATTENDANCE_RECORD_COLUMN_MIGRATIONS) {
    await pool.query(statement);
  }
  await pool.query(CREATE_ATTENDANCE_IMPORT_BATCHES_TABLE);
  await pool.query(CREATE_SALARY_ADVICE_BATCHES_TABLE);
  await pool.query(CREATE_SALARY_ADVICE_LINES_TABLE);
  await pool.query(CREATE_MONTHLY_PROCESSING_TABLE);
  for (const statement of MONTHLY_PROCESSING_COLUMN_MIGRATIONS) {
    await pool.query(statement);
  }
  await pool.query(CREATE_PROCESSING_AUDIT_LOGS_TABLE);
  await pool.query(CREATE_PAYOUT_BATCHES_TABLE);
  await pool.query(CREATE_PAYOUT_LINES_TABLE);
  await pool.query(CREATE_PAYMENT_RECORDS_TABLE);
  await pool.query(CREATE_REPORT_EXPORTS_TABLE);
  await pool.query(CREATE_NOTIFICATIONS_TABLE);
  await pool.query(CREATE_TICKETS_TABLE);
  await pool.query(CREATE_TICKET_COMMENTS_TABLE);
  await pool.query(CREATE_LEAVE_BALANCES_TABLE);
  await pool.query(CREATE_LEAVE_LEDGER_TABLE);

  for (const statement of SALARY_SCHEMA_INDEXES) {
    await pool.query(statement);
  }

  for (const statement of MASTER_RECORDS_INDEXES) {
    await pool.query(statement);
  }

  for (const statement of OPERATION_SCHEMA_INDEXES) {
    await pool.query(statement);
  }

  for (const statement of PHASE3_SCHEMA_INDEXES) {
    await pool.query(statement);
  }

  for (const statement of LEAVE_SCHEMA_INDEXES) {
    await pool.query(statement);
  }
}
