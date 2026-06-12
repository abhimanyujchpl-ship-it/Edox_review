import {
  DECIMAL_PRECISION_OPTIONS,
  EMPLOYEE_CATEGORY_OPTIONS,
  PAYABLE_DAYS_BASIS_OPTIONS,
  PAYSLIP_GROUPING_OPTIONS,
  ROUND_OFF_RULE_OPTIONS,
  SALARY_FREQUENCY_OPTIONS,
  SALARY_INPUT_BASIS_OPTIONS,
  type EmployeeCategory,
  type PayableDaysBasis,
  type PayslipComponentGrouping,
  type RoundOffRule,
  type SalaryFrequency,
  type SalaryInputBasis,
  type SalaryStatutoryRulesFormValues,
  type SalaryStructureFormValues,
} from "../../../types/salaryStructure";
import { PayrollSelect, toPayrollSelectOptions } from "../../PayrollSelect";
import SalaryComponentBuilder from "./SalaryComponentBuilder";

type SalaryStructureFormProps = {
  values: SalaryStructureFormValues;
  fieldErrors: Record<string, string>;
  readOnly?: boolean;
  saving?: boolean;
  onChange: (values: SalaryStructureFormValues) => void;
  onSave: (mode: "draft" | "completed") => void;
  onReset: () => void;
  onBack: () => void;
  onUseDefaultTemplate: () => void;
  onExportDetails?: () => void;
};

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-[11px] text-red-600">{message}</p>;
}

function Toggle({
  label,
  description,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-primary-500/40"
      />
      <span>
        <span className="block text-xs font-medium text-slate-800">{label}</span>
        {description && <span className="mt-0.5 block text-[11px] text-slate-500">{description}</span>}
      </span>
    </label>
  );
}

export default function SalaryStructureForm({
  values,
  fieldErrors,
  readOnly = false,
  saving = false,
  onChange,
  onSave,
  onReset,
  onBack,
  onUseDefaultTemplate,
  onExportDetails,
}: SalaryStructureFormProps) {
  const update = <K extends keyof SalaryStructureFormValues>(field: K, value: SalaryStructureFormValues[K]) => {
    onChange({ ...values, [field]: value });
  };
  const updateStatutory = <K extends keyof SalaryStatutoryRulesFormValues>(field: K, value: SalaryStatutoryRulesFormValues[K]) => {
    onChange({ ...values, statutory_rules: { ...values.statutory_rules, [field]: value } });
  };

  const inputClass =
    "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";
  const textareaClass =
    "mt-1 min-h-[64px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";

  return (
    <div className="grid gap-4">
      <div className="space-y-4">
        <section className="payroll-sticky-form-shell rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="payroll-form-toolbar flex flex-col gap-3 border-b border-slate-100 pb-4 lg:flex-row lg:items-start lg:justify-between">
            <div>
              <p className="text-sm font-semibold text-slate-900">Basic Structure Details</p>
              <p className="mt-1 text-xs text-slate-500">Define the master salary template identity and effective period.</p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!readOnly && (
                <button
                  type="button"
                  onClick={onUseDefaultTemplate}
                  className="h-8 rounded-lg border border-slate-200 bg-white px-3 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Use Default Monthly Template
                </button>
              )}
              <button
                type="button"
                onClick={onBack}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to List
              </button>
              <button
                type="button"
                onClick={onReset}
                disabled={saving}
                className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Reset
              </button>
              {onExportDetails ? (
                <button
                  type="button"
                  onClick={onExportDetails}
                  disabled={saving}
                  className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Export Details
                </button>
              ) : null}
              {!readOnly && (
                <>
                  <button
                    type="button"
                    onClick={() => onSave("draft")}
                    disabled={saving}
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    Save Draft
                  </button>
                  <button
                    type="button"
                    onClick={() => onSave("completed")}
                    disabled={saving}
                    className="h-9 rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    Save & Mark Completed
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="payroll-sticky-form-fields mt-4 space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <label>
                <span className="text-[11px] font-medium text-slate-600">Entity Name</span>
                <input value={values.entity_name} readOnly className={`${inputClass} bg-slate-100`} />
              </label>
              <label>
                <span className="text-[11px] font-medium text-slate-600">Structure Name</span>
                <input
                  value={values.structure_name}
                  disabled={readOnly}
                  onChange={(event) => update("structure_name", event.target.value)}
                  className={inputClass}
                />
                <FieldError message={fieldErrors.structure_name} />
              </label>
              <label>
                <span className="text-[11px] font-medium text-slate-600">Structure Code</span>
                <input
                  value={values.structure_code}
                  disabled={readOnly}
                  onChange={(event) => update("structure_code", event.target.value.toUpperCase())}
                  className={inputClass}
                />
                <FieldError message={fieldErrors.structure_code} />
              </label>
              <label>
                <span className="text-[11px] font-medium text-slate-600">Employee Category</span>
                <PayrollSelect
                  value={values.employee_category}
                  disabled={readOnly}
                  onChange={(nextValue) => update("employee_category", nextValue as EmployeeCategory | "")}
                  options={toPayrollSelectOptions(EMPLOYEE_CATEGORY_OPTIONS)}
                  placeholder="Select category"
                />
                <FieldError message={fieldErrors.employee_category} />
              </label>
              <label>
                <span className="text-[11px] font-medium text-slate-600">Salary Frequency</span>
                <PayrollSelect
                  value={values.salary_frequency}
                  disabled={readOnly}
                  onChange={(nextValue) => update("salary_frequency", nextValue as SalaryFrequency | "")}
                  options={toPayrollSelectOptions(SALARY_FREQUENCY_OPTIONS)}
                  placeholder="Select frequency"
                />
                <FieldError message={fieldErrors.salary_frequency} />
              </label>
              <label>
                <span className="text-[11px] font-medium text-slate-600">Effective From Month</span>
                <input
                  type="month"
                  value={values.effective_from_month}
                  disabled={readOnly}
                  onChange={(event) => update("effective_from_month", event.target.value)}
                  className={inputClass}
                />
                <FieldError message={fieldErrors.effective_from_month} />
              </label>
              <label>
                <span className="text-[11px] font-medium text-slate-600">Effective To Month</span>
                <input
                  type="month"
                  value={values.effective_to_month}
                  disabled={readOnly}
                  onChange={(event) => update("effective_to_month", event.target.value)}
                  className={inputClass}
                />
                <FieldError message={fieldErrors.effective_to_month} />
              </label>
              <label className="sm:col-span-2 xl:col-span-2">
                <span className="text-[11px] font-medium text-slate-600">Description</span>
                <textarea
                  value={values.description}
                  disabled={readOnly}
                  onChange={(event) => update("description", event.target.value)}
                  className={textareaClass}
                />
              </label>
            </div>

            <div className="grid gap-2 md:grid-cols-2">
              <Toggle label="Default Structure" checked={values.is_default} disabled={readOnly} onChange={(checked) => update("is_default", checked)} />
              <Toggle label="Active" checked={values.is_active} disabled={readOnly} onChange={(checked) => update("is_active", checked)} />
            </div>

            <div className="space-y-4 rounded-2xl border border-slate-200/70 bg-slate-50/40 p-3">
        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <p className="text-sm font-semibold text-slate-900">Salary Basis</p>
            <p className="mt-1 text-xs text-slate-500">Monthly salary is the primary basis. Annual CTC is saved only as a reference.</p>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <label>
              <span className="text-[11px] font-medium text-slate-600">Salary Input Basis</span>
              <PayrollSelect
                value={values.salary_input_basis}
                disabled={readOnly}
                onChange={(nextValue) => update("salary_input_basis", nextValue as SalaryInputBasis | "")}
                options={toPayrollSelectOptions(SALARY_INPUT_BASIS_OPTIONS)}
                placeholder="Select basis"
              />
              <FieldError message={fieldErrors.salary_input_basis} />
            </label>
            <label>
              <span className="text-[11px] font-medium text-slate-600">Fixed Monthly Salary</span>
              <input
                type="number"
                value={values.fixed_monthly_salary}
                disabled={readOnly}
                onChange={(event) => update("fixed_monthly_salary", event.target.value)}
                className={inputClass}
              />
              <FieldError message={fieldErrors.fixed_monthly_salary} />
            </label>
            <label>
              <span className="text-[11px] font-medium text-slate-600">Annual CTC Reference</span>
              <input
                type="number"
                value={values.annual_ctc_reference}
                disabled={readOnly}
                onChange={(event) => update("annual_ctc_reference", event.target.value)}
                className={inputClass}
              />
              <FieldError message={fieldErrors.annual_ctc_reference} />
            </label>
            <label>
              <span className="text-[11px] font-medium text-slate-600">Payable Days Basis</span>
              <PayrollSelect
                value={values.payable_days_basis}
                disabled={readOnly}
                onChange={(nextValue) => update("payable_days_basis", nextValue as PayableDaysBasis | "")}
                options={toPayrollSelectOptions(PAYABLE_DAYS_BASIS_OPTIONS)}
                placeholder="Select basis"
              />
              <FieldError message={fieldErrors.payable_days_basis} />
            </label>
            {values.payable_days_basis === "fixed_30_days" && (
              <label>
                <span className="text-[11px] font-medium text-slate-600">Default Monthly Days</span>
                <input
                  type="number"
                  value={values.default_monthly_days}
                  disabled={readOnly}
                  onChange={(event) => update("default_monthly_days", event.target.value)}
                  className={inputClass}
                />
                <FieldError message={fieldErrors.default_monthly_days} />
              </label>
            )}
            <label>
              <span className="text-[11px] font-medium text-slate-600">Round Off Rule</span>
              <PayrollSelect
                value={values.round_off_rule}
                disabled={readOnly}
                onChange={(nextValue) => update("round_off_rule", nextValue as RoundOffRule | "")}
                options={toPayrollSelectOptions(ROUND_OFF_RULE_OPTIONS)}
                placeholder="Select rule"
              />
              <FieldError message={fieldErrors.round_off_rule} />
            </label>
            <label>
              <span className="text-[11px] font-medium text-slate-600">Decimal Precision</span>
              <PayrollSelect
                value={values.decimal_precision}
                disabled={readOnly}
                onChange={(nextValue) => update("decimal_precision", nextValue as "" | "0" | "2")}
                options={toPayrollSelectOptions(DECIMAL_PRECISION_OPTIONS)}
                placeholder="Select precision"
              />
              <FieldError message={fieldErrors.decimal_precision} />
            </label>
          </div>
        </section>

        <SalaryComponentBuilder
          title="Earnings Components"
          description="Configure earnings such as Basic, HRA, allowances, incentives, and bonus."
          componentType="earning"
          components={values.components}
          errors={fieldErrors}
          readOnly={readOnly}
          onChange={(components) => update("components", components)}
          quickAddItems={[
            { label: "Add Basic +DA", component: { component_name: "Basic + DA", component_code: "BASIC_DA", calculation_method: "percentage_of_fixed_monthly_salary", calculation_value: "40", affect_pf_wages: true, affect_esi_wages: true } },
            { label: "Add HRA", component: { component_name: "HRA", component_code: "HRA", calculation_method: "percentage_of_basic", calculation_value: "40" } },
            { label: "Add Conveyance", component: { component_name: "Conveyance Allowance", component_code: "CONVEYANCE", calculation_method: "fixed_amount", calculation_value: "0" } },
            { label: "Add Special Allowance", component: { component_name: "Special Allowance", component_code: "SPECIAL_ALLOWANCE", calculation_method: "manual_entry" } },
            { label: "Add Bonus", component: { component_name: "Bonus / Incentive", component_code: "BONUS_INCENTIVE", calculation_method: "manual_entry" } },
            { label: "Add Overtime", component: { component_name: "Overtime", component_code: "OVERTIME", calculation_method: "overtime_based" } },
          ]}
        />

        <SalaryComponentBuilder
          title="Deduction Components"
          description="Configure deduction heads only. Statutory rules are mapped but not calculated in this phase."
          componentType="deduction"
          components={values.components}
          errors={fieldErrors}
          readOnly={readOnly}
          onChange={(components) => update("components", components)}
          quickAddItems={[
            { label: "Add PF Employee", component: { component_name: "PF Employee", component_code: "PF_EMPLOYEE", calculation_method: "statutory_rule", statutory_mapping: "pf_employee" } },
            { label: "Add ESI Employee", component: { component_name: "ESI Employee", component_code: "ESI_EMPLOYEE", calculation_method: "statutory_rule", statutory_mapping: "esi_employee" } },
            { label: "Add Professional Tax", component: { component_name: "Professional Tax", component_code: "PT", calculation_method: "statutory_rule", statutory_mapping: "professional_tax" } },
            { label: "Add TDS", component: { component_name: "TDS", component_code: "TDS", calculation_method: "statutory_rule", statutory_mapping: "tds" } },
            { label: "Add Advance", component: { component_name: "Advance Deduction", component_code: "ADVANCE_DEDUCTION", calculation_method: "manual_entry" } },
            { label: "Add Loan Recovery", component: { component_name: "Loan Recovery", component_code: "LOAN_RECOVERY", calculation_method: "manual_entry" } },
            { label: "Add Other", component: { component_name: "Other Deduction", component_code: "OTHER_DEDUCTION", calculation_method: "manual_entry" } },
          ]}
        />

        <SalaryComponentBuilder
          title="Employer Contribution Components"
          description="Configure employer CTC heads that are not deducted from employee net salary."
          componentType="employer_contribution"
          components={values.components}
          errors={fieldErrors}
          readOnly={readOnly}
          onChange={(components) => update("components", components)}
          quickAddItems={[
            { label: "Add PF Employer", component: { component_name: "PF Employer", component_code: "PF_EMPLOYER", calculation_method: "statutory_rule", statutory_mapping: "pf_employer", show_in_payslip: false } },
            { label: "Add ESI Employer", component: { component_name: "ESI Employer", component_code: "ESI_EMPLOYER", calculation_method: "statutory_rule", statutory_mapping: "esi_employer", show_in_payslip: false } },
            { label: "Add Gratuity", component: { component_name: "Gratuity", component_code: "GRATUITY", calculation_method: "statutory_rule", statutory_mapping: "gratuity", show_in_payslip: false } },
            { label: "Add Insurance", component: { component_name: "Insurance", component_code: "INSURANCE", calculation_method: "manual_entry", show_in_payslip: false } },
          ]}
        />

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <p className="text-sm font-semibold text-slate-900">Statutory Rule Setup</p>
            <p className="mt-1 text-xs text-slate-500">Rules are saved for setup and preview only. Employee-wise applicability comes later.</p>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-xs font-semibold text-slate-900">PF Setup</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                <Toggle label="PF Applicable" checked={values.statutory_rules.pf_applicable} disabled={readOnly} onChange={(checked) => updateStatutory("pf_applicable", checked)} />
                <Toggle label="Existing PF Member" checked={values.statutory_rules.existing_pf_member} disabled={readOnly} onChange={(checked) => updateStatutory("existing_pf_member", checked)} />
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label>
                  <span className="text-[11px] font-medium text-slate-600">PF Wage Limit</span>
                  <input type="number" value={values.statutory_rules.pf_wage_limit} disabled={readOnly} onChange={(event) => updateStatutory("pf_wage_limit", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.pf_wage_limit"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Deduct On</span>
                  <PayrollSelect
                    value={values.statutory_rules.pf_deduct_on}
                    disabled={readOnly}
                    onChange={(nextValue) => updateStatutory("pf_deduct_on", nextValue as "actual_basic_da" | "wage_ceiling")}
                    options={[
                      { value: "wage_ceiling", label: "Wage Ceiling" },
                      { value: "actual_basic_da", label: "Actual Basic + DA" },
                    ]}
                    placeholder="Select basis"
                  />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Employee Rate %</span>
                  <input type="number" value={values.statutory_rules.pf_employee_rate} disabled={readOnly} onChange={(event) => updateStatutory("pf_employee_rate", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.pf_employee_rate"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Employer Rate %</span>
                  <input type="number" value={values.statutory_rules.pf_employer_rate} disabled={readOnly} onChange={(event) => updateStatutory("pf_employer_rate", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.pf_employer_rate"]} />
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-xs font-semibold text-slate-900">ESI Setup</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                <Toggle label="ESI Applicable" checked={values.statutory_rules.esi_applicable} disabled={readOnly} onChange={(checked) => updateStatutory("esi_applicable", checked)} />
                <Toggle label="Continue Until Period End" checked={values.statutory_rules.esi_continue_until_period_end} disabled={readOnly} onChange={(checked) => updateStatutory("esi_continue_until_period_end", checked)} />
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Wage Limit</span>
                  <input type="number" value={values.statutory_rules.esi_wage_limit} disabled={readOnly} onChange={(event) => updateStatutory("esi_wage_limit", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.esi_wage_limit"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Disabled Employee Wage Limit</span>
                  <input type="number" value={values.statutory_rules.esi_disabled_wage_limit} disabled={readOnly} onChange={(event) => updateStatutory("esi_disabled_wage_limit", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.esi_disabled_wage_limit"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Employee Rate %</span>
                  <input type="number" value={values.statutory_rules.esi_employee_rate} disabled={readOnly} onChange={(event) => updateStatutory("esi_employee_rate", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.esi_employee_rate"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Employer Rate %</span>
                  <input type="number" value={values.statutory_rules.esi_employer_rate} disabled={readOnly} onChange={(event) => updateStatutory("esi_employer_rate", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.esi_employer_rate"]} />
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-xs font-semibold text-slate-900">Professional Tax Setup</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                <Toggle label="PT Applicable" checked={values.statutory_rules.pt_applicable} disabled={readOnly} onChange={(checked) => updateStatutory("pt_applicable", checked)} />
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Work State</span>
                  <input value={values.statutory_rules.pt_work_state} disabled={readOnly} onChange={(event) => updateStatutory("pt_work_state", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Salary Slab</span>
                  <input value={values.statutory_rules.pt_salary_slab} disabled={readOnly} onChange={(event) => updateStatutory("pt_salary_slab", event.target.value)} className={inputClass} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Deduction Amount</span>
                  <input type="number" value={values.statutory_rules.pt_deduction_amount} disabled={readOnly} onChange={(event) => updateStatutory("pt_deduction_amount", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.pt_deduction_amount"]} />
                </label>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3">
              <p className="text-xs font-semibold text-slate-900">TDS Setup</p>
              <div className="mt-3 grid gap-2 md:grid-cols-2">
                <Toggle label="TDS Applicable" checked={values.statutory_rules.tds_applicable} disabled={readOnly} onChange={(checked) => updateStatutory("tds_applicable", checked)} />
                <Toggle label="PAN Available" checked={values.statutory_rules.tds_pan_available} disabled={readOnly} onChange={(checked) => updateStatutory("tds_pan_available", checked)} />
              </div>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Tax Regime</span>
                  <PayrollSelect
                    value={values.statutory_rules.tds_tax_regime}
                    disabled={readOnly}
                    onChange={(nextValue) => updateStatutory("tds_tax_regime", nextValue as "old" | "new")}
                    options={[
                      { value: "new", label: "New" },
                      { value: "old", label: "Old" },
                    ]}
                    placeholder="Select regime"
                  />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Annual Salary Estimate</span>
                  <input type="number" value={values.statutory_rules.tds_annual_salary_estimate} disabled={readOnly} onChange={(event) => updateStatutory("tds_annual_salary_estimate", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.tds_annual_salary_estimate"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Previous Employer Income</span>
                  <input type="number" value={values.statutory_rules.tds_previous_employer_income} disabled={readOnly} onChange={(event) => updateStatutory("tds_previous_employer_income", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.tds_previous_employer_income"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Previous Tax Paid</span>
                  <input type="number" value={values.statutory_rules.tds_previous_tax_paid} disabled={readOnly} onChange={(event) => updateStatutory("tds_previous_tax_paid", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.tds_previous_tax_paid"]} />
                </label>
                <label>
                  <span className="text-[11px] font-medium text-slate-600">Monthly TDS Override</span>
                  <input type="number" value={values.statutory_rules.tds_monthly_override} disabled={readOnly} onChange={(event) => updateStatutory("tds_monthly_override", event.target.value)} className={inputClass} />
                  <FieldError message={fieldErrors["statutory_rules.tds_monthly_override"]} />
                </label>
              </div>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <p className="text-sm font-semibold text-slate-900">Payslip Visibility</p>
            <p className="mt-1 text-xs text-slate-500">Only visibility configuration is saved. Payslip generation comes later.</p>
          </div>
          <div className="mt-4 grid gap-2 md:grid-cols-2">
            <Toggle label="Show CTC in Payslip" checked={values.show_ctc_in_payslip} disabled={readOnly} onChange={(checked) => update("show_ctc_in_payslip", checked)} />
            <Toggle label="Show Employer Contributions" checked={values.show_employer_contributions_in_payslip} disabled={readOnly} onChange={(checked) => update("show_employer_contributions_in_payslip", checked)} />
            <Toggle label="Show YTD Values" checked={values.show_ytd_values_in_payslip} disabled={readOnly} onChange={(checked) => update("show_ytd_values_in_payslip", checked)} />
            <Toggle label="Show Leave Balance" checked={values.show_leave_balance_in_payslip} disabled={readOnly} onChange={(checked) => update("show_leave_balance_in_payslip", checked)} />
            <Toggle label="Show Attendance Days" checked={values.show_attendance_days_in_payslip} disabled={readOnly} onChange={(checked) => update("show_attendance_days_in_payslip", checked)} />
          </div>
          <label className="mt-4 block">
            <span className="text-[11px] font-medium text-slate-600">Payslip Component Grouping</span>
            <PayrollSelect
              value={values.payslip_component_grouping}
              disabled={readOnly}
              onChange={(nextValue) => update("payslip_component_grouping", nextValue as PayslipComponentGrouping | "")}
              options={toPayrollSelectOptions(PAYSLIP_GROUPING_OPTIONS)}
              placeholder="Select grouping"
            />
          </label>
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p className="text-sm font-semibold text-slate-900">Setup Status</p>
              <p className="mt-1 text-xs text-slate-500">Complete the checklist before marking the structure completed.</p>
            </div>
          </div>
          <div className="mt-4 grid gap-2 text-xs text-slate-600 md:grid-cols-2">
            {[
              ["Structure Name added", values.structure_name],
              ["Structure Code added", values.structure_code],
              ["Employee Category selected", values.employee_category],
              ["Salary Frequency selected", values.salary_frequency],
              ["Salary Input Basis selected", values.salary_input_basis],
              ["At least one earning component added", values.components.some((component) => component.is_active && component.component_type === "earning")],
              ["Component codes are unique", !fieldErrors.components && !Object.keys(fieldErrors).some((key) => key.endsWith(".component_code"))],
              ["Effective From Month selected", values.effective_from_month],
            ].map(([label, ready]) => (
              <div key={String(label)} className="flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                <span className={`h-2 w-2 rounded-full ${ready ? "bg-slate-900" : "bg-slate-300"}`} />
                <span>{label}</span>
              </div>
            ))}
          </div>
        </section>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
