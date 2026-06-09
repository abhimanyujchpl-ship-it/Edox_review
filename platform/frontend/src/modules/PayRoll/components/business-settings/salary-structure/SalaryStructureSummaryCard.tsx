import type { SalaryComponentFormValues } from "../../../types/salaryStructure";

type SalaryStructureSummaryCardProps = {
  components: SalaryComponentFormValues[];
  preview: {
    fixed_monthly_salary: number;
    gross_salary: number;
    employee_deductions: number;
    net_pay_estimate: number;
  };
};

function countBy(components: SalaryComponentFormValues[], predicate: (component: SalaryComponentFormValues) => boolean): number {
  return components.filter((component) => component.is_active && predicate(component)).length;
}

function formatAmount(value: number): string {
  return value.toLocaleString("en-IN", { maximumFractionDigits: 2 });
}

export default function SalaryStructureSummaryCard({ components, preview }: SalaryStructureSummaryCardProps) {
  const cards = [
    { label: "Fixed Monthly", value: formatAmount(preview.fixed_monthly_salary) },
    { label: "Gross Salary", value: formatAmount(preview.gross_salary) },
    { label: "Deductions", value: formatAmount(preview.employee_deductions) },
    { label: "Net Pay", value: formatAmount(preview.net_pay_estimate) },
    { label: "Earnings Heads", value: countBy(components, (component) => component.component_type === "earning") },
    {
      label: "Employer Heads",
      value: countBy(components, (component) => component.component_type === "employer_contribution"),
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-1.5">
      {cards.map((card) => (
        <div key={card.label} className="rounded-lg border border-slate-200 bg-white p-2">
          <p className="text-[9px] font-medium leading-tight text-slate-500">{card.label}</p>
          <p className="mt-0.5 text-sm font-semibold text-slate-900">{card.value}</p>
        </div>
      ))}
    </div>
  );
}
