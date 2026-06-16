import type { ChangeEvent } from "react";

import { PayrollSelect, toPayrollSelectOptions } from "../../PayrollSelect";
import {
  DEDUCTION_METHOD_OPTIONS,
  DEDUCTION_STATUTORY_MAPPING_OPTIONS,
  EARNING_METHOD_OPTIONS,
  EMPLOYER_CONTRIBUTION_METHOD_OPTIONS,
  EMPLOYER_STATUTORY_MAPPING_OPTIONS,
  type SalaryCalculationMethod,
  type SalaryComponentFormValues,
  type SalaryComponentType,
  type StatutoryMapping,
} from "../../../types/salaryStructure";

type SalaryComponentRowProps = {
  component: SalaryComponentFormValues;
  index: number;
  readOnly?: boolean;
  errors: Record<string, string>;
  onChange: (index: number, patch: Partial<SalaryComponentFormValues>) => void;
  onRemove: (index: number) => void;
  onDuplicate: (index: number) => void;
};

const TYPE_LABELS: Record<SalaryComponentType, string> = {
  earning: "Earning",
  deduction: "Deduction",
  employer_contribution: "Employer Contribution",
};

function methodOptions(type: SalaryComponentType) {
  if (type === "earning") return EARNING_METHOD_OPTIONS;
  if (type === "deduction") return DEDUCTION_METHOD_OPTIONS;
  return EMPLOYER_CONTRIBUTION_METHOD_OPTIONS;
}

function statutoryOptions(type: SalaryComponentType) {
  return type === "employer_contribution" ? EMPLOYER_STATUTORY_MAPPING_OPTIONS : DEDUCTION_STATUTORY_MAPPING_OPTIONS;
}

function Toggle({
  label,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-[11px] text-slate-600">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900 focus:ring-primary-500/40"
      />
      <span>{label}</span>
    </label>
  );
}

export default function SalaryComponentRow({
  component,
  index,
  readOnly = false,
  errors,
  onChange,
  onRemove,
  onDuplicate,
}: SalaryComponentRowProps) {
  const prefix = `components.${index}`;
  const errorFor = (field: keyof SalaryComponentFormValues) => errors[`${prefix}.${field}`];

  const updateText = (field: keyof SalaryComponentFormValues) => (event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const value = field === "component_code" ? event.target.value.toUpperCase() : event.target.value;
    onChange(index, { [field]: value } as Partial<SalaryComponentFormValues>);
  };

  const updateBool = (field: keyof SalaryComponentFormValues, checked: boolean) => {
    onChange(index, { [field]: checked } as Partial<SalaryComponentFormValues>);
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="rounded-full bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 ring-1 ring-slate-200">
          {TYPE_LABELS[component.component_type]}
        </span>
        <span className="text-[11px] text-slate-500">Order {component.display_order || index + 1}</span>
        <div className="ml-auto flex gap-1.5">
          {!readOnly && (
            <>
              <button
                type="button"
                onClick={() => onDuplicate(index)}
                className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => onRemove(index)}
                className="h-7 rounded-lg border border-slate-200 bg-white px-2 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
              >
                Remove
              </button>
            </>
          )}
        </div>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-4">
        <label className="block">
          <span className="text-[11px] font-medium text-slate-600">Component Name</span>
          <input
            value={component.component_name}
            disabled={readOnly}
            onChange={updateText("component_name")}
            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
          />
          {errorFor("component_name") && <p className="mt-1 text-[11px] text-red-600">{errorFor("component_name")}</p>}
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-slate-600">Component Code</span>
          <input
            value={component.component_code}
            disabled={readOnly}
            onChange={updateText("component_code")}
            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
          />
          {errorFor("component_code") && <p className="mt-1 text-[11px] text-red-600">{errorFor("component_code")}</p>}
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-slate-600">Calculation Method</span>
          <PayrollSelect
            value={component.calculation_method}
            disabled={readOnly}
            onChange={(nextValue) => onChange(index, { calculation_method: nextValue as SalaryCalculationMethod | "" })}
            options={toPayrollSelectOptions(methodOptions(component.component_type))}
            placeholder="Select method"
          />
          {errorFor("calculation_method") && <p className="mt-1 text-[11px] text-red-600">{errorFor("calculation_method")}</p>}
        </label>

        <label className="block">
          <span className="text-[11px] font-medium text-slate-600">Value</span>
          <input
            type="number"
            value={component.calculation_value}
            disabled={readOnly}
            onChange={updateText("calculation_value")}
            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
          />
          {errorFor("calculation_value") && <p className="mt-1 text-[11px] text-red-600">{errorFor("calculation_value")}</p>}
        </label>
      </div>

      <div className="mt-3 grid gap-3 lg:grid-cols-3">
        {component.calculation_method === "statutory_rule" && (
          <label className="block">
            <span className="text-[11px] font-medium text-slate-600">Statutory Mapping</span>
            <PayrollSelect
              value={component.statutory_mapping}
              disabled={readOnly}
              onChange={(nextValue) => onChange(index, { statutory_mapping: nextValue as StatutoryMapping | "" })}
              options={toPayrollSelectOptions(statutoryOptions(component.component_type))}
              placeholder="Select mapping"
            />
            {errorFor("statutory_mapping") && <p className="mt-1 text-[11px] text-red-600">{errorFor("statutory_mapping")}</p>}
          </label>
        )}

        <label className="block">
          <span className="text-[11px] font-medium text-slate-600">Display Order</span>
          <input
            type="number"
            value={component.display_order}
            disabled={readOnly}
            onChange={updateText("display_order")}
            className="mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40 disabled:bg-slate-100"
          />
          {errorFor("display_order") && <p className="mt-1 text-[11px] text-red-600">{errorFor("display_order")}</p>}
        </label>
      </div>

      <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-4">
        {component.component_type === "earning" && (
          <>
            <Toggle label="Taxable" checked={component.taxable} disabled={readOnly} onChange={(checked) => updateBool("taxable", checked)} />
            <Toggle label="Included in Gross" checked={component.included_in_gross} disabled={readOnly} onChange={(checked) => updateBool("included_in_gross", checked)} />
            <Toggle label="Affect PF Wages" checked={component.affect_pf_wages} disabled={readOnly} onChange={(checked) => updateBool("affect_pf_wages", checked)} />
            <Toggle label="Affect ESI Wages" checked={component.affect_esi_wages} disabled={readOnly} onChange={(checked) => updateBool("affect_esi_wages", checked)} />
          </>
        )}
        {component.component_type === "deduction" && (
          <Toggle label="Deduct From Net Pay" checked={component.deduct_from_net_pay} disabled={readOnly} onChange={(checked) => updateBool("deduct_from_net_pay", checked)} />
        )}
        <Toggle label="Included in CTC" checked={component.included_in_ctc} disabled={readOnly} onChange={(checked) => updateBool("included_in_ctc", checked)} />
        <Toggle label="Show in Payslip" checked={component.show_in_payslip} disabled={readOnly} onChange={(checked) => updateBool("show_in_payslip", checked)} />
        <Toggle label="Active" checked={component.is_active} disabled={readOnly} onChange={(checked) => updateBool("is_active", checked)} />
      </div>
    </div>
  );
}
