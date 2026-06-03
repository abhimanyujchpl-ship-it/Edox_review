import type { SalaryComponentFormValues } from "../../../types/salaryStructure";

type SalaryStructureSummaryCardProps = {
  components: SalaryComponentFormValues[];
};

function countBy(components: SalaryComponentFormValues[], predicate: (component: SalaryComponentFormValues) => boolean): number {
  return components.filter((component) => component.is_active && predicate(component)).length;
}

export default function SalaryStructureSummaryCard({ components }: SalaryStructureSummaryCardProps) {
  const cards = [
    { label: "Earnings", value: countBy(components, (component) => component.component_type === "earning") },
    { label: "Deductions", value: countBy(components, (component) => component.component_type === "deduction") },
    {
      label: "Employer Contributions",
      value: countBy(components, (component) => component.component_type === "employer_contribution"),
    },
    { label: "Included in Gross", value: countBy(components, (component) => component.included_in_gross) },
    { label: "Included in CTC", value: countBy(components, (component) => component.included_in_ctc) },
    { label: "Shown in Payslip", value: countBy(components, (component) => component.show_in_payslip) },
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
