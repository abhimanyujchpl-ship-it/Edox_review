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
export type SalaryInputBasis = "ctc_based" | "gross_salary_based" | "net_salary_based" | "manual_component_entry";
export type PayableDaysBasis = "calendar_days" | "working_days" | "fixed_30_days" | "attendance_pay_days";
export type RoundOffRule = "no_round_off" | "nearest_rupee" | "round_up" | "round_down";
export type PayslipComponentGrouping = "earnings_deductions" | "earnings_deductions_employer_contributions" | "custom_grouping";
export type SalaryComponentType = "earning" | "deduction" | "employer_contribution";
export type SalaryCalculationMethod =
  | "fixed_amount"
  | "percentage_of_ctc"
  | "percentage_of_basic"
  | "percentage_of_gross"
  | "manual_entry"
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
  { value: "percentage_of_ctc", label: "Percentage of CTC" },
  { value: "percentage_of_basic", label: "Percentage of Basic" },
  { value: "percentage_of_gross", label: "Percentage of Gross" },
  { value: "manual_entry", label: "Manual Entry" },
  { value: "formula_based", label: "Formula Based" },
];

export const DEDUCTION_METHOD_OPTIONS: Array<Option<SalaryCalculationMethod>> = [
  { value: "fixed_amount", label: "Fixed Amount" },
  { value: "percentage_of_basic", label: "Percentage of Basic" },
  { value: "percentage_of_gross", label: "Percentage of Gross" },
  { value: "statutory_rule", label: "Statutory Rule" },
  { value: "manual_entry", label: "Manual Entry" },
  { value: "formula_based", label: "Formula Based" },
];

export const EMPLOYER_CONTRIBUTION_METHOD_OPTIONS: Array<Option<SalaryCalculationMethod>> = [
  { value: "fixed_amount", label: "Fixed Amount" },
  { value: "percentage_of_basic", label: "Percentage of Basic" },
  { value: "percentage_of_gross", label: "Percentage of Gross" },
  { value: "percentage_of_ctc", label: "Percentage of CTC" },
  { value: "statutory_rule", label: "Statutory Rule" },
  { value: "manual_entry", label: "Manual Entry" },
  { value: "formula_based", label: "Formula Based" },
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

export type SalaryStructureRecord = {
  id: number;
  entity_id: number;
  structure_name: string | null;
  structure_code: string | null;
  description: string | null;
  employee_category: EmployeeCategory | null;
  salary_frequency: SalaryFrequency | null;
  salary_input_basis: SalaryInputBasis | null;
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
    salary_input_basis: "ctc_based",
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
  };
}

export function createDefaultMonthlyTemplateComponents(): SalaryComponentFormValues[] {
  return [
    createSalaryComponent("earning", 1, {
      component_name: "Basic",
      component_code: "BASIC",
      calculation_method: "percentage_of_ctc",
      calculation_value: "40",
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
