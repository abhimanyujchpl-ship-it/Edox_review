import { useEffect, useId, useRef, useState } from "react";
import { CalendarDays, Info, Layers3 } from "lucide-react";

import type { SalaryComponentFormValues, SalaryStructureFormValues } from "../../../types/salaryStructure";
import SalaryStructurePreview from "./SalaryStructurePreview";
import SalaryStructureSummaryCard from "./SalaryStructureSummaryCard";

type SalaryStructurePreviewButtonProps = {
  values: SalaryStructureFormValues;
};

const POPUP_GAP = 8;
const POPUP_MARGIN = 16;
const STRUCTURE_POPUP_WIDTH = 620;
const STRUCTURE_POPUP_ESTIMATED_HEIGHT = 410;

type PopupPosition = {
  left: number;
  top: number;
  width: number;
};

function numeric(value: string, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function amountForComponent(
  component: SalaryComponentFormValues,
  fixedMonthlySalary: number,
  annualCtcReference: number,
  basicAmount: number,
  grossSoFar: number,
): number {
  const value = numeric(component.calculation_value);
  if (component.calculation_method === "fixed_amount" || component.calculation_method === "manual_entry" || component.calculation_method === "attendance_based" || component.calculation_method === "overtime_based") return value;
  if (component.calculation_method === "percentage_of_fixed_monthly_salary") return fixedMonthlySalary * value / 100;
  if (component.calculation_method === "percentage_of_ctc") return (annualCtcReference / 12) * value / 100;
  if (component.calculation_method === "percentage_of_basic") return basicAmount * value / 100;
  if (component.calculation_method === "percentage_of_gross") return (grossSoFar || fixedMonthlySalary) * value / 100;
  return 0;
}

function roundAmount(value: number, values: SalaryStructureFormValues): number {
  const precision = numeric(values.decimal_precision || "0", 0);
  const factor = 10 ** precision;
  if (values.round_off_rule === "round_up") return Math.ceil(value * factor) / factor;
  if (values.round_off_rule === "round_down") return Math.floor(value * factor) / factor;
  if (values.round_off_rule === "no_round_off") return Number(value.toFixed(precision || 2));
  return Math.round(value * factor) / factor;
}

function calculatePreview(values: SalaryStructureFormValues) {
  const fixedMonthlySalary = numeric(values.fixed_monthly_salary);
  const annualCtcReference = numeric(values.annual_ctc_reference, fixedMonthlySalary * 12);
  const components = values.components
    .filter((component) => component.is_active)
    .sort((first, second) => numeric(first.display_order) - numeric(second.display_order));
  const basicComponent = components.find((component) => (
    component.component_type === "earning" &&
    (["BASIC", "BASIC_DA"].includes(component.component_code.toUpperCase()) || component.component_name.trim().toLowerCase().startsWith("basic"))
  ));
  const basicAmount = basicComponent
    ? roundAmount(amountForComponent(basicComponent, fixedMonthlySalary, annualCtcReference, 0, 0), values)
    : 0;

  let grossSoFar = 0;
  const earningAmounts = new Map<string, number>();
  for (const component of components.filter((item) => item.component_type === "earning")) {
    const amount = roundAmount(amountForComponent(component, fixedMonthlySalary, annualCtcReference, basicAmount, grossSoFar), values);
    earningAmounts.set(component.component_code, amount);
    if (component.included_in_gross) grossSoFar += amount;
  }
  const earningsTotal = roundAmount([...earningAmounts.values()].reduce((sum, value) => sum + value, 0), values);
  const grossSalary = roundAmount(grossSoFar || earningsTotal, values);
  const pfWages = components
    .filter((component) => component.component_type === "earning" && component.affect_pf_wages)
    .reduce((sum, component) => sum + (earningAmounts.get(component.component_code) || 0), 0) || basicAmount;
  const esiWages = components
    .filter((component) => component.component_type === "earning" && component.affect_esi_wages)
    .reduce((sum, component) => sum + (earningAmounts.get(component.component_code) || 0), 0) || grossSalary;
  const rules = values.statutory_rules;
  const pfBase = rules.pf_deduct_on === "actual_basic_da" ? pfWages : Math.min(pfWages, numeric(rules.pf_wage_limit, 15000));
  const pfEmployee = rules.pf_applicable ? roundAmount(pfBase * numeric(rules.pf_employee_rate, 12) / 100, values) : 0;
  const pfEmployer = rules.pf_applicable ? roundAmount(pfBase * numeric(rules.pf_employer_rate, 12) / 100, values) : 0;
  const esiAllowed = rules.esi_applicable && esiWages <= numeric(rules.esi_wage_limit, 21000);
  const esiEmployee = esiAllowed ? roundAmount(esiWages * numeric(rules.esi_employee_rate, 0.75) / 100, values) : 0;
  const esiEmployer = esiAllowed ? roundAmount(esiWages * numeric(rules.esi_employer_rate, 3.25) / 100, values) : 0;
  const pt = rules.pt_applicable && rules.pt_work_state.trim().toLowerCase() === "karnataka" && fixedMonthlySalary >= 25000
    ? roundAmount(numeric(rules.pt_deduction_amount, 200), values)
    : rules.pt_applicable && rules.pt_work_state.trim().toLowerCase() !== "karnataka"
      ? roundAmount(numeric(rules.pt_deduction_amount), values)
      : 0;
  const tds = rules.tds_applicable ? roundAmount(numeric(rules.tds_monthly_override), values) : 0;
  const statutoryDeductions: Record<string, number> = {
    pf_employee: pfEmployee,
    esi_employee: esiEmployee,
    professional_tax: pt,
    tds,
  };
  const statutoryEmployer: Record<string, number> = {
    pf_employer: pfEmployer,
    esi_employer: esiEmployer,
    gratuity: 0,
  };
  const employeeDeductions = roundAmount(components
    .filter((component) => component.component_type === "deduction" && component.deduct_from_net_pay)
    .reduce((sum, component) => {
      const amount = component.calculation_method === "statutory_rule"
        ? statutoryDeductions[component.statutory_mapping] || 0
        : amountForComponent(component, fixedMonthlySalary, annualCtcReference, basicAmount, grossSalary);
      return sum + amount;
    }, 0), values);
  const employerContributions = roundAmount(components
    .filter((component) => component.component_type === "employer_contribution")
    .reduce((sum, component) => {
      const amount = component.calculation_method === "statutory_rule"
        ? statutoryEmployer[component.statutory_mapping] || 0
        : amountForComponent(component, fixedMonthlySalary, annualCtcReference, basicAmount, grossSalary);
      return sum + amount;
    }, 0), values);

  return {
    fixed_monthly_salary: fixedMonthlySalary,
    earnings_total: earningsTotal,
    gross_salary: grossSalary,
    employee_deductions: employeeDeductions,
    employer_contributions: employerContributions,
    annual_ctc_reference: annualCtcReference,
    net_pay_estimate: roundAmount(grossSalary - employeeDeductions, values),
  };
}

export default function SalaryStructurePreviewButton({ values }: SalaryStructurePreviewButtonProps) {
  const popupId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [popupPosition, setPopupPosition] = useState<PopupPosition | null>(null);
  const preview = calculatePreview(values);

  function updatePopupPosition() {
    const button = buttonRef.current;
    if (!button) return;

    const rect = button.getBoundingClientRect();
    const maxWidth = Math.max(340, window.innerWidth - POPUP_MARGIN * 2);
    const width = Math.min(STRUCTURE_POPUP_WIDTH, maxWidth);
    const preferredLeft = rect.right - width;
    const left = Math.max(POPUP_MARGIN, Math.min(preferredLeft, window.innerWidth - width - POPUP_MARGIN));
    const preferredTop = rect.bottom + POPUP_GAP;
    const top = Math.max(POPUP_MARGIN, Math.min(preferredTop, window.innerHeight - POPUP_MARGIN - STRUCTURE_POPUP_ESTIMATED_HEIGHT));

    setPopupPosition({ left, top, width: Math.min(width, window.innerWidth - left - POPUP_MARGIN) });
  }

  useEffect(() => {
    if (!open) return;

    updatePopupPosition();

    function handlePointerDown(event: PointerEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    function handleViewportChange() {
      updatePopupPosition();
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={popupId}
        onClick={() => {
          if (!open) updatePopupPosition();
          setOpen((previous) => !previous);
        }}
        className="inline-flex h-9 min-w-[5.8rem] items-center justify-center gap-1.5 rounded-full px-3 text-[10px] font-bold leading-none text-white shadow-[0_14px_28px_-20px_rgba(27,118,163,0.9)] transition duration-200 hover:-translate-y-0.5 hover:shadow-[0_18px_34px_-22px_rgba(27,118,163,0.95)] active:translate-y-0 focus:outline-none focus:ring-2 focus:ring-[#1B76A3]/35"
        style={{ background: "linear-gradient(135deg, #1B76A3 0%, #155f83 100%)" }}
      >
        <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="flex flex-col items-start gap-0.5">
          <span>Structure</span>
          <span>Preview</span>
        </span>
      </button>

      {open ? (
        <div
          id={popupId}
          role="dialog"
          aria-label="Structure Preview"
          className="payroll-preview-dropdown fixed z-50 overflow-visible rounded-[20px] border border-slate-200 bg-[#FDFCFF]/95 p-3 shadow-[0_22px_64px_-34px_rgba(12,24,53,0.62)] backdrop-blur"
          style={popupPosition ? { left: popupPosition.left, top: popupPosition.top, width: popupPosition.width } : { visibility: "hidden" }}
        >
          <div className="absolute inset-x-0 top-0 h-0.5 rounded-t-[20px] bg-[linear-gradient(90deg,#FE6943_0%,#FFE270_50%,#1B76A3_100%)]" />

          <div className="flex items-start justify-between gap-2 pt-1">
            <div>
              <h3 className="text-xs font-black text-slate-950">Structure Preview</h3>
              <p className="mt-0.5 text-[10px] leading-relaxed text-slate-600">
                Review configured earnings, deductions, employer contributions, and payslip visibility counts.
              </p>
            </div>
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-xl bg-[#1B76A3]/10 text-[#1B76A3]">
              <Layers3 className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
          </div>

          <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)]">
            <SalaryStructureSummaryCard components={values.components} preview={preview} />
            <SalaryStructurePreview components={values.components} preview={preview} />
          </div>

          <div className="mt-2 flex gap-1.5 rounded-xl border border-[#FFE270]/70 bg-[linear-gradient(135deg,rgba(255,226,112,0.28),rgba(254,105,67,0.08))] p-2">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#FE6943]" aria-hidden="true" />
            <p className="text-[10px] leading-relaxed text-slate-700">
              This preview estimates structure setup only. Actual payroll generation happens outside Salary Structure.
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
