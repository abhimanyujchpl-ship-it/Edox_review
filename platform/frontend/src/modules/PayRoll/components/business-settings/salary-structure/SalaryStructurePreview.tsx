import type { SalaryComponentFormValues } from "../../../types/salaryStructure";

type SalaryStructurePreviewProps = {
  components: SalaryComponentFormValues[];
  preview: {
    fixed_monthly_salary: number;
    earnings_total: number;
    gross_salary: number;
    employee_deductions: number;
    employer_contributions: number;
    annual_ctc_reference: number;
    net_pay_estimate: number;
  };
};

const GROUPS = [
  { type: "earning", label: "Earnings" },
  { type: "deduction", label: "Deductions" },
  { type: "employer_contribution", label: "Employer Contributions" },
] as const;

function sortedComponents(components: SalaryComponentFormValues[], type: string) {
  return components
    .filter((component) => component.is_active && component.component_type === type)
    .sort((first, second) => Number(first.display_order || 0) - Number(second.display_order || 0));
}

function formatAmount(value: number): string {
  return value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

export default function SalaryStructurePreview({ components, preview }: SalaryStructurePreviewProps) {
  const previewRows = [
    ["Fixed Monthly Salary", preview.fixed_monthly_salary],
    ["Earnings Total", preview.earnings_total],
    ["Gross Salary", preview.gross_salary],
    ["Employee Deductions", preview.employee_deductions],
    ["Employer Contributions", preview.employer_contributions],
    ["Annual CTC Reference", preview.annual_ctc_reference],
    ["Net Pay Estimate", preview.net_pay_estimate],
  ] as const;

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
      <div>
        <p className="text-xs font-semibold text-slate-900">Structure Preview</p>
        <p className="mt-0.5 text-[10px] text-slate-500">
          This is a setup estimate only. Payroll generation is handled separately.
        </p>
      </div>

      <div className="mt-3 grid gap-1.5 sm:grid-cols-2">
        {previewRows.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-2 py-1.5">
            <span className="text-[9px] font-medium text-slate-500">{label}</span>
            <span className="text-[10px] font-semibold text-slate-900">{formatAmount(value)}</span>
          </div>
        ))}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        {GROUPS.map((group) => {
          const rows = sortedComponents(components, group.type);
          return (
            <div key={group.type}>
              <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                <p className="text-[10px] font-semibold text-slate-700">{group.label}</p>
                <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[9px] font-medium text-slate-600">
                  {rows.length}
                </span>
              </div>
              {rows.length ? (
                <div className="mt-1.5 space-y-1">
                  {rows.map((component) => (
                    <div
                      key={`${component.component_type}-${component.component_code}-${component.display_order}`}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-2 py-1.5"
                    >
                      <div>
                        <p className="truncate text-[10px] font-medium text-slate-900">{component.component_name || "Untitled Component"}</p>
                        <p className="truncate text-[9px] text-slate-500">{component.component_code || "NO_CODE"}</p>
                      </div>
                      <span className="mt-0.5 block truncate text-[9px] font-medium text-slate-500">{component.calculation_method || "Rule pending"}</span>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="mt-1.5 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-2 py-1.5 text-[10px] text-slate-500">
                  No active components configured.
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
