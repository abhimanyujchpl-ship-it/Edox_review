import type { SetupStatus } from "./businessSettings";

export type MasterFieldType = "text" | "textarea" | "select" | "search-select" | "multi-select" | "toggle" | "date" | "month" | "number" | "email" | "time" | "color";

export type MasterFieldOption = {
  value: string;
  label: string;
  secondary?: string;
  note?: string;
  disabled?: boolean;
  meta?: Record<string, unknown>;
};

export type MasterFieldConfig = {
  name: string;
  label: string;
  type: MasterFieldType;
  required?: boolean;
  placeholder?: string;
  options?: MasterFieldOption[];
  dynamicSource?:
    | "payroll_entities"
    | "payroll_departments"
    | "payroll_roles"
    | "payroll_designations"
    | "payroll_employees"
    | "payroll_reporting_managers"
    | "payroll_employee_categories"
    | "payroll_weekly_off_rules"
    | "payroll_states"
    | "payroll_salary_structures"
    | "payroll_leave_templates"
    | "payroll_shifts"
    | "payroll_organization_units";
  selectionMode?: "single" | "multiple";
  defaultValue?: string | boolean;
  rows?: number;
};

export type MasterSetupPageConfig = {
  id: string;
  title: string;
  subtitle: string;
  routePath: string;
  apiPath: string;
  groupLabel: string;
  addButtonLabel: string;
  emptyStateText: string;
  nameField: string;
  codeField?: string;
  listFields: string[];
  fields: MasterFieldConfig[];
  singleton?: boolean;
};

export type PayrollMasterRecord = {
  id: number;
  entity_id: number;
  master_type: string;
  record_code: string | null;
  display_name: string | null;
  payload: Record<string, unknown>;
  setup_status: SetupStatus;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: number | null;
  updated_by?: number | null;
  deleted_at?: string | null;
};

export type PayrollMasterEnvelope = {
  success: boolean;
  data: PayrollMasterRecord | null;
  message?: string | null;
};

export type PayrollMasterListEnvelope = {
  success: boolean;
  data: PayrollMasterRecord[];
  message?: string | null;
};
