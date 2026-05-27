export const FILING_TABS = [
  { key: "dashboard", label: "Dashboard" },
  { key: "setup", label: "Filing Setup" },
  { key: "24q", label: "Form 24Q" },
  { key: "26q", label: "Form 26Q" },
  { key: "challan", label: "Challan & Allocation" },
  { key: "validation", label: "Validation" },
  { key: "generation", label: "Return & FVU" },
  { key: "correction", label: "Corrections" },
  { key: "forms", label: "Form 16 / 16A" },
  { key: "reports", label: "Reports" },
  { key: "requirements", label: "Requirements" },
] as const;

export const STATUS_CLASS_MAP: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-700",
  "Data entered": "bg-cyan-100 text-cyan-700",
  "Challan mapped": "bg-sky-100 text-sky-700",
  Validated: "bg-indigo-100 text-indigo-700",
  "Return generated": "bg-violet-100 text-violet-700",
  "FVU generated": "bg-emerald-100 text-emerald-700",
  Filed: "bg-green-100 text-green-700",
  "Correction pending": "bg-amber-100 text-amber-700",
  Corrected: "bg-fuchsia-100 text-fuchsia-700",
};

export const ENTITY_GROUPS = {
  deductor: ["deductors"],
  form24q: ["employees", "salary_details", "investment_declarations", "tax_computations"],
  form26q: ["vendors", "deductee_transactions", "lower_deduction_certificates"],
  challan: ["challans", "challan_allocations"],
};

export const FORM_TYPES = ["24Q", "26Q", "27Q", "27EQ"] as const;
export const RETURN_TYPES = ["Original", "Correction"] as const;
export const QUARTERS = ["Q1", "Q2", "Q3", "Q4"] as const;

function buildFinancialYearOptions(startYear: number, count: number): string[] {
  const options: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const start = startYear + index;
    const end = (start + 1) % 100;
    options.push(`${start}-${String(end).padStart(2, "0")}`);
  }
  return options;
}

export const FINANCIAL_YEAR_OPTIONS = buildFinancialYearOptions(2025, 12);


