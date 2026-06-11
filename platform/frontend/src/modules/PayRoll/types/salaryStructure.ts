import type { SaveMode, SetupStatus } from "./businessSettings";

export type EmployeeCategory =
  | "permanent_employee"
  | "contract_employee"
  | "consultant"
  | "intern"
  | "trainee"
  | "worker"
  | "other";

export type SalaryFrequency = "monthly" | "daily" | "hourly";
export type SalaryInputBasis = "fixed_monthly_salary" | "ctc_based" | "gross_salary_based" | "net_salary_based" | "manual_component_entry";
export type PayableDaysBasis = "calendar_days" | "working_days" | "fixed_30_days" | "attendance_pay_days";
export type RoundOffRule = "no_round_off" | "nearest_rupee" | "round_up" | "round_down";
export type PayslipComponentGrouping = "earnings_deductions" | "earnings_deductions_employer_contributions" | "custom_grouping";
export type SalaryComponentType = "earning" | "deduction" | "employer_contribution";
export type SalaryCalculationMethod =
  | "fixed_amount"
  | "percentage_of_fixed_monthly_salary"
  | "percentage_of_ctc"
  | "percentage_of_basic"
  | "percentage_of_gross"
  | "manual_entry"
  | "attendance_based"
  | "overtime_based"
  | "formula_based"
  | "statutory_rule";
export type StatutoryMapping =
  | "pf_employee"
  | "esi_employee"
  | "professional_tax"
  | "tds"
  | "lwf_employee"
  | "pf_employer"
  | "esi_employer"
  | "gratuity"
  | "lwf_employer"
  | "other";

export type Option<T extends string | number> = {
  value: T;
  label: string;
};

export const EMPLOYEE_CATEGORY_OPTIONS: Array<Option<EmployeeCategory>> = [
  { value: "permanent_employee", label: "Permanent Employee" },
  { value: "contract_employee", label: "Contract Employee" },
  { value: "consultant", label: "Consultant" },
  { value: "intern", label: "Intern" },
  { value: "trainee", label: "Trainee" },
  { value: "worker", label: "Worker" },
  { value: "other", label: "Other" },
];

export const SALARY_FREQUENCY_OPTIONS: Array<Option<SalaryFrequency>> = [
  { value: "monthly", label: "Monthly" },
  { value: "daily", label: "Daily" },
  { value: "hourly", label: "Hourly" },
];

export const SALARY_INPUT_BASIS_OPTIONS: Array<Option<SalaryInputBasis>> = [
  { value: "fixed_monthly_salary", label: "Fixed Monthly Salary" },
  { value: "ctc_based", label: "CTC Based" },
  { value: "gross_salary_based", label: "Gross Salary Based" },
  { value: "net_salary_based", label: "Net Salary Based" },
  { value: "manual_component_entry", label: "Manual Component Entry" },
];

export const PAYABLE_DAYS_BASIS_OPTIONS: Array<Option<PayableDaysBasis>> = [
  { value: "calendar_days", label: "Calendar Days" },
  { value: "working_days", label: "Working Days" },
  { value: "fixed_30_days", label: "Fixed 30 Days" },
  { value: "attendance_pay_days", label: "Attendance Pay Days" },
];

export const ROUND_OFF_RULE_OPTIONS: Array<Option<RoundOffRule>> = [
  { value: "no_round_off", label: "No Round Off" },
  { value: "nearest_rupee", label: "Round to Nearest Rupee" },
  { value: "round_up", label: "Round Up" },
  { value: "round_down", label: "Round Down" },
];

export const DECIMAL_PRECISION_OPTIONS: Array<Option<0 | 2>> = [
  { value: 0, label: "0" },
  { value: 2, label: "2" },
];

export const PAYSLIP_GROUPING_OPTIONS: Array<Option<PayslipComponentGrouping>> = [
  { value: "earnings_deductions", label: "Earnings and Deductions" },
  { value: "earnings_deductions_employer_contributions", label: "Earnings, Deductions and Employer Contributions" },
  { value: "custom_grouping", label: "Custom Grouping" },
];

export const EARNING_METHOD_OPTIONS: Array<Option<SalaryCalculationMethod>> = [
  { value: "fixed_amount", label: "Fixed Amount" },
  { value: "percentage_of_fixed_monthly_salary", label: "Percentage of Fixed Monthly Salary" },
  { value: "percentage_of_ctc", label: "Percentage of CTC" },
  { value: "percentage_of_gross", label: "Percentage of Gross Salary" },
  { value: "percentage_of_basic", label: "Percentage of Basic" },
  { value: "manual_entry", label: "Manual Input" },
  { value: "attendance_based", label: "Attendance Based" },
  { value: "overtime_based", label: "Overtime Based" },
];

export const DEDUCTION_METHOD_OPTIONS: Array<Option<SalaryCalculationMethod>> = [
  { value: "fixed_amount", label: "Fixed Amount" },
  { value: "percentage_of_fixed_monthly_salary", label: "Percentage of Fixed Monthly Salary" },
  { value: "percentage_of_gross", label: "Percentage of Gross Salary" },
  { value: "percentage_of_basic", label: "Percentage of Basic" },
  { value: "statutory_rule", label: "Statutory Rule" },
  { value: "manual_entry", label: "Manual Input" },
];

export const EMPLOYER_CONTRIBUTION_METHOD_OPTIONS: Array<Option<SalaryCalculationMethod>> = [
  { value: "fixed_amount", label: "Fixed Amount" },
  { value: "percentage_of_fixed_monthly_salary", label: "Percentage of Fixed Monthly Salary" },
  { value: "percentage_of_basic", label: "Percentage of Basic" },
  { value: "percentage_of_ctc", label: "Percentage of CTC" },
  { value: "percentage_of_gross", label: "Percentage of Gross Salary" },
  { value: "statutory_rule", label: "Statutory Rule" },
  { value: "manual_entry", label: "Manual Input" },
];

export const DEDUCTION_STATUTORY_MAPPING_OPTIONS: Array<Option<StatutoryMapping>> = [
  { value: "pf_employee", label: "PF Employee" },
  { value: "esi_employee", label: "ESI Employee" },
  { value: "professional_tax", label: "Professional Tax" },
  { value: "tds", label: "TDS" },
  { value: "lwf_employee", label: "LWF Employee" },
  { value: "other", label: "Other" },
];

export const EMPLOYER_STATUTORY_MAPPING_OPTIONS: Array<Option<StatutoryMapping>> = [
  { value: "pf_employer", label: "PF Employer" },
  { value: "esi_employer", label: "ESI Employer" },
  { value: "gratuity", label: "Gratuity" },
  { value: "lwf_employer", label: "LWF Employer" },
  { value: "other", label: "Other" },
];

export type SalaryComponentRecord = {
  id: number;
  salary_structure_id: number;
  entity_id: number;
  component_name: string | null;
  component_code: string | null;
  component_type: SalaryComponentType | null;
  calculation_method: SalaryCalculationMethod | null;
  calculation_value: number | null;
  statutory_mapping: StatutoryMapping | null;
  taxable: boolean;
  included_in_gross: boolean;
  included_in_ctc: boolean;
  affect_pf_wages: boolean;
  affect_esi_wages: boolean;
  deduct_from_net_pay: boolean;
  show_in_payslip: boolean;
  display_order: number | null;
  is_active: boolean;
  created_at?: string | null;
  updated_at?: string | null;
};

export type SalaryStatutoryRules = {
  pf_applicable: boolean;
  existing_pf_member: boolean;
  pf_wage_limit: number | null;
  pf_deduct_on: "actual_basic_da" | "wage_ceiling";
  pf_employee_rate: number | null;
  pf_employer_rate: number | null;
  esi_applicable: boolean;
  esi_wage_limit: number | null;
  esi_disabled_wage_limit: number | null;
  esi_employee_rate: number | null;
  esi_employer_rate: number | null;
  esi_continue_until_period_end: boolean;
  pt_applicable: boolean;
  pt_work_state: string | null;
  pt_salary_slab: string | null;
  pt_deduction_amount: number | null;
  tds_applicable: boolean;
  tds_pan_available: boolean;
  tds_tax_regime: "old" | "new";
  tds_annual_salary_estimate: number | null;
  tds_previous_employer_income: number | null;
  tds_previous_tax_paid: number | null;
  tds_monthly_override: number | null;
};

export type SalaryStatutoryRulesFormValues = {
  pf_applicable: boolean;
  existing_pf_member: boolean;
  pf_wage_limit: string;
  pf_deduct_on: "actual_basic_da" | "wage_ceiling";
  pf_employee_rate: string;
  pf_employer_rate: string;
  esi_applicable: boolean;
  esi_wage_limit: string;
  esi_disabled_wage_limit: string;
  esi_employee_rate: string;
  esi_employer_rate: string;
  esi_continue_until_period_end: boolean;
  pt_applicable: boolean;
  pt_work_state: string;
  pt_salary_slab: string;
  pt_deduction_amount: string;
  tds_applicable: boolean;
  tds_pan_available: boolean;
  tds_tax_regime: "old" | "new";
  tds_annual_salary_estimate: string;
  tds_previous_employer_income: string;
  tds_previous_tax_paid: string;
  tds_monthly_override: string;
};

export type SalaryStructureRecord = {
  id: number;
  entity_id: number;
  structure_name: string | null;
  structure_code: string | null;
  description: string | null;
  employee_category: EmployeeCategory | null;
  salary_frequency: SalaryFrequency | null;
  salary_input_basis: SalaryInputBasis | null;
  fixed_monthly_salary: number | null;
  annual_ctc_reference: number | null;
  payable_days_basis: PayableDaysBasis | null;
  default_monthly_days: number | null;
  round_off_rule: RoundOffRule | null;
  decimal_precision: number | null;
  effective_from_month: string | null;
  effective_to_month: string | null;
  is_default: boolean;
  is_active: boolean;
  show_ctc_in_payslip: boolean;
  show_employer_contributions_in_payslip: boolean;
  show_ytd_values_in_payslip: boolean;
  show_leave_balance_in_payslip: boolean;
  show_attendance_days_in_payslip: boolean;
  payslip_component_grouping: PayslipComponentGrouping | null;
  setup_status: SetupStatus;
  created_at?: string | null;
  updated_at?: string | null;
  created_by?: number | null;
  updated_by?: number | null;
  deleted_at?: string | null;
  components?: SalaryComponentRecord[];
  statutory_rules?: SalaryStatutoryRules;
};

export type SalaryComponentFormValues = {
  component_name: string;
  component_code: string;
  component_type: SalaryComponentType;
  calculation_method: SalaryCalculationMethod | "";
  calculation_value: string;
  statutory_mapping: StatutoryMapping | "";
  taxable: boolean;
  included_in_gross: boolean;
  included_in_ctc: boolean;
  affect_pf_wages: boolean;
  affect_esi_wages: boolean;
  deduct_from_net_pay: boolean;
  show_in_payslip: boolean;
  display_order: string;
  is_active: boolean;
};

export type SalaryStructureFormValues = {
  entity_name: string;
  structure_name: string;
  structure_code: string;
  description: string;
  employee_category: EmployeeCategory | "";
  salary_frequency: SalaryFrequency | "";
  salary_input_basis: SalaryInputBasis | "";
  fixed_monthly_salary: string;
  annual_ctc_reference: string;
  payable_days_basis: PayableDaysBasis | "";
  default_monthly_days: string;
  round_off_rule: RoundOffRule | "";
  decimal_precision: "" | "0" | "2";
  effective_from_month: string;
  effective_to_month: string;
  is_default: boolean;
  is_active: boolean;
  show_ctc_in_payslip: boolean;
  show_employer_contributions_in_payslip: boolean;
  show_ytd_values_in_payslip: boolean;
  show_leave_balance_in_payslip: boolean;
  show_attendance_days_in_payslip: boolean;
  payslip_component_grouping: PayslipComponentGrouping | "";
  setup_status: SetupStatus;
  components: SalaryComponentFormValues[];
  statutory_rules: SalaryStatutoryRulesFormValues;
};

export type SalaryComponentPayload = {
  component_name?: string | null;
  component_code?: string | null;
  component_type?: SalaryComponentType | null;
  calculation_method?: SalaryCalculationMethod | null;
  calculation_value?: number | null;
  statutory_mapping?: StatutoryMapping | null;
  taxable: boolean;
  included_in_gross: boolean;
  included_in_ctc: boolean;
  affect_pf_wages: boolean;
  affect_esi_wages: boolean;
  deduct_from_net_pay: boolean;
  show_in_payslip: boolean;
  display_order?: number | null;
  is_active: boolean;
};

export type SalaryStructurePayload = {
  entity_id: number;
  save_mode: SaveMode;
  structure_name?: string | null;
  structure_code?: string | null;
  description?: string | null;
  employee_category?: EmployeeCategory | null;
  salary_frequency?: SalaryFrequency | null;
  salary_input_basis?: SalaryInputBasis | null;
  fixed_monthly_salary?: number | null;
  annual_ctc_reference?: number | null;
  payable_days_basis?: PayableDaysBasis | null;
  default_monthly_days?: number | null;
  round_off_rule?: RoundOffRule | null;
  decimal_precision?: number | null;
  effective_from_month?: string | null;
  effective_to_month?: string | null;
  is_default: boolean;
  is_active: boolean;
  show_ctc_in_payslip: boolean;
  show_employer_contributions_in_payslip: boolean;
  show_ytd_values_in_payslip: boolean;
  show_leave_balance_in_payslip: boolean;
  show_attendance_days_in_payslip: boolean;
  payslip_component_grouping?: PayslipComponentGrouping | null;
  components: SalaryComponentPayload[];
  statutory_rules: Partial<SalaryStatutoryRules>;
};

export type SalaryStructureEnvelope = {
  success: boolean;
  data: SalaryStructureRecord | null;
  message?: string | null;
};

export type SalaryStructureListEnvelope = {
  success: boolean;
  data: SalaryStructureRecord[];
  message?: string | null;
};

export type SalaryStructureExportEnvelope = {
  success: boolean;
  data: {
    scope: "list" | "details" | "components";
    columns: string[];
    rows: Record<string, unknown>[];
  };
};

export type SalaryStructureImportEnvelope = {
  success: boolean;
  data: {
    total_rows: number;
    valid_rows: number;
    error_rows: number;
    row_errors: Array<{ row_number?: number | null; structure_code?: string | null; errors: string[] }>;
    imported: SalaryStructureRecord[];
    import_log?: Record<string, unknown> | null;
  };
  message?: string | null;
};

export type SalaryPreviewResult = {
  fixed_monthly_salary: number;
  earnings_total: number;
  gross_salary: number;
  employee_deductions: number;
  employer_contributions: number;
  annual_ctc_reference: number;
  net_pay_estimate: number;
};

export type EmployeeSalaryAssignmentRecord = {
  id: number;
  entity_id: number;
  employee_id: number;
  employee_code: string | null;
  employee_name: string | null;
  department_id: number | null;
  department_name: string | null;
  designation_id: number | null;
  designation_name: string | null;
  salary_structure_id: number | null;
  salary_structure_name: string | null;
  fixed_monthly_salary: number;
  annual_ctc: number;
  pf_applicable: boolean;
  existing_pf_member: boolean;
  pf_deduct_on: "actual_salary" | "wage_ceiling";
  esi_applicable: boolean;
  disabled_employee: boolean;
  pt_applicable: boolean;
  work_state: string | null;
  tds_applicable: boolean;
  tax_regime: "old" | "new";
  pan_available: boolean;
  ot_applicable: boolean;
  payroll_start_month: string | null;
  effective_from: string | null;
  effective_to: string | null;
  status: "active" | "inactive";
  created_by?: number | null;
  updated_by?: number | null;
  created_at?: string | null;
  updated_at?: string | null;
};

export type EmployeeSalaryAssignmentPayload = {
  entity_id: number;
  employee_id?: number | null;
  employee_code?: string | null;
  salary_structure_id?: number | null;
  fixed_monthly_salary?: number | null;
  annual_ctc?: number | null;
  pf_applicable: boolean;
  existing_pf_member: boolean;
  pf_deduct_on: "actual_salary" | "wage_ceiling";
  esi_applicable: boolean;
  disabled_employee: boolean;
  pt_applicable: boolean;
  work_state?: string | null;
  tds_applicable: boolean;
  tax_regime: "old" | "new";
  pan_available: boolean;
  ot_applicable: boolean;
  payroll_start_month?: string | null;
  effective_from?: string | null;
  effective_to?: string | null;
  status: "active" | "inactive";
};

export type EmployeeSalaryAssignmentOptionEmployee = {
  id: number;
  employee_id: number;
  employee_code: string;
  employee_name: string;
  department_id: number | null;
  department_name: string | null;
  designation_id: number | null;
  designation_name: string | null;
  employee_category?: string | null;
};

export type EmployeeSalaryAssignmentOptions = {
  employees: EmployeeSalaryAssignmentOptionEmployee[];
  salary_structures: Array<{
    id: number;
    structure_name: string | null;
    structure_code: string | null;
  }>;
};

export type EmployeeSalaryAssignmentEnvelope = {
  success: boolean;
  data: EmployeeSalaryAssignmentRecord | null;
  message?: string | null;
};

export type EmployeeSalaryAssignmentListEnvelope = {
  success: boolean;
  data: EmployeeSalaryAssignmentRecord[];
  message?: string | null;
};

export type EmployeeSalaryAssignmentImportEnvelope = {
  success: boolean;
  data: {
    total_rows: number;
    valid_rows: number;
    error_rows: number;
    row_errors: Array<{ row_number?: number | null; employee_code?: string | null; errors: string[] }>;
    imported: EmployeeSalaryAssignmentRecord[];
  };
  message?: string | null;
};

export type EmployeeSalaryAssignmentExportEnvelope = {
  success: boolean;
  data: {
    columns: string[];
    rows: Record<string, unknown>[];
  };
};

export function createDefaultStatutoryRules(): SalaryStatutoryRulesFormValues {
  return {
    pf_applicable: false,
    existing_pf_member: false,
    pf_wage_limit: "15000",
    pf_deduct_on: "wage_ceiling",
    pf_employee_rate: "12",
    pf_employer_rate: "12",
    esi_applicable: false,
    esi_wage_limit: "21000",
    esi_disabled_wage_limit: "25000",
    esi_employee_rate: "0.75",
    esi_employer_rate: "3.25",
    esi_continue_until_period_end: true,
    pt_applicable: false,
    pt_work_state: "Karnataka",
    pt_salary_slab: "Monthly salary >= 25000",
    pt_deduction_amount: "200",
    tds_applicable: false,
    tds_pan_available: true,
    tds_tax_regime: "new",
    tds_annual_salary_estimate: "",
    tds_previous_employer_income: "0",
    tds_previous_tax_paid: "0",
    tds_monthly_override: "",
  };
}

export function createSalaryComponent(
  componentType: SalaryComponentType,
  displayOrder: number,
  overrides: Partial<SalaryComponentFormValues> = {},
): SalaryComponentFormValues {
  return {
    component_name: "",
    component_code: "",
    component_type: componentType,
    calculation_method: "",
    calculation_value: "",
    statutory_mapping: "",
    taxable: componentType === "earning",
    included_in_gross: componentType === "earning",
    included_in_ctc: componentType !== "deduction",
    affect_pf_wages: false,
    affect_esi_wages: false,
    deduct_from_net_pay: componentType === "deduction",
    show_in_payslip: componentType !== "employer_contribution",
    display_order: String(displayOrder),
    is_active: true,
    ...overrides,
  };
}

export function createEmptySalaryStructureForm(entityName = ""): SalaryStructureFormValues {
  return {
    entity_name: entityName,
    structure_name: "",
    structure_code: "",
    description: "",
    employee_category: "",
    salary_frequency: "monthly",
    salary_input_basis: "fixed_monthly_salary",
    fixed_monthly_salary: "",
    annual_ctc_reference: "",
    payable_days_basis: "calendar_days",
    default_monthly_days: "30",
    round_off_rule: "nearest_rupee",
    decimal_precision: "0",
    effective_from_month: "",
    effective_to_month: "",
    is_default: false,
    is_active: true,
    show_ctc_in_payslip: false,
    show_employer_contributions_in_payslip: false,
    show_ytd_values_in_payslip: true,
    show_leave_balance_in_payslip: true,
    show_attendance_days_in_payslip: true,
    payslip_component_grouping: "earnings_deductions",
    setup_status: "draft",
    components: [],
    statutory_rules: createDefaultStatutoryRules(),
  };
}

export function createDefaultMonthlyTemplateComponents(): SalaryComponentFormValues[] {
  return [
    createSalaryComponent("earning", 1, {
      component_name: "Basic + DA",
      component_code: "BASIC_DA",
      calculation_method: "percentage_of_fixed_monthly_salary",
      calculation_value: "40",
      affect_pf_wages: true,
      affect_esi_wages: true,
    }),
    createSalaryComponent("earning", 2, {
      component_name: "HRA",
      component_code: "HRA",
      calculation_method: "percentage_of_basic",
      calculation_value: "40",
    }),
    createSalaryComponent("earning", 3, {
      component_name: "Conveyance Allowance",
      component_code: "CONVEYANCE",
      calculation_method: "fixed_amount",
      calculation_value: "0",
    }),
    createSalaryComponent("earning", 4, {
      component_name: "Special Allowance",
      component_code: "SPECIAL_ALLOWANCE",
      calculation_method: "manual_entry",
    }),
    createSalaryComponent("earning", 5, {
      component_name: "Bonus / Incentive",
      component_code: "BONUS_INCENTIVE",
      calculation_method: "manual_entry",
    }),
    createSalaryComponent("earning", 6, {
      component_name: "Overtime",
      component_code: "OVERTIME",
      calculation_method: "overtime_based",
    }),
    createSalaryComponent("deduction", 101, {
      component_name: "PF Employee",
      component_code: "PF_EMPLOYEE",
      calculation_method: "statutory_rule",
      statutory_mapping: "pf_employee",
    }),
    createSalaryComponent("deduction", 102, {
      component_name: "ESI Employee",
      component_code: "ESI_EMPLOYEE",
      calculation_method: "statutory_rule",
      statutory_mapping: "esi_employee",
    }),
    createSalaryComponent("deduction", 103, {
      component_name: "Professional Tax",
      component_code: "PT",
      calculation_method: "statutory_rule",
      statutory_mapping: "professional_tax",
    }),
    createSalaryComponent("deduction", 104, {
      component_name: "TDS",
      component_code: "TDS",
      calculation_method: "statutory_rule",
      statutory_mapping: "tds",
    }),
    createSalaryComponent("deduction", 105, {
      component_name: "Advance Deduction",
      component_code: "ADVANCE_DEDUCTION",
      calculation_method: "manual_entry",
    }),
    createSalaryComponent("deduction", 106, {
      component_name: "Loan Recovery",
      component_code: "LOAN_RECOVERY",
      calculation_method: "manual_entry",
    }),
    createSalaryComponent("deduction", 107, {
      component_name: "Other Deduction",
      component_code: "OTHER_DEDUCTION",
      calculation_method: "manual_entry",
    }),
    createSalaryComponent("employer_contribution", 201, {
      component_name: "PF Employer",
      component_code: "PF_EMPLOYER",
      calculation_method: "statutory_rule",
      statutory_mapping: "pf_employer",
      show_in_payslip: false,
    }),
    createSalaryComponent("employer_contribution", 202, {
      component_name: "ESI Employer",
      component_code: "ESI_EMPLOYER",
      calculation_method: "statutory_rule",
      statutory_mapping: "esi_employer",
      show_in_payslip: false,
    }),
    createSalaryComponent("employer_contribution", 203, {
      component_name: "Gratuity",
      component_code: "GRATUITY",
      calculation_method: "statutory_rule",
      statutory_mapping: "gratuity",
      show_in_payslip: false,
    }),
    createSalaryComponent("employer_contribution", 204, {
      component_name: "Insurance",
      component_code: "INSURANCE",
      calculation_method: "manual_entry",
      show_in_payslip: false,
    }),
  ];
}

export function computeSalaryStructureSetupStatus(values: SalaryStructureFormValues): SetupStatus {
  const requiredBase = [
    values.structure_name,
    values.structure_code,
    values.employee_category,
    values.salary_frequency,
    values.salary_input_basis,
    values.payable_days_basis,
    values.round_off_rule,
    values.decimal_precision,
    values.effective_from_month,
  ].every((value) => String(value || "").trim().length > 0);

  const activeComponents = values.components.filter((component) => component.is_active);
  const hasEarning = activeComponents.some((component) => component.component_type === "earning");
  const componentsReady = activeComponents.length > 0 && activeComponents.every((component) => (
    component.component_name.trim() &&
    component.component_code.trim() &&
    component.component_type &&
    component.calculation_method &&
    component.display_order.trim() &&
    (component.calculation_method !== "statutory_rule" || component.statutory_mapping)
  ));

  return requiredBase && hasEarning && componentsReady ? "completed" : "draft";
}
