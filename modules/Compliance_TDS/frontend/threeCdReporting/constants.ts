import type { Form3cdClauseKey, Form3cdStatus } from "./types";

export const FORM3CD_TABS: Array<{ key: Form3cdClauseKey; label: string; subtitle: string }> = [
  { key: "34", label: "Clause 34 - TDS/TCS", subtitle: "TRACES-led compliance summary with filing details." },
  { key: "21B", label: "Clause 21(b) - TDS Disallowance", subtitle: "Disallowance buckets under section 40(a)." },
  { key: "26", label: "Clause 26 - Section 43B", subtitle: "Statutory liability allowability tracker." },
];

export const FORM3CD_STATUSES: Form3cdStatus[] = ["Draft", "Finalized", "Locked"];

export const CLAUSE21B_SUBSECTIONS: Array<{ key: "40(a)(ia)" | "40(a)(ib)" | "40(a)(i)" | "40(a)(iii)"; label: string }> = [
  { key: "40(a)(ia)", label: "40(a)(ia) - Resident in India" },
  { key: "40(a)(ib)", label: "40(a)(ib) - Equalisation Levy" },
  { key: "40(a)(i)", label: "40(a)(i) - Payment to Non-Resident" },
  { key: "40(a)(iii)", label: "40(a)(iii) - Salary Paid Outside India / Non-Resident" },
];

export const CLAUSE34_QUARTERS = ["Q1", "Q2", "Q3", "Q4"];

export const FORM3CD_HEADER_BADGES = [
  { label: "Auto Source: TRACES + Accounting", tone: "blue" },
  { label: "Excel Layout Aligned", tone: "emerald" },
  { label: "Audit Ready", tone: "amber" },
];
