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
}: SalaryStructureFormProps) {
  const update = <K extends keyof SalaryStructureFormValues>(field: K, value: SalaryStructureFormValues[K]) => {
    onChange({ ...values, [field]: value });
  };

  const inputClass =
    "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";
  const textareaClass =
    "mt-1 min-h-[82px] w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100";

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
            <div className="grid gap-3 lg:grid-cols-2">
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
              <label className="lg:col-span-2">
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
            <p className="mt-1 text-xs text-slate-500">Only configuration rules are saved now. No gross, net, or CTC calculation is run here.</p>
          </div>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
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
            { label: "Add Basic", component: { component_name: "Basic", component_code: "BASIC", calculation_method: "percentage_of_ctc", calculation_value: "40" } },
            { label: "Add HRA", component: { component_name: "HRA", component_code: "HRA", calculation_method: "percentage_of_basic", calculation_value: "40" } },
            { label: "Add Conveyance", component: { component_name: "Conveyance Allowance", component_code: "CONVEYANCE", calculation_method: "fixed_amount", calculation_value: "0" } },
            { label: "Add Special Allowance", component: { component_name: "Special Allowance", component_code: "SPECIAL_ALLOWANCE", calculation_method: "manual_entry" } },
            { label: "Add Bonus", component: { component_name: "Bonus", component_code: "BONUS", calculation_method: "manual_entry" } },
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
            { label: "Add Loan Recovery", component: { component_name: "Loan Recovery", component_code: "LOAN_RECOVERY", calculation_method: "manual_entry" } },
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
